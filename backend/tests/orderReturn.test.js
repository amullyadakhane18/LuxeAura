const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const mongoose = require('mongoose');

process.env.JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(48).toString('hex');
process.env.RATE_LIMIT_HMAC_KEY = process.env.RATE_LIMIT_HMAC_KEY || crypto.randomBytes(32).toString('hex');

const app = require('../src/app');
const User = require('../src/models/user');
const Admin = require('../src/models/admin');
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
        if (key === '$expr') {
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
            if (Object.prototype.hasOwnProperty.call(cond, '$exists')) {
                const exists = val !== undefined;
                if (cond.$exists !== exists) return false;
                continue;
            }
            if (cond.$ne !== undefined && val === cond.$ne) return false;
            if (cond.$in !== undefined && !cond.$in.includes(val)) return false;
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
const origProductFindOneAndUpdate = Product.findOneAndUpdate;
const origOrderFindById = Order.findById;
const origOrderFindOneAndUpdate = Order.findOneAndUpdate;
const origOrderUpdateOne = Order.updateOne;

const customer1Id = '6b12985ad1c5ea2e31400001';
const customer2Id = '6b12985ad1c5ea2e31400002';
const adminId = '6b12985ad1c5ea2e31400099';

let server;
let baseUrl;
let customer1Token;
let customer2Token;
let adminToken;
const prevReturnWindowEnv = process.env.RETURN_WINDOW_DAYS;

const wrapOrderQuery = (doc) => {
    const hydrate = (d) => {
        if (!d) return null;
        const cloned = clone(d);
        const u = userStore.get(String(cloned.user));
        if (u) cloned.user = { _id: u._id, name: u.name, email: u.email, mobile: u.mobile };
        return cloned;
    };
    let populated = false;
    const chain = {
        populate: () => {
            populated = true;
            return chain;
        },
        then: (resolve, reject) => {
            const output = populated ? hydrate(doc) : (doc ? clone(doc) : null);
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

const seedDeliveredOrder = (overrides = {}) => {
    const id = new mongoose.Types.ObjectId().toString();
    const now = new Date();
    const twoDaysAgo = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000).toISOString();
    const doc = {
        _id: id,
        user: customer1Id,
        orderNumber: `LA_RET_${id.slice(-6)}`,
        items: [
            {
                product: '6b12985ad1c5ea2e31401001',
                productId: 'ring-ret-01',
                productName: 'Kundan Polki Ring',
                productImage: 'https://example.com/ring.jpg',
                selectedSize: '14',
                quantity: 2,
                unitPrice: 15000,
                subtotal: 30000
            }
        ],
        shippingAddress: {
            recipientName: 'Aanya Sharma',
            mobile: '9876543210',
            address: '12 Johari Bazaar',
            city: 'Jaipur',
            state: 'Rajasthan',
            pincode: '302003',
            country: 'India'
        },
        subtotal: 30000,
        discount: 0,
        shippingCharge: 0,
        totalAmount: 30000,
        paymentMethod: 'Online',
        paymentStatus: 'Paid',
        orderStatus: 'Delivered',
        deliveredAt: twoDaysAgo,
        refundStatus: 'Not Required',
        refunds: [],
        inventoryDeducted: true,
        inventoryRestored: false,
        statusHistory: [
            { previousStatus: 'Shipped', newStatus: 'Delivered', actorType: 'Admin', timestamp: twoDaysAgo }
        ],
        auditLogs: [],
        notificationLog: [],
        createdAt: twoDaysAgo,
        updatedAt: twoDaysAgo,
        ...overrides
    };
    orderStore.set(id, doc);
    return doc;
};

describe('S072–S074: Customer Self-Service Return Request & Admin Workflow', () => {
    before(async () => {
        userStore.set(customer1Id, {
            _id: customer1Id,
            name: 'Aanya Sharma',
            email: 'aanya.ret@luxeaura.test',
            mobile: '9876543210',
            role: 'user',
            isActive: true
        });
        userStore.set(customer2Id, {
            _id: customer2Id,
            name: 'Vikram Rathore',
            email: 'vikram.ret@luxeaura.test',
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
                        email: 'admin.ret@luxeaura.test',
                        role: 'admin',
                        isActive: true
                    };
                }
                return null;
            }
        });
        Product.findOneAndUpdate = async (filter, update) => {
            const doc = Array.from(productStore.values()).find((p) => matchesCondition(p, filter));
            if (!doc) return null;
            applyUpdate(doc, update);
            return clone(doc);
        };
        Order.findById = (id) => wrapOrderQuery(orderStore.get(String(id)) || null);
        Order.findOneAndUpdate = (filter, update) => {
            const doc = Array.from(orderStore.values()).find((o) => matchesCondition(o, filter));
            if (!doc) return wrapOrderQuery(null);
            applyUpdate(doc, update);
            return wrapOrderQuery(doc);
        };
        Order.updateOne = async (filter, update) => {
            const doc = Array.from(orderStore.values()).find((o) => matchesCondition(o, filter));
            if (!doc) return { matchedCount: 0, modifiedCount: 0 };
            applyUpdate(doc, update);
            return { matchedCount: 1, modifiedCount: 1 };
        };

        setMailTransportForTest({
            sendMail: async () => ({ messageId: 'mock-ret-mail' })
        });

        customer1Token = signAuthToken({ id: customer1Id, role: 'user' });
        customer2Token = signAuthToken({ id: customer2Id, role: 'user' });
        adminToken = signAuthToken({ id: adminId, role: 'admin' });

        server = http.createServer(app);
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
        const addr = server.address();
        baseUrl = `http://127.0.0.1:${addr.port}`;
    });

    beforeEach(() => {
        delete process.env.RETURN_WINDOW_DAYS;
        orderStore.clear();
        productStore.clear();
        productStore.set('ring-ret-01', {
            _id: '6b12985ad1c5ea2e31401001',
            id: 'ring-ret-01',
            title: 'Kundan Polki Ring',
            priceINR: 15000,
            stockQuantity: 4,
            inventoryConfigured: true,
            inventoryLogs: []
        });
    });

    after(async () => {
        if (prevReturnWindowEnv === undefined) delete process.env.RETURN_WINDOW_DAYS;
        else process.env.RETURN_WINDOW_DAYS = prevReturnWindowEnv;

        User.findById = origUserFindById;
        Admin.findById = origAdminFindById;
        Product.findOneAndUpdate = origProductFindOneAndUpdate;
        Order.findById = origOrderFindById;
        Order.findOneAndUpdate = origOrderFindOneAndUpdate;
        Order.updateOne = origOrderUpdateOne;
        setMailTransportForTest(null);

        if (server) {
            await new Promise((resolve) => server.close(resolve));
        }
    });

    it('1. Allows eligible Delivered order return request and logs audit + status history (S072, S073)', async () => {
        const ord = seedDeliveredOrder();

        const res = await apiJson('POST', `/api/orders/${ord._id}/return`, {
            token: customer1Token,
            body: {
                reason: 'Ring size runs slightly tight',
                notes: 'Original velvet box intact'
            }
        });

        assert.equal(res.status, 201);
        assert.equal(res.body.success, true);
        assert.equal(res.body.order.returnRequest.status, 'Requested');
        assert.equal(res.body.order.returnRequest.reason, 'Ring size runs slightly tight');
        assert.equal(res.body.order.returnRequest.items.length, 1);
        assert.equal(res.body.order.returnRequest.items[0].quantity, 2);

        const stored = orderStore.get(ord._id);
        assert.ok(stored.statusHistory.some((s) => s.newStatus === 'Return Requested'));
        assert.ok(stored.auditLogs.some((a) => a.eventType === 'RETURN_REQUESTED'));
    });

    it('2. Blocks non-Delivered, Refunded, duplicate return requests, and expired return windows (S073)', async () => {
        const shippedOrd = seedDeliveredOrder({ orderStatus: 'Shipped' });
        const shippedRes = await apiJson('POST', `/api/orders/${shippedOrd._id}/return`, {
            token: customer1Token,
            body: { reason: 'Wrong size' }
        });
        assert.equal(shippedRes.status, 400);
        assert.equal(shippedRes.body.code, 'RETURN_REQUIRES_DELIVERED');

        const refundedOrd = seedDeliveredOrder({ paymentStatus: 'Refunded' });
        const refundedRes = await apiJson('POST', `/api/orders/${refundedOrd._id}/return`, {
            token: customer1Token,
            body: { reason: 'Wrong size' }
        });
        assert.equal(refundedRes.status, 400);
        assert.equal(refundedRes.body.code, 'RETURN_INELIGIBLE_ORDER');

        const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
        const expiredOrd = seedDeliveredOrder({ deliveredAt: eightDaysAgo });
        const expiredRes = await apiJson('POST', `/api/orders/${expiredOrd._id}/return`, {
            token: customer1Token,
            body: { reason: 'Changed mind' }
        });
        assert.equal(expiredRes.status, 400);
        assert.equal(expiredRes.body.code, 'RETURN_WINDOW_EXPIRED');

        // Custom RETURN_WINDOW_DAYS=10 allows 8-day-old order, then duplicate attempt gets 409
        process.env.RETURN_WINDOW_DAYS = '10';
        const firstCustom = await apiJson('POST', `/api/orders/${expiredOrd._id}/return`, {
            token: customer1Token,
            body: { reason: 'Changed mind' }
        });
        assert.equal(firstCustom.status, 201);

        const dupRes = await apiJson('POST', `/api/orders/${expiredOrd._id}/return`, {
            token: customer1Token,
            body: { reason: 'Duplicate request' }
        });
        assert.equal(dupRes.status, 409);
        assert.equal(dupRes.body.code, 'RETURN_ALREADY_REQUESTED');
    });

    it('3. Enforces customer ownership and role isolation on return endpoints', async () => {
        const ord = seedDeliveredOrder();

        const unauthRes = await apiJson('POST', `/api/orders/${ord._id}/return`, {
            body: { reason: 'Unauthorized' }
        });
        assert.equal(unauthRes.status, 401);

        const otherCustRes = await apiJson('POST', `/api/orders/${ord._id}/return`, {
            token: customer2Token,
            body: { reason: 'Not my order' }
        });
        assert.equal(otherCustRes.status, 403);

        const adminOnCustomerRoute = await apiJson('POST', `/api/orders/${ord._id}/return`, {
            token: adminToken,
            body: { reason: 'Admin token on customer route' }
        });
        assert.equal(adminOnCustomerRoute.status, 403);

        const custOnAdminRoute = await apiJson('PATCH', `/api/orders/admin/${ord._id}/return`, {
            token: customer1Token,
            body: { status: 'Approved' }
        });
        assert.equal(custOnAdminRoute.status, 403);
    });

    it('4. Enforces admin return lifecycle transitions, auto-creates capped Pending refund, and restocks safely once (S074)', async () => {
        // Order total is 30,000, with 10,000 already refunded previously -> remaining cap = 20,000
        const ord = seedDeliveredOrder({
            refundStatus: 'Refunded',
            refunds: [
                {
                    refundId: 'REF-PREV-01',
                    amount: 10000,
                    reason: 'Goodwill partial adjustment',
                    method: 'Original Payment Mode',
                    status: 'Refunded',
                    transactionRef: 'TXN_PREV_1',
                    createdAt: new Date().toISOString()
                }
            ]
        });

        const reqRes = await apiJson('POST', `/api/orders/${ord._id}/return`, {
            token: customer1Token,
            body: { reason: 'Clasp loose on delivery' }
        });
        assert.equal(reqRes.status, 201);

        // Invalid jump Requested -> Completed must fail
        const badJump = await apiJson('PATCH', `/api/orders/admin/${ord._id}/return`, {
            token: adminToken,
            body: { status: 'Completed' }
        });
        assert.equal(badJump.status, 400);

        // Restock flag not allowed on Approved
        const badRestock = await apiJson('PATCH', `/api/orders/admin/${ord._id}/return`, {
            token: adminToken,
            body: { status: 'Approved', restock: true }
        });
        assert.equal(badRestock.status, 400);

        // Approve -> auto-creates Pending refund capped at remaining 20,000 (30,000 - 10,000)
        const approveRes = await apiJson('PATCH', `/api/orders/admin/${ord._id}/return`, {
            token: adminToken,
            body: { status: 'Approved', adminNotes: 'Insured pickup scheduled' }
        });
        assert.equal(approveRes.status, 200);
        assert.equal(approveRes.body.currentReturnStatus, 'Approved');
        assert.equal(approveRes.body.order.refundStatus, 'Pending');
        assert.equal(approveRes.body.order.refunds.length, 2);
        const returnRefund = approveRes.body.order.refunds[1];
        assert.equal(returnRefund.status, 'Pending');
        assert.equal(returnRefund.amount, 20000);

        // Mark Received with restock: true -> adds 2 units to stock (4 -> 6) via return_restock, leaves inventoryRestored untouched
        const receiveRes = await apiJson('PATCH', `/api/orders/admin/${ord._id}/return`, {
            token: adminToken,
            body: { status: 'Received', adminNotes: 'Hallmark verified', restock: true }
        });
        assert.equal(receiveRes.status, 200);
        assert.equal(receiveRes.body.currentReturnStatus, 'Received');
        assert.equal(receiveRes.body.restockResult.restocked, true);
        assert.equal(productStore.get('ring-ret-01').stockQuantity, 6);
        assert.equal(productStore.get('ring-ret-01').inventoryLogs[0].action, 'return_restock');
        assert.equal(orderStore.get(ord._id).inventoryRestored, false);

        // Mark Completed with restock: true again -> at-most-once guard prevents double restock, no duplicate refund
        const completeRes = await apiJson('PATCH', `/api/orders/admin/${ord._id}/return`, {
            token: adminToken,
            body: { status: 'Completed', adminNotes: 'Return closed', restock: true }
        });
        assert.equal(completeRes.status, 200);
        assert.equal(completeRes.body.currentReturnStatus, 'Completed');
        assert.equal(completeRes.body.restockResult.restocked, false);
        assert.equal(productStore.get('ring-ret-01').stockQuantity, 6);
        assert.equal(completeRes.body.order.refunds.length, 2);

        // Terminal Completed -> Received blocked
        const terminalBlocked = await apiJson('PATCH', `/api/orders/admin/${ord._id}/return`, {
            token: adminToken,
            body: { status: 'Received' }
        });
        assert.equal(terminalBlocked.status, 400);

        // Completing the Pending return refund sets paymentStatus to 'Refunded' (10,000 + 20,000 == 30,000)
        const refundDoneRes = await apiJson('PATCH', `/api/orders/admin/${ord._id}/refunds/${returnRefund.refundId}`, {
            token: adminToken,
            body: { status: 'Refunded', transactionRef: 'RZP_RET_REF_01' }
        });
        assert.equal(refundDoneRes.status, 200);
        assert.equal(refundDoneRes.body.order.paymentStatus, 'Refunded');
    });

    it('5. Enforces rejection reason and Rejected terminal state without creating refunds or restocking', async () => {
        const ord = seedDeliveredOrder();
        await apiJson('POST', `/api/orders/${ord._id}/return`, {
            token: customer1Token,
            body: { reason: 'Worn for event' }
        });

        const missingNotesReject = await apiJson('PATCH', `/api/orders/admin/${ord._id}/return`, {
            token: adminToken,
            body: { status: 'Rejected' }
        });
        assert.equal(missingNotesReject.status, 400);

        const rejectRes = await apiJson('PATCH', `/api/orders/admin/${ord._id}/return`, {
            token: adminToken,
            body: { status: 'Rejected', adminNotes: 'Security tag removed' }
        });
        assert.equal(rejectRes.status, 200);
        assert.equal(rejectRes.body.currentReturnStatus, 'Rejected');
        assert.equal(rejectRes.body.order.refundStatus, 'Not Required');
        assert.equal(rejectRes.body.order.refunds.length, 0);
        assert.equal(productStore.get('ring-ret-01').stockQuantity, 4);

        const afterReject = await apiJson('PATCH', `/api/orders/admin/${ord._id}/return`, {
            token: adminToken,
            body: { status: 'Approved' }
        });
        assert.equal(afterReject.status, 400);
    });
});
