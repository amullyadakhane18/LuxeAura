const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const mongoose = require('mongoose');

process.env.JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(48).toString('hex');
process.env.RATE_LIMIT_HMAC_KEY = process.env.RATE_LIMIT_HMAC_KEY || crypto.randomBytes(32).toString('hex');

const app = require('../src/app');
const User = require('../src/models/user');
const Product = require('../src/models/product');
const Order = require('../src/models/order');
const { signAuthToken } = require('../src/config/jwt');
const { setMailTransportForTest } = require('../src/utils/emailService');

const clone = (v) => JSON.parse(JSON.stringify(v));

const getByPath = (obj, path) => {
    const parts = path.split('.');
    let cur = obj;
    for (const part of parts) {
        if (cur === null || cur === undefined) return undefined;
        cur = cur[part];
    }
    return cur;
};

const setByPath = (obj, path, value) => {
    const parts = path.split('.');
    let cur = obj;
    for (let i = 0; i < parts.length - 1; i++) {
        if (cur[parts[i]] === undefined || cur[parts[i]] === null) {
            cur[parts[i]] = {};
        }
        cur = cur[parts[i]];
    }
    cur[parts[parts.length - 1]] = value;
};

const matchesCondition = (doc, filter) => {
    if (!doc) return false;
    for (const [key, cond] of Object.entries(filter)) {
        const val = getByPath(doc, key);
        if (cond && typeof cond === 'object' && !Array.isArray(cond) && !(cond instanceof Date) && !mongoose.isValidObjectId(cond)) {
            if (cond.$type === 'number' && typeof val !== 'number') return false;
            if (cond.$gte !== undefined && (typeof val !== 'number' || val < cond.$gte)) return false;
            if (cond.$lte !== undefined && (typeof val !== 'number' || val > cond.$lte)) return false;
            if (cond.$in !== undefined && !cond.$in.includes(val)) return false;
            if (cond.$ne !== undefined && val === cond.$ne) return false;
        } else if (key === '_id' || key === 'user') {
            const actual = val && typeof val === 'object' && val._id ? String(val._id) : String(val);
            if (actual !== String(cond)) return false;
        } else if (val !== cond) {
            return false;
        }
    }
    return true;
};

const applyUpdate = (doc, update) => {
    if (update.$inc) {
        for (const [path, delta] of Object.entries(update.$inc)) {
            const cur = Number(getByPath(doc, path)) || 0;
            setByPath(doc, path, cur + delta);
        }
    }
    if (update.$set) {
        for (const [path, val] of Object.entries(update.$set)) {
            setByPath(doc, path, clone(val));
        }
    }
    if (update.$push) {
        for (const [path, val] of Object.entries(update.$push)) {
            let arr = getByPath(doc, path);
            if (!Array.isArray(arr)) {
                arr = [];
                setByPath(doc, path, arr);
            }
            if (val && typeof val === 'object' && Array.isArray(val.$each)) {
                for (const item of val.$each) {
                    const entry = clone(item);
                    if (!entry._id && path === 'inventoryLogs') {
                        entry._id = new mongoose.Types.ObjectId().toString();
                    }
                    arr.push(entry);
                }
            } else {
                const entry = clone(val);
                if (!entry._id && path === 'inventoryLogs') {
                    entry._id = new mongoose.Types.ObjectId().toString();
                }
                arr.push(entry);
            }
        }
    }
};

const userStore = new Map();
const productStore = new Map();
const orderStore = new Map();

const origUserFindById = User.findById;
const origProductFindOne = Product.findOne;
const origProductFindOneAndUpdate = Product.findOneAndUpdate;
const origProductUpdateOne = Product.updateOne;
const origOrderCreate = Order.create;
const origOrderFindOne = Order.findOne;
const origOrderUpdateOne = Order.updateOne;

