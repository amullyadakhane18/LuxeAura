const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const mongoose = require('mongoose');

process.env.JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(48).toString('hex');
process.env.RATE_LIMIT_HMAC_KEY = process.env.RATE_LIMIT_HMAC_KEY || crypto.randomBytes(32).toString('hex');
process.env.RAZORPAY_KEY_ID = 'rzp_test_trk_key';
process.env.RAZORPAY_KEY_SECRET = 'test_trk_razorpay_secret_123456';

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
const {
    advanceOrderTrackingStatus,
    cancelOrderAndTriggerRefund,
    completeOrderRefund,
    isOrderShippingLocked,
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

const makeOrderQuery = (result) => {
    let current = clone(result);
    const chain = {
        populate: () => {
            if (current) {
                const cloned = wrapOrderDoc(current);
                const u = userStore.get(String(cloned.user));
                if (u) cloned.user = { _id: u._id, name: u.name, email: u.email, mobile: u.mobile };
                current = cloned;
            }
            return chain;
        },
        select: () => chain,
        then: (resolve, reject) => {
            const out = current && current.save ? current : wrapOrderDoc(current);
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

describe('Hybrid Order Tracking System (Schema, Utils, Routes, Webhook, Auto-Simulation)', () => {
    before(async () => {
        userStore.set(customer1Id, {
            _id: customer1Id,
            name: 'Meera Kapoor',
            email: 'meera@luxeaura.test',
            mobile: '9876543210',
            role: 'user',
            isActive: true
        });
        userStore.set(customer2Id, {
            _id: customer2Id,
            name: 'Kabir Verma',
            email: 'kabir@luxeaura.test',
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
                tracking: { trackingId: '', courierName: '', trackingNumber: '', trackingUrl: '', estimatedDelivery: null, history: [] },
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
        Order.findById = (id) => makeOrderQuery(orderStore.get(String(id)) || null);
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
            sendMail: async () => ({ messageId: 'mock_msg' })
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
        delete process.env.TRACKING_WEBHOOK_SECRET;
        delete process.env.PAYMENT_MOCK_MODE;
        setRazorpayClientForTest(null);
        setMailTransportForTest(null);

        User.findById = origUserFindById;
        Admin.findById = origAdminFindById;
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
        clearAllAutoTrackingSimulations();
        delete process.env.AUTO_TRACKING_SIMULATION;
        delete process.env.AUTO_TRACKING_STEP_MS;
        delete process.env.TRACKING_WEBHOOK_SECRET;
        delete process.env.PAYMENT_MOCK_MODE;
        setRazorpayClientForTest(null);
        orderStore.clear();
        productStore.clear();

        productStore.set('necklace-01', {
            _id: new mongoose.Types.ObjectId().toString(),
            id: 'necklace-01',
            title: 'Maharani Kundan Choker',
            category: 'Necklaces',
            categorySlug: 'necklaces',
            priceINR: 75000,
            image: 'https://example.com/choker.jpg',
            availability: 'In Stock',
            availableSizes: [],
            stockQuantity: 10,
            inventoryConfigured: true,
            inventoryLogs: [],
            isActive: true
        });
    });

    it('1. Schema & advanceOrderTrackingStatus: records statusHistory without duplicates, generates JST-TRK-... on shipped, and blocks backward transitions', async () => {
        const orderDoc = new Order({
            user: new mongoose.Types.ObjectId(customer1Id),
            orderNumber: 'LA_TRK_SCHEMA_01',
            items: [{
                product: new mongoose.Types.ObjectId(),
                productId: 'necklace-01',
                productName: 'Maharani Kundan Choker',
                quantity: 1,
                unitPrice: 75000,
                subtotal: 75000
            }],
            shippingAddress: {
                recipientName: 'Meera Kapoor',
                mobile: '9876543210',
                address: '21 Palace Road',
                city: 'Jaipur',
                state: 'Rajasthan',
                pincode: '302001',
                country: 'India'
            },
            subtotal: 75000,
            totalAmount: 75000,
            paymentMethod: 'COD',
            orderStatus: 'Pending',
            status: 'pending',
            statusHistory: [{
                status: 'pending',
                message: 'Order placed',
                location: 'Jaipur Atelier',
                updatedBy: 'Meera Kapoor',
                previousStatus: '',
                newStatus: 'Pending',
                actorType: 'Customer',
                timestamp: new Date('2026-12-01T10:00:00Z')
            }]
        });

        // Confirmed -> Packed -> Shipped (auto-generates JST-TRK-<timestamp>)
        advanceOrderTrackingStatus(orderDoc, {
            status: 'confirmed',
            message: 'Confirmed by concierge',
            location: 'Jaipur',
            updatedBy: 'admin'
        });
        assert.equal(orderDoc.status, 'confirmed');
        assert.equal(orderDoc.orderStatus, 'Confirmed');
        assert.equal(orderDoc.statusHistory.length, 2);

        // Duplicate consecutive status should not append duplicate statusHistory entry
        const dupRes = advanceOrderTrackingStatus(orderDoc, {
            status: 'confirmed',
            message: 'Duplicate confirmed',
            updatedBy: 'admin'
        });
        assert.equal(dupRes.historyAppended, false);
        assert.equal(orderDoc.statusHistory.length, 2);

        advanceOrderTrackingStatus(orderDoc, {
            status: 'packed',
            message: 'Velvet vault box sealed',
            location: 'Jaipur Packing Bay',
            updatedBy: 'admin'
        });

        advanceOrderTrackingStatus(orderDoc, {
            status: 'shipped',
            courierName: 'Sequel Logistics',
            trackingUrl: 'https://track.sequel.test/order',
            location: 'Jaipur Airport Hub',
            message: 'Handed to courier',
            updatedBy: 'admin'
        });

        assert.equal(orderDoc.status, 'shipped');
        assert.equal(orderDoc.orderStatus, 'Shipped');
        assert.match(orderDoc.tracking.trackingId, /^JST-TRK-\d+$/);
        assert.equal(orderDoc.tracking.trackingNumber, orderDoc.tracking.trackingId);
        assert.equal(orderDoc.tracking.courierName, 'Sequel Logistics');
        assert.equal(orderDoc.statusHistory.length, 4);

        // Mongoose schema validation passes cleanly with extended tracking + statusHistory fields
        await orderDoc.validate();

        // Backward transition is rejected
        assert.throws(() => {
            advanceOrderTrackingStatus(orderDoc, { status: 'packed', updatedBy: 'admin' });
        }, /Invalid forward status transition/);

        // Advance to out_for_delivery -> delivered, then terminal transitions are rejected
        advanceOrderTrackingStatus(orderDoc, { status: 'out_for_delivery', location: 'Mumbai Hub', updatedBy: 'webhook' });
        advanceOrderTrackingStatus(orderDoc, { status: 'delivered', location: 'Customer Doorstep', updatedBy: 'webhook' });
        assert.equal(orderDoc.status, 'delivered');
        assert.equal(orderDoc.orderStatus, 'Delivered');
        assert.ok(orderDoc.deliveredAt);

        assert.throws(() => {
            advanceOrderTrackingStatus(orderDoc, { status: 'cancelled', updatedBy: 'admin' });
        }, /terminal status/);
    });

    it('2. Admin tracking update (PATCH /api/orders/:id/tracking), Customer GET tracking, and Courier webhook (POST /api/orders/tracking-webhook)', async () => {
        const orderDoc = await Order.create({
            user: customer1Id,
            orderNumber: 'LA_TRK_API_01',
            items: [{
                product: new mongoose.Types.ObjectId().toString(),
                productId: 'necklace-01',
                productName: 'Maharani Kundan Choker',
                quantity: 1,
                unitPrice: 75000,
                subtotal: 75000
            }],
            shippingAddress: {
                recipientName: 'Meera Kapoor',
                mobile: '9876543210',
                address: '21 Palace Road',
                city: 'Jaipur',
                state: 'Rajasthan',
                pincode: '302001',
                country: 'India'
            },
            subtotal: 75000,
            totalAmount: 75000,
            paymentMethod: 'COD',
            paymentStatus: 'Pending',
            orderStatus: 'Confirmed',
            status: 'confirmed',
            statusHistory: [{
                status: 'confirmed',
                message: 'Order confirmed',
                location: 'Jaipur Atelier',
                updatedBy: 'Admin',
                previousStatus: 'Pending',
                newStatus: 'Confirmed',
                actorType: 'Admin',
                timestamp: new Date(Date.now() - 5000).toISOString()
            }]
        });
        const orderId = orderDoc._id;

        // Customer cannot call admin tracking PATCH
        const custPatchBlocked = await apiJson('PATCH', `/api/orders/${orderId}/tracking`, {
            token: customer1Token,
            body: { status: 'packed' }
        });
        assert.equal(custPatchBlocked.status, 403);

        // Admin moves order to packed and then shipped (auto-generating JST-TRK-...)
        const packRes = await apiJson('PATCH', `/api/orders/${orderId}/tracking`, {
            token: adminToken,
            body: {
                status: 'packed',
                location: 'Jaipur Vault',
                message: 'Sealed with hallmark certificate'
            }
        });
        assert.equal(packRes.status, 200);
        assert.equal(packRes.body.status, 'packed');

        const shipRes = await apiJson('PATCH', `/api/orders/${orderId}/tracking`, {
            token: adminToken,
            body: {
                status: 'shipped',
                courierName: 'BlueDart',
                trackingUrl: 'https://bluedart.example/track',
                location: 'Jaipur Dispatch Hub',
                message: 'Dispatched via BlueDart Air'
            }
        });
        assert.equal(shipRes.status, 200);
        assert.equal(shipRes.body.status, 'shipped');
        assert.match(shipRes.body.tracking.trackingId, /^JST-TRK-\d+$/);
        const generatedId = shipRes.body.tracking.trackingId;

        // Courier webhook security check when TRACKING_WEBHOOK_SECRET is configured
        process.env.TRACKING_WEBHOOK_SECRET = 'super_secret_courier_key';
        const unauthWebhook = await apiJson('POST', '/api/orders/tracking-webhook', {
            body: {
                trackingId: generatedId,
                current_status: 'OUT FOR DELIVERY'
            }
        });
        assert.equal(unauthWebhook.status, 401);

        // Valid webhook via x-api-key transitions to out_for_delivery by trackingId
        const ofdWebhook = await apiJson('POST', '/api/orders/tracking-webhook', {
            headers: { 'x-api-key': 'super_secret_courier_key' },
            body: {
                awb: generatedId,
                current_status: 'OUT FOR DELIVERY',
                courier_name: 'BlueDart',
                location: 'South Delhi Hub',
                message: 'Out for delivery with executive'
            }
        });
        assert.equal(ofdWebhook.status, 200);
        assert.equal(ofdWebhook.body.status, 'out_for_delivery');

        // Valid webhook via x-webhook-secret transitions to delivered by orderNumber
        const deliveredWebhook = await apiJson('POST', '/api/orders/tracking-webhook', {
            headers: { 'x-webhook-secret': 'super_secret_courier_key' },
            body: {
                order_id: 'LA_TRK_API_01',
                current_status: 'DELIVERED',
                location: 'Recipient Address',
                message: 'Signed by Meera Kapoor'
            }
        });
        assert.equal(deliveredWebhook.status, 200);
        assert.equal(deliveredWebhook.body.status, 'delivered');

        // Customer owner and Admin can read GET /api/orders/:id and GET /api/orders/:id/tracking; other customer is blocked
        const ownerTrack = await apiJson('GET', `/api/orders/${orderId}/tracking`, { token: customer1Token });
        assert.equal(ownerTrack.status, 200);
        assert.equal(ownerTrack.body.status, 'delivered');
        assert.equal(ownerTrack.body.tracking.trackingId, generatedId);
        assert.equal(ownerTrack.body.statusHistory.length, 5);
        assert.deepEqual(
            ownerTrack.body.statusHistory.map((s) => s.status),
            ['confirmed', 'packed', 'shipped', 'out_for_delivery', 'delivered']
        );

        const adminGetOrder = await apiJson('GET', `/api/orders/${orderId}`, { token: adminToken });
        assert.equal(adminGetOrder.status, 200);
        assert.equal(adminGetOrder.body.status, 'delivered');

        const otherCustTrack = await apiJson('GET', `/api/orders/${orderId}/tracking`, { token: customer2Token });
        assert.equal(otherCustTrack.status, 404);
    });

    it('3. Courier webhook maps PICKED UP / IN TRANSIT -> shipped and CANCELLED -> cancelled', async () => {
        const orderDoc = await Order.create({
            user: customer1Id,
            orderNumber: 'LA_TRK_WH_02',
            items: [{
                product: new mongoose.Types.ObjectId().toString(),
                productId: 'necklace-01',
                productName: 'Maharani Kundan Choker',
                quantity: 1,
                unitPrice: 75000,
                subtotal: 75000
            }],
            shippingAddress: {
                recipientName: 'Meera Kapoor',
                mobile: '9876543210',
                address: '21 Palace Road',
                city: 'Jaipur',
                state: 'Rajasthan',
                pincode: '302001',
                country: 'India'
            },
            subtotal: 75000,
            totalAmount: 75000,
            paymentMethod: 'COD',
            paymentStatus: 'Pending',
            orderStatus: 'Confirmed',
            status: 'confirmed',
            statusHistory: []
        });

        const pickedUpRes = await apiJson('POST', '/api/orders/tracking-webhook', {
            body: {
                orderNumber: 'LA_TRK_WH_02',
                current_status: 'PICKED UP',
                courier_name: 'Delhivery',
                location: 'Jaipur Origin'
            }
        });
        assert.equal(pickedUpRes.status, 200);
        assert.equal(pickedUpRes.body.status, 'shipped');
        assert.match(pickedUpRes.body.tracking.trackingId, /^JST-TRK-\d+$/);

        // Duplicate IN TRANSIT -> still shipped without duplicating consecutive statusHistory
        const inTransitRes = await apiJson('POST', '/api/orders/tracking-webhook', {
            body: {
                trackingId: pickedUpRes.body.tracking.trackingId,
                current_status: 'IN TRANSIT',
                location: 'Gurugram Hub'
            }
        });
        assert.equal(inTransitRes.status, 200);
        assert.equal(inTransitRes.body.status, 'shipped');
        assert.equal(inTransitRes.body.statusHistory.length, 1);

        // CANCELLED webhook
        const cancelRes = await apiJson('POST', '/api/orders/tracking-webhook', {
            body: {
                orderNumber: 'LA_TRK_WH_02',
                current_status: 'CANCELLED',
                message: 'Shipment recalled by sender'
            }
        });
        assert.equal(cancelRes.status, 200);
        assert.equal(cancelRes.body.status, 'cancelled');
    });

    it('4. AUTO_TRACKING_SIMULATION progresses confirmed -> packed -> shipped -> out_for_delivery -> delivered in dev and is strictly blocked when NODE_ENV=production', async () => {
        const prevNodeEnv = process.env.NODE_ENV;

        try {
            // Production block check
            process.env.NODE_ENV = 'production';
            process.env.AUTO_TRACKING_SIMULATION = 'true';
            assert.equal(isAutoTrackingSimulationEnabled(), false);

            const prodOrder = await Order.create({
                user: customer1Id,
                orderNumber: 'LA_SIM_PROD',
                items: [],
                shippingAddress: {
                    recipientName: 'Meera',
                    mobile: '9876543210',
                    address: '21 Palace Rd',
                    city: 'Jaipur',
                    state: 'RJ',
                    pincode: '302001',
                    country: 'India'
                },
                subtotal: 75000,
                totalAmount: 75000,
                paymentMethod: 'Online',
                paymentStatus: 'Paid',
                orderStatus: 'Confirmed',
                status: 'confirmed'
            });
            assert.equal(scheduleAutoTrackingSimulation(prodOrder._id, { stepMs: 20 }), false);

            // Non-production dev simulation
            process.env.NODE_ENV = 'development';
            process.env.AUTO_TRACKING_SIMULATION = 'true';
            process.env.AUTO_TRACKING_STEP_MS = '25';
            assert.equal(isAutoTrackingSimulationEnabled(), true);

            const devOrder = await Order.create({
                user: customer1Id,
                orderNumber: 'LA_SIM_DEV',
                items: [{
                    product: new mongoose.Types.ObjectId().toString(),
                    productId: 'necklace-01',
                    productName: 'Maharani Kundan Choker',
                    quantity: 1,
                    unitPrice: 75000,
                    subtotal: 75000
                }],
                shippingAddress: {
                    recipientName: 'Meera Kapoor',
                    mobile: '9876543210',
                    address: '21 Palace Road',
                    city: 'Jaipur',
                    state: 'Rajasthan',
                    pincode: '302001',
                    country: 'India'
                },
                subtotal: 75000,
                totalAmount: 75000,
                paymentMethod: 'Online',
                paymentStatus: 'Pending',
                orderStatus: 'Pending',
                status: 'pending',
                inventoryDeducted: true,
                payment: {
                    gateway: 'Razorpay',
                    razorpayOrderId: 'order_sim_123',
                    amountPaise: 7500000,
                    attempts: [{
                        razorpayOrderId: 'order_sim_123',
                        amount: 75000,
                        amountPaise: 7500000,
                        status: 'Initiated'
                    }]
                },
                statusHistory: [{
                    status: 'pending',
                    message: 'Order placed',
                    location: 'Jaipur Atelier',
                    updatedBy: 'Meera Kapoor',
                    previousStatus: '',
                    newStatus: 'Pending',
                    actorType: 'Customer',
                    timestamp: new Date()
                }]
            });

            // Verify payment -> confirms order and triggers AUTO_TRACKING_SIMULATION automatically!
            const sig = generateRazorpayPaymentSignature({
                razorpayOrderId: 'order_sim_123',
                razorpayPaymentId: 'pay_sim_123',
                keySecret: process.env.RAZORPAY_KEY_SECRET
            });
            const verifyRes = await apiJson('POST', '/api/payments/razorpay/verify', {
                token: customer1Token,
                body: {
                    orderId: devOrder._id,
                    razorpay_order_id: 'order_sim_123',
                    razorpay_payment_id: 'pay_sim_123',
                    razorpay_signature: sig
                }
            });
            assert.equal(verifyRes.status, 200);
            assert.equal(verifyRes.body.order.orderStatus, 'Confirmed');

            // Wait until simulation completes all 4 steps (4 * 25ms + buffer)
            const deadline = Date.now() + 2000;
            while (Date.now() < deadline) {
                if (orderStore.get(devOrder._id)?.status === 'delivered') break;
                await new Promise((r) => setTimeout(r, 30));
            }

            const finalDoc = orderStore.get(devOrder._id);
            assert.equal(finalDoc.status, 'delivered');
            assert.equal(finalDoc.orderStatus, 'Delivered');
            assert.match(finalDoc.tracking.trackingId, /^JST-TRK-\d+$/);

            const recordedStatuses = finalDoc.statusHistory.map((e) => e.status);
            assert.deepEqual(recordedStatuses, [
                'pending',
                'confirmed',
                'packed',
                'shipped',
                'out_for_delivery',
                'delivered'
            ]);

            // Cancellation stops simulation cleanly before delivery
            process.env.AUTO_TRACKING_STEP_MS = '60';
            const cancelSimOrder = await Order.create({
                user: customer1Id,
                orderNumber: 'LA_SIM_CANCEL',
                items: [],
                shippingAddress: {
                    recipientName: 'Meera',
                    mobile: '9876543210',
                    address: '21 Palace Rd',
                    city: 'Jaipur',
                    state: 'RJ',
                    pincode: '302001',
                    country: 'India'
                },
                subtotal: 75000,
                totalAmount: 75000,
                paymentMethod: 'COD',
                paymentStatus: 'Pending',
                orderStatus: 'Confirmed',
                status: 'confirmed',
                statusHistory: []
            });
            assert.equal(scheduleAutoTrackingSimulation(cancelSimOrder._id, { stepMs: 60 }), true);
            await apiJson('PATCH', `/api/orders/${cancelSimOrder._id}/cancel`, {
                token: customer1Token,
                body: { reason: 'Stop simulation test' }
            });
            await new Promise((r) => setTimeout(r, 150));
            assert.equal(orderStore.get(cancelSimOrder._id).status, 'cancelled');
        } finally {
            if (prevNodeEnv === undefined) {
                delete process.env.NODE_ENV;
            } else {
                process.env.NODE_ENV = prevNodeEnv;
            }
        }
    });

    it('5. Unpaid order cancellation (POST /api/orders/:id/cancel) from pre-delivered status records cancelled in statusHistory and blocks cancellation after delivery', async () => {
        const unpaidShipped = await Order.create({
            user: customer1Id,
            orderNumber: 'LA_CANCEL_UNPAID_01',
            items: [{
                product: new mongoose.Types.ObjectId().toString(),
                productId: 'necklace-01',
                productName: 'Maharani Kundan Choker',
                quantity: 1,
                unitPrice: 75000,
                subtotal: 75000
            }],
            shippingAddress: {
                recipientName: 'Meera Kapoor',
                mobile: '9876543210',
                address: '21 Palace Road',
                city: 'Jaipur',
                state: 'Rajasthan',
                pincode: '302001',
                country: 'India'
            },
            subtotal: 75000,
            totalAmount: 75000,
            paymentMethod: 'COD',
            paymentStatus: 'Pending',
            orderStatus: 'Shipped',
            status: 'shipped',
            inventoryDeducted: true,
            statusHistory: [{
                status: 'confirmed',
                message: 'Order confirmed',
                location: 'Jaipur Atelier',
                updatedBy: 'Admin',
                previousStatus: 'Pending',
                newStatus: 'Confirmed',
                actorType: 'Admin',
                timestamp: new Date(Date.now() - 4000).toISOString()
            }, {
                status: 'shipped',
                message: 'Order shipped',
                location: 'Jaipur Hub',
                updatedBy: 'Admin',
                previousStatus: 'Packed',
                newStatus: 'Shipped',
                actorType: 'Admin',
                timestamp: new Date(Date.now() - 2000).toISOString()
            }]
        });

        const cancelRes = await apiJson('POST', `/api/orders/${unpaidShipped._id}/cancel`, {
            token: customer1Token,
            body: { reason: 'Travelling out of city' }
        });
        assert.equal(cancelRes.status, 200);
        assert.equal(cancelRes.body.status, 'cancelled');
        assert.equal(cancelRes.body.refund.status, 'none');
        assert.equal(cancelRes.body.cancellation.reason, 'Travelling out of city');
        assert.ok(cancelRes.body.cancellation.cancelledAt);
        assert.ok(cancelRes.body.cancellation.cancelledBy);

        const statuses = cancelRes.body.statusHistory.map((s) => s.status);
        assert.deepEqual(statuses, ['confirmed', 'shipped', 'cancelled']);
        assert.equal(cancelRes.body.statusHistory[2].message, 'Travelling out of city');
        assert.equal(productStore.get('necklace-01').stockQuantity, 11);

        // Delivered order cannot be cancelled
        const deliveredOrder = await Order.create({
            user: customer1Id,
            orderNumber: 'LA_DELIVERED_01',
            items: [],
            shippingAddress: {
                recipientName: 'Meera Kapoor',
                mobile: '9876543210',
                address: '21 Palace Road',
                city: 'Jaipur',
                state: 'Rajasthan',
                pincode: '302001',
                country: 'India'
            },
            subtotal: 75000,
            totalAmount: 75000,
            paymentMethod: 'COD',
            paymentStatus: 'Pending',
            orderStatus: 'Delivered',
            status: 'delivered'
        });

        const blockedRes = await apiJson('POST', `/api/orders/${deliveredOrder._id}/cancel`, {
            token: customer1Token,
            body: { reason: 'Too late' }
        });
        assert.equal(blockedRes.status, 400);
    });

    it('6. Paid order cancellation triggers cancelled -> refund_initiated -> refunded progression and stops shipment simulation', async () => {
        const prevNodeEnv = process.env.NODE_ENV;
        try {
            process.env.NODE_ENV = 'development';
            process.env.PAYMENT_MOCK_MODE = 'true';
            process.env.AUTO_TRACKING_SIMULATION = 'true';
            process.env.AUTO_TRACKING_STEP_MS = '35';

            const paidOrder = await Order.create({
                user: customer1Id,
                orderNumber: 'LA_PAID_CANCEL_SIM_01',
                items: [{
                    product: new mongoose.Types.ObjectId().toString(),
                    productId: 'necklace-01',
                    productName: 'Maharani Kundan Choker',
                    quantity: 1,
                    unitPrice: 75000,
                    subtotal: 75000
                }],
                shippingAddress: {
                    recipientName: 'Meera Kapoor',
                    mobile: '9876543210',
                    address: '21 Palace Road',
                    city: 'Jaipur',
                    state: 'Rajasthan',
                    pincode: '302001',
                    country: 'India'
                },
                subtotal: 75000,
                totalAmount: 75000,
                paymentMethod: 'Online',
                paymentStatus: 'Paid',
                orderStatus: 'Packed',
                status: 'packed',
                inventoryDeducted: true,
                statusHistory: [{
                    status: 'confirmed',
                    message: 'Order confirmed',
                    location: 'Jaipur Atelier',
                    updatedBy: 'Admin',
                    previousStatus: 'Pending',
                    newStatus: 'Confirmed',
                    actorType: 'Admin',
                    timestamp: new Date(Date.now() - 4000).toISOString()
                }, {
                    status: 'packed',
                    message: 'Order packed',
                    location: 'Jaipur Atelier',
                    updatedBy: 'Admin',
                    previousStatus: 'Confirmed',
                    newStatus: 'Packed',
                    actorType: 'Admin',
                    timestamp: new Date(Date.now() - 2000).toISOString()
                }]
            });

            // Start active shipment progression timer first
            assert.equal(scheduleAutoTrackingSimulation(paidOrder._id, { stepMs: 60 }), true);

            // Customer cancels paid order -> shipment timer stops, cancelled -> refund_initiated
            const cancelRes = await apiJson('POST', `/api/orders/${paidOrder._id}/cancel`, {
                token: customer1Token,
                body: { reason: 'Need to change necklace length' }
            });
            assert.equal(cancelRes.status, 200);
            assert.equal(cancelRes.body.status, 'refund_initiated');
            assert.equal(cancelRes.body.refund.status, 'initiated');
            assert.match(cancelRes.body.refund.refundId, /^rfnd_mock_\d+$/);
            assert.equal(cancelRes.body.refund.amount, 75000);
            assert.deepEqual(
                cancelRes.body.statusHistory.map((s) => s.status),
                ['confirmed', 'packed', 'cancelled', 'refund_initiated']
            );

            // Wait for 1 auto-simulation step to complete refund_initiated -> refunded
            const deadline = Date.now() + 2000;
            while (Date.now() < deadline) {
                if (orderStore.get(paidOrder._id)?.status === 'refunded') break;
                await new Promise((r) => setTimeout(r, 20));
            }

            // Verify shipment did NOT advance to shipped/delivered and refund completed cleanly
            const getRes = await apiJson('GET', `/api/orders/${paidOrder._id}`, { token: customer1Token });
            assert.equal(getRes.status, 200);
            assert.equal(getRes.body.status, 'refunded');
            assert.equal(getRes.body.paymentStatus, 'Refunded');
            assert.equal(getRes.body.refund.status, 'completed');
            assert.ok(getRes.body.refund.completedAt);
            assert.equal(getRes.body.tracking.trackingId, '');
            assert.deepEqual(
                getRes.body.statusHistory.map((s) => s.status),
                ['confirmed', 'packed', 'cancelled', 'refund_initiated', 'refunded']
            );
        } finally {
            if (prevNodeEnv === undefined) {
                delete process.env.NODE_ENV;
            } else {
                process.env.NODE_ENV = prevNodeEnv;
            }
        }
    });

    it('7. Real Razorpay refund mode calls razorpayClient.payments.refund, Admin PATCH /tracking completes refund, and production blocks auto-simulation', async () => {
        const prevNodeEnv = process.env.NODE_ENV;
        try {
            process.env.NODE_ENV = 'development';
            process.env.PAYMENT_MOCK_MODE = 'false';

            let razorpayRefundCalls = [];
            setRazorpayClientForTest({
                payments: {
                    refund: async (paymentId, opts) => {
                        razorpayRefundCalls.push({ paymentId, opts });
                        return { id: 'rfnd_rzp_live_12345' };
                    }
                }
            });

            const livePaidOrder = await Order.create({
                user: customer1Id,
                orderNumber: 'LA_RZP_REFUND_01',
                items: [{
                    product: new mongoose.Types.ObjectId().toString(),
                    productId: 'necklace-01',
                    productName: 'Maharani Kundan Choker',
                    quantity: 1,
                    unitPrice: 75000,
                    subtotal: 75000
                }],
                shippingAddress: {
                    recipientName: 'Meera Kapoor',
                    mobile: '9876543210',
                    address: '21 Palace Road',
                    city: 'Jaipur',
                    state: 'Rajasthan',
                    pincode: '302001',
                    country: 'India'
                },
                subtotal: 75000,
                totalAmount: 75000,
                paymentMethod: 'Online',
                paymentStatus: 'Paid',
                orderStatus: 'Out for Delivery',
                status: 'out_for_delivery',
                payment: {
                    gateway: 'Razorpay',
                    razorpayOrderId: 'order_rzp_123',
                    razorpayPaymentId: 'pay_rzp_123'
                },
                statusHistory: []
            });

            const cancelRes = await apiJson('POST', `/api/orders/${livePaidOrder._id}/cancel`, {
                token: customer1Token,
                body: { reason: 'Customer unavailable at address' }
            });
            assert.equal(cancelRes.status, 200);
            assert.equal(razorpayRefundCalls.length, 1);
            assert.equal(razorpayRefundCalls[0].paymentId, 'pay_rzp_123');
            assert.equal(razorpayRefundCalls[0].opts.amount, 7500000);
            assert.equal(cancelRes.body.status, 'refund_initiated');
            assert.equal(cancelRes.body.refund.refundId, 'rfnd_rzp_live_12345');

            // Admin manually marks refund completed via PATCH /api/orders/:id/tracking
            const completeRes = await apiJson('PATCH', `/api/orders/${livePaidOrder._id}/tracking`, {
                token: adminToken,
                body: {
                    status: 'refunded',
                    message: 'Bank settlement confirmed'
                }
            });
            assert.equal(completeRes.status, 200);
            assert.equal(completeRes.body.status, 'refunded');
            assert.equal(completeRes.body.paymentStatus, 'Refunded');
            assert.equal(completeRes.body.refund.status, 'completed');
            assert.ok(completeRes.body.refund.completedAt);

            // Verify GET /api/orders/:id/tracking returns full snapshot
            const trackRes = await apiJson('GET', `/api/orders/${livePaidOrder._id}/tracking`, {
                token: customer1Token
            });
            assert.equal(trackRes.status, 200);
            assert.equal(trackRes.body.status, 'refunded');
            assert.equal(trackRes.body.paymentStatus, 'Refunded');
            assert.equal(trackRes.body.cancellation.reason, 'Customer unavailable at address');
            assert.equal(trackRes.body.refund.refundId, 'rfnd_rzp_live_12345');
            assert.deepEqual(
                trackRes.body.statusHistory.map((s) => s.status),
                ['cancelled', 'refund_initiated', 'refunded']
            );

            // Production blocks AUTO_TRACKING_SIMULATION even for refund_initiated orders
            process.env.NODE_ENV = 'production';
            process.env.AUTO_TRACKING_SIMULATION = 'true';
            assert.equal(isAutoTrackingSimulationEnabled(), false);

            const prodRefundOrder = {
                _id: new mongoose.Types.ObjectId().toString(),
                paymentStatus: 'paid',
                totalAmount: 50000,
                status: 'confirmed',
                statusHistory: []
            };
            await cancelOrderAndTriggerRefund(prodRefundOrder, {
                cancelledBy: 'customer',
                reason: 'Prod test'
            });
            assert.equal(prodRefundOrder.status, 'refund_initiated');
            assert.equal(scheduleAutoTrackingSimulation(prodRefundOrder._id, { stepMs: 20 }), false);

            completeOrderRefund(prodRefundOrder, { updatedBy: 'admin' });
            assert.equal(prodRefundOrder.status, 'refunded');
            assert.equal(prodRefundOrder.refund.status, 'completed');
        } finally {
            if (prevNodeEnv === undefined) {
                delete process.env.NODE_ENV;
            } else {
                process.env.NODE_ENV = prevNodeEnv;
            }
        }
    });

    it('8. Order state lock: PATCH /api/orders/:id/tracking rejects (400) shipping updates on cancelled/refund_initiated/refunded orders, allows RTO notes & refund_initiated -> refunded', async () => {
        const cancelledOrder = await Order.create({
            user: customer1Id,
            orderNumber: 'LA_LOCK_CANCEL_01',
            items: [{
                product: new mongoose.Types.ObjectId().toString(),
                productId: 'necklace-01',
                productName: 'Maharani Kundan Choker',
                quantity: 1,
                unitPrice: 75000,
                subtotal: 75000
            }],
            shippingAddress: {
                recipientName: 'Meera Kapoor',
                mobile: '9876543210',
                address: '21 Palace Road',
                city: 'Jaipur',
                state: 'Rajasthan',
                pincode: '302001',
                country: 'India'
            },
            subtotal: 75000,
            totalAmount: 75000,
            paymentMethod: 'COD',
            paymentStatus: 'Pending',
            orderStatus: 'Cancelled',
            status: 'cancelled',
            cancellation: {
                reason: 'Customer cancelled',
                cancelledAt: new Date().toISOString(),
                cancelledBy: 'Meera Kapoor'
            },
            statusHistory: []
        });

        const refundInitOrder = await Order.create({
            user: customer1Id,
            orderNumber: 'LA_LOCK_REFUND_01',
            items: [{
                product: new mongoose.Types.ObjectId().toString(),
                productId: 'necklace-01',
                productName: 'Maharani Kundan Choker',
                quantity: 1,
                unitPrice: 75000,
                subtotal: 75000
            }],
            shippingAddress: {
                recipientName: 'Meera Kapoor',
                mobile: '9876543210',
                address: '21 Palace Road',
                city: 'Jaipur',
                state: 'Rajasthan',
                pincode: '302001',
                country: 'India'
            },
            subtotal: 75000,
            totalAmount: 75000,
            paymentMethod: 'Online',
            paymentStatus: 'Paid',
            orderStatus: 'Cancelled',
            status: 'refund_initiated',
            refundStatus: 'Pending',
            refund: {
                status: 'initiated',
                refundId: 'rfnd_lock_001',
                amount: 75000,
                reason: 'Cancelled before dispatch',
                initiatedAt: new Date().toISOString()
            },
            statusHistory: []
        });

        // Order with stale status='packed' but refund.status='initiated' is also locked
        const staleStatusRefundingOrder = {
            _id: new mongoose.Types.ObjectId().toString(),
            status: 'packed',
            orderStatus: 'Packed',
            refund: { status: 'initiated', refundId: 'rfnd_stale_001', amount: 75000 },
            statusHistory: []
        };
        assert.equal(isOrderShippingLocked(staleStatusRefundingOrder), true);
        assert.throws(() => {
            advanceOrderTrackingStatus(staleStatusRefundingOrder, { status: 'shipped', updatedBy: 'admin' });
        }, /Cannot update shipping status for a cancelled or refunded order/);

        const blockedTargets = ['confirmed', 'packed', 'shipped', 'out_for_delivery', 'delivered'];

        for (const target of blockedTargets) {
            const resCancelled = await apiJson('PATCH', `/api/orders/${cancelledOrder._id}/tracking`, {
                token: adminToken,
                body: { status: target }
            });
            assert.equal(resCancelled.status, 400);
            assert.equal(resCancelled.body.message, 'Cannot update shipping status for a cancelled or refunded order');

            const resRefundInit = await apiJson('PATCH', `/api/orders/${refundInitOrder._id}/tracking`, {
                token: adminToken,
                body: { status: target }
            });
            assert.equal(resRefundInit.status, 400);
            assert.equal(resRefundInit.body.message, 'Cannot update shipping status for a cancelled or refunded order');
        }

        // Admin can record return/RTO notes on cancelled order without advancing shipment stages
        const rtoNoteRes = await apiJson('PATCH', `/api/orders/${cancelledOrder._id}/tracking`, {
            token: adminToken,
            body: {
                shippingNotes: 'RTO parcel returned to Jaipur atelier',
                reason: 'RTO logged'
            }
        });
        assert.equal(rtoNoteRes.status, 200);
        assert.equal(rtoNoteRes.body.status, 'cancelled');
        assert.equal(rtoNoteRes.body.tracking.shippingNotes, 'RTO parcel returned to Jaipur atelier');

        // Admin can transition refund_initiated -> refunded (marking refund.status = 'completed' and completedAt)
        const completeRes = await apiJson('PATCH', `/api/orders/${refundInitOrder._id}/tracking`, {
            token: adminToken,
            body: {
                status: 'refunded',
                message: 'Refund settled via bank transfer'
            }
        });
        assert.equal(completeRes.status, 200);
        assert.equal(completeRes.body.status, 'refunded');
        assert.equal(completeRes.body.paymentStatus, 'Refunded');
        assert.equal(completeRes.body.refund.status, 'completed');
        assert.ok(completeRes.body.refund.completedAt);

        // Refunded order also blocks shipping transitions
        for (const target of blockedTargets) {
            const resRefunded = await apiJson('PATCH', `/api/orders/${refundInitOrder._id}/tracking`, {
                token: adminToken,
                body: { status: target }
            });
            assert.equal(resRefunded.status, 400);
            assert.equal(resRefunded.body.message, 'Cannot update shipping status for a cancelled or refunded order');
        }
    });

    it('9. Auto-tracking simulation never advances a cancelled or refunding order into shipment stages', async () => {
        const prevNodeEnv = process.env.NODE_ENV;
        try {
            process.env.NODE_ENV = 'development';
            process.env.PAYMENT_MOCK_MODE = 'true';
            process.env.AUTO_TRACKING_SIMULATION = 'true';
            process.env.AUTO_TRACKING_STEP_MS = '25';

            // Case A: Pending timer cancelled immediately by cancelOrderAndTriggerRefund
            const activePaidOrder = await Order.create({
                user: customer1Id,
                orderNumber: 'LA_SIM_LOCK_01',
                items: [],
                shippingAddress: {
                    recipientName: 'Meera Kapoor',
                    mobile: '9876543210',
                    address: '21 Palace Road',
                    city: 'Jaipur',
                    state: 'Rajasthan',
                    pincode: '302001',
                    country: 'India'
                },
                subtotal: 75000,
                totalAmount: 75000,
                paymentMethod: 'Online',
                paymentStatus: 'Paid',
                orderStatus: 'Confirmed',
                status: 'confirmed',
                statusHistory: []
            });

            assert.equal(scheduleAutoTrackingSimulation(activePaidOrder._id, { stepMs: 40 }), true);

            const cancelRes = await cancelOrderAndTriggerRefund(activePaidOrder, {
                cancelledBy: 'customer',
                reason: 'Changed mind before packing'
            });
            await activePaidOrder.save();
            assert.equal(cancelRes.currentStatus, 'refund_initiated');

            // Even if simulation runs on refund_initiated, it must never advance to packed/shipped/out_for_delivery/delivered
            const staleCancelled = await Order.create({
                user: customer1Id,
                orderNumber: 'LA_SIM_LOCK_02',
                items: [],
                shippingAddress: {
                    recipientName: 'Meera Kapoor',
                    mobile: '9876543210',
                    address: '21 Palace Road',
                    city: 'Jaipur',
                    state: 'Rajasthan',
                    pincode: '302001',
                    country: 'India'
                },
                subtotal: 75000,
                totalAmount: 75000,
                paymentMethod: 'COD',
                paymentStatus: 'Pending',
                orderStatus: 'Cancelled',
                status: 'cancelled',
                statusHistory: []
            });
            scheduleAutoTrackingSimulation(staleCancelled._id, { stepMs: 20 });

            const refundingWithStaleField = await Order.create({
                user: customer1Id,
                orderNumber: 'LA_SIM_LOCK_03',
                items: [],
                shippingAddress: {
                    recipientName: 'Meera Kapoor',
                    mobile: '9876543210',
                    address: '21 Palace Road',
                    city: 'Jaipur',
                    state: 'Rajasthan',
                    pincode: '302001',
                    country: 'India'
                },
                subtotal: 75000,
                totalAmount: 75000,
                paymentMethod: 'Online',
                paymentStatus: 'Paid',
                orderStatus: 'Cancelled',
                status: 'refund_initiated',
                refund: {
                    status: 'initiated',
                    refundId: 'rfnd_sim_lock_03',
                    amount: 75000
                },
                statusHistory: []
            });
            scheduleAutoTrackingSimulation(refundingWithStaleField._id, { stepMs: 20 });

            await new Promise((r) => setTimeout(r, 150));

            assert.equal(orderStore.get(activePaidOrder._id).status, 'refund_initiated');
            assert.equal(orderStore.get(staleCancelled._id).status, 'cancelled');
            assert.equal(orderStore.get(refundingWithStaleField._id).status, 'refunded');
            const simLock03History = orderStore.get(refundingWithStaleField._id).statusHistory.map((e) => e.status);
            assert.ok(!simLock03History.some((s) => ['packed', 'shipped', 'out_for_delivery', 'delivered'].includes(s)));
        } finally {
            if (prevNodeEnv === undefined) {
                delete process.env.NODE_ENV;
            } else {
                process.env.NODE_ENV = prevNodeEnv;
            }
        }
    });
});
