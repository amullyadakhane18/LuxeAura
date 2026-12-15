const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');

process.env.JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(48).toString('hex');
process.env.RATE_LIMIT_HMAC_KEY = process.env.RATE_LIMIT_HMAC_KEY || crypto.randomBytes(32).toString('hex');

const app = require('../src/app');
const User = require('../src/models/user');
const { signAuthToken } = require('../src/config/jwt');

const clone = (v) => JSON.parse(JSON.stringify(v));

const userStore = new Map();
const origUserFindById = User.findById;
const origUserFindOne = User.findOne;
const origUserFindByIdAndUpdate = User.findByIdAndUpdate;

const customer1Id = '6b12985ad1c5ea2e31390001';
const customer2Id = '6b12985ad1c5ea2e31390002';

let server;
let baseUrl;
let customer1Token;

const patchProfile = async (body, token = customer1Token) => {
    const res = await fetch(`${baseUrl}/api/users/profile`, {
        method: 'PATCH',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(body)
    });
    const data = await res.json();
    return { status: res.status, body: data };
};

describe('S001: Partial Customer Profile Updates (PATCH /api/users/profile)', () => {
    before(async () => {
        User.findById = (id) => ({
            select: async () => {
                const u = userStore.get(String(id));
                return u ? clone(u) : null;
            }
        });

        User.findOne = async (filter) => {
            for (const u of userStore.values()) {
                if (filter.mobile && u.mobile !== filter.mobile) continue;
                if (filter._id?.$ne && String(u._id) === String(filter._id.$ne)) continue;
                return clone(u);
            }
            return null;
        };

        User.findByIdAndUpdate = (id, update) => ({
            select: async () => {
                const u = userStore.get(String(id));
                if (!u) return null;
                if (update.$set) {
                    Object.assign(u, clone(update.$set));
                }
                return {
                    _id: u._id,
                    name: u.name,
                    email: u.email,
                    mobile: u.mobile,
                    isEmailVerified: u.isEmailVerified,
                    createdAt: u.createdAt
                };
            }
        });

        customer1Token = signAuthToken({ id: customer1Id, role: 'user' });

        server = http.createServer(app);
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
        const addr = server.address();
        baseUrl = `http://127.0.0.1:${addr.port}`;
    });

    beforeEach(() => {
        userStore.clear();
        userStore.set(customer1Id, {
            _id: customer1Id,
            name: 'Aanya Sharma',
            email: 'aanya.profile@luxeaura.test',
            mobile: '9876543210',
            role: 'user',
            isActive: true,
            isEmailVerified: true,
            createdAt: '2026-01-01T00:00:00.000Z'
        });
        userStore.set(customer2Id, {
            _id: customer2Id,
            name: 'Vikram Rathore',
            email: 'vikram.profile@luxeaura.test',
            mobile: '9123456789',
            role: 'user',
            isActive: true,
            isEmailVerified: true,
            createdAt: '2026-01-01T00:00:00.000Z'
        });
    });

    after(async () => {
        User.findById = origUserFindById;
        User.findOne = origUserFindOne;
        User.findByIdAndUpdate = origUserFindByIdAndUpdate;
        if (server) {
            await new Promise((resolve) => server.close(resolve));
        }
    });

    it('1. Updates name alone while preserving existing mobile', async () => {
        const res = await patchProfile({ name: '  Aanya Rathore  ' });
        assert.equal(res.status, 200);
        assert.equal(res.body.success, true);
        assert.equal(res.body.user.name, 'Aanya Rathore');
        assert.equal(res.body.user.mobile, '9876543210');
    });

    it('2. Updates mobile alone while preserving existing name', async () => {
        const res = await patchProfile({ mobile: ' 9876501234 ' });
        assert.equal(res.status, 200);
        assert.equal(res.body.success, true);
        assert.equal(res.body.user.name, 'Aanya Sharma');
        assert.equal(res.body.user.mobile, '9876501234');
    });

    it('3. Updates both name and mobile together', async () => {
        const res = await patchProfile({ name: 'Aanya S.', mobile: '9988776655' });
        assert.equal(res.status, 200);
        assert.equal(res.body.user.name, 'Aanya S.');
        assert.equal(res.body.user.mobile, '9988776655');
    });

    it('4. Rejects empty payload, blank/invalid name, invalid mobile, and duplicate mobile', async () => {
        const emptyRes = await patchProfile({});
        assert.equal(emptyRes.status, 400);

        const blankNameRes = await patchProfile({ name: '   ' });
        assert.equal(blankNameRes.status, 400);

        const shortNameRes = await patchProfile({ name: 'A' });
        assert.equal(shortNameRes.status, 400);

        const badMobileRes = await patchProfile({ mobile: '1234567890' });
        assert.equal(badMobileRes.status, 400);

        const dupMobileRes = await patchProfile({ mobile: '9123456789' });
        assert.equal(dupMobileRes.status, 409);
    });
});
