const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const mongoose = require('mongoose');

process.env.JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(48).toString('hex');
process.env.RATE_LIMIT_HMAC_KEY = process.env.RATE_LIMIT_HMAC_KEY || crypto.randomBytes(32).toString('hex');
process.env.RAZORPAY_KEY_ID = 'rzp_test_oms_key';
process.env.RAZORPAY_KEY_SECRET = 'test_oms_razorpay_secret_123456';
process.env.RAZORPAY_WEBHOOK_SECRET = 'test_oms_webhook_secret_123456';

const app = require('../src/app');
const User = require('../src/models/user');
const Admin = require('../src/models/admin');
const Product = require('../src/models/product');
const Order = require('../src/models/order');
const { signAuthToken } = require('../src/config/jwt');
const { setMailTransportForTest, sendOrderNotification } = require('../src/utils/emailService');
const {
    setRazorpayClientForTest,
    generateRazorpayPaymentSignature,
    generateRazorpayWebhookSignature
} = require('../src/utils/razorpay');
const { computeDashboardOrderAnalytics } = require('../src/controllers/adminController');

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
        if (key === '$expr') {
            // Supports { $eq: [{ $size: { $ifNull: ['$refunds', []] } }, expectedLen] }
            const expectedLen = cond?.$eq?.[1];
            const actualLen = Array.isArray(doc.refunds) ? doc.refunds.length : 0;
            if (actualLen !== expectedLen) return false;
            continue;
        }
        if (key === '$or') {
            if (!cond.some((sub) => matchesCondition(doc, sub))) return false;
            continue;
        }

        const val = getByPath(doc, key);
        if (cond && typeof cond === 'object' && !Array.isArray(cond) && !(cond instanceof Date) && !mongoose.isValidObjectId(cond)) {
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
            if (cond.$regex !== undefined) {
                const re = cond.$regex instanceof RegExp ? cond.$regex : new RegExp(cond.$regex, cond.$options || '');
                if (!re.test(String(val || ''))) return false;
            }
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
    // Locate elemMatch index if present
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

const customer1Id = '6b12985ad1c5ea2e31370001';
const customer2Id = '6b12985ad1c5ea2e31370002';
const adminId = '6b12985ad1c5ea2e31370099';

let server;
let baseUrl;
let customer1Token;
let customer2Token;
let adminToken;
let sentEmails = [];
let forceEmailFailure = false;

const wrapOrderDoc = (raw) => {
    if (!raw) return null;
    const doc = clone(raw);
    doc.populate = async (field) => {
        if (field === 'user' && doc.user && typeof doc.user === 'string') {
            const u = userStore.get(String(doc.user));
            if (u) {
                doc.user = { _id: u._id, name: u.name, email: u.email, mobile: u.mobile };
            }
        }
        return doc;
    };
    doc.save = async () => {
        const plain = clone(doc);
        if (plain.user && typeof plain.user === 'object' && plain.user._id) {
            plain.user = String(plain.user._id);
        }
        plain.updatedAt = new Date().toISOString();
        orderStore.set(String(plain._id), plain);
        return doc;
    };
    return doc;
};

const makeOrderQuery = (resultOrList, isArray = false) => {
    const hydrate = (item) => wrapOrderDoc(item);
    const applyPop = (val) => {
        if (isArray) {
            return val.map((d) => {
                const cloned = clone(d);
                const u = userStore.get(String(cloned.user));
                if (u) cloned.user = { _id: u._id, name: u.name, email: u.email, mobile: u.mobile };
                return cloned;
            });
        }
        if (!val) return null;
        const cloned = wrapOrderDoc(val);
        const u = userStore.get(String(cloned.user));
        if (u) cloned.user = { _id: u._id, name: u.name, email: u.email, mobile: u.mobile };
        return cloned;
    };

    let current = clone(resultOrList);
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
        then: (resolve, reject) => {
            const output = isArray ? current : (current && current.save ? current : hydrate(current));
            return Promise.resolve(output).then(resolve, reject);
        }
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
    recipientName: 'Aanya Sharma',
    mobile: '9876543210',
    address: '12 Johari Bazaar',
    city: 'Jaipur',
    state: 'Rajasthan',
    pincode: '302003',
    country: 'India'
});

