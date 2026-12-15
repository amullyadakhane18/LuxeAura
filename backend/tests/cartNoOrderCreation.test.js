const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const mongoose = require('mongoose');

process.env.JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(48).toString('hex');
process.env.RATE_LIMIT_HMAC_KEY = process.env.RATE_LIMIT_HMAC_KEY || crypto.randomBytes(32).toString('hex');
process.env.RAZORPAY_KEY_ID = 'rzp_test_cart_reg_key';
process.env.RAZORPAY_KEY_SECRET = 'test_cart_reg_razorpay_secret';
process.env.RAZORPAY_WEBHOOK_SECRET = 'test_cart_reg_webhook_secret';

const app = require('../src/app');
const User = require('../src/models/user');
const Admin = require('../src/models/admin');
const Product = require('../src/models/product');
const Order = require('../src/models/order');
const { signAuthToken } = require('../src/config/jwt');
const { setMailTransportForTest } = require('../src/utils/emailService');
const {
    setRazorpayClientForTest,
    generateRazorpayWebhookSignature
} = require('../src/utils/razorpay');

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
                    arr.push(clone(item));
                }
            } else {
                arr.push(clone(val));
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
const origProductFind = Product.find;
const origProductCountDocuments = Product.countDocuments;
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

const customerId = '6b12985ad1c5ea2e31391001';
const adminId = '6b12985ad1c5ea2e31391099';

let server;
let baseUrl;
let customerToken;
let adminToken;
let orderCreateCallCount = 0;

const makeQuery = (resultOrList, isArray = false) => {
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

const apiJson = async (method, urlPath, { body, token } = {}) => {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${baseUrl}${urlPath}`, {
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
    recipientName: 'Meera Kapoor',
    mobile: '9876543210',
    address: '12 Johari Bazaar',
    city: 'Jaipur',
    state: 'Rajasthan',
    pincode: '302003',
    country: 'India'
});

const makeMemoryStorage = () => {
    const store = new Map();
    return {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => { store.set(k, String(v)); },
        removeItem: (k) => { store.delete(k); }
    };
};

describe('Regression: Cart actions never create Orders or appear in Admin Orders', () => {
    before(async () => {
        userStore.set(customerId, {
            _id: customerId,
            name: 'Meera Kapoor',
            email: 'meera.cart@luxeaura.test',
            mobile: '9876543210',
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

        Product.find = (filter = {}) => {
            const list = Array.from(productStore.values()).filter((p) => matchesCondition(p, filter));
            return makeQuery(list, true);
        };
        Product.countDocuments = async (filter = {}) =>
            Array.from(productStore.values()).filter((p) => matchesCondition(p, filter)).length;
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
            orderCreateCallCount += 1;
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
            return makeQuery(list, true);
        };
        Order.countDocuments = async (filter = {}) =>
            Array.from(orderStore.values()).filter((o) => matchesCondition(o, filter)).length;
        Order.findById = (id) => makeQuery(orderStore.get(String(id)) || null, false);
        Order.findOne = (filter) =>
            makeQuery(Array.from(orderStore.values()).find((o) => matchesCondition(o, filter)) || null, false);
        Order.findOneAndUpdate = (filter, update) => {
            const doc = Array.from(orderStore.values()).find((o) => matchesCondition(o, filter));
            if (!doc) return makeQuery(null, false);
            applyUpdate(doc, update, filter);
            return makeQuery(doc, false);
        };
        Order.updateOne = async (filter, update) => {
            const doc = Array.from(orderStore.values()).find((o) => matchesCondition(o, filter));
            if (!doc) return { matchedCount: 0, modifiedCount: 0 };
            applyUpdate(doc, update, filter);
            return { matchedCount: 1, modifiedCount: 1 };
        };

        setMailTransportForTest({ sendMail: async () => ({ messageId: 'mock-cart-reg' }) });
        let rzpCounter = 0;
        setRazorpayClientForTest({
            orders: {
                create: async (params) => {
                    rzpCounter += 1;
                    return {
                        id: `order_rzp_cart_${rzpCounter}`,
                        entity: 'order',
                        amount: params.amount,
                        currency: params.currency || 'INR'
                    };
                }
            }
        });
        customerToken = signAuthToken({ id: customerId, role: 'user' });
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
        Product.find = origProductFind;
        Product.countDocuments = origProductCountDocuments;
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
        orderCreateCallCount = 0;

        productStore.set('royal-solitaire-ring', {
            _id: new mongoose.Types.ObjectId().toString(),
            id: 'royal-solitaire-ring',
            title: 'Royal Solitaire Ring',
            priceINR: 75000,
            image: 'https://example.com/solitaire.jpg',
            availability: 'In Stock',
            availableSizes: ['10', '12'],
            stockQuantity: 5,
            inventoryConfigured: true,
            inventoryLogs: [],
            isActive: true
        });
    });

    it('1. Adding/updating/merging items in cart and browsing catalog/profile NEVER creates an Order or shows up in Admin Orders', async () => {
        const cartUtilsUrl = pathToFileURL(
            path.resolve(__dirname, '../../frontend/src/app/services/cart-storage.utils.ts')
        ).href;
        const cartUtils = await import(cartUtilsUrl);

        // Simulate customer browsing products and loading profile (what happens when opening store & adding to cart)
        const catalogRes = await apiJson('GET', '/api/products?limit=100');
        assert.equal(catalogRes.status, 200);
        assert.equal(catalogRes.body.products.length, 1);

        const detailRes = await apiJson('GET', '/api/products/royal-solitaire-ring');
        assert.equal(detailRes.status, 200);

        const profileRes = await apiJson('GET', '/api/users/profile', { token: customerToken });
        assert.equal(profileRes.status, 200);

        // Simulate frontend cart add, quantity update, guest->user cart merge, and catalog reconciliation
        const storage = makeMemoryStorage();
        const product = catalogRes.body.products[0];
        const guestKey = cartUtils.GUEST_CART_STORAGE_KEY;
        const userKey = cartUtils.getUserCartKey({ _id: customerId, email: 'meera.cart@luxeaura.test' });

        cartUtils.writeCartToStorage(guestKey, [{ product, quantity: 1, selectedSize: '10' }], storage);
        const guestBag = cartUtils.readCartFromStorage(guestKey, storage);
        const mergedBag = cartUtils.mergeCartItems([], [...guestBag, { product, quantity: 1, selectedSize: '10' }]);
        cartUtils.writeCartToStorage(userKey, mergedBag, storage);
        const reconciled = cartUtils.reconcileItemsWithCatalog(
            cartUtils.readCartFromStorage(userKey, storage),
            catalogRes.body.products,
            catalogRes.body.totalProducts
        );
        assert.equal(reconciled.validBag.length, 1);
        assert.equal(reconciled.validBag[0].quantity, 2);

        // Customer checks My Orders and Admin checks Admin Orders (all scopes)
        const myOrdersRes = await apiJson('GET', '/api/orders/my-orders', { token: customerToken });
        assert.equal(myOrdersRes.status, 200);
        assert.equal(myOrdersRes.body.orders.length, 0);

        const adminConfirmedRes = await apiJson('GET', '/api/orders/admin/all?checkoutState=confirmed', { token: adminToken });
        assert.equal(adminConfirmedRes.status, 200);
        assert.equal(adminConfirmedRes.body.total, 0);
        assert.equal(adminConfirmedRes.body.orders.length, 0);

        const adminAllRes = await apiJson('GET', '/api/orders/admin/all', { token: adminToken });
        assert.equal(adminAllRes.status, 200);
        assert.equal(adminAllRes.body.total, 0);
        assert.equal(adminAllRes.body.orders.length, 0);
        assert.deepEqual(adminAllRes.body.summary, { confirmedCount: 0, unpaidOnlineCount: 0, totalAll: 0 });

        // Crucial invariant: zero Order records created and stock untouched
        assert.equal(orderCreateCallCount, 0);
        assert.equal(orderStore.size, 0);
        assert.equal(productStore.get('royal-solitaire-ring').stockQuantity, 5);
    });

    it('2. Razorpay create-order without an existing order and invalid/empty order payloads never insert Pending or Draft orders', async () => {
        // Missing or non-existent orderId on createRazorpayOrder must never create an order
        const missingOrderInit = await apiJson('POST', '/api/payments/razorpay/create-order', {
            token: customerToken,
            body: {}
        });
        assert.equal(missingOrderInit.status, 400);

        const unknownOrderInit = await apiJson('POST', '/api/payments/razorpay/create-order', {
            token: customerToken,
            body: { orderId: new mongoose.Types.ObjectId().toString() }
        });
        assert.equal(unknownOrderInit.status, 404);

        // Empty items or invalid POST /api/orders payloads must not create Draft/Pending orders
        const emptyOrderRes = await apiJson('POST', '/api/orders', {
            token: customerToken,
            body: { items: [], shippingAddress: buildShippingAddress(), paymentMethod: 'COD' }
        });
        assert.equal(emptyOrderRes.status, 400);

        const unauthOrderRes = await apiJson('POST', '/api/orders', {
            body: {
                items: [{ productId: 'royal-solitaire-ring', quantity: 1, selectedSize: '10' }],
                shippingAddress: buildShippingAddress(),
                paymentMethod: 'COD'
            }
        });
        assert.equal(unauthOrderRes.status, 401);

        assert.equal(orderCreateCallCount, 0);
        assert.equal(orderStore.size, 0);

        const adminAllRes = await apiJson('GET', '/api/orders/admin/all', { token: adminToken });
        assert.equal(adminAllRes.status, 200);
        assert.equal(adminAllRes.body.total, 0);
    });

    it('3. Admin Orders separates unpaid/failed Online checkouts from Confirmed & COD orders while Customer My Orders stays restricted', async () => {
        const orderModelUrl = pathToFileURL(
            path.resolve(__dirname, '../../frontend/src/app/models/order.model.ts')
        ).href;
        const orderModel = await import(orderModelUrl);

        // Explicit checkout #1: Online Pending (abandoned before Razorpay)
        const onlinePending = await apiJson('POST', '/api/orders', {
            token: customerToken,
            body: {
                items: [{ productId: 'royal-solitaire-ring', quantity: 1, selectedSize: '10' }],
                shippingAddress: buildShippingAddress(),
                paymentMethod: 'Online'
            }
        });
        assert.equal(onlinePending.status, 201);
        const pendingOrder = onlinePending.body.order;

        // Explicit checkout #2: Online Failed
        const onlineFail = await apiJson('POST', '/api/orders', {
            token: customerToken,
            body: {
                items: [{ productId: 'royal-solitaire-ring', quantity: 1, selectedSize: '12' }],
                shippingAddress: buildShippingAddress(),
                paymentMethod: 'Online'
            }
        });
        assert.equal(onlineFail.status, 201);
        const failOrderId = onlineFail.body.order._id;

        const initFail = await apiJson('POST', '/api/payments/razorpay/create-order', {
            token: customerToken,
            body: { orderId: failOrderId }
        });
        assert.equal(initFail.status, 200);
        await postRazorpayWebhook({
            event: 'payment.failed',
            payload: {
                payment: {
                    entity: {
                        id: 'pay_cart_fail_1',
                        order_id: initFail.body.razorpayOrderId,
                        amount: initFail.body.amount,
                        status: 'failed',
                        error_description: 'Cancelled by user'
                    }
                }
            }
        });
        const failedOrder = orderStore.get(failOrderId);
        assert.equal(failedOrder.paymentStatus, 'Failed');

        // Explicit checkout #3: COD order (Customer-visible & Confirmed/COD queue)
        const codOrderRes = await apiJson('POST', '/api/orders', {
            token: customerToken,
            body: {
                items: [{ productId: 'royal-solitaire-ring', quantity: 1, selectedSize: '10' }],
                shippingAddress: buildShippingAddress(),
                paymentMethod: 'COD'
            }
        });
        assert.equal(codOrderRes.status, 201);
        const codOrder = codOrderRes.body.order;

        // Customer My Orders must ONLY return the COD order
        const myOrdersRes = await apiJson('GET', '/api/orders/my-orders', { token: customerToken });
        assert.equal(myOrdersRes.status, 200);
        assert.equal(myOrdersRes.body.total, 1);
        assert.equal(myOrdersRes.body.orders[0]._id, codOrder._id);

        // Default Admin query (without checkoutState) also excludes unpaid/failed Online checkouts
        const adminDefaultRes = await apiJson(
            'GET',
            '/api/orders/admin/all?status=Pending',
            { token: adminToken }
        );
        assert.equal(adminDefaultRes.status, 200);
        assert.equal(adminDefaultRes.body.total, 1);
        assert.equal(adminDefaultRes.body.orders[0]._id, codOrder._id);

        // Admin Confirmed & COD scope excludes unpaid/failed Online checkouts
        const adminConfirmedRes = await apiJson(
            'GET',
            '/api/orders/admin/all?checkoutState=confirmed&search=Meera',
            { token: adminToken }
        );
        assert.equal(adminConfirmedRes.status, 200);
        assert.equal(adminConfirmedRes.body.total, 1);
        assert.equal(adminConfirmedRes.body.orders[0]._id, codOrder._id);
        assert.deepEqual(adminConfirmedRes.body.summary, {
            confirmedCount: 1,
            unpaidOnlineCount: 2,
            totalAll: 3
        });

        // Explicit checkoutState=all returns all 3 orders
        const adminAllScopeRes = await apiJson(
            'GET',
            '/api/orders/admin/all?checkoutState=all',
            { token: adminToken }
        );
        assert.equal(adminAllScopeRes.status, 200);
        assert.equal(adminAllScopeRes.body.total, 3);

        // Admin Pending Payment / Abandoned scope shows ONLY the 2 unpaid/failed Online checkouts
        const adminUnpaidRes = await apiJson(
            'GET',
            '/api/orders/admin/all?checkoutState=unpaid_online',
            { token: adminToken }
        );
        assert.equal(adminUnpaidRes.status, 200);
        assert.equal(adminUnpaidRes.body.total, 2);
        const unpaidIds = adminUnpaidRes.body.orders.map((o) => o._id);
        assert.ok(unpaidIds.includes(pendingOrder._id));
        assert.ok(unpaidIds.includes(failOrderId));
        assert.equal(unpaidIds.includes(codOrder._id), false);

        // Invalid checkoutState is rejected cleanly
        const invalidScopeRes = await apiJson(
            'GET',
            '/api/orders/admin/all?checkoutState=draft',
            { token: adminToken }
        );
        assert.equal(invalidScopeRes.status, 400);

        // Verify frontend order classification helpers
        assert.equal(orderModel.isCustomerVisibleOrder(codOrder), true);
        assert.equal(orderModel.isCustomerVisibleOrder(pendingOrder), false);
        assert.equal(orderModel.isCustomerVisibleOrder(failedOrder), false);

        assert.equal(orderModel.isUnpaidOnlineCheckoutOrder(codOrder), false);
        assert.equal(orderModel.isUnpaidOnlineCheckoutOrder(pendingOrder), true);
        assert.equal(orderModel.isUnpaidOnlineCheckoutOrder(failedOrder), true);

        assert.equal(orderModel.getUnpaidOnlineCheckoutLabel(codOrder), null);
        assert.equal(orderModel.getUnpaidOnlineCheckoutLabel(pendingOrder), 'Pending Payment');
        assert.equal(orderModel.getUnpaidOnlineCheckoutLabel(failedOrder), 'Abandoned · Payment Failed');
    });
});
