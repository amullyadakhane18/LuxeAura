const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const mongoose = require('mongoose');

// Configure isolated test Razorpay & JWT credentials before loading app/controllers
const TEST_KEY_ID = 'rzp_test_luxeaura_key_01';
const TEST_KEY_SECRET = 'test_razorpay_key_secret_very_secret_01';
const TEST_WEBHOOK_SECRET = 'test_razorpay_webhook_secret_very_secret_01';

process.env.JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(48).toString('hex');
process.env.RATE_LIMIT_HMAC_KEY = process.env.RATE_LIMIT_HMAC_KEY || crypto.randomBytes(32).toString('hex');
process.env.RAZORPAY_KEY_ID = TEST_KEY_ID;
process.env.RAZORPAY_KEY_SECRET = TEST_KEY_SECRET;
process.env.RAZORPAY_WEBHOOK_SECRET = TEST_WEBHOOK_SECRET;

const app = require('../src/app');
const User = require('../src/models/user');
const Admin = require('../src/models/admin');
const Product = require('../src/models/product');
const Order = require('../src/models/order');
const { signAuthToken } = require('../src/config/jwt');
const { setMailTransportForTest } = require('../src/utils/emailService');
const {
    isPaymentMockMode,
    createMockRazorpayOrder,
    getRazorpayConfig,
    getRazorpayClient,
    setRazorpayClientForTest,
    formatRazorpayGatewayError,
    generateRazorpayPaymentSignature,
    generateRazorpayWebhookSignature
} = require('../src/utils/razorpay');
const { createRazorpayOrderForExistingOrder } = require('../src/controllers/paymentController');

const clone = (v) => JSON.parse(JSON.stringify(v));

const getByPath = (obj, pathStr) => {
    const parts = pathStr.split('.');
    let cur = obj;
    for (const part of parts) {
        if (cur === null || cur === undefined) return undefined;
        cur = cur[part];
    }
    return cur;
};

const setByPath = (obj, pathStr, value) => {
    const parts = pathStr.split('.');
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
        if (key === '$and') {
            if (!Array.isArray(cond) || !cond.every((sub) => matchesCondition(doc, sub))) return false;
            continue;
        }
        if (key === '$or') {
            if (!Array.isArray(cond) || !cond.some((sub) => matchesCondition(doc, sub))) return false;
            continue;
        }
        const val = getByPath(doc, key);
        if (cond && typeof cond === 'object' && !Array.isArray(cond) && !(cond instanceof Date) && !mongoose.isValidObjectId(cond) && !(cond instanceof RegExp)) {
            if (cond.$elemMatch) {
                const arr = Array.isArray(val) ? val : [];
                if (!arr.some((item) => matchesCondition(item, cond.$elemMatch))) return false;
                continue;
            }
            if (cond.$type === 'number' && typeof val !== 'number') return false;
            if (cond.$gte !== undefined && (typeof val !== 'number' || val < cond.$gte)) return false;
            if (cond.$lte !== undefined && (typeof val !== 'number' || val > cond.$lte)) return false;
            if (cond.$in !== undefined && !cond.$in.includes(val)) return false;
            if (cond.$ne !== undefined) {
                if (Array.isArray(val)) {
                    if (val.includes(cond.$ne)) return false;
                } else if (val === cond.$ne) {
                    return false;
                }
            }
        } else if (cond instanceof RegExp) {
            if (!cond.test(String(val ?? ''))) return false;
        } else if (key === '_id' || key === 'user') {
            const actual = val && typeof val === 'object' && val._id ? String(val._id) : String(val);
            if (actual !== String(cond)) return false;
        } else if (val !== cond) {
            return false;
        }
    }
    return true;
};

const applyUpdate = (doc, update, filter = {}) => {
    const elemFilters = {};
    for (const [fk, fv] of Object.entries(filter)) {
        if (fv && typeof fv === 'object' && fv.$elemMatch && Array.isArray(getByPath(doc, fk))) {
            const arr = getByPath(doc, fk);
            elemFilters[fk] = arr.findIndex((item) => matchesCondition(item, fv.$elemMatch));
        }
    }

    if (update.$inc) {
        for (const [pathStr, delta] of Object.entries(update.$inc)) {
            const cur = Number(getByPath(doc, pathStr)) || 0;
            setByPath(doc, pathStr, cur + delta);
        }
    }
    if (update.$set) {
        for (const [pathStr, val] of Object.entries(update.$set)) {
            const dollarIdx = pathStr.indexOf('.$.');
            if (dollarIdx !== -1) {
                const arrPath = pathStr.slice(0, dollarIdx);
                const subPath = pathStr.slice(dollarIdx + 3);
                const idx = elemFilters[arrPath];
                const arr = getByPath(doc, arrPath);
                if (Array.isArray(arr) && idx >= 0 && arr[idx]) {
                    setByPath(arr[idx], subPath, clone(val));
                }
            } else {
                setByPath(doc, pathStr, clone(val));
            }
        }
    }
    if (update.$push) {
        for (const [pathStr, val] of Object.entries(update.$push)) {
            let arr = getByPath(doc, pathStr);
            if (!Array.isArray(arr)) {
                arr = [];
                setByPath(doc, pathStr, arr);
            }
            if (val && typeof val === 'object' && Array.isArray(val.$each)) {
                for (const item of val.$each) {
                    const entry = clone(item);
                    if (!entry._id && pathStr === 'inventoryLogs') {
                        entry._id = new mongoose.Types.ObjectId().toString();
                    }
                    arr.push(entry);
                }
            } else {
                const entry = clone(val);
                if (!entry._id && pathStr === 'inventoryLogs') {
                    entry._id = new mongoose.Types.ObjectId().toString();
                }
                arr.push(entry);
            }
        }
    }
    doc.updatedAt = new Date().toISOString();
};

const userStore = new Map();
const productStore = new Map();
const orderStore = new Map();

const origUserFindById = User.findById;
const origUserFind = User.find;
const origAdminFindById = Admin.findById;
const origProductFindOne = Product.findOne;
const origProductFindOneAndUpdate = Product.findOneAndUpdate;
const origProductUpdateOne = Product.updateOne;
const origOrderCreate = Order.create;
const origOrderFind = Order.find;
const origOrderCountDocuments = Order.countDocuments;
const origOrderFindById = Order.findById;
const origOrderFindOne = Order.findOne;
const origOrderFindOneAndUpdate = Order.findOneAndUpdate;
const origOrderUpdateOne = Order.updateOne;

const customer1Id = '6b12985ad1c5ea2e31398001';
const customer2Id = '6b12985ad1c5ea2e31398002';
const customer3Id = '6b12985ad1c5ea2e31398003';
const adminId = '6b12985ad1c5ea2e31398099';

let server;
let baseUrl;
let customer1Token;
let customer2Token;
let customer3Token;
let adminToken;
let razorpayCreateCounter = 0;
let razorpayCreateCalls = [];
let shouldFailRazorpayCreate = false;
let customRazorpayCreateError = null;
const testRazorpayClient = {
    orders: {
        create: async (params) => {
            razorpayCreateCalls.push(params);
            if (customRazorpayCreateError) {
                throw customRazorpayCreateError;
            }
            if (shouldFailRazorpayCreate) {
                throw new Error('Simulated Razorpay API failure');
            }
            razorpayCreateCounter += 1;
            return {
                id: `order_rzp_test_${razorpayCreateCounter}`,
                entity: 'order',
                amount: params.amount,
                currency: params.currency || 'INR',
                receipt: params.receipt,
                status: 'created'
            };
        }
    }
};