describe('LuxeAura Complete Order Management System (Phases 2–15)', () => {
    before(async () => {
        userStore.set(customer1Id, {
            _id: customer1Id,
            name: 'Aanya Sharma',
            email: 'aanya@luxeaura.test',
            mobile: '9876543210',
            role: 'user',
            isActive: true
        });
        userStore.set(customer2Id, {
            _id: customer2Id,
            name: 'Vikram Rathore',
            email: 'vikram@luxeaura.test',
            mobile: '9123456789',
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
            select: async () => {
                return Array.from(userStore.values()).filter((u) => matchesCondition(u, filter));
            }
        });
        Admin.findById = (id) => ({
            select: async () => {
                if (String(id) === adminId) {
                    return {
                        _id: adminId,
                        name: 'Atelier Admin',
                        email: 'admin@luxeaura.test',
                        role: 'admin',
                        isActive: true
                    };
                }
                return null;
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
            return wrapOrderDoc(doc);
        };
        Order.find = (filter = {}) => {
            const list = Array.from(orderStore.values()).filter((o) => matchesCondition(o, filter));
            return makeOrderQuery(list, true);
        };
        Order.countDocuments = async (filter = {}) => {
            return Array.from(orderStore.values()).filter((o) => matchesCondition(o, filter)).length;
        };
        Order.findById = (id) => {
            const doc = orderStore.get(String(id)) || null;
            return makeOrderQuery(doc, false);
        };
        Order.findOne = (filter) => {
            const doc = Array.from(orderStore.values()).find((o) => matchesCondition(o, filter)) || null;
            return makeOrderQuery(doc, false);
        };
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

        setMailTransportForTest({
            sendMail: async (mailOptions) => {
                if (forceEmailFailure) {
                    throw new Error('Simulated SMTP outage');
                }
                sentEmails.push({
                    to: mailOptions.to,
                    subject: mailOptions.subject,
                    text: mailOptions.text
                });
                return { messageId: `msg_${sentEmails.length}` };
            }
        });

        let rzpOmsCounter = 0;
        setRazorpayClientForTest({
            orders: {
                create: async (params) => {
                    rzpOmsCounter += 1;
                    return {
                        id: `order_rzp_oms_${rzpOmsCounter}`,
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
        sentEmails = [];
        forceEmailFailure = false;

        productStore.set('ring-01', {
            _id: new mongoose.Types.ObjectId().toString(),
            id: 'ring-01',
            title: 'Chandrakala Solitaire Ring',
            category: 'Rings',
            categorySlug: 'rings',
            priceINR: 50000,
            image: 'https://example.com/ring.jpg',
            availability: 'In Stock',
            availableSizes: ['10', '12', '14', '16'],
            stockQuantity: 5,
            inventoryConfigured: true,
            inventoryLogs: [],
            isActive: true
        });

        productStore.set('bangle-01', {
            _id: new mongoose.Types.ObjectId().toString(),
            id: 'bangle-01',
            title: 'Kundan Heritage Bangle',
            category: 'Bangles',
            categorySlug: 'bangles',
            priceINR: 80000,
            image: 'https://example.com/bangle.jpg',
            availability: 'In Stock',
            availableSizes: ['2.4', '2.6'],
            stockQuantity: 2,
            inventoryConfigured: true,
            inventoryLogs: [],
            isActive: true
        });

        productStore.set('unconfigured-01', {
            _id: new mongoose.Types.ObjectId().toString(),
            id: 'unconfigured-01',
            title: 'Legacy Unconfigured Necklace',
            category: 'Necklaces',
            categorySlug: 'necklaces',
            priceINR: 120000,
            image: 'https://example.com/neck.jpg',
            availability: 'In Stock',
            availableSizes: [],
            stockQuantity: null,
            inventoryConfigured: false,
            inventoryLogs: [],
            isActive: true
        });
    });

    it('1–3. Inventory setup requirement, selected jewellery size persistence, and atomic stock deduction', async () => {
        // Unconfigured product is blocked until admin configures stock
        const unconfiguredRes = await apiJson('POST', '/api/orders', {
            token: customer1Token,
            body: {
                items: [{ productId: 'unconfigured-01', quantity: 1 }],
                shippingAddress: buildShippingAddress(),
                paymentMethod: 'COD'
            }
        });
        assert.equal(unconfiguredRes.status, 400);
        assert.equal(unconfiguredRes.body.code, 'INVENTORY_SETUP_REQUIRED');

        // Admin configures inventory via API
        const setupRes = await apiJson('PATCH', '/api/products/unconfigured-01/inventory', {
            token: adminToken,
            body: { stockQuantity: 3, reason: 'Initial vault audit' }
        });
        assert.equal(setupRes.status, 200);
        assert.equal(setupRes.body.product.stockQuantity, 3);
        assert.equal(setupRes.body.product.inventoryLogs.length, 1);

        // Missing size for multi-size ring is rejected
        const missingSizeRes = await apiJson('POST', '/api/orders', {
            token: customer1Token,
            body: {
                items: [{ productId: 'ring-01', quantity: 1 }],
                shippingAddress: buildShippingAddress(),
                paymentMethod: 'COD'
            }
        });
        assert.equal(missingSizeRes.status, 400);

        // Valid multi-size order persists selectedSize and atomically deducts stock
        const orderRes = await apiJson('POST', '/api/orders', {
            token: customer1Token,
            body: {
                items: [
                    { productId: 'ring-01', quantity: 1, selectedSize: '12' },
                    { productId: 'ring-01', quantity: 2, selectedSize: '14' }
                ],
                shippingAddress: buildShippingAddress(),
                paymentMethod: 'COD'
            }
        });
        assert.equal(orderRes.status, 201);
        assert.equal(orderRes.body.order.items.length, 2);
        assert.equal(orderRes.body.order.items[0].selectedSize, '12');
        assert.equal(orderRes.body.order.items[1].selectedSize, '14');
        assert.equal(orderRes.body.order.inventoryDeducted, true);
        assert.equal(productStore.get('ring-01').stockQuantity, 2); // 5 - 3 = 2
    });

    it('4. Concurrent purchase protection prevents overselling', async () => {
        // bangle-01 has stockQuantity = 2; two simultaneous customers each ask for 2
        const [res1, res2] = await Promise.all([
            apiJson('POST', '/api/orders', {
                token: customer1Token,
                body: {
                    items: [{ productId: 'bangle-01', quantity: 2, selectedSize: '2.4' }],
                    shippingAddress: buildShippingAddress(),
                    paymentMethod: 'COD'
                }
            }),
            apiJson('POST', '/api/orders', {
                token: customer2Token,
                body: {
                    items: [{ productId: 'bangle-01', quantity: 2, selectedSize: '2.6' }],
                    shippingAddress: buildShippingAddress(),
                    paymentMethod: 'COD'
                }
            })
        ]);

        const statuses = [res1.status, res2.status].sort();
        assert.equal(statuses[0], 201);
        assert.ok([400, 409].includes(statuses[1]));
        assert.equal(productStore.get('bangle-01').stockQuantity, 0);
    });

    it('5. Stock restores exactly once on cancellation (even under concurrent cancel requests)', async () => {
        const created = await apiJson('POST', '/api/orders', {
            token: customer1Token,
            body: {
                items: [{ productId: 'bangle-01', quantity: 2, selectedSize: '2.4' }],
                shippingAddress: buildShippingAddress(),
                paymentMethod: 'COD'
            }
        });
        assert.equal(created.status, 201);
        assert.equal(productStore.get('bangle-01').stockQuantity, 0);

        const orderId = created.body.order._id;
        const [c1, c2] = await Promise.all([
            apiJson('PATCH', `/api/orders/${orderId}/cancel`, {
                token: customer1Token,
                body: { reason: 'Changed my mind' }
            }),
            apiJson('PATCH', `/api/orders/${orderId}/cancel`, {
                token: customer1Token,
                body: { reason: 'Duplicate click' }
            })
        ]);

        assert.equal([c1.status, c2.status].filter((s) => s === 200).length, 1);
        assert.equal(productStore.get('bangle-01').stockQuantity, 2); // Restored exactly once!
        assert.equal(orderStore.get(orderId).inventoryRestored, true);
    });

    it('6. COD workflow & COD collection: delivery does not mark Paid, cannot duplicate or exceed payable', async () => {
        const created = await apiJson('POST', '/api/orders', {
            token: customer1Token,
            body: {
                items: [{ productId: 'ring-01', quantity: 1, selectedSize: '12' }],
                shippingAddress: buildShippingAddress(),
                paymentMethod: 'COD'
            }
        });
        const orderId = created.body.order._id;

        for (const nextStatus of ['Confirmed', 'Processing', 'Shipped', 'Delivered']) {
            const stepRes = await apiJson('PATCH', `/api/orders/admin/${orderId}/status`, {
                token: adminToken,
                body: { status: nextStatus, reason: `Move to ${nextStatus}` }
            });
            assert.equal(stepRes.status, 200);
        }

        // Delivery alone must NOT mark COD payment as Paid
        assert.equal(orderStore.get(orderId).orderStatus, 'Delivered');
        assert.equal(orderStore.get(orderId).paymentStatus, 'Pending');

        // Reject collection above payable amount
        const overRes = await apiJson('POST', `/api/orders/admin/${orderId}/cod-collection`, {
            token: adminToken,
            body: { collectedAmount: 60000 }
        });
        assert.equal(overRes.status, 400);

        // Record valid COD collection
        const collectRes = await apiJson('POST', `/api/orders/admin/${orderId}/cod-collection`, {
            token: adminToken,
            body: { collectedAmount: 50000, notes: 'Settled by courier' }
        });
        assert.equal(collectRes.status, 200);
        assert.equal(collectRes.body.order.paymentStatus, 'Paid');
        assert.equal(collectRes.body.order.codCollection.collected, true);
        assert.equal(collectRes.body.order.codCollection.collectedAmount, 50000);

        // Duplicate collection is blocked
        const dupRes = await apiJson('POST', `/api/orders/admin/${orderId}/cod-collection`, {
            token: adminToken,
            body: { collectedAmount: 50000 }
        });
        assert.equal(dupRes.status, 409);
    });

    it('7. Paid Online cancellation auto-creates Pending refund, partial/full refunds validated, cannot exceed paid', async () => {
        const created = await apiJson('POST', '/api/orders', {
            token: customer1Token,
            body: {
                items: [{ productId: 'ring-01', quantity: 1, selectedSize: '12' }],
                shippingAddress: buildShippingAddress(),
                paymentMethod: 'Online'
            }
        });
        const orderId = created.body.order._id;

        // Create Razorpay order and verify HMAC-SHA256 payment signature
        const initRes = await apiJson('POST', '/api/payments/razorpay/create-order', {
            token: customer1Token,
            body: { orderId }
        });
        assert.equal(initRes.status, 200);

        const validSig = generateRazorpayPaymentSignature({
            razorpayOrderId: initRes.body.razorpayOrderId,
            razorpayPaymentId: 'pay_oms_001',
            keySecret: process.env.RAZORPAY_KEY_SECRET
        });
        const verifyRes = await apiJson('POST', '/api/payments/razorpay/verify', {
            token: customer1Token,
            body: {
                orderId,
                razorpay_order_id: initRes.body.razorpayOrderId,
                razorpay_payment_id: 'pay_oms_001',
                razorpay_signature: validSig
            }
        });
        assert.equal(verifyRes.status, 200);
        assert.equal(orderStore.get(orderId).paymentStatus, 'Paid');
        assert.equal(orderStore.get(orderId).orderStatus, 'Confirmed');

        // Customer cancels Paid Online order -> auto-creates Pending refund record
        const cancelRes = await apiJson('PATCH', `/api/orders/${orderId}/cancel`, {
            token: customer1Token,
            body: { reason: 'Wrong ring size' }
        });
        assert.equal(cancelRes.status, 200);
        assert.equal(cancelRes.body.order.orderStatus, 'Cancelled');
        assert.equal(cancelRes.body.order.refundStatus, 'Pending');
        assert.equal(cancelRes.body.order.refunds.length, 1);
        const refId = cancelRes.body.order.refunds[0].refundId;

        // Cannot create another refund exceeding remaining paid amount (0 remaining while 50000 is Pending)
        const exceedRes = await apiJson('POST', `/api/orders/admin/${orderId}/refunds`, {
            token: adminToken,
            body: { amount: 1000, reason: 'Extra refund', method: 'Razorpay Manual' }
        });
        assert.equal(exceedRes.status, 400);

        // Cannot mark Refunded without transactionRef
        const missingTxRef = await apiJson('PATCH', `/api/orders/admin/${orderId}/refunds/${refId}`, {
            token: adminToken,
            body: { status: 'Refunded' }
        });
        assert.equal(missingTxRef.status, 400);

        // Mark Processing -> Refunded with transactionRef
        const procRes = await apiJson('PATCH', `/api/orders/admin/${orderId}/refunds/${refId}`, {
            token: adminToken,
            body: { status: 'Processing', transactionRef: 'REF_PROC_1' }
        });
        assert.equal(procRes.status, 200);

        const doneRes = await apiJson('PATCH', `/api/orders/admin/${orderId}/refunds/${refId}`, {
            token: adminToken,
            body: { status: 'Refunded', transactionRef: 'rfnd_oms_999' }
        });
        assert.equal(doneRes.status, 200);
        assert.equal(doneRes.body.order.refundStatus, 'Refunded');
        assert.equal(doneRes.body.order.paymentStatus, 'Refunded');
    });

    it('8. Partial refunds on active paid order subtract from paid amount and enforce cap', async () => {
        const created = await apiJson('POST', '/api/orders', {
            token: customer1Token,
            body: {
                items: [{ productId: 'ring-01', quantity: 1, selectedSize: '12' }],
                shippingAddress: buildShippingAddress(),
                paymentMethod: 'Online'
            }
        });
        const orderId = created.body.order._id;
        orderStore.get(orderId).paymentStatus = 'Paid';
        orderStore.get(orderId).orderStatus = 'Confirmed';

        const r1 = await apiJson('POST', `/api/orders/admin/${orderId}/refunds`, {
            token: adminToken,
            body: {
                amount: 10000,
                reason: 'Goodwill clasp adjustment refund',
                method: 'Bank Transfer',
                status: 'Refunded',
                transactionRef: 'NEFT_001'
            }
        });
        assert.equal(r1.status, 201);
        assert.equal(r1.body.order.paymentStatus, 'Paid'); // Still partially paid

        const rTooMuch = await apiJson('POST', `/api/orders/admin/${orderId}/refunds`, {
            token: adminToken,
            body: {
                amount: 45000, // 10000 + 45000 > 50000
                reason: 'Exceeds paid',
                method: 'Bank Transfer'
            }
        });
        assert.equal(rTooMuch.status, 400);
    });

    it('9. Late Razorpay payment webhook after cancellation records payment, flags refund review, keeps order Cancelled', async () => {
        const created = await apiJson('POST', '/api/orders', {
            token: customer1Token,
            body: {
                items: [{ productId: 'ring-01', quantity: 1, selectedSize: '10' }],
                shippingAddress: buildShippingAddress(),
                paymentMethod: 'Online'
            }
        });
        const orderId = created.body.order._id;

        const initRes = await apiJson('POST', '/api/payments/razorpay/create-order', {
            token: customer1Token,
            body: { orderId }
        });
        assert.equal(initRes.status, 200);

        // Customer cancels before Razorpay capture arrives
        const cancelRes = await apiJson('PATCH', `/api/orders/${orderId}/cancel`, {
            token: customer1Token,
            body: { reason: 'Aborted checkout' }
        });
        assert.equal(cancelRes.status, 200);
        assert.equal(productStore.get('ring-01').stockQuantity, 5); // Restored

        // Late verified Razorpay webhook payment.captured arrives!
        const whRes = await postRazorpayWebhook({
            event: 'payment.captured',
            payload: {
                payment: {
                    entity: {
                        id: 'pay_late_oms_777',
                        order_id: initRes.body.razorpayOrderId,
                        amount: initRes.body.amount,
                        currency: 'INR',
                        status: 'captured',
                        method: 'card',
                        acquirer_data: { auth_code: 'CC987' }
                    }
                }
            }
        });
        assert.equal(whRes.status, 200);
        assert.equal(whRes.body.latePayment, true);

        const ord = orderStore.get(orderId);
        assert.equal(ord.orderStatus, 'Cancelled'); // Never reopened
        assert.equal(ord.paymentStatus, 'Paid'); // Verified payment recorded
        assert.equal(ord.latePaymentReview.flagged, true);
        assert.equal(ord.refundStatus, 'Pending');
        assert.equal(ord.refunds.length, 1);
    });

    it('10. Order status history, cancelled recovery workflow, tracking validation, ownership & admin auth', async () => {
        const created = await apiJson('POST', '/api/orders', {
            token: customer1Token,
            body: {
                items: [{ productId: 'ring-01', quantity: 1, selectedSize: '12' }],
                shippingAddress: buildShippingAddress(),
                paymentMethod: 'COD'
            }
        });
        const orderId = created.body.order._id;

        // Customer 2 cannot read or cancel Customer 1's order
        assert.equal((await apiJson('GET', `/api/orders/${orderId}`, { token: customer2Token })).status, 404);
        assert.equal((await apiJson('GET', `/api/orders/${orderId}/history`, { token: customer2Token })).status, 404);
        assert.equal((await apiJson('PATCH', `/api/orders/${orderId}/cancel`, { token: customer2Token })).status, 404);

        // Customer cannot call Admin endpoints
        assert.equal((await apiJson('GET', '/api/orders/admin/all', { token: customer1Token })).status, 403);
        assert.equal(
            (await apiJson('PATCH', `/api/orders/admin/${orderId}/status`, {
                token: customer1Token,
                body: { status: 'Confirmed' }
            })).status,
            403
        );

        // Tracking URL validation rejects javascript: URL
        const badTrack = await apiJson('PATCH', `/api/orders/admin/${orderId}/tracking`, {
            token: adminToken,
            body: {
                courierName: 'Sequel',
                trackingNumber: 'SEQ1',
                trackingUrl: 'javascript:alert(1)'
            }
        });
        assert.equal(badTrack.status, 400);

        const goodTrack = await apiJson('PATCH', `/api/orders/admin/${orderId}/tracking`, {
            token: adminToken,
            body: {
                courierName: 'Sequel',
                trackingNumber: 'SEQ100',
                trackingUrl: 'https://track.sequel.test/SEQ100',
                shippingNotes: 'Vault sealed'
            }
        });
        assert.equal(goodTrack.status, 200);

        // Cancel via admin -> normal status update cannot restore Cancelled, must use recovery workflow
        await apiJson('POST', `/api/orders/admin/${orderId}/cancel`, {
            token: adminToken,
            body: { reason: 'Address verification hold' }
        });
        assert.equal(productStore.get('ring-01').stockQuantity, 5);

        const blockedNormalRestore = await apiJson('PATCH', `/api/orders/admin/${orderId}/status`, {
            token: adminToken,
            body: { status: 'Pending' }
        });
        assert.equal(blockedNormalRestore.status, 400);

        // Authorized recovery restores to Pending and re-deducts inventory
        const recoverRes = await apiJson('POST', `/api/orders/admin/${orderId}/recover`, {
            token: adminToken,
            body: { reason: 'Customer verified address over phone', targetStatus: 'Pending' }
        });
        assert.equal(recoverRes.status, 200);
        assert.equal(recoverRes.body.order.orderStatus, 'Pending');
        assert.equal(productStore.get('ring-01').stockQuantity, 4);

        // History contains chronological audit events
        const histRes = await apiJson('GET', `/api/orders/${orderId}/history`, { token: customer1Token });
        assert.equal(histRes.status, 200);
        assert.ok(histRes.body.timeline.length >= 4);
    });

    it('11. Dashboard revenue calculations follow financial safety rules', () => {
        const analytics = computeDashboardOrderAnalytics([
            // Active Online Paid with ₹5,000 partial refund -> value 50000, paid 50000, net 45000
            {
                orderStatus: 'Confirmed',
                paymentMethod: 'Online',
                paymentStatus: 'Paid',
                totalAmount: 50000,
                refunds: [{ amount: 5000, status: 'Refunded' }],
                createdAt: '2026-12-01T10:00:00Z'
            },
            // Active Online Pending -> value 30000, paid 0
            {
                orderStatus: 'Pending',
                paymentMethod: 'Online',
                paymentStatus: 'Pending',
                totalAmount: 30000,
                refunds: [],
                createdAt: '2026-12-01T11:00:00Z'
            },
            // Delivered COD NOT collected -> value 20000, paid 0
            {
                orderStatus: 'Delivered',
                paymentMethod: 'COD',
                paymentStatus: 'Pending',
                codCollection: { collected: false, collectedAmount: 0 },
                totalAmount: 20000,
                refunds: [],
                createdAt: '2026-12-02T10:00:00Z'
            },
            // Delivered COD collected -> value 40000, paid 40000
            {
                orderStatus: 'Delivered',
                paymentMethod: 'COD',
                paymentStatus: 'Paid',
                codCollection: { collected: true, collectedAmount: 40000 },
                totalAmount: 40000,
                refunds: [],
                createdAt: '2026-12-02T12:00:00Z'
            },
            // Cancelled order -> excluded from orderValue & paidRevenue
            {
                orderStatus: 'Cancelled',
                paymentMethod: 'Online',
                paymentStatus: 'Refunded',
                totalAmount: 90000,
                refunds: [{ amount: 90000, status: 'Refunded' }],
                createdAt: '2026-12-02T13:00:00Z'
            }
        ]);

        assert.equal(analytics.orderStats.totalOrders, 5);
        assert.equal(analytics.orderStats.cancelledOrders, 1);
        assert.equal(analytics.orderStats.paidOnlineOrders, 1);
        assert.equal(analytics.orderStats.codCollections, 1);
        assert.equal(analytics.revenueStats.orderValue, 140000);
        assert.equal(analytics.revenueStats.paidRevenue, 90000);
        assert.equal(analytics.revenueStats.netRevenue, 85000);
        assert.equal(analytics.revenueStats.completedRefundsAmount, 95000);
    });

    it('12. Duplicate email prevention & email failure resilience', async () => {
        const fakeOrder = {
            _id: new mongoose.Types.ObjectId().toString(),
            orderNumber: 'LA_EMAIL_01',
            orderStatus: 'Confirmed',
            paymentMethod: 'Online',
            paymentStatus: 'Paid',
            totalAmount: 50000,
            items: [{ productName: 'Solitaire Ring', selectedSize: '12', quantity: 1, unitPrice: 50000, subtotal: 50000 }],
            notificationLog: []
        };
        orderStore.set(fakeOrder._id, fakeOrder);

        const firstSend = await sendOrderNotification({
            OrderModel: Order,
            order: fakeOrder,
            recipientEmail: 'aanya@luxeaura.test',
            customerName: 'Aanya',
            eventType: 'ORDER_CONFIRMED',
            eventKey: `ORDER_CONFIRMED:${fakeOrder._id}`
        });
        assert.equal(firstSend.sent, true);
        assert.equal(sentEmails.length, 1);

        // Second identical event is deduplicated
        const secondSend = await sendOrderNotification({
            OrderModel: Order,
            order: fakeOrder,
            recipientEmail: 'aanya@luxeaura.test',
            customerName: 'Aanya',
            eventType: 'ORDER_CONFIRMED',
            eventKey: `ORDER_CONFIRMED:${fakeOrder._id}`
        });
        assert.equal(secondSend.sent, false);
        assert.equal(secondSend.deduplicated, true);
        assert.equal(sentEmails.length, 1);

        // Email failure never throws or breaks order creation
        forceEmailFailure = true;
        const orderRes = await apiJson('POST', '/api/orders', {
            token: customer2Token,
            body: {
                items: [{ productId: 'ring-01', quantity: 1, selectedSize: '16' }],
                shippingAddress: buildShippingAddress(),
                paymentMethod: 'COD'
            }
        });
        assert.equal(orderRes.status, 201);
    });
});
