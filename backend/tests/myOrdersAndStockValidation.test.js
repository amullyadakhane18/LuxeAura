const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const mongoose = require('mongoose');

process.env.JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(48).toString('hex');
process.env.RATE_LIMIT_HMAC_KEY = process.env.RATE_LIMIT_HMAC_KEY || crypto.randomBytes(32).toString('hex');
process.env.RAZORPAY_KEY_ID = 'rzp_test_val_key';
process.env.RAZORPAY_KEY_SECRET = 'test_val_razorpay_secret_key';
process.env.RAZORPAY_WEBHOOK_SECRET = 'test_val_razorpay_webhook_secret';

const app = require('../src/app');
const User = require('../src/models/user');
const Admin = require('../src/models/admin');
const Product = require('../src/models/product');
const Order = require('../src/models/order');
const { signAuthToken } = require('../src/config/jwt');
const { setMailTransportForTest } = require('../src/utils/emailService');
const {
    setRazorpayClientForTest,
    generateRazorpayPaymentSignature,
    generateRazorpayWebhookSignature
} = require('../src/utils/razorpay');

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
                const matched = arr.some((item) => matchesCondition(item, cond.$elemMatch));
                if (!matched) return false;
                continue;
            }
            if (cond.$type === 'number' && typeof val !== 'number') return false;
            if (cond.$gte !== undefined && (typeof val !== 'number' || val < cond.$gte)) return false;
            if (cond.$lte !== undefined && (typeof val !== 'number' || val > cond.$lte)) return false;
            if (cond.$in !== undefined && !cond.$in.includes(val)) return false;
            if (cond.$ne !== undefined && val === cond.$ne) return false;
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
        for (const [path, delta] of Object.entries(update.$inc)) {
            const cur = Number(getByPath(doc, path)) || 0;
            setByPath(doc, path, cur + delta);
        }
    }
    if (update.$set) {
        for (const [path, val] of Object.entries(update.$set)) {
            const dollarIdx = path.indexOf('.$.');
            if (dollarIdx !== -1) {
                const arrPath = path.slice(0, dollarIdx);
                const subPath = path.slice(dollarIdx + 3);
                const idx = elemFilters[arrPath];
                const arr = getByPath(doc, arrPath);
                if (Array.isArray(arr) && idx >= 0 && arr[idx]) {
                    setByPath(arr[idx], subPath, clone(val));
                }
            } else {
                setByPath(doc, path, clone(val));
            }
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

const customer1Id = '6b12985ad1c5ea2e31390001';
const customer2Id = '6b12985ad1c5ea2e31390002';
const adminId = '6b12985ad1c5ea2e31390099';

let server;
let baseUrl;
let customer1Token;
let customer2Token;
let adminToken;
let productUpdateHook = null;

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

const apiJson = async (method, path, { body, token } = {}) => {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined
    });
    const data = await res.json();
    return { status: res.status, body: data };
};

const postRazorpayWebhook = async (payload) => {
    const rawBody = JSON.stringify(payload);
    const sig = generateRazorpayWebhookSignature({
        rawBody,
        webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET
    });
    const res = await fetch(`${baseUrl}/api/payments/razorpay/webhook`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'X-Razorpay-Signature': sig
        },
        body: rawBody
    });
    return { status: res.status, body: await res.json() };
};

const buildShippingAddress = () => ({
    recipientName: 'Ananya Verma',
    mobile: '9876543210',
    address: '24 MI Road',
    city: 'Jaipur',
    state: 'Rajasthan',
    pincode: '302001',
    country: 'India'
});