const makeOrderQuery = (resultOrList, isArray = false) => {
    let current = clone(resultOrList);
    const applyPop = (val) => {
        if (isArray) {
            return val.map((d) => {
                const c = clone(d);
                const u = userStore.get(String(c.user));
                if (u) c.user = { _id: u._id, name: u.name, email: u.email, mobile: u.mobile };
                return c;
            });
        }
        if (!val) return null;
        const c = clone(val);
        const u = userStore.get(String(c.user));
        if (u) c.user = { _id: u._id, name: u.name, email: u.email, mobile: u.mobile };
        return c;
    };

    const chain = {
        populate: () => {
            current = applyPop(current);
            return chain;
        },
        select: () => chain,
        sort: (sortSpec) => {
            if (Array.isArray(current) && sortSpec?.createdAt === -1) {
                current.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
            }
            return chain;
        },
        skip: (n) => {
            if (Array.isArray(current)) current = current.slice(n);
            return chain;
        },
        limit: (n) => {
            if (Array.isArray(current)) current = current.slice(0, n);
            return chain;
        },
        then: (resolve, reject) => Promise.resolve(current).then(resolve, reject)
    };
    return chain;
};

const apiJson = async (method, urlPath, { body, token, headers: extraHeaders = {} } = {}) => {
    const headers = { 'Content-Type': 'application/json', ...extraHeaders };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${baseUrl}${urlPath}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined
    });
    const rawText = await res.text();
    let parsed = null;
    try {
        parsed = rawText ? JSON.parse(rawText) : null;
    } catch {
        parsed = rawText;
    }
    return { status: res.status, body: parsed, rawText };
};

const postWebhookRaw = async (rawBodyString, signature) => {
    const headers = { 'Content-Type': 'application/json' };
    if (signature !== undefined) {
        headers['X-Razorpay-Signature'] = signature;
    }
    const res = await fetch(`${baseUrl}/api/payments/razorpay/webhook`, {
        method: 'POST',
        headers,
        body: rawBodyString
    });
    const rawText = await res.text();
    let parsed = null;
    try {
        parsed = rawText ? JSON.parse(rawText) : null;
    } catch {
        parsed = rawText;
    }
    return { status: res.status, body: parsed, rawText };
};

const buildShippingAddress = () => ({
    recipientName: 'Kavya Singhania',
    mobile: '9876543210',
    address: '15 Palace Road',
    city: 'Jaipur',
    state: 'Rajasthan',
    pincode: '302001',
    country: 'India'
});

