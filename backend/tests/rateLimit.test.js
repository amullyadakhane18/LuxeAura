const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');

process.env.JWT_SECRET = crypto.randomBytes(48).toString('hex');
process.env.RATE_LIMIT_HMAC_KEY = crypto.randomBytes(32).toString('hex');
process.env.TRUST_PROXY = '0';
process.env.RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID || 'rzp_test_ratelimit_01';
process.env.RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || 'test_ratelimit_secret_01';
process.env.RAZORPAY_WEBHOOK_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET || 'test_ratelimit_wh_secret_01';

const app = require('../src/app');
const User = require('../src/models/user');
const Admin = require('../src/models/admin');
const Product = require('../src/models/product');
const { signAuthToken } = require('../src/config/jwt');
const {
    normalizeEmail,
    hashEmailForRateLimit
} = require('../src/middleware/rateLimitMiddleware');

let server;
let baseUrl;

const customer1Id = '6b1283f7dc971047e03f4be1';
const customer2Id = '6b1283f7dc971047e03f4be2';
const admin1Id = '6b1283f7dc971047e03f4be3';
const admin2Id = '6b1283f7dc971047e03f4be4';

const origUserFindOne = User.findOne;
const origUserFindById = User.findById;
const origAdminFindOne = Admin.findOne;
const origAdminFindById = Admin.findById;
const origProductFind = Product.find;
const origProductCount = Product.countDocuments;

const request = (method, path, { body, headers = {} } = {}) => {
    return new Promise((resolve, reject) => {
        const url = new URL(path, baseUrl);
        const reqHeaders = { ...headers };
        let payload = null;

        if (body !== undefined) {
            payload = typeof body === 'string' ? body : JSON.stringify(body);
            if (!reqHeaders['Content-Type']) {
                reqHeaders['Content-Type'] = 'application/json';
            }
            reqHeaders['Content-Length'] = Buffer.byteLength(payload);
        }

        const req = http.request(
            url,
            {
                method,
                headers: reqHeaders
            },
            (res) => {
                let raw = '';
                res.on('data', (chunk) => {
                    raw += chunk;
                });
                res.on('end', () => {
                    let parsed = null;
                    try {
                        parsed = raw ? JSON.parse(raw) : null;
                    } catch {
                        parsed = raw;
                    }
                    resolve({
                        status: res.statusCode,
                        headers: res.headers,
                        body: parsed
                    });
                });
            }
        );

        req.on('error', reject);
        if (payload !== null) {
            req.write(payload);
        }
        req.end();
    });
};