describe('My Orders Visibility & Out-of-Stock / Atomic Inventory Protection', () => {
    before(async () => {
        userStore.set(customer1Id, {
            _id: customer1Id,
            name: 'Ananya Verma',
            email: 'ananya.val@luxeaura.test',
            mobile: '9876543210',
            role: 'user',
            isActive: true
        });
        userStore.set(customer2Id, {
            _id: customer2Id,
            name: 'Rohan Malhotra',
            email: 'rohan.val@luxeaura.test',
            mobile: '9123456780',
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
            if (typeof productUpdateHook === 'function') {
                await productUpdateHook(filter, update);
            }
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

        setMailTransportForTest({ sendMail: async () => ({ messageId: 'mock-val-msg' }) });
        let rzpCounter = 0;
        setRazorpayClientForTest({
            orders: {
                create: async (params) => {
                    rzpCounter += 1;
                    return {
                        id: `order_rzp_val_${rzpCounter}`,
                        entity: 'order',
                        amount: params.amount,
                        currency: params.currency || 'INR'
                    };
                }
            }
        });
        customer1Token = signAuthToken({ id: customer1Id, role: 'user' });
        customer2Token = signAuthToken({ id: customer2Id, role: 'user' });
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
        productUpdateHook = null;

        productStore.set('ring-in-stock', {
            _id: new mongoose.Types.ObjectId().toString(),
            id: 'ring-in-stock',
            title: 'Aurelia Diamond Ring',
            priceINR: 45000,
            image: 'https://example.com/ring.jpg',
            availability: 'In Stock',
            availableSizes: [],
            stockQuantity: 4,
            inventoryConfigured: true,
            inventoryLogs: [],
            isActive: true
        });

        productStore.set('neck-last-one', {
            _id: new mongoose.Types.ObjectId().toString(),
            id: 'neck-last-one',
            title: 'Maharani Polki Necklace',
            priceINR: 95000,
            image: 'https://example.com/neck.jpg',
            availability: 'In Stock',
            availableSizes: [],
            stockQuantity: 1,
            inventoryConfigured: true,
            inventoryLogs: [],
            isActive: true
        });

        productStore.set('ear-oos', {
            _id: new mongoose.Types.ObjectId().toString(),
            id: 'ear-oos',
            title: 'Zero Stock Jhumkas',
            priceINR: 25000,
            image: 'https://example.com/ear.jpg',
            availability: 'In Stock',
            availableSizes: [],
            stockQuantity: 0,
            inventoryConfigured: true,
            inventoryLogs: [],
            isActive: true
        });

        productStore.set('bangle-inactive', {
            _id: new mongoose.Types.ObjectId().toString(),
            id: 'bangle-inactive',
            title: 'Retired Gold Kada',
            priceINR: 60000,
            image: 'https://example.com/kada.jpg',
            availability: 'In Stock',
            availableSizes: [],
            stockQuantity: 5,
            inventoryConfigured: true,
            inventoryLogs: [],
            isActive: false
        });
    });

    it('1. Customer My Orders hides unpaid/failed Online orders, shows COD & Paid/Refunded Online orders, while Admin sees all + Pending,Failed filter', async () => {
        // Place COD order -> visible in My Orders immediately
        const codRes = await apiJson('POST', '/api/orders', {
            token: customer1Token,
            body: {
                items: [{ productId: 'ring-in-stock', quantity: 1 }],
                shippingAddress: buildShippingAddress(),
                paymentMethod: 'COD'
            }
        });
        assert.equal(codRes.status, 201);
        const codOrderId = codRes.body.order._id;

        // Place Online order #1 (remains Pending / abandoned)
        const onlinePendingRes = await apiJson('POST', '/api/orders', {
            token: customer1Token,
            body: {
                items: [{ productId: 'ring-in-stock', quantity: 1 }],
                shippingAddress: buildShippingAddress(),
                paymentMethod: 'Online'
            }
        });
        assert.equal(onlinePendingRes.status, 201);
        const onlinePendingId = onlinePendingRes.body.order._id;

        // Place Online order #2 (will fail Razorpay)
        const onlineFailRes = await apiJson('POST', '/api/orders', {
            token: customer1Token,
            body: {
                items: [{ productId: 'ring-in-stock', quantity: 1 }],
                shippingAddress: buildShippingAddress(),
                paymentMethod: 'Online'
            }
        });
        assert.equal(onlineFailRes.status, 201);
        const onlineFailId = onlineFailRes.body.order._id;

        const initFail = await apiJson('POST', '/api/payments/razorpay/create-order', {
            token: customer1Token,
            body: { orderId: onlineFailId }
        });
        assert.equal(initFail.status, 200);
        await postRazorpayWebhook({
            event: 'payment.failed',
            payload: {
                payment: {
                    entity: {
                        id: 'pay_val_fail_1',
                        order_id: initFail.body.razorpayOrderId,
                        amount: initFail.body.amount,
                        status: 'failed',
                        error_description: 'Bank declined'
                    }
                }
            }
        });
        assert.equal(orderStore.get(onlineFailId).paymentStatus, 'Failed');

        // Place Online order #3 -> tampered signature does NOT mark Paid; valid HMAC-SHA256 signature DOES mark Paid & Confirmed
        const onlinePaidRes = await apiJson('POST', '/api/orders', {
            token: customer1Token,
            body: {
                items: [{ productId: 'neck-last-one', quantity: 1 }],
                shippingAddress: buildShippingAddress(),
                paymentMethod: 'Online'
            }
        });
        assert.equal(onlinePaidRes.status, 201);
        const onlinePaidId = onlinePaidRes.body.order._id;

        const initPaid = await apiJson('POST', '/api/payments/razorpay/create-order', {
            token: customer1Token,
            body: { orderId: onlinePaidId }
        });
        assert.equal(initPaid.status, 200);

        // Invalid signature first -> rejected (400)
        const forgedVerify = await apiJson('POST', '/api/payments/razorpay/verify', {
            token: customer1Token,
            body: {
                orderId: onlinePaidId,
                razorpay_order_id: initPaid.body.razorpayOrderId,
                razorpay_payment_id: 'pay_val_ok_1',
                razorpay_signature: 'a'.repeat(64)
            }
        });
        assert.equal(forgedVerify.status, 400);
        assert.equal(orderStore.get(onlinePaidId).paymentStatus, 'Pending');

        // Valid HMAC-SHA256 signature -> Paid & Confirmed
        const validSig = generateRazorpayPaymentSignature({
            razorpayOrderId: initPaid.body.razorpayOrderId,
            razorpayPaymentId: 'pay_val_ok_1',
            keySecret: process.env.RAZORPAY_KEY_SECRET
        });
        const verifyRes = await apiJson('POST', '/api/payments/razorpay/verify', {
            token: customer1Token,
            body: {
                orderId: onlinePaidId,
                razorpay_order_id: initPaid.body.razorpayOrderId,
                razorpay_payment_id: 'pay_val_ok_1',
                razorpay_signature: validSig
            }
        });
        assert.equal(verifyRes.status, 200);
        assert.equal(orderStore.get(onlinePaidId).paymentStatus, 'Paid');
        assert.equal(orderStore.get(onlinePaidId).orderStatus, 'Confirmed');

        // Customer My Orders must ONLY return COD + Paid Online orders (excludes Pending & Failed Online)
        const myOrdersRes = await apiJson('GET', '/api/orders/my-orders?page=1&limit=10', {
            token: customer1Token
        });
        assert.equal(myOrdersRes.status, 200);
        const visibleIds = myOrdersRes.body.orders.map((o) => o._id);
        assert.equal(myOrdersRes.body.total, 2);
        assert.ok(visibleIds.includes(codOrderId));
        assert.ok(visibleIds.includes(onlinePaidId));
        assert.equal(visibleIds.includes(onlinePendingId), false);
        assert.equal(visibleIds.includes(onlineFailId), false);

        // Default Admin panel query excludes unpaid/failed Online orders (returns COD + Paid Online)
        const adminDefaultRes = await apiJson('GET', '/api/orders/admin/all?page=1&limit=20', {
            token: adminToken
        });
        assert.equal(adminDefaultRes.status, 200);
        assert.equal(adminDefaultRes.body.total, 2);
        const defaultIds = adminDefaultRes.body.orders.map((o) => o._id);
        assert.ok(defaultIds.includes(codOrderId));
        assert.ok(defaultIds.includes(onlinePaidId));
        assert.equal(defaultIds.includes(onlinePendingId), false);
        assert.equal(defaultIds.includes(onlineFailId), false);
        assert.deepEqual(adminDefaultRes.body.summary, {
            confirmedCount: 2,
            unpaidOnlineCount: 2,
            totalAll: 4
        });

        // Filtering default Admin list by status=Pending must NOT include unpaid/failed Online orders
        const adminDefaultPendingStatusRes = await apiJson(
            'GET',
            '/api/orders/admin/all?status=Pending',
            { token: adminToken }
        );
        assert.equal(adminDefaultPendingStatusRes.status, 200);
        assert.equal(adminDefaultPendingStatusRes.body.total, 1);
        assert.equal(adminDefaultPendingStatusRes.body.orders[0]._id, codOrderId);

        // Filtering default Admin list by paymentStatus=Pending,Failed must NOT include unpaid/failed Online orders
        const adminDefaultPendingFailedRes = await apiJson(
            'GET',
            '/api/orders/admin/all?paymentStatus=Pending,Failed',
            { token: adminToken }
        );
        assert.equal(adminDefaultPendingFailedRes.status, 200);
        assert.equal(adminDefaultPendingFailedRes.body.total, 1);
        assert.equal(adminDefaultPendingFailedRes.body.orders[0]._id, codOrderId);

        // Admin unpaid_online scope shows ONLY Online Pending & Online Failed orders
        const adminUnpaidRes = await apiJson(
            'GET',
            '/api/orders/admin/all?checkoutState=unpaid_online',
            { token: adminToken }
        );
        assert.equal(adminUnpaidRes.status, 200);
        const unpaidIds = adminUnpaidRes.body.orders.map((o) => o._id);
        assert.equal(adminUnpaidRes.body.total, 2);
        assert.ok(unpaidIds.includes(onlinePendingId));
        assert.ok(unpaidIds.includes(onlineFailId));

        // Explicit checkoutState=all sees ALL 4 orders
        const adminAllRes = await apiJson('GET', '/api/orders/admin/all?checkoutState=all&page=1&limit=20', {
            token: adminToken
        });
        assert.equal(adminAllRes.status, 200);
        assert.equal(adminAllRes.body.total, 4);

        // Admin checkoutState=all + Pending,Failed filter shows COD Pending, Online Pending, Online Failed (excludes Paid)
        const adminPendingFailedRes = await apiJson(
            'GET',
            '/api/orders/admin/all?checkoutState=all&paymentStatus=Pending,Failed',
            { token: adminToken }
        );
        assert.equal(adminPendingFailedRes.status, 200);
        const pfIds = adminPendingFailedRes.body.orders.map((o) => o._id);
        assert.equal(adminPendingFailedRes.body.total, 3);
        assert.ok(pfIds.includes(codOrderId));
        assert.ok(pfIds.includes(onlinePendingId));
        assert.ok(pfIds.includes(onlineFailId));
        assert.equal(pfIds.includes(onlinePaidId), false);
    });

    it('2. Order creation returns clear 400 listing all out-of-stock, insufficient-stock, and inactive items without deducting valid stock', async () => {
        const res = await apiJson('POST', '/api/orders', {
            token: customer1Token,
            body: {
                items: [
                    { productId: 'ring-in-stock', quantity: 2 },
                    { productId: 'ear-oos', quantity: 1 },
                    { productId: 'neck-last-one', quantity: 3 },
                    { productId: 'bangle-inactive', quantity: 1 }
                ],
                shippingAddress: buildShippingAddress(),
                paymentMethod: 'COD'
            }
        });

        assert.equal(res.status, 400);
        assert.equal(res.body.success, false);
        assert.equal(res.body.code, 'OUT_OF_STOCK');
        assert.equal(Array.isArray(res.body.outOfStockItems), true);
        assert.equal(res.body.outOfStockItems.length, 3);
        const codes = res.body.outOfStockItems.map((i) => i.code).sort();
        assert.deepEqual(codes, ['INACTIVE', 'INSUFFICIENT_STOCK', 'OUT_OF_STOCK']);
        // Valid item ring-in-stock was NOT deducted
        assert.equal(productStore.get('ring-in-stock').stockQuantity, 4);
    });

    it('3. Atomic findOneAndUpdate rolls back already-decremented items in a multi-item cart if a later SKU loses a concurrent race', async () => {
        let callCount = 0;
        // First checkout deducts ring-in-stock (qty 2), then right before neck-last-one deducts,
        // simulate another shopper consuming the last unit of neck-last-one!
        productUpdateHook = async (filter) => {
            if (filter.id === 'neck-last-one' && callCount === 0) {
                callCount += 1;
                productStore.get('neck-last-one').stockQuantity = 0;
            }
        };

        const res = await apiJson('POST', '/api/orders', {
            token: customer1Token,
            body: {
                items: [
                    { productId: 'ring-in-stock', quantity: 2 },
                    { productId: 'neck-last-one', quantity: 1 }
                ],
                shippingAddress: buildShippingAddress(),
                paymentMethod: 'COD'
            }
        });

        assert.equal(res.status, 409);
        assert.equal(orderStore.size, 0);
        // ring-in-stock was rolled back from 2 back to 4!
        assert.equal(productStore.get('ring-in-stock').stockQuantity, 4);
        assert.equal(productStore.get('neck-last-one').stockQuantity, 0);
    });

    it('4. Concurrent checkouts for the last unit never oversell (atomic stock guard)', async () => {
        // Add microtask delay inside findOneAndUpdate so both requests pass pre-check and race atomically
        productUpdateHook = async () => {
            await new Promise((r) => setTimeout(r, 10));
        };

        const [r1, r2] = await Promise.all([
            apiJson('POST', '/api/orders', {
                token: customer1Token,
                body: {
                    items: [{ productId: 'neck-last-one', quantity: 1 }],
                    shippingAddress: buildShippingAddress(),
                    paymentMethod: 'COD'
                }
            }),
            apiJson('POST', '/api/orders', {
                token: customer2Token,
                body: {
                    items: [{ productId: 'neck-last-one', quantity: 1 }],
                    shippingAddress: buildShippingAddress(),
                    paymentMethod: 'COD'
                }
            })
        ]);

        const statuses = [r1.status, r2.status].sort();
        assert.deepEqual(statuses, [201, 409]);
        assert.equal(productStore.get('neck-last-one').stockQuantity, 0);
        assert.equal(orderStore.size, 1);
    });

    it('5. Razorpay payment failure restores stock once; cancelling afterwards does not double-restore; retry re-checks & re-reserves stock', async () => {
        const created = await apiJson('POST', '/api/orders', {
            token: customer1Token,
            body: {
                items: [{ productId: 'neck-last-one', quantity: 1 }],
                shippingAddress: buildShippingAddress(),
                paymentMethod: 'Online'
            }
        });
        assert.equal(created.status, 201);
        const orderId = created.body.order._id;
        assert.equal(productStore.get('neck-last-one').stockQuantity, 0);

        // Create Razorpay order (order already holds reservation)
        const init1 = await apiJson('POST', '/api/payments/razorpay/create-order', {
            token: customer1Token,
            body: { orderId }
        });
        assert.equal(init1.status, 200);

        // Verified webhook failure -> restores stock once!
        await postRazorpayWebhook({
            event: 'payment.failed',
            payload: {
                payment: {
                    entity: {
                        id: 'pay_val_timeout_1',
                        order_id: init1.body.razorpayOrderId,
                        amount: init1.body.amount,
                        status: 'failed',
                        error_description: 'Timeout'
                    }
                }
            }
        });
        assert.equal(productStore.get('neck-last-one').stockQuantity, 1);
        assert.equal(orderStore.get(orderId).inventoryRestored, true);

        // If another shopper buys the last necklace before retry, retry returns 400 Out of Stock
        const otherOrder = await apiJson('POST', '/api/orders', {
            token: customer2Token,
            body: {
                items: [{ productId: 'neck-last-one', quantity: 1 }],
                shippingAddress: buildShippingAddress(),
                paymentMethod: 'COD'
            }
        });
        assert.equal(otherOrder.status, 201);
        assert.equal(productStore.get('neck-last-one').stockQuantity, 0);

        const retryOos = await apiJson('POST', '/api/payments/razorpay/create-order', {
            token: customer1Token,
            body: { orderId }
        });
        assert.equal(retryOos.status, 400);
        assert.equal(retryOos.body.code, 'OUT_OF_STOCK');

        // Cancelling the failed order afterwards must NOT double-restore stock!
        const cancelFailed = await apiJson('PATCH', `/api/orders/${orderId}/cancel`, {
            token: customer1Token,
            body: { reason: 'Gave up after failure' }
        });
        assert.equal(cancelFailed.status, 200);
        assert.equal(productStore.get('neck-last-one').stockQuantity, 0);
    });
});