const customer1Id = '6b12985ad1c5ea2e31380001';
const customer2Id = '6b12985ad1c5ea2e31380002';
const customer3Id = '6b12985ad1c5ea2e31380003';
const customer4Id = '6b12985ad1c5ea2e31380004';

let server;
let baseUrl;
let customer1Token;
let customer2Token;
let customer3Token;
let customer4Token;
let simulatePreCreateRace = false;

const buildPayload = (overrides = {}) => ({
    items: [{ productId: 'ring-idem-01', quantity: 2 }],
    shippingAddress: {
        recipientName: 'Aanya Sharma',
        mobile: '9876543210',
        address: '12 Johari Bazaar',
        city: 'Jaipur',
        state: 'Rajasthan',
        pincode: '302003',
        country: 'India'
    },
    paymentMethod: 'Online',
    ...overrides
});

const postOrder = async (body, { token, headers = {} } = {}) => {
    const reqHeaders = {
        'Content-Type': 'application/json',
        ...headers
    };
    if (token) reqHeaders.Authorization = `Bearer ${token}`;

    const res = await fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: reqHeaders,
        body: JSON.stringify(body)
    });
    const data = await res.json();
    return { status: res.status, body: data };
};

describe('S034: Server-Side Idempotency for Order Creation', () => {
    before(async () => {
        userStore.set(customer1Id, {
            _id: customer1Id,
            name: 'Aanya Sharma',
            email: 'aanya.idem@luxeaura.test',
            mobile: '9876543210',
            role: 'user',
            isActive: true
        });
        userStore.set(customer2Id, {
            _id: customer2Id,
            name: 'Vikram Rathore',
            email: 'vikram.idem@luxeaura.test',
            mobile: '9123456789',
            role: 'user',
            isActive: true
        });
        userStore.set(customer3Id, {
            _id: customer3Id,
            name: 'Meera Kapoor',
            email: 'meera.idem@luxeaura.test',
            mobile: '9811122233',
            role: 'user',
            isActive: true
        });
        userStore.set(customer4Id, {
            _id: customer4Id,
            name: 'Kabir Mehta',
            email: 'kabir.idem@luxeaura.test',
            mobile: '9822233344',
            role: 'user',
            isActive: true
        });

        User.findById = (id) => ({
            select: async () => {
                const u = userStore.get(String(id));
                return u ? clone(u) : null;
            }
        });

        Product.findOne = (filter) => {
            const found = Array.from(productStore.values()).find((p) => matchesCondition(p, filter)) || null;
            const res = found ? clone(found) : null;
            return {
                select: async () => res,
                then: (resolve, reject) => Promise.resolve(res).then(resolve, reject)
            };
        };

        Product.findOneAndUpdate = async (filter, update) => {
            // Yield a microtask so concurrent tests interleave stock & lock paths
            await new Promise((r) => setTimeout(r, 5));
            const doc = Array.from(productStore.values()).find((p) => matchesCondition(p, filter));
            if (!doc) return null;
            applyUpdate(doc, update);
            return clone(doc);
        };

        Product.updateOne = async (filter, update) => {
            const doc = Array.from(productStore.values()).find((p) => matchesCondition(p, filter));
            if (!doc) return { matchedCount: 0, modifiedCount: 0 };
            applyUpdate(doc, update);
            return { matchedCount: 1, modifiedCount: 1 };
        };

        Order.findOne = async (filter) => {
            const found = Array.from(orderStore.values()).find((o) => matchesCondition(o, filter)) || null;
            return found ? clone(found) : null;
        };

        Order.updateOne = async (filter, update) => {
            const doc = Array.from(orderStore.values()).find((o) => matchesCondition(o, filter));
            if (!doc) return { matchedCount: 0, modifiedCount: 0 };
            applyUpdate(doc, update);
            return { matchedCount: 1, modifiedCount: 1 };
        };

        Order.create = async (payload) => {
            if (simulatePreCreateRace && payload.idempotencyKey) {
                simulatePreCreateRace = false;
                const preExistingId = new mongoose.Types.ObjectId().toString();
                orderStore.set(preExistingId, {
                    _id: preExistingId,
                    ...clone(payload),
                    orderNumber: 'LA_RACE_WINNER',
                    createdAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString()
                });
                const dupErr = new Error('E11000 duplicate key error collection: orders index: user_1_idempotencyKey_1');
                dupErr.code = 11000;
                throw dupErr;
            }

            if (payload.idempotencyKey) {
                const dup = Array.from(orderStore.values()).find(
                    (o) =>
                        String(o.user) === String(payload.user) &&
                        o.idempotencyKey === payload.idempotencyKey
                );
                if (dup) {
                    const dupErr = new Error('E11000 duplicate key error');
                    dupErr.code = 11000;
                    throw dupErr;
                }
            }

            const id = new mongoose.Types.ObjectId().toString();
            const now = new Date().toISOString();
            const doc = {
                _id: id,
                createdAt: now,
                updatedAt: now,
                ...clone(payload)
            };
            orderStore.set(id, doc);
            return clone(doc);
        };

        setMailTransportForTest({
            sendMail: async () => ({ messageId: 'mock-idem-mail' })
        });

        customer1Token = signAuthToken({ id: customer1Id, role: 'user' });
        customer2Token = signAuthToken({ id: customer2Id, role: 'user' });
        customer3Token = signAuthToken({ id: customer3Id, role: 'user' });
        customer4Token = signAuthToken({ id: customer4Id, role: 'user' });

        server = http.createServer(app);
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
        const addr = server.address();
        baseUrl = `http://127.0.0.1:${addr.port}`;
    });

    beforeEach(() => {
        orderStore.clear();
        productStore.clear();
        simulatePreCreateRace = false;
        productStore.set('ring-idem-01', {
            _id: '6b12985ad1c5ea2e31381001',
            id: 'ring-idem-01',
            title: 'Emerald Solitaire Ring',
            priceINR: 55000,
            image: 'https://example.com/ring.jpg',
            availability: 'In Stock',
            isActive: true,
            stockQuantity: 10,
            inventoryConfigured: true,
            availableSizes: [],
            inventoryLogs: []
        });
    });

    after(async () => {
        User.findById = origUserFindById;
        Product.findOne = origProductFindOne;
        Product.findOneAndUpdate = origProductFindOneAndUpdate;
        Product.updateOne = origProductUpdateOne;
        Order.create = origOrderCreate;
        Order.findOne = origOrderFindOne;
        Order.updateOne = origOrderUpdateOne;
        setMailTransportForTest(null);

        if (server) {
            await new Promise((resolve) => server.close(resolve));
        }
    });

    it('1. Replays existing order on duplicate Idempotency-Key header without double-deducting stock', async () => {
        const key = 'idem-retry-001';
        const payload = buildPayload();

        const first = await postOrder(payload, {
            token: customer1Token,
            headers: { 'Idempotency-Key': key }
        });
        assert.equal(first.status, 201);
        assert.equal(first.body.success, true);
        assert.equal(productStore.get('ring-idem-01').stockQuantity, 8);

        const second = await postOrder(payload, {
            token: customer1Token,
            headers: { 'Idempotency-Key': key }
        });
        assert.equal(second.status, 200);
        assert.equal(second.body.success, true);
        assert.equal(second.body.idempotentReplay, true);
        assert.equal(second.body.order._id, first.body.order._id);
        assert.equal(second.body.order.orderNumber, first.body.order.orderNumber);
        assert.equal(orderStore.size, 1);
        assert.equal(productStore.get('ring-idem-01').stockQuantity, 8);
    });

    it('2. Concurrent retries with the same Idempotency-Key create only one order and deduct stock once', async () => {
        const key = 'idem-concurrent-002';
        const payload = buildPayload();

        const results = await Promise.all([
            postOrder(payload, { token: customer1Token, headers: { 'Idempotency-Key': key } }),
            postOrder(payload, { token: customer1Token, headers: { 'Idempotency-Key': key } }),
            postOrder(payload, { token: customer1Token, headers: { 'Idempotency-Key': key } })
        ]);

        const created = results.filter((r) => r.status === 201);
        const replayed = results.filter((r) => r.status === 200);

        assert.equal(created.length, 1);
        assert.equal(replayed.length, 2);
        assert.equal(orderStore.size, 1);
        assert.equal(productStore.get('ring-idem-01').stockQuantity, 8);

        const orderIds = new Set(results.map((r) => r.body.order._id));
        assert.equal(orderIds.size, 1);
    });

    it('3. Scopes idempotency keys per authenticated user and supports body idempotencyKey', async () => {
        const sharedKey = 'shared-client-key-003';

        const user1Res = await postOrder(buildPayload({ idempotencyKey: sharedKey }), {
            token: customer1Token
        });
        const user2Res = await postOrder(buildPayload({ idempotencyKey: sharedKey }), {
            token: customer2Token
        });

        assert.equal(user1Res.status, 201);
        assert.equal(user2Res.status, 201);
        assert.notEqual(user1Res.body.order._id, user2Res.body.order._id);
        assert.equal(orderStore.size, 2);
        assert.equal(productStore.get('ring-idem-01').stockQuantity, 6);
    });

    it('4. Rejects reusing an Idempotency-Key with a different payload (409) and invalid keys (400)', async () => {
        const key = 'idem-mismatch-004';
        const first = await postOrder(buildPayload({ paymentMethod: 'Online' }), {
            token: customer3Token,
            headers: { 'Idempotency-Key': key }
        });
        assert.equal(first.status, 201);

        const mismatch = await postOrder(buildPayload({ paymentMethod: 'COD' }), {
            token: customer3Token,
            headers: { 'Idempotency-Key': key }
        });
        assert.equal(mismatch.status, 409);
        assert.equal(mismatch.body.code, 'IDEMPOTENCY_KEY_MISMATCH');
        assert.equal(orderStore.size, 1);

        const emptyHeader = await postOrder(buildPayload(), {
            token: customer3Token,
            headers: { 'Idempotency-Key': '   ' }
        });
        assert.equal(emptyHeader.status, 400);

        const conflictingKeys = await postOrder(buildPayload({ idempotencyKey: 'key-b' }), {
            token: customer3Token,
            headers: { 'Idempotency-Key': 'key-a' }
        });
        assert.equal(conflictingKeys.status, 400);
    });

    it('5. Recovers cleanly from E11000 race on Order.create by rolling back stock and replaying winner', async () => {
        simulatePreCreateRace = true;
        const key = 'idem-e11000-005';
        const res = await postOrder(buildPayload(), {
            token: customer4Token,
            headers: { 'Idempotency-Key': key }
        });

        assert.equal(res.status, 200);
        assert.equal(res.body.idempotentReplay, true);
        assert.equal(res.body.order.orderNumber, 'LA_RACE_WINNER');
        // Stock deduction was rolled back cleanly (back to 10)
        assert.equal(productStore.get('ring-idem-01').stockQuantity, 10);
    });

    it('6. CORS preflight allows Idempotency-Key header for allowed frontend origin', async () => {
        const res = await fetch(`${baseUrl}/api/orders`, {
            method: 'OPTIONS',
            headers: {
                Origin: 'http://localhost:4200',
                'Access-Control-Request-Method': 'POST',
                'Access-Control-Request-Headers': 'Content-Type, Authorization, Idempotency-Key'
            }
        });

        assert.equal(res.status, 204);
        const allowHeaders = (res.headers.get('access-control-allow-headers') || '').toLowerCase();
        assert.ok(allowHeaders.includes('idempotency-key'));
    });
});