describe('SEC-002: Rate Limiting & Proxy Configuration', () => {
    let customer1Token;
    let customer2Token;
    let admin1Token;
    let admin2Token;

    before(async () => {
        User.findOne = async () => null;
        User.findById = (id) => ({
            select: async () => {
                const sid = String(id);
                if (sid === customer1Id || sid === customer2Id) {
                    return {
                        _id: sid,
                        name: `Customer ${sid.slice(-1)}`,
                        email: `customer${sid.slice(-1)}@luxeaura.test`,
                        role: 'user',
                        isActive: true
                    };
                }
                return null;
            }
        });

        Admin.findOne = async () => null;
        Admin.findById = (id) => ({
            select: async () => {
                const sid = String(id);
                if (sid === admin1Id || sid === admin2Id) {
                    return {
                        _id: sid,
                        name: `Admin ${sid.slice(-1)}`,
                        email: `admin${sid.slice(-1)}@luxeaura.test`,
                        role: 'admin',
                        isActive: true
                    };
                }
                return null;
            }
        });

        Product.find = () => ({
            sort: () => ({
                skip: () => ({
                    limit: async () => []
                })
            })
        });
        Product.countDocuments = async () => 0;

        customer1Token = signAuthToken({ id: customer1Id, role: 'user' }, { expiresIn: '1h' });
        customer2Token = signAuthToken({ id: customer2Id, role: 'user' }, { expiresIn: '1h' });
        admin1Token = signAuthToken({ id: admin1Id, role: 'admin' }, { expiresIn: '1h' });
        admin2Token = signAuthToken({ id: admin2Id, role: 'admin' }, { expiresIn: '1h' });

        server = app.listen(0, '127.0.0.1');
        await new Promise((resolve) => server.once('listening', resolve));
        const addr = server.address();
        baseUrl = `http://127.0.0.1:${addr.port}`;
    });

    after(async () => {
        User.findOne = origUserFindOne;
        User.findById = origUserFindById;
        Admin.findOne = origAdminFindOne;
        Admin.findById = origAdminFindById;
        Product.find = origProductFind;
        Product.countDocuments = origProductCount;

        if (server) {
            await new Promise((resolve) => server.close(resolve));
        }
    });

    beforeEach(() => {
        app.set('trust proxy', 0);
    });

    it('1. Proxy configuration validates TRUST_PROXY and rejects unsafe boolean values', () => {
        assert.equal(app.resolveTrustProxy(undefined), 0);
        assert.equal(app.resolveTrustProxy(''), 0);
        assert.equal(app.resolveTrustProxy('0'), 0);
        assert.equal(app.resolveTrustProxy('1'), 1);
        assert.equal(app.resolveTrustProxy('2'), 2);

        assert.throws(() => app.resolveTrustProxy(true), /boolean/i);
        assert.throws(() => app.resolveTrustProxy('true'), /boolean/i);
        assert.throws(() => app.resolveTrustProxy('TRUE'), /boolean/i);
        assert.throws(() => app.resolveTrustProxy('false'), /boolean/i);
        assert.throws(() => app.resolveTrustProxy('-1'), /positive integer|non-negative/i);
        assert.throws(() => app.resolveTrustProxy('1.5'), /positive integer|non-negative/i);
        assert.throws(() => app.resolveTrustProxy('cloudflare'), /positive integer|non-negative/i);
    });

    it('2. TRUST_PROXY=0 ignores spoofed X-Forwarded-For while TRUST_PROXY=1 honors proxy hop IP', async () => {
        // Under TRUST_PROXY=0, requests with different X-Forwarded-For headers share the socket IP bucket
        // Admin login limit is 5 per 15 min
        for (let i = 0; i < 5; i += 1) {
            const res = await request('POST', '/api/admin/login', {
                body: { email: 'nobody@luxeaura.test', password: 'wrong' },
                headers: { 'X-Forwarded-For': `203.0.113.${i + 1}` }
            });
            assert.notEqual(res.status, 429);
        }

        const blockedUnderZero = await request('POST', '/api/admin/login', {
            body: { email: 'nobody@luxeaura.test', password: 'wrong' },
            headers: { 'X-Forwarded-For': '203.0.113.99' }
        });
        assert.equal(blockedUnderZero.status, 429);
        assert.deepEqual(blockedUnderZero.body, {
            success: false,
            message: 'Too many requests. Please try again later.'
        });
        assert.ok(blockedUnderZero.headers['ratelimit-limit']);
        assert.equal(blockedUnderZero.headers['x-ratelimit-limit'], undefined);

        // Under TRUST_PROXY=1, distinct client IPs in X-Forwarded-For get independent buckets
        app.set('trust proxy', 1);
        const resIpA = await request('POST', '/api/admin/login', {
            body: { email: 'nobody@luxeaura.test', password: 'wrong' },
            headers: { 'X-Forwarded-For': '198.51.100.10' }
        });
        assert.notEqual(resIpA.status, 429);
        assert.equal(resIpA.headers['ratelimit-remaining'], '4');
    });

    it('3. Existing authentication limiters preserve default limits and generic 429 response', async () => {
        app.set('trust proxy', 1);
        const testIp = '198.51.100.20';

        // Customer login: 10 requests allowed, 11th returns 429
        for (let i = 0; i < 10; i += 1) {
            const res = await request('POST', '/api/users/login', {
                body: { email: `user${i}@luxeaura.test`, password: 'wrong' },
                headers: { 'X-Forwarded-For': testIp }
            });
            assert.notEqual(res.status, 429);
        }
        const login429 = await request('POST', '/api/users/login', {
            body: { email: 'user10@luxeaura.test', password: 'wrong' },
            headers: { 'X-Forwarded-For': testIp }
        });
        assert.equal(login429.status, 429);
        assert.deepEqual(login429.body, {
            success: false,
            message: 'Too many requests. Please try again later.'
        });
        assert.ok(login429.headers['retry-after']);

        // Forgot password: 5 requests allowed, 6th returns 429
        const forgotIp = '198.51.100.21';
        for (let i = 0; i < 5; i += 1) {
            const res = await request('POST', '/api/users/forgot-password', {
                body: { email: `forgot${i}@luxeaura.test` },
                headers: { 'X-Forwarded-For': forgotIp }
            });
            assert.notEqual(res.status, 429);
        }
        const forgot429 = await request('POST', '/api/users/forgot-password', {
            body: { email: 'forgot5@luxeaura.test' },
            headers: { 'X-Forwarded-For': forgotIp }
        });
        assert.equal(forgot429.status, 429);
    });

    it('4. Email normalization and HMAC-SHA256 hashing produce deterministic, non-reversible keys without global lockout', async () => {
        assert.equal(normalizeEmail('  Alice.User@Example.COM  '), 'alice.user@example.com');

        const hash1 = hashEmailForRateLimit('Alice.User@Example.COM');
        const hash2 = hashEmailForRateLimit('  alice.user@example.com ');
        assert.equal(hash1, hash2);
        assert.match(hash1, /^[a-f0-9]{64}$/);
        assert.equal(hash1.includes('alice'), false);
        assert.equal(hash1.includes('example.com'), false);

        // Derived key fallback when RATE_LIMIT_HMAC_KEY is unset
        const savedHmacKey = process.env.RATE_LIMIT_HMAC_KEY;
        delete process.env.RATE_LIMIT_HMAC_KEY;
        try {
            const derivedHash1 = hashEmailForRateLimit('Bob@Example.com');
            const derivedHash2 = hashEmailForRateLimit('bob@example.com');
            assert.equal(derivedHash1, derivedHash2);
            assert.match(derivedHash1, /^[a-f0-9]{64}$/);
            assert.notEqual(derivedHash1, hash1);
        } finally {
            process.env.RATE_LIMIT_HMAC_KEY = savedHmacKey;
        }

        // Secondary email limiter: same normalized email from same IP shares bucket,
        // while a different IP is NOT globally locked out for that email.
        app.set('trust proxy', 1);
        const attackerIp = '198.51.100.30';
        const victimIp = '198.51.100.31';

        for (let i = 0; i < 5; i += 1) {
            const variant = i % 2 === 0 ? 'Target.User@LuxeAura.Test' : ' target.user@luxeaura.test ';
            const res = await request('POST', '/api/users/forgot-password', {
                body: { email: variant },
                headers: { 'X-Forwarded-For': attackerIp }
            });
            assert.notEqual(res.status, 429);
        }

        const attackerBlocked = await request('POST', '/api/users/forgot-password', {
            body: { email: 'TARGET.USER@LUXEAURA.TEST' },
            headers: { 'X-Forwarded-For': attackerIp }
        });
        assert.equal(attackerBlocked.status, 429);
        assert.deepEqual(attackerBlocked.body, {
            success: false,
            message: 'Too many requests. Please try again later.'
        });

        // Victim from a different IP can still request forgot-password for the same email
        const victimAllowed = await request('POST', '/api/users/forgot-password', {
            body: { email: 'target.user@luxeaura.test' },
            headers: { 'X-Forwarded-For': victimIp }
        });
        assert.notEqual(victimAllowed.status, 429);
    });

    it('5. Order creation limiter enforces 10 req/15m per authenticated customer with independent buckets', async () => {
        for (let i = 0; i < 10; i += 1) {
            const res = await request('POST', '/api/orders', {
                body: {},
                headers: { Authorization: `Bearer ${customer1Token}` }
            });
            assert.equal(res.status, 400);
            assert.equal(res.headers['ratelimit-limit'], '10');
        }

        const c1Blocked = await request('POST', '/api/orders', {
            body: {},
            headers: { Authorization: `Bearer ${customer1Token}` }
        });
        assert.equal(c1Blocked.status, 429);
        assert.deepEqual(c1Blocked.body, {
            success: false,
            message: 'Too many requests. Please try again later.'
        });

        // Customer 2 from the exact same IP still has a fresh bucket
        const c2Allowed = await request('POST', '/api/orders', {
            body: {},
            headers: { Authorization: `Bearer ${customer2Token}` }
        });
        assert.equal(c2Allowed.status, 400);
        assert.equal(c2Allowed.headers['ratelimit-remaining'], '9');
    });

    it('6. Razorpay create-order limiter enforces 15 req/15m per authenticated customer while webhooks are unaffected', async () => {
        for (let i = 0; i < 15; i += 1) {
            const res = await request('POST', '/api/payments/razorpay/create-order', {
                body: {},
                headers: { Authorization: `Bearer ${customer1Token}` }
            });
            assert.equal(res.status, 400);
            assert.equal(res.headers['ratelimit-limit'], '15');
        }

        const c1Blocked = await request('POST', '/api/payments/razorpay/create-order', {
            body: {},
            headers: { Authorization: `Bearer ${customer1Token}` }
        });
        assert.equal(c1Blocked.status, 429);

        // Customer 2 remains unaffected
        const c2Allowed = await request('POST', '/api/payments/razorpay/create-order', {
            body: {},
            headers: { Authorization: `Bearer ${customer2Token}` }
        });
        assert.equal(c2Allowed.status, 400);
        assert.equal(c2Allowed.headers['ratelimit-remaining'], '14');

        // Razorpay webhook endpoint must NOT be rate-limited even after >15 requests
        for (let i = 0; i < 20; i += 1) {
            const webhookRes = await request('POST', '/api/payments/razorpay/webhook', { body: {} });
            assert.notEqual(webhookRes.status, 429);
            assert.equal(webhookRes.status, 400);
        }
    });

    it('7. Image upload limiter enforces 30 req/15m per authenticated admin with independent buckets', async () => {
        for (let i = 0; i < 30; i += 1) {
            const res = await request('POST', '/api/upload/image', {
                headers: { Authorization: `Bearer ${admin1Token}` }
            });
            assert.equal(res.status, 400);
            assert.equal(res.headers['ratelimit-limit'], '30');
        }

        const a1Blocked = await request('POST', '/api/upload/image', {
            headers: { Authorization: `Bearer ${admin1Token}` }
        });
        assert.equal(a1Blocked.status, 429);

        // Admin 2 from the exact same IP still has a fresh bucket
        const a2Allowed = await request('POST', '/api/upload/image', {
            headers: { Authorization: `Bearer ${admin2Token}` }
        });
        assert.equal(a2Allowed.status, 400);
        assert.equal(a2Allowed.headers['ratelimit-remaining'], '29');
    });

    it('8. Public catalog limiter enforces 120 req/min per client IP', async () => {
        app.set('trust proxy', 1);
        const catalogIp = '198.51.100.40';

        for (let i = 0; i < 120; i += 1) {
            const res = await request('GET', '/api/products', {
                headers: { 'X-Forwarded-For': catalogIp }
            });
            assert.equal(res.status, 200);
            assert.equal(res.headers['ratelimit-limit'], '120');
        }

        const blocked = await request('GET', '/api/products', {
            headers: { 'X-Forwarded-For': catalogIp }
        });
        assert.equal(blocked.status, 429);
        assert.deepEqual(blocked.body, {
            success: false,
            message: 'Too many requests. Please try again later.'
        });
        assert.ok(blocked.headers['retry-after']);
    });
});
