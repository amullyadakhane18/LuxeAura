const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const mongoose = require('mongoose');

process.env.JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(48).toString('hex');
process.env.RATE_LIMIT_HMAC_KEY = process.env.RATE_LIMIT_HMAC_KEY || crypto.randomBytes(32).toString('hex');
process.env.RAZORPAY_KEY_ID = 'rzp_test_audit_key';
process.env.RAZORPAY_KEY_SECRET = 'test_audit_razorpay_secret_123456';

const app = require('../src/app');
const User = require('../src/models/user');
const Admin = require('../src/models/admin');
const Product = require('../src/models/product');
const Order = require('../src/models/order');
const { signAuthToken } = require('../src/config/jwt');
const { setMailTransportForTest } = require('../src/utils/emailService');
const { setRazorpayClientForTest } = require('../src/utils/razorpay');
const {
    advanceOrderTrackingStatus,
    initiateOrderRefund,
    cancelOrderAndTriggerRefund,
    completeOrderRefund,
    isAutoTrackingSimulationEnabled,
    scheduleAutoTrackingSimulation,
    clearAllAutoTrackingSimulations
} = require('../src/utils/orderTracking');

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
        if (key === '$or') {
            if (!cond.some((sub) => matchesCondition(doc, sub))) return false;
            continue;
        }
        const val = getByPath(doc, key);
        if (cond && typeof cond === 'object' && !Array.isArray(cond) && !(cond instanceof Date) && !mongoose.isValidObjectId(cond)) {
            if (cond.$in !== undefined && !cond.$in.includes(val)) return false;
            if (cond.$ne !== undefined && val === cond.$ne) return false;
            if (cond.$type === 'number' && typeof val !== 'number') return false;
            if (cond.$gte !== undefined && (typeof val !== 'number' || val < cond.$gte)) return false;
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
                for (const item of val.$each) arr.push(clone(item));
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

const customer1Id = '6b12985ad1c5ea2e31500001';
const customer2Id = '6b12985ad1c5ea2e31500002';
const adminId = '6b12985ad1c5ea2e31500099';

let server;
let baseUrl;
let customer1Token;
let customer2Token;
let adminToken;
let findByIdDelayHook = null;

const wrapOrderDoc = (raw) => {
    if (!raw) return null;
    const doc = clone(raw);
    doc.populate = async (field) => {
        if (field === 'user' && doc.user && typeof doc.user === 'string') {
            const u = userStore.get(String(doc.user));
            if (u) doc.user = { _id: u._id, name: u.name, email: u.email, mobile: u.mobile };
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
    let current = clone(resultOrList);
    const chain = {
        populate: () => {
            if (isArray && Array.isArray(current)) {
                current = current.map((d) => {
                    const c = clone(d);
                    const u = userStore.get(String(c.user));
                    if (u) c.user = { _id: u._id, name: u.name, email: u.email, mobile: u.mobile };
                    return c;
                });
            } else if (current) {
                const c = wrapOrderDoc(current);
                const u = userStore.get(String(c.user));
                if (u) c.user = { _id: u._id, name: u.name, email: u.email, mobile: u.mobile };
                current = c;
            }
            return chain;
        },
        select: () => chain,
        sort: () => chain,
        skip: (n) => {
            if (Array.isArray(current)) current = current.slice(n);
            return chain;
        },
        limit: (n) => {
            if (Array.isArray(current)) current = current.slice(0, n);
            return chain;
        },
        then: (resolve, reject) => {
            const out = isArray ? current : (current && current.save ? current : wrapOrderDoc(current));
            return Promise.resolve(out).then(resolve, reject);
        }
    };
    return chain;
};

const apiJson = async (method, path, { body, token, headers = {} } = {}) => {
    const reqHeaders = { 'Content-Type': 'application/json', ...headers };
    if (token) reqHeaders.Authorization = `Bearer ${token}`;
    const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers: reqHeaders,
        body: body !== undefined ? JSON.stringify(body) : undefined
    });
    const data = await res.json();
    return { status: res.status, body: data };
};

const buildShippingAddress = () => ({
    recipientName: 'Tara Singhania',
    mobile: '9876543210',
    address: '88 Johari Bazaar',
    city: 'Jaipur',
    state: 'Rajasthan',
    pincode: '302003',
    country: 'India'
});

describe('OMS End-to-End Audit Edge Cases (State Machine, Stock, Refunds, Timers, Security)', () => {
    before(async () => {
        userStore.set(customer1Id, {
            _id: customer1Id,
            name: 'Tara Singhania',
            email: 'tara@luxeaura.test',
            mobile: '9876543210',
            role: 'user',
            isActive: true
        });
        userStore.set(customer2Id, {
            _id: customer2Id,
            name: 'Dev Rathore',
            email: 'dev@luxeaura.test',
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
        Admin.findById = (id) => ({
            select: async () => {
                if (String(id) === adminId) {
                    return {
                        _id: adminId,
                        name: 'Audit Admin',
                        email: 'admin.audit@luxeaura.test',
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
                tracking: { trackingId: '', courierName: '', trackingNumber: '', trackingUrl: '', history: [] },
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
        Order.countDocuments = async (filter = {}) =>
            Array.from(orderStore.values()).filter((o) => matchesCondition(o, filter)).length;
        Order.findById = (id) => {
            if (typeof findByIdDelayHook === 'function') {
                const hook = findByIdDelayHook;
                return {
                    populate: () => makeOrderQuery(orderStore.get(String(id)) || null).populate(),
                    then: (resolve, reject) =>
                        hook(id).then(() => wrapOrderDoc(orderStore.get(String(id)) || null)).then(resolve, reject)
                };
            }
            return makeOrderQuery(orderStore.get(String(id)) || null);
        };
        Order.findOne = (filter) => {
            const doc = Array.from(orderStore.values()).find((o) => matchesCondition(o, filter)) || null;
            return makeOrderQuery(doc);
        };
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

        setMailTransportForTest({
            sendMail: async () => ({ messageId: 'audit_mail_1' })
        });

        customer1Token = signAuthToken({ id: customer1Id, role: 'user' });
        customer2Token = signAuthToken({ id: customer2Id, role: 'user' });
        adminToken = signAuthToken({ id: adminId, role: 'admin' });

        server = http.createServer(app);
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
        baseUrl = `http://127.0.0.1:${server.address().port}`;
    });

    after(async () => {
        clearAllAutoTrackingSimulations();
        delete process.env.AUTO_TRACKING_SIMULATION;
        delete process.env.AUTO_TRACKING_STEP_MS;
        delete process.env.PAYMENT_MOCK_MODE;
        delete process.env.TRACKING_WEBHOOK_SECRET;
        setRazorpayClientForTest(null);
        setMailTransportForTest(null);

        User.findById = origUserFindById;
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
        clearAllAutoTrackingSimulations();
        findByIdDelayHook = null;
        delete process.env.AUTO_TRACKING_SIMULATION;
        delete process.env.AUTO_TRACKING_STEP_MS;
        delete process.env.PAYMENT_MOCK_MODE;
        delete process.env.TRACKING_WEBHOOK_SECRET;
        setRazorpayClientForTest(null);
        orderStore.clear();
        productStore.clear();

        productStore.set('earring-audit-01', {
            _id: new mongoose.Types.ObjectId().toString(),
            id: 'earring-audit-01',
            title: 'Noor Polki Jhumkas',
            category: 'Earrings',
            categorySlug: 'earrings',
            priceINR: 42000,
            image: 'https://example.com/jhumkas.jpg',
            availability: 'In Stock',
            availableSizes: [],
            stockQuantity: 6,
            inventoryConfigured: true,
            inventoryLogs: [],
            isActive: true
        });
    });

    it('1. Strict state transitions enforce pending -> confirmed -> packed -> shipped -> out_for_delivery -> delivered and reject stage skips (400)', async () => {
        const created = await apiJson('POST', '/api/orders', {
            token: customer1Token,
            body: {
                items: [{ productId: 'earring-audit-01', quantity: 2 }],
                shippingAddress: buildShippingAddress(),
                paymentMethod: 'COD'
            }
        });
        assert.equal(created.status, 201);
        const orderId = created.body.order._id;
        assert.equal(productStore.get('earring-audit-01').stockQuantity, 4);

        // Skipping stages from pending must fail with 400
        for (const illegalJump of ['packed', 'shipped', 'out_for_delivery', 'delivered']) {
            const res = await apiJson('PATCH', `/api/orders/${orderId}/tracking`, {
                token: adminToken,
                body: { status: illegalJump }
            });
            assert.equal(res.status, 400);
            assert.match(res.body.message, /Invalid forward status transition/);
        }

        // Confirm succeeds
        assert.equal((await apiJson('PATCH', `/api/orders/${orderId}/tracking`, {
            token: adminToken,
            body: { status: 'confirmed' }
        })).status, 200);

        // Skipping from confirmed -> shipped/delivered must fail with 400
        assert.equal((await apiJson('PATCH', `/api/orders/${orderId}/tracking`, {
            token: adminToken,
            body: { status: 'shipped' }
        })).status, 400);
        assert.equal((await apiJson('PATCH', `/api/orders/${orderId}/tracking`, {
            token: adminToken,
            body: { status: 'delivered' }
        })).status, 400);

        // Strict sequence: packed -> shipped -> out_for_delivery -> delivered
        assert.equal((await apiJson('PATCH', `/api/orders/${orderId}/tracking`, {
            token: adminToken,
            body: { status: 'packed' }
        })).status, 200);

        assert.equal((await apiJson('PATCH', `/api/orders/${orderId}/tracking`, {
            token: adminToken,
            body: { status: 'shipped', courierName: 'BlueDart' }
        })).status, 200);

        // Skipping out_for_delivery (shipped -> delivered) must fail with 400 on tracking endpoint
        assert.equal((await apiJson('PATCH', `/api/orders/${orderId}/tracking`, {
            token: adminToken,
            body: { status: 'delivered' }
        })).status, 400);

        assert.equal((await apiJson('PATCH', `/api/orders/${orderId}/tracking`, {
            token: adminToken,
            body: { status: 'out_for_delivery' }
        })).status, 200);

        assert.equal((await apiJson('PATCH', `/api/orders/${orderId}/tracking`, {
            token: adminToken,
            body: { status: 'delivered' }
        })).status, 200);

        // Delivered order cannot be cancelled via POST /api/orders/:id/cancel or admin cancel
        const custCancelDelivered = await apiJson('POST', `/api/orders/${orderId}/cancel`, {
            token: customer1Token,
            body: { reason: 'Too late' }
        });
        assert.equal(custCancelDelivered.status, 400);

        const adminCancelDelivered = await apiJson('POST', `/api/orders/admin/${orderId}/cancel`, {
            token: adminToken,
            body: { reason: 'Admin cancel after delivery' }
        });
        assert.equal(adminCancelDelivered.status, 400);
    });

    it('2. Cancelled, refund_initiated, and refunded orders cannot transition back to active stages via status, tracking, or recovery', async () => {
        // Paid Online order -> confirmed -> cancelled (becomes refund_initiated)
        const paidOrder = await Order.create({
            user: customer1Id,
            orderNumber: 'LA_AUDIT_LOCK_01',
            items: [{
                product: new mongoose.Types.ObjectId().toString(),
                productId: 'earring-audit-01',
                productName: 'Noor Polki Jhumkas',
                quantity: 1,
                unitPrice: 42000,
                subtotal: 42000
            }],
            shippingAddress: buildShippingAddress(),
            subtotal: 42000,
            totalAmount: 42000,
            paymentMethod: 'Online',
            paymentStatus: 'Paid',
            orderStatus: 'Confirmed',
            status: 'confirmed',
            inventoryDeducted: true,
            inventoryRestored: false,
            payment: {
                gateway: 'Razorpay',
                razorpayOrderId: 'order_audit_01',
                razorpayPaymentId: 'pay_audit_01'
            }
        });
        productStore.get('earring-audit-01').stockQuantity = 5;

        const cancelRes = await apiJson('POST', `/api/orders/${paidOrder._id}/cancel`, {
            token: customer1Token,
            body: { reason: 'Changed mind' }
        });
        assert.equal(cancelRes.status, 200);
        assert.equal(cancelRes.body.status, 'refund_initiated');
        assert.equal(productStore.get('earring-audit-01').stockQuantity, 6);

        // Recovery workflow must reject refund_initiated orders with 400!
        const recoverRefunding = await apiJson('POST', `/api/orders/admin/${paidOrder._id}/recover`, {
            token: adminToken,
            body: { reason: 'Try reopening refunding order', targetStatus: 'Confirmed' }
        });
        assert.equal(recoverRefunding.status, 400);

        // Admin status & tracking endpoints must reject all active transitions with 400
        for (const activeAdminStatus of ['Confirmed', 'Processing', 'Packed', 'Shipped', 'Out for Delivery', 'Delivered']) {
            const statusRes = await apiJson('PATCH', `/api/orders/admin/${paidOrder._id}/status`, {
                token: adminToken,
                body: { status: activeAdminStatus }
            });
            assert.equal(statusRes.status, 400);
        }

        for (const activeCanonical of ['confirmed', 'packed', 'shipped', 'out_for_delivery', 'delivered']) {
            const trkRes = await apiJson('PATCH', `/api/orders/${paidOrder._id}/tracking`, {
                token: adminToken,
                body: { status: activeCanonical }
            });
            assert.equal(trkRes.status, 400);
        }

        // Complete refund -> refunded
        const completeRes = await apiJson('PATCH', `/api/orders/${paidOrder._id}/tracking`, {
            token: adminToken,
            body: { status: 'refunded', message: 'Bank settlement complete' }
        });
        assert.equal(completeRes.status, 200);
        assert.equal(completeRes.body.status, 'refunded');

        // Recovery and active transitions also rejected on refunded order
        const recoverRefunded = await apiJson('POST', `/api/orders/admin/${paidOrder._id}/recover`, {
            token: adminToken,
            body: { reason: 'Try reopening refunded order', targetStatus: 'Pending' }
        });
        assert.equal(recoverRefunded.status, 400);
    });

    it('3. Refund eligibility & idempotency: never triggers on Pending/Failed payments, prevents duplicate Razorpay refund calls, and blocks repeated cancel stock restoration', async () => {
        let razorpayRefundCalls = 0;
        setRazorpayClientForTest({
            payments: {
                refund: async () => {
                    razorpayRefundCalls += 1;
                    return { id: `rfnd_rzp_idem_${razorpayRefundCalls}` };
                }
            }
        });

        // 3a. Pending and Failed orders never initiate refunds
        for (const payStatus of ['Pending', 'Failed']) {
            const unpaid = await Order.create({
                user: customer1Id,
                orderNumber: `LA_UNPAID_${payStatus}`,
                items: [{
                    product: new mongoose.Types.ObjectId().toString(),
                    productId: 'earring-audit-01',
                    productName: 'Noor Polki Jhumkas',
                    quantity: 1,
                    unitPrice: 42000,
                    subtotal: 42000
                }],
                shippingAddress: buildShippingAddress(),
                subtotal: 42000,
                totalAmount: 42000,
                paymentMethod: 'Online',
                paymentStatus: payStatus,
                orderStatus: 'Pending',
                status: 'pending',
                inventoryDeducted: true,
                inventoryRestored: false
            });

            const cancelUnpaid = await apiJson('POST', `/api/orders/${unpaid._id}/cancel`, {
                token: customer1Token,
                body: { reason: 'Unpaid cancel' }
            });
            assert.equal(cancelUnpaid.status, 200);
            assert.equal(cancelUnpaid.body.status, 'cancelled');
            assert.equal(cancelUnpaid.body.refund.status, 'none');
            assert.equal(razorpayRefundCalls, 0);

            // Repeated cancel fails with 400 and does NOT double-restore stock
            const stockAfterFirst = productStore.get('earring-audit-01').stockQuantity;
            const secondCancel = await apiJson('POST', `/api/orders/${unpaid._id}/cancel`, {
                token: customer1Token,
                body: { reason: 'Second cancel click' }
            });
            assert.equal(secondCancel.status, 400);
            assert.equal(productStore.get('earring-audit-01').stockQuantity, stockAfterFirst);

            // advanceOrderTrackingStatus must not force cancelled unpaid order into refund_initiated
            assert.throws(() => {
                advanceOrderTrackingStatus(orderStore.get(unpaid._id), {
                    status: 'refund_initiated',
                    updatedBy: 'admin'
                });
            }, /unpaid order/i);
        }

        // 3b. Paid order initiates refund once; repeated initiateOrderRefund is idempotent and does NOT call Razorpay again
        const paidDoc = {
            _id: new mongoose.Types.ObjectId().toString(),
            orderNumber: 'LA_IDEM_REF_01',
            paymentMethod: 'Online',
            paymentStatus: 'Paid',
            totalAmount: 42000,
            status: 'confirmed',
            orderStatus: 'Confirmed',
            payment: { razorpayPaymentId: 'pay_idem_01' },
            refunds: [],
            statusHistory: []
        };

        const cancelPaid = await cancelOrderAndTriggerRefund(paidDoc, {
            cancelledBy: 'customer',
            reason: 'Idempotency check'
        });
        assert.equal(cancelPaid.refundInitiated, true);
        assert.equal(paidDoc.status, 'refund_initiated');
        assert.equal(razorpayRefundCalls, 1);

        // Calling initiateOrderRefund directly on refund_initiated or refunded order must be a no-op
        const dupInit = await initiateOrderRefund(paidDoc, { cancelledBy: 'admin', reason: 'Duplicate call' });
        assert.equal(dupInit.refundInitiated, false);
        assert.equal(dupInit.alreadyInitiated, true);
        assert.equal(razorpayRefundCalls, 1);
        assert.equal(paidDoc.refunds.length, 1);

        completeOrderRefund(paidDoc, { updatedBy: 'admin' });
        assert.equal(paidDoc.status, 'refunded');
        const postDoneInit = await initiateOrderRefund(paidDoc, { cancelledBy: 'admin', reason: 'After complete' });
        assert.equal(postDoneInit.refundInitiated, false);
        assert.equal(postDoneInit.alreadyInitiated, true);
        assert.equal(razorpayRefundCalls, 1);
    });

    it('4. Auto-tracking simulation never overwrites a concurrently cancelled order even during an in-flight DB read/write race', async () => {
        const prevNodeEnv = process.env.NODE_ENV;
        try {
            process.env.NODE_ENV = 'development';
            process.env.AUTO_TRACKING_SIMULATION = 'true';

            const raceOrder = await Order.create({
                user: customer1Id,
                orderNumber: 'LA_RACE_SIM_01',
                items: [{
                    product: new mongoose.Types.ObjectId().toString(),
                    productId: 'earring-audit-01',
                    productName: 'Noor Polki Jhumkas',
                    quantity: 1,
                    unitPrice: 42000,
                    subtotal: 42000
                }],
                shippingAddress: buildShippingAddress(),
                subtotal: 42000,
                totalAmount: 42000,
                paymentMethod: 'COD',
                paymentStatus: 'Pending',
                orderStatus: 'Confirmed',
                status: 'confirmed',
                inventoryDeducted: true,
                inventoryRestored: false,
                statusHistory: []
            });

            // Simulate the order getting cancelled in DB right while simulation's findById is in-flight
            let cancelledInFlight = false;
            findByIdDelayHook = async (id) => {
                if (!cancelledInFlight && String(id) === String(raceOrder._id)) {
                    cancelledInFlight = true;
                    const stored = orderStore.get(String(raceOrder._id));
                    stored.orderStatus = 'Cancelled';
                    stored.status = 'cancelled';
                }
            };

            assert.equal(scheduleAutoTrackingSimulation(raceOrder._id, { stepMs: 20 }), true);
            await new Promise((r) => setTimeout(r, 120));

            const finalStored = orderStore.get(String(raceOrder._id));
            assert.equal(finalStored.status, 'cancelled');
            assert.equal(finalStored.orderStatus, 'Cancelled');

            // Production check
            process.env.NODE_ENV = 'production';
            assert.equal(isAutoTrackingSimulationEnabled(), false);
            assert.equal(scheduleAutoTrackingSimulation(raceOrder._id, { stepMs: 20 }), false);
        } finally {
            findByIdDelayHook = null;
            if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
            else process.env.NODE_ENV = prevNodeEnv;
        }
    });

    it('5. Authorization, ownership, and production webhook security enforcement', async () => {
        const ord = await Order.create({
            user: customer1Id,
            orderNumber: 'LA_AUTH_01',
            items: [{
                product: new mongoose.Types.ObjectId().toString(),
                productId: 'earring-audit-01',
                productName: 'Noor Polki Jhumkas',
                quantity: 1,
                unitPrice: 42000,
                subtotal: 42000
            }],
            shippingAddress: buildShippingAddress(),
            subtotal: 42000,
            totalAmount: 42000,
            paymentMethod: 'COD',
            paymentStatus: 'Pending',
            orderStatus: 'Confirmed',
            status: 'confirmed',
            inventoryDeducted: true,
            inventoryRestored: false
        });

        // Unauthenticated -> 401
        assert.equal((await apiJson('GET', `/api/orders/${ord._id}`)).status, 401);
        assert.equal((await apiJson('GET', `/api/orders/${ord._id}/tracking`)).status, 401);
        assert.equal((await apiJson('POST', `/api/orders/${ord._id}/cancel`, { body: { reason: 'No auth' } })).status, 401);

        // Another customer -> 404 (strict ownership)
        assert.equal((await apiJson('GET', `/api/orders/${ord._id}`, { token: customer2Token })).status, 404);
        assert.equal((await apiJson('GET', `/api/orders/${ord._id}/tracking`, { token: customer2Token })).status, 404);
        assert.equal((await apiJson('POST', `/api/orders/${ord._id}/cancel`, {
            token: customer2Token,
            body: { reason: 'Steal cancel' }
        })).status, 404);

        // Customer token rejected on ALL admin order endpoints -> 403
        const adminOnlyRequests = [
            ['GET', '/api/orders/admin/all'],
            ['GET', `/api/orders/admin/${ord._id}`],
            ['GET', `/api/orders/admin/${ord._id}/history`],
            ['PATCH', `/api/orders/admin/${ord._id}/status`, { status: 'Packed' }],
            ['POST', `/api/orders/admin/${ord._id}/cancel`, { reason: 'Not admin' }],
            ['POST', `/api/orders/admin/${ord._id}/recover`, { reason: 'Not admin', targetStatus: 'Pending' }],
            ['POST', `/api/orders/admin/${ord._id}/cod-collection`, { collectedAmount: 42000 }],
            ['POST', `/api/orders/admin/${ord._id}/refunds`, { amount: 1000, reason: 'Not admin', method: 'UPI' }],
            ['PATCH', `/api/orders/admin/${ord._id}/tracking`, { status: 'packed' }],
            ['PATCH', `/api/orders/${ord._id}/tracking`, { status: 'packed' }]
        ];
        for (const [method, path, body] of adminOnlyRequests) {
            const res = await apiJson(method, path, { token: customer1Token, body });
            assert.equal(res.status, 403, `${method} ${path} should reject customer with 403`);
        }

        // Token with adminId but user role must also be rejected on admin routes (role claim check)
        const userRoleWithAdminId = signAuthToken({ id: adminId, role: 'user' });
        assert.equal(
            (await apiJson('GET', '/api/orders/admin/all', { token: userRoleWithAdminId })).status,
            403
        );

        // Production tracking webhook requires TRACKING_WEBHOOK_SECRET
        const prevNodeEnv = process.env.NODE_ENV;
        try {
            process.env.NODE_ENV = 'production';
            delete process.env.TRACKING_WEBHOOK_SECRET;
            const prodWebhookNoSecret = await apiJson('POST', '/api/orders/tracking-webhook', {
                body: { orderNumber: 'LA_AUTH_01', current_status: 'PACKED' }
            });
            assert.equal(prodWebhookNoSecret.status, 401);
        } finally {
            if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
            else process.env.NODE_ENV = prevNodeEnv;
        }
    });
});
