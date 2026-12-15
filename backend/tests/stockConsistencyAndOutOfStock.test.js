const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const mongoose = require('mongoose');

process.env.JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(48).toString('hex');
process.env.RATE_LIMIT_HMAC_KEY = process.env.RATE_LIMIT_HMAC_KEY || crypto.randomBytes(32).toString('hex');
process.env.RAZORPAY_KEY_ID = 'rzp_test_stock_key';
process.env.RAZORPAY_KEY_SECRET = 'test_stock_razorpay_secret_key';
process.env.RAZORPAY_WEBHOOK_SECRET = 'test_stock_razorpay_webhook_secret';

const app = require('../src/app');
const User = require('../src/models/user');
const Admin = require('../src/models/admin');
const Product = require('../src/models/product');
const Order = require('../src/models/order');
const { signAuthToken } = require('../src/config/jwt');
const { setMailTransportForTest } = require('../src/utils/emailService');
const {
    setRazorpayClientForTest,
    generateRazorpayPaymentSignature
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

const matchesCondition = (doc, filter = {}) => {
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
        if (
            cond &&
            typeof cond === 'object' &&
            !Array.isArray(cond) &&
            !(cond instanceof Date) &&
            !mongoose.isValidObjectId(cond) &&
            !(cond instanceof RegExp)
        ) {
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
const origAdminFindById = Admin.findById;
const origProductFind = Product.find;
const origProductCountDocuments = Product.countDocuments;
const origProductFindOne = Product.findOne;
const origProductFindOneAndUpdate = Product.findOneAndUpdate;
const origProductUpdateOne = Product.updateOne;
const origOrderCreate = Order.create;
const origOrderFindById = Order.findById;
const origOrderFindOne = Order.findOne;
const origOrderFindOneAndUpdate = Order.findOneAndUpdate;
const origOrderUpdateOne = Order.updateOne;

const customerId = '6b12985ad1c5ea2e31390101';
const adminId = '6b12985ad1c5ea2e31390199';

let server;
let baseUrl;
let customerToken;
let adminToken;

const makeProductQuery = (list) => {
    let current = clone(list);
    const chain = {
        sort: () => chain,
        skip: (n) => {
            current = current.slice(n);
            return chain;
        },
        limit: (n) => {
            current = current.slice(0, n);
            return chain;
        },
        then: (resolve, reject) => Promise.resolve(current).then(resolve, reject)
    };
    return chain;
};

const makeOrderQuery = (result) => {
    let current = result ? clone(result) : null;
    const applyPop = (val) => {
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
    return { status: res.status, headers: res.headers, body: data };
};

const buildShippingAddress = () => ({
    recipientName: 'Meera Nair',
    mobile: '9876543210',
    address: '12 Johari Bazaar',
    city: 'Jaipur',
    state: 'Rajasthan',
    pincode: '302003',
    country: 'India'
});

describe('Product Stock Consistency & Order Lifecycle Sync', () => {
    before(async () => {
        userStore.set(customerId, {
            _id: customerId,
            name: 'Meera Nair',
            email: 'meera.stock@luxeaura.test',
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

        Admin.findById = (id) => ({
            select: async () =>
                String(id) === adminId
                    ? { _id: adminId, name: 'Admin', email: 'admin@luxeaura.test', role: 'admin', isActive: true }
                    : null
        });

        Product.find = (filter = {}) => {
            const list = Array.from(productStore.values()).filter((p) => matchesCondition(p, filter));
            return makeProductQuery(list);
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
            applyUpdate(doc, update);
            return clone(doc);
        };
        Product.updateOne = async (filter, update) => {
            const doc = Array.from(productStore.values()).find((p) => matchesCondition(p, filter));
            if (!doc) return { matchedCount: 0, modifiedCount: 0 };
            applyUpdate(doc, update);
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
        Order.findById = (id) => makeOrderQuery(orderStore.get(String(id)) || null);
        Order.findOne = (filter) =>
            makeOrderQuery(Array.from(orderStore.values()).find((o) => matchesCondition(o, filter)) || null);
        Order.findOneAndUpdate = (filter, update) => {
            const doc = Array.from(orderStore.values()).find((o) => matchesCondition(o, filter));
            if (!doc) return makeOrderQuery(null);
            applyUpdate(doc, update);
            return makeOrderQuery(doc);
        };
        Order.updateOne = async (filter, update) => {
            const doc = Array.from(orderStore.values()).find((o) => matchesCondition(o, filter));
            if (!doc) return { matchedCount: 0, modifiedCount: 0 };
            applyUpdate(doc, update);
            return { matchedCount: 1, modifiedCount: 1 };
        };

        setMailTransportForTest({ sendMail: async () => ({ messageId: 'mock-stock-msg' }) });
        let rzpCounter = 0;
        setRazorpayClientForTest({
            orders: {
                create: async (params) => {
                    rzpCounter += 1;
                    return {
                        id: `order_rzp_stock_${rzpCounter}`,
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
        Admin.findById = origAdminFindById;
        Product.find = origProductFind;
        Product.countDocuments = origProductCountDocuments;
        Product.findOne = origProductFindOne;
        Product.findOneAndUpdate = origProductFindOneAndUpdate;
        Product.updateOne = origProductUpdateOne;
        Order.create = origOrderCreate;
        Order.findById = origOrderFindById;
        Order.findOne = origOrderFindOne;
        Order.findOneAndUpdate = origOrderFindOneAndUpdate;
        Order.updateOne = origOrderUpdateOne;
        if (server) await new Promise((resolve) => server.close(resolve));
    });

    beforeEach(() => {
        productStore.clear();
        orderStore.clear();

        productStore.set('solitaire-1', {
            _id: new mongoose.Types.ObjectId().toString(),
            id: 'solitaire-1',
            title: 'Jaipur Solitaire Ring',
            category: 'Rings',
            priceINR: 75000,
            image: 'https://example.com/ring.jpg',
            availability: 'In Stock',
            availableSizes: [],
            stockQuantity: 1,
            inventoryConfigured: true,
            inventoryLogs: [],
            isActive: true
        });

        productStore.set('neg-stock-1', {
            _id: new mongoose.Types.ObjectId().toString(),
            id: 'neg-stock-1',
            title: 'Legacy Negative Stock Pendant',
            category: 'Pendants',
            priceINR: 35000,
            image: 'https://example.com/pendant.jpg',
            availability: 'In Stock',
            availableSizes: [],
            stockQuantity: -2,
            inventoryConfigured: true,
            inventoryLogs: [],
            isActive: true
        });
    });

    it('1. GET /api/products and GET /api/products/:id return stock, inStock, and no-cache headers', async () => {
        const listRes = await apiJson('GET', '/api/products');
        assert.equal(listRes.status, 200);
        assert.match(listRes.headers.get('cache-control') || '', /no-store/i);
        assert.equal(listRes.headers.get('pragma'), 'no-cache');

        const solitaire = listRes.body.products.find((p) => p.id === 'solitaire-1');
        assert.equal(solitaire.stock, 1);
        assert.equal(solitaire.stockQuantity, 1);
        assert.equal(solitaire.inStock, true);

        const neg = listRes.body.products.find((p) => p.id === 'neg-stock-1');
        assert.equal(neg.stock, -2);
        assert.equal(neg.inStock, false);

        const detailRes = await apiJson('GET', '/api/products/solitaire-1');
        assert.equal(detailRes.status, 200);
        assert.match(detailRes.headers.get('cache-control') || '', /no-store/i);
        assert.equal(detailRes.body.product.stock, 1);
        assert.equal(detailRes.body.product.inStock, true);
    });

    it('2. Order creation + confirmation drops stock to 0 across product APIs, and cancellation restores stock above 0', async () => {
        // Place Online order for last unit -> stock immediately drops to 0
        const createRes = await apiJson('POST', '/api/orders', {
            token: customerToken,
            body: {
                items: [{ productId: 'solitaire-1', quantity: 1 }],
                shippingAddress: buildShippingAddress(),
                paymentMethod: 'Online'
            }
        });
        assert.equal(createRes.status, 201);
        const orderId = createRes.body.order._id;

        const rzpInit = await apiJson('POST', '/api/payments/razorpay/create-order', {
            token: customerToken,
            body: { orderId }
        });
        assert.equal(rzpInit.status, 200);

        const validSig = generateRazorpayPaymentSignature({
            razorpayOrderId: rzpInit.body.razorpayOrderId,
            razorpayPaymentId: 'pay_stock_confirm_1',
            keySecret: process.env.RAZORPAY_KEY_SECRET
        });
        const verifyRes = await apiJson('POST', '/api/payments/razorpay/verify', {
            token: customerToken,
            body: {
                orderId,
                razorpay_order_id: rzpInit.body.razorpayOrderId,
                razorpay_payment_id: 'pay_stock_confirm_1',
                razorpay_signature: validSig
            }
        });
        assert.equal(verifyRes.status, 200);
        assert.equal(verifyRes.body.order.orderStatus, 'Confirmed');

        // Subsequent GET /api/products and GET /api/products/:id return stock: 0 & inStock: false
        const afterConfirmList = await apiJson('GET', '/api/products');
        const solitaireAfterConfirm = afterConfirmList.body.products.find((p) => p.id === 'solitaire-1');
        assert.equal(solitaireAfterConfirm.stock, 0);
        assert.equal(solitaireAfterConfirm.stockQuantity, 0);
        assert.equal(solitaireAfterConfirm.inStock, false);

        const afterConfirmDetail = await apiJson('GET', '/api/products/solitaire-1');
        assert.equal(afterConfirmDetail.body.product.stock, 0);
        assert.equal(afterConfirmDetail.body.product.inStock, false);

        // New order attempt while stock === 0 is rejected with OUT_OF_STOCK
        const oosOrderRes = await apiJson('POST', '/api/orders', {
            token: customerToken,
            body: {
                items: [{ productId: 'solitaire-1', quantity: 1 }],
                shippingAddress: buildShippingAddress(),
                paymentMethod: 'COD'
            }
        });
        assert.equal(oosOrderRes.status, 400);
        assert.equal(oosOrderRes.body.code, 'OUT_OF_STOCK');

        // Cancel order -> restores stock above 0
        const cancelRes = await apiJson('POST', `/api/orders/${orderId}/cancel`, {
            token: customerToken,
            body: { reason: 'Changed my mind' }
        });
        assert.equal(cancelRes.status, 200);

        // Subsequent GET /api/products and GET /api/products/:id return restored stock: 1 & inStock: true
        const afterCancelList = await apiJson('GET', '/api/products');
        const solitaireAfterCancel = afterCancelList.body.products.find((p) => p.id === 'solitaire-1');
        assert.equal(solitaireAfterCancel.stock, 1);
        assert.equal(solitaireAfterCancel.stockQuantity, 1);
        assert.equal(solitaireAfterCancel.inStock, true);

        const afterCancelDetail = await apiJson('GET', '/api/products/solitaire-1');
        assert.equal(afterCancelDetail.body.product.stock, 1);
        assert.equal(afterCancelDetail.body.product.inStock, true);
    });

    it('3. Negative stock product is blocked as OUT_OF_STOCK on order creation', async () => {
        const res = await apiJson('POST', '/api/orders', {
            token: customerToken,
            body: {
                items: [{ productId: 'neg-stock-1', quantity: 1 }],
                shippingAddress: buildShippingAddress(),
                paymentMethod: 'COD'
            }
        });
        assert.equal(res.status, 400);
        assert.equal(res.body.code, 'OUT_OF_STOCK');
        assert.equal(res.body.outOfStockItems[0].code, 'OUT_OF_STOCK');
    });
});
