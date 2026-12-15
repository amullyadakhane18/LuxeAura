const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const STRONG_SECRET = crypto.randomBytes(48).toString('hex');
const OLD_WEAK_SECRET = 'weak9char';

process.env.JWT_SECRET = STRONG_SECRET;

const app = require('../src/app');
const User = require('../src/models/user');
const Admin = require('../src/models/admin');
const Product = require('../src/models/product');
const Category = require('../src/models/category');
const Order = require('../src/models/order');
const { getJwtSecret, signAuthToken, verifyAuthToken } = require('../src/config/jwt');

let server;
let baseUrl;

const mockUserId = '6b1283f7dc971047e03f4ae1';
const mockAdminId = '6b1283f7dc971047e03f4ae2';
let mockUserDoc;
let mockAdminDoc;

const origUserFindOne = User.findOne;
const origUserFindById = User.findById;
const origAdminFindOne = Admin.findOne;
const origAdminFindById = Admin.findById;
const origProductCount = Product.countDocuments;
const origProductFind = Product.find;
const origCategoryCount = Category.countDocuments;
const origOrderCount = Order.countDocuments;
const origOrderAggregate = Order.aggregate;

describe('SEC-001: JWT Secret Security & Auth Verification', () => {
    before(async () => {
        const userPasswordHash = await bcrypt.hash('CustomerPass!123', 4);
        const adminPasswordHash = await bcrypt.hash('AdminPass!123', 4);

        mockUserDoc = {
            _id: mockUserId,
            name: 'Test Customer',
            email: 'customer@luxeaura.test',
            mobile: '9999999999',
            password: userPasswordHash,
            isEmailVerified: true,
            isActive: true
        };

        mockAdminDoc = {
            _id: mockAdminId,
            name: 'Test Admin',
            email: 'admin@luxeaura.test',
            password: adminPasswordHash,
            role: 'admin',
            isActive: true
        };

        User.findOne = async (query) => {
            if (query && query.email === mockUserDoc.email) return mockUserDoc;
            return null;
        };
        User.findById = (id) => ({
            select: async () => {
                if (String(id) === mockUserId) {
                    const { password, ...safeUser } = mockUserDoc;
                    return safeUser;
                }
                return null;
            }
        });

        Admin.findOne = async (query) => {
            if (query && query.email === mockAdminDoc.email && query.isActive) return mockAdminDoc;
            return null;
        };
        Admin.findById = (id) => ({
            select: async () => {
                if (String(id) === mockAdminId) {
                    const { password, ...safeAdmin } = mockAdminDoc;
                    return safeAdmin;
                }
                return null;
            }
        });

        Product.countDocuments = async () => 10;
        Product.find = () => ({
            sort: () => ({
                limit: () => ({
                    select: async () => []
                })
            })
        });
        Category.countDocuments = async () => 5;
        Order.countDocuments = async () => 2;
        Order.aggregate = async () => [{ totalRevenue: 1000 }];

        await new Promise((resolve) => {
            server = http.createServer(app);
            server.listen(0, '127.0.0.1', () => {
                const { port } = server.address();
                baseUrl = `http://127.0.0.1:${port}/api`;
                resolve();
            });
        });
    });

    after(async () => {
        User.findOne = origUserFindOne;
        User.findById = origUserFindById;
        Admin.findOne = origAdminFindOne;
        Admin.findById = origAdminFindById;
        Product.countDocuments = origProductCount;
        Product.find = origProductFind;
        Category.countDocuments = origCategoryCount;
        Order.countDocuments = origOrderCount;
        Order.aggregate = origOrderAggregate;

        if (server) {
            await new Promise((resolve) => server.close(resolve));
        }
    });

    beforeEach(() => {
        process.env.JWT_SECRET = STRONG_SECRET;
    });

    it('1. Customer login issues a valid JWT and protected customer API accepts it', async () => {
        const loginRes = await fetch(`${baseUrl}/users/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                email: mockUserDoc.email,
                password: 'CustomerPass!123'
            })
        });
        assert.equal(loginRes.status, 200);
        const loginData = await loginRes.json();
        assert.equal(loginData.success, true);
        assert.equal(typeof loginData.token, 'string');

        const profileRes = await fetch(`${baseUrl}/users/profile`, {
            headers: { Authorization: `Bearer ${loginData.token}` }
        });
        assert.equal(profileRes.status, 200);
        const profileData = await profileRes.json();
        assert.equal(profileData.success, true);
        assert.equal(profileData.user.email, mockUserDoc.email);
    });

    it('2. Admin login issues a valid JWT and protected admin API accepts it', async () => {
        const loginRes = await fetch(`${baseUrl}/admin/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                email: mockAdminDoc.email,
                password: 'AdminPass!123'
            })
        });
        assert.equal(loginRes.status, 200);
        const loginData = await loginRes.json();
        assert.equal(loginData.success, true);
        assert.equal(typeof loginData.token, 'string');

        const dashRes = await fetch(`${baseUrl}/admin/dashboard`, {
            headers: { Authorization: `Bearer ${loginData.token}` }
        });
        assert.equal(dashRes.status, 200);
        const dashData = await dashRes.json();
        assert.equal(dashData.success, true);
    });

    it('3. Tokens signed with an old/different secret are rejected on both customer and admin routes', async () => {
        const oldUserToken = jwt.sign({ id: mockUserId, role: 'user' }, OLD_WEAK_SECRET, { expiresIn: '1h' });
        const oldAdminToken = jwt.sign({ id: mockAdminId, role: 'admin' }, OLD_WEAK_SECRET, { expiresIn: '1h' });

        const userRes = await fetch(`${baseUrl}/users/profile`, {
            headers: { Authorization: `Bearer ${oldUserToken}` }
        });
        assert.equal(userRes.status, 401);

        const adminRes = await fetch(`${baseUrl}/admin/dashboard`, {
            headers: { Authorization: `Bearer ${oldAdminToken}` }
        });
        assert.equal(adminRes.status, 401);
    });

    it('4. Malformed and tampered tokens are rejected', async () => {
        const validUserToken = signAuthToken({ id: mockUserId, role: 'user' }, { expiresIn: '1h' });
        const parts = validUserToken.split('.');
        const tamperedPayload = Buffer.from(JSON.stringify({ id: mockUserId, role: 'admin' })).toString('base64url');
        const tamperedToken = `${parts[0]}.${tamperedPayload}.${parts[2]}`;

        for (const badToken of ['not-a-jwt', 'abc.def', tamperedToken, `${validUserToken}x`]) {
            const userRes = await fetch(`${baseUrl}/users/profile`, {
                headers: { Authorization: `Bearer ${badToken}` }
            });
            assert.equal(userRes.status, 401);

            const adminRes = await fetch(`${baseUrl}/admin/dashboard`, {
                headers: { Authorization: `Bearer ${badToken}` }
            });
            assert.equal(adminRes.status, 401);
        }
    });

    it('5. Fails safely when JWT_SECRET is missing or too weak', async () => {
        const saved = process.env.JWT_SECRET;
        try {
            delete process.env.JWT_SECRET;
            assert.throws(() => getJwtSecret(), /JWT_SECRET is not configured/);
            assert.throws(() => signAuthToken({ id: mockUserId }), /JWT_SECRET is not configured/);
            assert.throws(() => verifyAuthToken('a.b.c'), /JWT_SECRET is not configured/);

            const validToken = jwt.sign({ id: mockUserId, role: 'user' }, saved, { expiresIn: '1h' });
            const userRes = await fetch(`${baseUrl}/users/profile`, {
                headers: { Authorization: `Bearer ${validToken}` }
            });
            assert.equal(userRes.status, 401);

            const adminRes = await fetch(`${baseUrl}/admin/dashboard`, {
                headers: { Authorization: `Bearer ${validToken}` }
            });
            assert.equal(adminRes.status, 401);

            process.env.JWT_SECRET = 'short_secret';
            assert.throws(() => getJwtSecret(), /JWT_SECRET must be at least 32 bytes/);
        } finally {
            process.env.JWT_SECRET = saved;
        }
    });
});