describe('Razorpay End-to-End Payment Integration & Security Controls', () => {
    before(async () => {
        userStore.set(customer1Id, {
            _id: customer1Id,
            name: 'Kavya Singhania',
            email: 'kavya@luxeaura.test',
            mobile: '9876543210',
            role: 'user',
            isActive: true
        });
        userStore.set(customer2Id, {
            _id: customer2Id,
            name: 'Dev Mehta',
            email: 'dev@luxeaura.test',
            mobile: '9123456780',
            role: 'user',
            isActive: true
        });
        userStore.set(customer3Id, {
            _id: customer3Id,
            name: 'Meera Kapoor',
            email: 'meera@luxeaura.test',
            mobile: '9811122233',
            role: 'user',
            isActive: true
        });

        User.findById = (id) => ({
            select: async () => {
                const u = userStore.get(String(id));
                return u ? clone(u) : null;
            }
        });
        User.find = (filter) => ({
            select: async () => Array.from(userStore.values()).filter((u) => matchesCondition(u, filter))
        });
        Admin.findById = (id) => ({
            select: async () => (String(id) === adminId
                ? { _id: adminId, name: 'Admin', email: 'admin@luxeaura.test', role: 'admin', isActive: true }
                : null)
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
            const doc = Array.from(productStore.values()).find((p) => matchesCondition(p, filter));
            if (!doc) return null;
            applyUpdate(doc, update, filter);
            return clone(doc);
        };
        Product.updateOne = async (filter, update) => {
            const doc = Array.from(productStore.values()).find((p) => matchesCondition(p, filter));
            if (!doc) return { matchedCount: 0, modifiedCount: 0 };
            applyUpdate(doc, update, filter);
            return { matchedCount: 1, modifiedCount: 1 };
        };

        Order.create = async (payload) => {
            const id = new mongoose.Types.ObjectId().toString();
            const now = new Date().toISOString();
            const doc = {
                _id: id,
                discount: 0,
                shippingCharge: 0,
                tracking: { courierName: '', trackingNumber: '', trackingUrl: '', history: [] },
                codCollection: { collected: false, collectedAmount: 0 },
                refundStatus: 'Not Required',
                refunds: [],
                statusHistory: [],
                auditLogs: [],
                notificationLog: [],
                payment: { gateway: null, razorpayOrderId: '', razorpayPaymentId: '', txnid: '', attempts: [] },
                createdAt: now,
                updatedAt: now,
                ...clone(payload)
            };
            orderStore.set(id, doc);
            return clone(doc);
        };
        Order.find = (filter = {}) => {
            const list = Array.from(orderStore.values()).filter((o) => matchesCondition(o, filter));
            return makeOrderQuery(list, true);
        };
        Order.countDocuments = async (filter = {}) =>
            Array.from(orderStore.values()).filter((o) => matchesCondition(o, filter)).length;
        Order.findById = (id) => makeOrderQuery(orderStore.get(String(id)) || null, false);
        Order.findOne = (filter) =>
            makeOrderQuery(Array.from(orderStore.values()).find((o) => matchesCondition(o, filter)) || null, false);
        Order.findOneAndUpdate = (filter, update) => {
            const doc = Array.from(orderStore.values()).find((o) => matchesCondition(o, filter));
            if (!doc) return makeOrderQuery(null, false);
            applyUpdate(doc, update, filter);
            return makeOrderQuery(doc, false);
        };
        Order.updateOne = async (filter, update) => {
            const doc = Array.from(orderStore.values()).find((o) => matchesCondition(o, filter));
            if (!doc) return { matchedCount: 0, modifiedCount: 0 };
            applyUpdate(doc, update, filter);
            return { matchedCount: 1, modifiedCount: 1 };
        };

        setMailTransportForTest({ sendMail: async () => ({ messageId: 'mock-rzp-msg' }) });
        setRazorpayClientForTest(testRazorpayClient);

        customer1Token = signAuthToken({ id: customer1Id, role: 'user' });
        customer2Token = signAuthToken({ id: customer2Id, role: 'user' });
        customer3Token = signAuthToken({ id: customer3Id, role: 'user' });
        adminToken = signAuthToken({ id: adminId, role: 'admin' });

        server = http.createServer(app);
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
        baseUrl = `http://127.0.0.1:${server.address().port}`;
    });

    after(async () => {
        setMailTransportForTest(null);
        setRazorpayClientForTest(null);
        User.findById = origUserFindById;
        User.find = origUserFind;
        Admin.findById = origAdminFindById;
        Product.findOne = origProductFindOne;
        Product.findOneAndUpdate = origProductFindOneAndUpdate;
        Product.updateOne = origProductUpdateOne;
        Order.create = origOrderCreate;
        Order.find = origOrderFind;
        Order.countDocuments = origOrderCountDocuments;
        Order.findById = origOrderFindById;
        Order.findOne = origOrderFindOne;
        Order.findOneAndUpdate = origOrderFindOneAndUpdate;
        Order.updateOne = origOrderUpdateOne;
        if (server) await new Promise((resolve) => server.close(resolve));
    });

    beforeEach(() => {
        productStore.clear();
        orderStore.clear();
        razorpayCreateCounter = 0;
        razorpayCreateCalls = [];
        shouldFailRazorpayCreate = false;
        customRazorpayCreateError = null;

        productStore.set('solitaire-ring', {
            _id: new mongoose.Types.ObjectId().toString(),
            id: 'solitaire-ring',
            title: 'Aurelia Solitaire Ring',
            priceINR: 1499.5,
            image: 'https://example.com/ring.jpg',
            availability: 'In Stock',
            availableSizes: [],
            stockQuantity: 3,
            inventoryConfigured: true,
            inventoryLogs: [],
            isActive: true
        });

        productStore.set('polki-choker', {
            _id: new mongoose.Types.ObjectId().toString(),
            id: 'polki-choker',
            title: 'Maharani Polki Choker',
            priceINR: 50000,
            image: 'https://example.com/choker.jpg',
            availability: 'In Stock',
            availableSizes: [],
            stockQuantity: 1,
            inventoryConfigured: true,
            inventoryLogs: [],
            isActive: true
        });

        productStore.set('oos-bangle', {
            _id: new mongoose.Types.ObjectId().toString(),
            id: 'oos-bangle',
            title: 'Sold Out Kada',
            priceINR: 25000,
            image: 'https://example.com/kada.jpg',
            availability: 'In Stock',
            availableSizes: [],
            stockQuantity: 0,
            inventoryConfigured: true,
            inventoryLogs: [],
            isActive: true
        });

        productStore.set('inactive-earring', {
            _id: new mongoose.Types.ObjectId().toString(),
            id: 'inactive-earring',
            title: 'Archived Jhumka',
            priceINR: 15000,
            image: 'https://example.com/jhumka.jpg',
            availability: 'In Stock',
            availableSizes: [],
            stockQuantity: 5,
            inventoryConfigured: true,
            inventoryLogs: [],
            isActive: false
        });
    });

    it('1. create-order recomputes exact INR amount in paise server-side, ignores tampered client prices/totals, and never leaks secrets', async () => {
        const res = await apiJson('POST', '/api/payments/razorpay/create-order', {
            token: customer1Token,
            headers: { 'Idempotency-Key': 'idem-tamper-01' },
            body: {
                items: [{ productId: 'solitaire-ring', quantity: 2, unitPrice: 1, price: 1 }],
                shippingAddress: buildShippingAddress(),
                totalAmount: 1,
                amount: 100,
                discount: 2998,
                shippingCharge: 0,
                tax: 0
            }
        });

        assert.equal(res.status, 200);
        assert.equal(res.body.success, true);
        assert.equal(res.body.keyId, TEST_KEY_ID);
        assert.equal(res.body.razorpayOrderId, 'order_rzp_test_1');
        // 1499.5 * 2 = 2999 INR -> 299900 paise
        assert.equal(res.body.amount, 299900);
        assert.equal(res.body.currency, 'INR');
        assert.ok(res.body.orderId);

        assert.equal(razorpayCreateCalls.length, 1);
        assert.equal(razorpayCreateCalls[0].amount, 299900);
        assert.equal(res.rawText.includes(TEST_KEY_SECRET), false);
        assert.equal(res.rawText.includes(TEST_WEBHOOK_SECRET), false);

        const storedOrder = orderStore.get(res.body.orderId);
        assert.equal(storedOrder.totalAmount, 2999);
        assert.equal(storedOrder.paymentStatus, 'Pending');
        assert.equal(storedOrder.orderStatus, 'Pending');
        assert.equal(storedOrder.payment.gateway, 'Razorpay');
        assert.equal(storedOrder.payment.razorpayOrderId, 'order_rzp_test_1');
        assert.equal(productStore.get('solitaire-ring').stockQuantity, 1);
    });

    it('2. create-order validates active status & stock, blocks out-of-stock, and rolls back stock if Razorpay SDK fails', async () => {
        const oosRes = await apiJson('POST', '/api/payments/razorpay/create-order', {
            token: customer1Token,
            body: {
                items: [
                    { productId: 'solitaire-ring', quantity: 1 },
                    { productId: 'oos-bangle', quantity: 1 },
                    { productId: 'inactive-earring', quantity: 1 }
                ],
                shippingAddress: buildShippingAddress()
            }
        });

        assert.equal(oosRes.status, 400);
        assert.equal(oosRes.body.code, 'OUT_OF_STOCK');
        assert.equal(oosRes.body.outOfStockItems.length, 2);
        assert.equal(productStore.get('solitaire-ring').stockQuantity, 3);
        assert.equal(orderStore.size, 0);

        // Simulate Razorpay gateway failure after stock reservation -> rolls back stock & creates no order
        shouldFailRazorpayCreate = true;
        const failSdkRes = await apiJson('POST', '/api/payments/razorpay/create-order', {
            token: customer1Token,
            body: {
                items: [{ productId: 'solitaire-ring', quantity: 2 }],
                shippingAddress: buildShippingAddress()
            }
        });
        assert.equal(failSdkRes.status, 502);
        assert.equal(productStore.get('solitaire-ring').stockQuantity, 3);
        assert.equal(orderStore.size, 0);
        assert.equal(failSdkRes.rawText.includes(TEST_KEY_SECRET), false);
    });

    it('3. create-order supports idempotency for double-clicks & concurrent retries without duplicate orders or stock deduction', async () => {
        const payload = {
            items: [{ productId: 'polki-choker', quantity: 1 }],
            shippingAddress: buildShippingAddress()
        };

        const [r1, r2] = await Promise.all([
            apiJson('POST', '/api/payments/razorpay/create-order', {
                token: customer1Token,
                headers: { 'Idempotency-Key': 'idem-double-click' },
                body: payload
            }),
            apiJson('POST', '/api/payments/razorpay/create-order', {
                token: customer1Token,
                headers: { 'Idempotency-Key': 'idem-double-click' },
                body: payload
            })
        ]);

        assert.equal(r1.status, 200);
        assert.equal(r2.status, 200);
        assert.equal(r1.body.orderId, r2.body.orderId);
        assert.equal(r1.body.razorpayOrderId, r2.body.razorpayOrderId);
        assert.equal(orderStore.size, 1);
        assert.equal(razorpayCreateCalls.length, 1);
        assert.equal(productStore.get('polki-choker').stockQuantity, 0);
    });

    it('4. verify endpoint validates HMAC-SHA256 signature with timingSafeEqual, rejects forged/missing signatures with 400, and confirms order idempotently', async () => {
        const createRes = await apiJson('POST', '/api/payments/razorpay/create-order', {
            token: customer1Token,
            body: {
                items: [{ productId: 'polki-choker', quantity: 1 }],
                shippingAddress: buildShippingAddress()
            }
        });
        assert.equal(createRes.status, 200);
        const { orderId, razorpayOrderId } = createRes.body;

        // Before payment: hidden from Customer My Orders and default Admin Confirmed list
        const preMyOrders = await apiJson('GET', '/api/orders/my-orders', { token: customer1Token });
        assert.equal(preMyOrders.body.total, 0);
        const preAdminDefault = await apiJson('GET', '/api/orders/admin/all', { token: adminToken });
        assert.equal(preAdminDefault.body.total, 0);

        // Missing signature -> 400
        const missingSigRes = await apiJson('POST', '/api/payments/razorpay/verify', {
            token: customer1Token,
            body: {
                orderId,
                razorpay_order_id: razorpayOrderId,
                razorpay_payment_id: 'pay_test_001'
            }
        });
        assert.equal(missingSigRes.status, 400);

        // Forged / tampered signature -> 400, order stays Pending/Unpaid, leaks no secrets
        const forgedRes = await apiJson('POST', '/api/payments/razorpay/verify', {
            token: customer1Token,
            body: {
                orderId,
                razorpay_order_id: razorpayOrderId,
                razorpay_payment_id: 'pay_test_001',
                razorpay_signature: 'f'.repeat(64)
            }
        });
        assert.equal(forgedRes.status, 400);
        assert.equal(forgedRes.body.code, 'INVALID_SIGNATURE');
        assert.equal(forgedRes.rawText.includes(TEST_KEY_SECRET), false);
        assert.equal(orderStore.get(orderId).paymentStatus, 'Pending');
        assert.equal(orderStore.get(orderId).orderStatus, 'Pending');

        // Another customer cannot verify someone else's order -> 403
        const validSig = generateRazorpayPaymentSignature({
            razorpayOrderId,
            razorpayPaymentId: 'pay_test_001',
            keySecret: TEST_KEY_SECRET
        });
        const wrongUserRes = await apiJson('POST', '/api/payments/razorpay/verify', {
            token: customer2Token,
            body: {
                orderId,
                razorpay_order_id: razorpayOrderId,
                razorpay_payment_id: 'pay_test_001',
                razorpay_signature: validSig
            }
        });
        assert.equal(wrongUserRes.status, 403);

        // Valid signature by owner -> 200, Paid + Confirmed
        const verifyRes = await apiJson('POST', '/api/payments/razorpay/verify', {
            token: customer1Token,
            body: {
                orderId,
                razorpay_order_id: razorpayOrderId,
                razorpay_payment_id: 'pay_test_001',
                razorpay_signature: validSig
            }
        });
        assert.equal(verifyRes.status, 200);
        assert.equal(verifyRes.body.success, true);
        assert.equal(verifyRes.body.order.paymentStatus, 'Paid');
        assert.equal(verifyRes.body.order.orderStatus, 'Confirmed');
        assert.equal(verifyRes.body.order.payment.razorpayPaymentId, 'pay_test_001');

        // Now visible in Customer My Orders & default Admin Confirmed list
        const postMyOrders = await apiJson('GET', '/api/orders/my-orders', { token: customer1Token });
        assert.equal(postMyOrders.body.total, 1);
        assert.equal(postMyOrders.body.orders[0]._id, orderId);

        const postAdminDefault = await apiJson('GET', '/api/orders/admin/all', { token: adminToken });
        assert.equal(postAdminDefault.body.total, 1);
        assert.equal(postAdminDefault.body.orders[0]._id, orderId);

        // Idempotent duplicate verify -> 200 without double-deducting stock
        const dupVerify = await apiJson('POST', '/api/payments/razorpay/verify', {
            token: customer1Token,
            body: {
                orderId,
                razorpay_order_id: razorpayOrderId,
                razorpay_payment_id: 'pay_test_001',
                razorpay_signature: validSig
            }
        });
        assert.equal(dupVerify.status, 200);
        assert.equal(dupVerify.body.idempotent, true);
        assert.equal(productStore.get('polki-choker').stockQuantity, 0);
    });

    it('5. webhook rejects invalid/tampered X-Razorpay-Signature with 400 and processes payment.captured & order.paid idempotently', async () => {
        const createRes = await apiJson('POST', '/api/payments/razorpay/create-order', {
            token: customer1Token,
            body: {
                items: [{ productId: 'solitaire-ring', quantity: 1 }],
                shippingAddress: buildShippingAddress()
            }
        });
        const { orderId, razorpayOrderId, amount } = createRes.body;

        const capturedBody = JSON.stringify({
            event: 'payment.captured',
            payload: {
                payment: {
                    entity: {
                        id: 'pay_wh_001',
                        order_id: razorpayOrderId,
                        amount,
                        currency: 'INR',
                        status: 'captured',
                        method: 'upi',
                        acquirer_data: { upi_transaction_id: 'UPI987654' }
                    }
                }
            }
        });

        // Missing or forged signature -> 400
        const noSig = await postWebhookRaw(capturedBody, undefined);
        assert.equal(noSig.status, 400);

        const badSig = await postWebhookRaw(capturedBody, '0'.repeat(64));
        assert.equal(badSig.status, 400);
        assert.equal(badSig.rawText.includes(TEST_WEBHOOK_SECRET), false);
        assert.equal(orderStore.get(orderId).paymentStatus, 'Pending');

        // Tampered raw body with original signature -> 400
        const validSig = generateRazorpayWebhookSignature({
            rawBody: capturedBody,
            webhookSecret: TEST_WEBHOOK_SECRET
        });
        const tampered = await postWebhookRaw(capturedBody.replace('pay_wh_001', 'pay_tampered'), validSig);
        assert.equal(tampered.status, 400);

        // Valid signature -> Paid & Confirmed
        const okRes = await postWebhookRaw(capturedBody, validSig);
        assert.equal(okRes.status, 200);
        assert.equal(orderStore.get(orderId).paymentStatus, 'Paid');
        assert.equal(orderStore.get(orderId).orderStatus, 'Confirmed');
        assert.equal(orderStore.get(orderId).payment.razorpayPaymentId, 'pay_wh_001');
        assert.equal(orderStore.get(orderId).payment.mode, 'upi');

        // Duplicate order.paid webhook -> 200 idempotent, no duplicate stock deduction
        const orderPaidBody = JSON.stringify({
            event: 'order.paid',
            payload: {
                order: { entity: { id: razorpayOrderId, amount_paid: amount, status: 'paid' } },
                payment: { entity: { id: 'pay_wh_001', order_id: razorpayOrderId, amount, method: 'upi' } }
            }
        });
        const orderPaidSig = generateRazorpayWebhookSignature({
            rawBody: orderPaidBody,
            webhookSecret: TEST_WEBHOOK_SECRET
        });
        const dupOk = await postWebhookRaw(orderPaidBody, orderPaidSig);
        assert.equal(dupOk.status, 200);
        assert.equal(dupOk.body.idempotent, true);
        assert.equal(productStore.get('solitaire-ring').stockQuantity, 2);
    });

    it('6. webhook payment.failed keeps order out of Confirmed & My Orders, restores stock once, and refund.processed updates refund status', async () => {
        const createRes = await apiJson('POST', '/api/payments/razorpay/create-order', {
            token: customer1Token,
            body: {
                items: [{ productId: 'polki-choker', quantity: 1 }],
                shippingAddress: buildShippingAddress()
            }
        });
        const { orderId, razorpayOrderId, amount } = createRes.body;
        assert.equal(productStore.get('polki-choker').stockQuantity, 0);

        const failedBody = JSON.stringify({
            event: 'payment.failed',
            payload: {
                payment: {
                    entity: {
                        id: 'pay_fail_001',
                        order_id: razorpayOrderId,
                        amount,
                        status: 'failed',
                        error_code: 'BAD_REQUEST_ERROR',
                        error_reason: 'payment_declined',
                        error_description: 'Card declined by issuer'
                    }
                }
            }
        });
        const failedSig = generateRazorpayWebhookSignature({
            rawBody: failedBody,
            webhookSecret: TEST_WEBHOOK_SECRET
        });

        const failRes1 = await postWebhookRaw(failedBody, failedSig);
        assert.equal(failRes1.status, 200);
        assert.equal(orderStore.get(orderId).paymentStatus, 'Failed');
        assert.equal(orderStore.get(orderId).orderStatus, 'Pending');
        assert.equal(orderStore.get(orderId).inventoryRestored, true);
        assert.equal(productStore.get('polki-choker').stockQuantity, 1);

        // Duplicate payment.failed webhook must NOT double-restore stock (still 1, not 2!)
        const failRes2 = await postWebhookRaw(failedBody, failedSig);
        assert.equal(failRes2.status, 200);
        assert.equal(productStore.get('polki-choker').stockQuantity, 1);

        // Failed order stays hidden from Customer My Orders and default Admin Confirmed orders
        const myOrders = await apiJson('GET', '/api/orders/my-orders', { token: customer1Token });
        assert.equal(myOrders.body.total, 0);
        const adminDefault = await apiJson('GET', '/api/orders/admin/all', { token: adminToken });
        assert.equal(adminDefault.body.total, 0);

        // Retry create-order -> re-reserves stock, creates new razorpayOrderId, verify -> Paid & Confirmed
        const retryRes = await apiJson('POST', '/api/payments/razorpay/create-order', {
            token: customer1Token,
            body: { orderId }
        });
        assert.equal(retryRes.status, 200);
        assert.notEqual(retryRes.body.razorpayOrderId, razorpayOrderId);
        assert.equal(productStore.get('polki-choker').stockQuantity, 0);

        const retrySig = generateRazorpayPaymentSignature({
            razorpayOrderId: retryRes.body.razorpayOrderId,
            razorpayPaymentId: 'pay_retry_ok_01',
            keySecret: TEST_KEY_SECRET
        });
        const verifyRetry = await apiJson('POST', '/api/payments/razorpay/verify', {
            token: customer1Token,
            body: {
                orderId,
                razorpay_order_id: retryRes.body.razorpayOrderId,
                razorpay_payment_id: 'pay_retry_ok_01',
                razorpay_signature: retrySig
            }
        });
        assert.equal(verifyRetry.status, 200);
        assert.equal(verifyRetry.body.order.paymentStatus, 'Paid');
        assert.equal(verifyRetry.body.order.orderStatus, 'Confirmed');

        // Now webhook refund.processed arrives -> records refund & updates paymentStatus to 'Refunded'
        const refundBody = JSON.stringify({
            event: 'refund.processed',
            payload: {
                refund: {
                    entity: {
                        id: 'rfnd_test_001',
                        payment_id: 'pay_retry_ok_01',
                        amount,
                        currency: 'INR',
                        status: 'processed',
                        notes: { reason: 'Customer requested full refund' }
                    }
                },
                payment: {
                    entity: {
                        id: 'pay_retry_ok_01',
                        order_id: retryRes.body.razorpayOrderId
                    }
                }
            }
        });
        const refundSig = generateRazorpayWebhookSignature({
            rawBody: refundBody,
            webhookSecret: TEST_WEBHOOK_SECRET
        });
        const refundRes = await postWebhookRaw(refundBody, refundSig);
        assert.equal(refundRes.status, 200);

        const refundedOrder = orderStore.get(orderId);
        assert.equal(refundedOrder.refundStatus, 'Refunded');
        assert.equal(refundedOrder.paymentStatus, 'Refunded');
        assert.equal(refundedOrder.refunds.length, 1);
        assert.equal(refundedOrder.refunds[0].transactionRef, 'rfnd_test_001');

        // Duplicate refund.processed webhook -> idempotent, no duplicate refund record
        const dupRefundRes = await postWebhookRaw(refundBody, refundSig);
        assert.equal(dupRefundRes.status, 200);
        assert.equal(dupRefundRes.body.idempotent, true);
        assert.equal(orderStore.get(orderId).refunds.length, 1);
    });

    it('7. logs structured Razorpay API error details (statusCode, code, description, reason, source, step, metadata) and Mongoose validation errors on failure', async () => {
        // Direct helper check for Razorpay SDK error objects without .message
        const formatted = formatRazorpayGatewayError({
            statusCode: 400,
            error: {
                code: 'BAD_REQUEST_ERROR',
                description: 'Access Denied',
                reason: 'NA',
                source: 'NA',
                step: 'NA',
                metadata: {
                    payment_id: 'pay_test_123',
                    key_secret: 'should_not_leak'
                }
            }
        });
        assert.equal(formatted.statusCode, 400);
        assert.equal(formatted.code, 'BAD_REQUEST_ERROR');
        assert.equal(formatted.description, 'Access Denied');
        assert.equal(formatted.reason, 'NA');
        assert.equal(formatted.source, 'NA');
        assert.equal(formatted.step, 'NA');
        assert.deepEqual(formatted.metadata, {
            payment_id: 'pay_test_123',
            key_secret: '[REDACTED]'
        });
        assert.equal(formatted.message, 'Access Denied');

        // 1) Gateway API error without .message (e.g. 400 Access Denied) logs full non-secret details and rolls back stock
        const loggedErrors = [];
        const origConsoleError = console.error;
        console.error = (...args) => loggedErrors.push(args);

        try {
            customRazorpayCreateError = {
                statusCode: 400,
                error: {
                    code: 'BAD_REQUEST_ERROR',
                    description: 'Access Denied',
                    metadata: { request_id: 'req_400_test' },
                    reason: 'NA',
                    source: 'NA',
                    step: 'NA'
                }
            };

            const gatewayFailRes = await apiJson('POST', '/api/payments/razorpay/create-order', {
                token: customer1Token,
                body: {
                    items: [{ productId: 'solitaire-ring', quantity: 2 }],
                    shippingAddress: buildShippingAddress()
                }
            });

            assert.equal(gatewayFailRes.status, 502);
            assert.equal(gatewayFailRes.body.message, 'Unable to create Razorpay payment order. Please try again.');
            assert.equal(productStore.get('solitaire-ring').stockQuantity, 3);
            assert.equal(orderStore.size, 0);

            const gatewayLog = loggedErrors.find((entry) => entry[0] === 'Razorpay orders.create Error:');
            assert.ok(gatewayLog);
            assert.equal(gatewayLog[1].message, 'Access Denied');
            assert.equal(gatewayLog[1].name, null);
            assert.equal(gatewayLog[1].statusCode, 400);
            assert.equal(gatewayLog[1].code, 'BAD_REQUEST_ERROR');
            assert.equal(gatewayLog[1].description, 'Access Denied');
            assert.equal(gatewayLog[1].reason, 'NA');
            assert.equal(gatewayLog[1].source, 'NA');
            assert.equal(gatewayLog[1].step, 'NA');
            assert.deepEqual(gatewayLog[1].metadata, { request_id: 'req_400_test' });
            assert.deepEqual(gatewayLog[1].error, {
                code: 'BAD_REQUEST_ERROR',
                description: 'Access Denied',
                metadata: { request_id: 'req_400_test' },
                reason: 'NA',
                source: 'NA',
                step: 'NA'
            });
            assert.deepEqual(gatewayLog[1].formatRazorpayGatewayError, {
                message: 'Access Denied',
                statusCode: 400,
                code: 'BAD_REQUEST_ERROR',
                description: 'Access Denied',
                reason: 'NA',
                source: 'NA',
                step: 'NA',
                metadata: { request_id: 'req_400_test' }
            });
            assert.equal(gatewayFailRes.rawText.includes(TEST_KEY_SECRET), false);

            // 1a) Standard Error instance with name, code, statusCode, nested error, and secret values redacts secrets cleanly
            loggedErrors.length = 0;
            const sdkErrorWithSecrets = new Error(`Auth failed for key ${TEST_KEY_SECRET}`);
            sdkErrorWithSecrets.name = 'RazorpayGatewayError';
            sdkErrorWithSecrets.code = 'ERR_RAZORPAY_AUTH';
            sdkErrorWithSecrets.statusCode = 401;
            sdkErrorWithSecrets.error = {
                code: 'BAD_REQUEST_ERROR',
                description: 'Authentication failed',
                key_secret: TEST_KEY_SECRET,
                metadata: {
                    request_id: 'req_401_secret',
                    authorization: `Basic ${TEST_KEY_SECRET}`
                }
            };
            customRazorpayCreateError = sdkErrorWithSecrets;

            const secretFailRes = await apiJson('POST', '/api/payments/razorpay/create-order', {
                token: customer1Token,
                body: {
                    items: [{ productId: 'solitaire-ring', quantity: 1 }],
                    shippingAddress: buildShippingAddress()
                }
            });
            assert.equal(secretFailRes.status, 502);
            const secretErrorLog = loggedErrors.find((entry) => entry[0] === 'Razorpay orders.create Error:');
            assert.ok(secretErrorLog);
            assert.equal(secretErrorLog[1].name, 'RazorpayGatewayError');
            assert.equal(secretErrorLog[1].statusCode, 401);
            assert.equal(secretErrorLog[1].code, 'BAD_REQUEST_ERROR');
            assert.equal(secretErrorLog[1].rawCode, 'ERR_RAZORPAY_AUTH');
            assert.equal(secretErrorLog[1].message, 'Auth failed for key [REDACTED]');
            assert.deepEqual(secretErrorLog[1].error, {
                code: 'BAD_REQUEST_ERROR',
                description: 'Authentication failed',
                key_secret: '[REDACTED]',
                metadata: {
                    request_id: 'req_401_secret',
                    authorization: '[REDACTED]'
                }
            });
            assert.equal(secretErrorLog[1].formatRazorpayGatewayError.name, 'RazorpayGatewayError');
            assert.equal(JSON.stringify(secretErrorLog).includes(TEST_KEY_SECRET), false);
            assert.equal(JSON.stringify(secretErrorLog).includes(TEST_WEBHOOK_SECRET), false);

            // 1b) Gateway API error on existing-order retry path also logs full non-secret details
            customRazorpayCreateError = null;
            loggedErrors.length = 0;

            const existingOrder = await Order.create({
                user: customer1Id,
                orderNumber: 'LA_EXISTING_ERR_01',
                items: [
                    {
                        product: productStore.get('solitaire-ring')._id,
                        productId: 'solitaire-ring',
                        productName: 'Aurelia Solitaire Ring',
                        productImage: 'https://example.com/ring.jpg',
                        selectedSize: '',
                        quantity: 1,
                        unitPrice: 1499.5,
                        subtotal: 1499.5
                    }
                ],
                shippingAddress: buildShippingAddress(),
                subtotal: 1499.5,
                totalAmount: 1499.5,
                paymentMethod: 'Online',
                paymentStatus: 'Failed',
                orderStatus: 'Pending',
                inventoryDeducted: false,
                inventoryRestored: false
            });

            customRazorpayCreateError = {
                statusCode: 400,
                error: {
                    code: 'BAD_REQUEST_ERROR',
                    description: 'Access Denied',
                    reason: 'merchant_disabled',
                    source: 'gateway',
                    step: 'order_creation',
                    metadata: { order_ref: 'LA_EXISTING_ERR_01' }
                }
            };

            const existingOrderFailRes = await apiJson('POST', '/api/payments/razorpay/create-order', {
                token: customer1Token,
                body: { orderId: String(existingOrder._id) }
            });
            assert.equal(existingOrderFailRes.status, 502);
            assert.equal(existingOrderFailRes.body.message, 'Unable to create Razorpay payment order. Please try again.');
            assert.equal(productStore.get('solitaire-ring').stockQuantity, 3);

            const retryGatewayLog = loggedErrors.find((entry) => entry[0] === 'Razorpay orders.create Error:');
            assert.ok(retryGatewayLog);
            assert.equal(retryGatewayLog[1].orderId, String(existingOrder._id));
            assert.equal(retryGatewayLog[1].message, 'Access Denied');
            assert.equal(retryGatewayLog[1].name, null);
            assert.equal(retryGatewayLog[1].statusCode, 400);
            assert.equal(retryGatewayLog[1].code, 'BAD_REQUEST_ERROR');
            assert.equal(retryGatewayLog[1].description, 'Access Denied');
            assert.equal(retryGatewayLog[1].reason, 'merchant_disabled');
            assert.equal(retryGatewayLog[1].source, 'gateway');
            assert.equal(retryGatewayLog[1].step, 'order_creation');
            assert.deepEqual(retryGatewayLog[1].metadata, { order_ref: 'LA_EXISTING_ERR_01' });
            assert.deepEqual(retryGatewayLog[1].error, {
                code: 'BAD_REQUEST_ERROR',
                description: 'Access Denied',
                reason: 'merchant_disabled',
                source: 'gateway',
                step: 'order_creation',
                metadata: { order_ref: 'LA_EXISTING_ERR_01' }
            });
            assert.equal(retryGatewayLog[1].formatRazorpayGatewayError.code, 'BAD_REQUEST_ERROR');

            // 2) Order persistence ValidationError logs exact field errors and rolls back stock
            customRazorpayCreateError = null;
            loggedErrors.length = 0;
            orderStore.clear();

            const prevOrderCreate = Order.create;
            Order.create = async () => {
                const err = new mongoose.Error.ValidationError();
                err.addError(
                    'shippingAddress.pincode',
                    new mongoose.Error.ValidatorError({
                        path: 'shippingAddress.pincode',
                        message: 'Path `pincode` is longer than the maximum allowed length (10).',
                        type: 'maxlength',
                        value: '12345678901'
                    })
                );
                throw err;
            };

            try {
                const persistFailRes = await apiJson('POST', '/api/payments/razorpay/create-order', {
                    token: customer1Token,
                    body: {
                        items: [{ productId: 'solitaire-ring', quantity: 1 }],
                        shippingAddress: buildShippingAddress()
                    }
                });

                assert.equal(persistFailRes.status, 500);
                assert.equal(productStore.get('solitaire-ring').stockQuantity, 3);
                assert.equal(orderStore.size, 0);

                const persistLog = loggedErrors.find(
                    (entry) => entry[0] === 'Razorpay Order Persistence Error (Order.create):'
                );
                assert.ok(persistLog);
                assert.equal(persistLog[1].name, 'ValidationError');
                assert.ok(persistLog[1].validationErrors['shippingAddress.pincode']);
            } finally {
                Order.create = prevOrderCreate;
            }
        } finally {
            console.error = origConsoleError;
        }
    });

    it('8. validates shippingAddress field max lengths before reserving stock or calling Razorpay orders.create', async () => {
        const badAddress = {
            ...buildShippingAddress(),
            pincode: '12345678901' // exceeds schema maxlength 10
        };

        const res = await apiJson('POST', '/api/payments/razorpay/create-order', {
            token: customer1Token,
            body: {
                items: [{ productId: 'solitaire-ring', quantity: 1 }],
                shippingAddress: badAddress
            }
        });

        assert.equal(res.status, 400);
        assert.equal(res.body.success, false);
        assert.match(res.body.message, /pincode/i);
        assert.equal(razorpayCreateCalls.length, 0);
        assert.equal(productStore.get('solitaire-ring').stockQuantity, 3);
        assert.equal(orderStore.size, 0);
    });

    it('9. trims RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET, passes fresh credentials to new Razorpay(...), and sends valid orders.create payload', async () => {
        const prevKeyId = process.env.RAZORPAY_KEY_ID;
        const prevKeySecret = process.env.RAZORPAY_KEY_SECRET;

        setRazorpayClientForTest(null);
        try {
            process.env.RAZORPAY_KEY_ID = '  rzp_test_trimmed_01 \r\n';
            process.env.RAZORPAY_KEY_SECRET = '\t secret_trimmed_01  ';

            const config = getRazorpayConfig();
            assert.equal(config.keyId, 'rzp_test_trimmed_01');
            assert.equal(config.keySecret, 'secret_trimmed_01');

            const client1 = getRazorpayClient();
            assert.equal(client1.key_id, 'rzp_test_trimmed_01');
            assert.equal(client1.key_secret, 'secret_trimmed_01');
            assert.deepEqual(client1.api.rq.defaults.auth, {
                username: 'rzp_test_trimmed_01',
                password: 'secret_trimmed_01'
            });

            // Changing env vars yields a fresh client (no stale cached instance)
            process.env.RAZORPAY_KEY_ID = 'rzp_test_rotated_02';
            process.env.RAZORPAY_KEY_SECRET = 'secret_rotated_02';
            const client2 = getRazorpayClient();
            assert.notEqual(client2, client1);
            assert.equal(client2.key_id, 'rzp_test_rotated_02');
            assert.equal(client2.key_secret, 'secret_rotated_02');
            assert.deepEqual(client2.api.rq.defaults.auth, {
                username: 'rzp_test_rotated_02',
                password: 'secret_rotated_02'
            });
        } finally {
            process.env.RAZORPAY_KEY_ID = prevKeyId;
            process.env.RAZORPAY_KEY_SECRET = prevKeySecret;
            setRazorpayClientForTest(testRazorpayClient);
        }

        // Verify exact payload passed to razorpayClient.orders.create
        const res = await apiJson('POST', '/api/payments/razorpay/create-order', {
            token: customer1Token,
            body: {
                items: [{ productId: 'solitaire-ring', quantity: 2 }],
                shippingAddress: buildShippingAddress()
            }
        });
        assert.equal(res.status, 200);
        assert.equal(razorpayCreateCalls.length, 1);
        const payload = razorpayCreateCalls[0];
        assert.equal(Number.isInteger(payload.amount), true);
        assert.equal(payload.amount, 299900);
        assert.equal(payload.currency, 'INR');
        assert.equal(typeof payload.receipt, 'string');
        assert.ok(payload.receipt.length > 0 && payload.receipt.length <= 40);
        assert.deepEqual(payload.notes, {
            orderNumber: payload.receipt,
            userId: customer1Id
        });
    });

    it('10. PAYMENT_MOCK_MODE creates mock orders in createRazorpayOrder & createRazorpayOrderForExistingOrder without external Razorpay calls', async () => {
        const prevMockMode = process.env.PAYMENT_MOCK_MODE;
        const prevNodeEnv = process.env.NODE_ENV;
        const prevKeyId = process.env.RAZORPAY_KEY_ID;
        const prevKeySecret = process.env.RAZORPAY_KEY_SECRET;

        try {
            // Default is false
            delete process.env.PAYMENT_MOCK_MODE;
            assert.equal(isPaymentMockMode(), false);
            process.env.PAYMENT_MOCK_MODE = 'false';
            assert.equal(isPaymentMockMode(), false);

            // Enable local mock mode without Razorpay credentials and with failing SDK guard
            process.env.NODE_ENV = 'development';
            process.env.PAYMENT_MOCK_MODE = 'true';
            delete process.env.RAZORPAY_KEY_ID;
            delete process.env.RAZORPAY_KEY_SECRET;
            shouldFailRazorpayCreate = true;

            assert.equal(isPaymentMockMode(), true);
            const directMockOrder = createMockRazorpayOrder({ amountInPaise: 299900, receipt: 'LA_DIRECT_1' });
            assert.match(directMockOrder.id, /^order_mock_\d+$/);
            assert.equal(directMockOrder.amount, 299900);
            assert.equal(directMockOrder.currency, 'INR');
            assert.equal(directMockOrder.receipt, 'LA_DIRECT_1');
            assert.equal(directMockOrder.status, 'created');
            assert.equal(directMockOrder.mockMode, true);

            // 1) Single-step create-order skips external razorpayClient.orders.create and persists MongoDB order
            const createRes = await apiJson('POST', '/api/payments/razorpay/create-order', {
                token: customer3Token,
                headers: { 'Idempotency-Key': 'idem-mock-single-01' },
                body: {
                    items: [{ productId: 'solitaire-ring', quantity: 2 }],
                    shippingAddress: buildShippingAddress()
                }
            });

            assert.equal(createRes.status, 200);
            assert.equal(createRes.body.success, true);
            assert.equal(createRes.body.mockMode, true);
            assert.match(createRes.body.razorpayOrderId, /^order_mock_\d+$/);
            assert.equal(createRes.body.amount, 299900);
            assert.equal(createRes.body.currency, 'INR');
            assert.equal(razorpayCreateCalls.length, 0);

            const stored = orderStore.get(createRes.body.orderId);
            assert.ok(stored);
            assert.equal(stored.payment.gateway, 'Razorpay');
            assert.equal(stored.payment.razorpayOrderId, createRes.body.razorpayOrderId);
            assert.equal(stored.paymentStatus, 'Pending');
            assert.equal(stored.orderStatus, 'Pending');
            assert.equal(productStore.get('solitaire-ring').stockQuantity, 1);

            // Idempotent replay on create-order preserves mockMode: true
            const replayRes = await apiJson('POST', '/api/payments/razorpay/create-order', {
                token: customer3Token,
                headers: { 'Idempotency-Key': 'idem-mock-single-01' },
                body: {
                    items: [{ productId: 'solitaire-ring', quantity: 2 }],
                    shippingAddress: buildShippingAddress()
                }
            });
            assert.equal(replayRes.status, 200);
            assert.equal(replayRes.body.idempotent, true);
            assert.equal(replayRes.body.mockMode, true);
            assert.equal(replayRes.body.razorpayOrderId, createRes.body.razorpayOrderId);
            assert.equal(razorpayCreateCalls.length, 0);

            // 2) Existing-order path (createRazorpayOrderForExistingOrder) skips external call and saves mock order
            const existingOrder = await Order.create({
                user: customer3Id,
                orderNumber: 'LA_EXISTING_MOCK_01',
                items: [
                    {
                        product: productStore.get('polki-choker')._id,
                        productId: 'polki-choker',
                        productName: 'Maharani Polki Choker',
                        productImage: 'https://example.com/choker.jpg',
                        selectedSize: '',
                        quantity: 1,
                        unitPrice: 50000,
                        subtotal: 50000
                    }
                ],
                shippingAddress: buildShippingAddress(),
                subtotal: 50000,
                totalAmount: 50000,
                paymentMethod: 'Online',
                paymentStatus: 'Failed',
                orderStatus: 'Pending',
                inventoryDeducted: false,
                inventoryRestored: false
            });

            const existingResult = await createRazorpayOrderForExistingOrder({
                order: existingOrder,
                user: userStore.get(customer3Id),
                keyId: 'rzp_mock_key_id',
                razorpayClient: testRazorpayClient
            });
            assert.equal(existingResult.status, 200);
            assert.equal(existingResult.body.success, true);
            assert.equal(existingResult.body.mockMode, true);
            assert.match(existingResult.body.razorpayOrderId, /^order_mock_\d+$/);
            assert.equal(existingResult.body.amount, 5000000);
            assert.equal(existingResult.body.currency, 'INR');
            assert.equal(razorpayCreateCalls.length, 0);

            const updatedExisting = orderStore.get(String(existingOrder._id));
            assert.equal(updatedExisting.paymentStatus, 'Pending');
            assert.equal(updatedExisting.payment.razorpayOrderId, existingResult.body.razorpayOrderId);
            assert.equal(productStore.get('polki-choker').stockQuantity, 0);
        } finally {
            if (prevMockMode === undefined) delete process.env.PAYMENT_MOCK_MODE;
            else process.env.PAYMENT_MOCK_MODE = prevMockMode;
            if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
            else process.env.NODE_ENV = prevNodeEnv;
            if (prevKeyId === undefined) delete process.env.RAZORPAY_KEY_ID;
            else process.env.RAZORPAY_KEY_ID = prevKeyId;
            if (prevKeySecret === undefined) delete process.env.RAZORPAY_KEY_SECRET;
            else process.env.RAZORPAY_KEY_SECRET = prevKeySecret;
            shouldFailRazorpayCreate = false;
        }
    });

    it('11. PAYMENT_MOCK_MODE allows mock verification for order_mock_... only when enabled in non-production and still enforces HMAC when disabled', async () => {
        const prevMockMode = process.env.PAYMENT_MOCK_MODE;
        const prevNodeEnv = process.env.NODE_ENV;

        try {
            process.env.NODE_ENV = 'development';
            process.env.PAYMENT_MOCK_MODE = 'true';

            const createRes = await apiJson('POST', '/api/payments/razorpay/create-order', {
                token: customer3Token,
                body: {
                    items: [{ productId: 'solitaire-ring', quantity: 1 }],
                    shippingAddress: buildShippingAddress()
                }
            });
            assert.equal(createRes.status, 200);
            assert.equal(createRes.body.mockMode, true);
            const { orderId, razorpayOrderId } = createRes.body;

            // When PAYMENT_MOCK_MODE is disabled, mock signature must be rejected even for order_mock_...
            process.env.PAYMENT_MOCK_MODE = 'false';
            const disabledVerifyRes = await apiJson('POST', '/api/payments/razorpay/verify', {
                token: customer3Token,
                body: {
                    orderId,
                    razorpay_order_id: razorpayOrderId,
                    razorpay_payment_id: 'pay_mock_1700000000000',
                    razorpay_signature: 'mock_signature'
                }
            });
            assert.equal(disabledVerifyRes.status, 400);
            assert.equal(disabledVerifyRes.body.code, 'INVALID_SIGNATURE');
            assert.equal(orderStore.get(orderId).paymentStatus, 'Pending');

            // Re-enable mock mode -> verification bypasses HMAC for order_mock_... and confirms order
            process.env.PAYMENT_MOCK_MODE = 'true';
            const mockVerifyRes = await apiJson('POST', '/api/payments/razorpay/verify', {
                token: customer3Token,
                body: {
                    orderId,
                    razorpay_order_id: razorpayOrderId,
                    razorpay_payment_id: 'pay_mock_1700000000000',
                    razorpay_signature: 'mock_signature'
                }
            });
            assert.equal(mockVerifyRes.status, 200);
            assert.equal(mockVerifyRes.body.success, true);
            assert.equal(mockVerifyRes.body.order.paymentStatus, 'Paid');
            assert.equal(mockVerifyRes.body.order.orderStatus, 'Confirmed');
            assert.equal(mockVerifyRes.body.order.payment.razorpayPaymentId, 'pay_mock_1700000000000');
            assert.equal(mockVerifyRes.body.order.payment.mode, 'mock');

            // Non-mock order_rzp_... must still fail invalid signature even while PAYMENT_MOCK_MODE=true
            process.env.PAYMENT_MOCK_MODE = 'false';
            const realCreateRes = await apiJson('POST', '/api/payments/razorpay/create-order', {
                token: customer3Token,
                body: {
                    items: [{ productId: 'polki-choker', quantity: 1 }],
                    shippingAddress: buildShippingAddress()
                }
            });
            assert.equal(realCreateRes.status, 200);
            process.env.PAYMENT_MOCK_MODE = 'true';
            const forgedRealVerify = await apiJson('POST', '/api/payments/razorpay/verify', {
                token: customer3Token,
                body: {
                    orderId: realCreateRes.body.orderId,
                    razorpay_order_id: realCreateRes.body.razorpayOrderId,
                    razorpay_payment_id: 'pay_mock_999',
                    razorpay_signature: 'mock_signature'
                }
            });
            assert.equal(forgedRealVerify.status, 400);
            assert.equal(forgedRealVerify.body.code, 'INVALID_SIGNATURE');
        } finally {
            if (prevMockMode === undefined) delete process.env.PAYMENT_MOCK_MODE;
            else process.env.PAYMENT_MOCK_MODE = prevMockMode;
            if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
            else process.env.NODE_ENV = prevNodeEnv;
        }
    });

    it('12. PAYMENT_MOCK_MODE=true is strictly blocked when NODE_ENV=production across helpers, order creation, and verification', async () => {
        const prevMockMode = process.env.PAYMENT_MOCK_MODE;
        const prevNodeEnv = process.env.NODE_ENV;

        try {
            // Create a mock order first in development
            process.env.NODE_ENV = 'development';
            process.env.PAYMENT_MOCK_MODE = 'true';
            const devOrderRes = await apiJson('POST', '/api/payments/razorpay/create-order', {
                token: customer3Token,
                body: {
                    items: [{ productId: 'solitaire-ring', quantity: 1 }],
                    shippingAddress: buildShippingAddress()
                }
            });
            assert.equal(devOrderRes.status, 200);

            // Switch to production with PAYMENT_MOCK_MODE=false -> allowed (returns false)
            process.env.NODE_ENV = 'production';
            process.env.PAYMENT_MOCK_MODE = 'false';
            assert.equal(isPaymentMockMode(), false);

            // Switch to production with PAYMENT_MOCK_MODE=true -> strictly blocked
            process.env.PAYMENT_MOCK_MODE = 'true';
            assert.throws(
                () => isPaymentMockMode(),
                (err) => err && err.code === 'PAYMENT_MOCK_MODE_BLOCKED'
            );
            assert.throws(
                () => createMockRazorpayOrder({ amountInPaise: 10000, receipt: 'LA_PROD' }),
                (err) => err && err.code === 'PAYMENT_MOCK_MODE_BLOCKED'
            );

            const prodCreateRes = await apiJson('POST', '/api/payments/razorpay/create-order', {
                token: customer3Token,
                body: {
                    items: [{ productId: 'polki-choker', quantity: 1 }],
                    shippingAddress: buildShippingAddress()
                }
            });
            assert.equal(prodCreateRes.status, 500);
            assert.equal(prodCreateRes.body.success, false);
            assert.equal(prodCreateRes.body.code, 'PAYMENT_MOCK_MODE_BLOCKED');
            assert.equal(razorpayCreateCalls.length, 0);
            assert.equal(productStore.get('polki-choker').stockQuantity, 1);

            await assert.rejects(
                () => createRazorpayOrderForExistingOrder({
                    order: orderStore.get(devOrderRes.body.orderId),
                    user: userStore.get(customer3Id),
                    keyId: TEST_KEY_ID,
                    razorpayClient: testRazorpayClient
                }),
                (err) => err && err.code === 'PAYMENT_MOCK_MODE_BLOCKED'
            );

            const prodVerifyRes = await apiJson('POST', '/api/payments/razorpay/verify', {
                token: customer3Token,
                body: {
                    orderId: devOrderRes.body.orderId,
                    razorpay_order_id: devOrderRes.body.razorpayOrderId,
                    razorpay_payment_id: 'pay_mock_prod_blocked',
                    razorpay_signature: 'mock_signature'
                }
            });
            assert.equal(prodVerifyRes.status, 500);
            assert.equal(prodVerifyRes.body.success, false);
            assert.equal(prodVerifyRes.body.code, 'PAYMENT_MOCK_MODE_BLOCKED');
            assert.equal(orderStore.get(devOrderRes.body.orderId).paymentStatus, 'Pending');
        } finally {
            if (prevMockMode === undefined) delete process.env.PAYMENT_MOCK_MODE;
            else process.env.PAYMENT_MOCK_MODE = prevMockMode;
            if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
            else process.env.NODE_ENV = prevNodeEnv;
        }
    });
});
