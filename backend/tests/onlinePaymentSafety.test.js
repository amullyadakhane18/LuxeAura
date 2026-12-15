const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');

process.env.JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(48).toString('hex');

const app = require('../src/app');
const Admin = require('../src/models/admin');
const Order = require('../src/models/order');
const { signAuthToken } = require('../src/config/jwt');

const mockAdminId = '6b12985ad1c5ea2e31379701';
const orderStore = new Map();

const clone = (doc) => JSON.parse(JSON.stringify(doc));

const matchesFilter = (doc, filter) => {
    if (!doc) return false;
    for (const [key, val] of Object.entries(filter)) {
        if (key === '_id') {
            if (String(doc._id) !== String(val)) return false;
        } else if (doc[key] !== val) {
            return false;
        }
    }
    return true;
};

const origAdminFindById = Admin.findById;
const origOrderFindById = Order.findById;
const origOrderFindOneAndUpdate = Order.findOneAndUpdate;

let server;
let baseUrl;
let adminToken;
let onBeforeAtomicUpdate = null;

const patchOrderStatus = async (orderId, status) => {
    const res = await fetch(`${baseUrl}/api/orders/admin/${orderId}/status`, {
        method: 'PATCH',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`
        },
        body: JSON.stringify({ status })
    });
    const body = await res.json();
    return { status: res.status, body };
};

const makeOrder = (overrides = {}) => ({
    _id: '6b12985ad1c5ea2e313797a1',
    orderNumber: 'LA_TEST_001',
    user: {
        _id: '6b12985ad1c5ea2e31379702',
        name: 'Aanya Sharma',
        email: 'aanya@luxeaura.test',
        mobile: '9876543210'
    },
    paymentMethod: 'Online',
    paymentStatus: 'Pending',
    orderStatus: 'Pending',
    totalAmount: 45000,
    ...overrides
});

describe('P0: Online Payment Safety & Admin Order Status Transitions', () => {
    before(async () => {
        Admin.findById = (id) => ({
            select: async () => {
                if (String(id) === mockAdminId) {
                    return {
                        _id: mockAdminId,
                        name: 'Test Admin',
                        email: 'admin@luxeaura.test',
                        role: 'admin',
                        isActive: true
                    };
                }
                return null;
            }
        });

        Order.findById = async (id) => {
            const found = orderStore.get(String(id));
            return found ? clone(found) : null;
        };

        Order.findOneAndUpdate = (filter, update) => ({
            populate: async () => {
                if (typeof onBeforeAtomicUpdate === 'function') {
                    const hook = onBeforeAtomicUpdate;
                    onBeforeAtomicUpdate = null;
                    hook();
                }
                const doc = orderStore.get(String(filter._id));
                if (!matchesFilter(doc, filter)) {
                    return null;
                }
                if (update && update.$set) {
                    Object.assign(doc, update.$set);
                }
                return clone(doc);
            }
        });

        adminToken = signAuthToken({ id: mockAdminId, role: 'admin' });

        await new Promise((resolve) => {
            server = http.createServer(app);
            server.listen(0, '127.0.0.1', () => {
                const { port } = server.address();
                baseUrl = `http://127.0.0.1:${port}`;
                resolve();
            });
        });
    });

    after(async () => {
        Admin.findById = origAdminFindById;
        Order.findById = origOrderFindById;
        Order.findOneAndUpdate = origOrderFindOneAndUpdate;
        if (server) {
            await new Promise((resolve) => server.close(resolve));
        }
    });

    beforeEach(() => {
        orderStore.clear();
        onBeforeAtomicUpdate = null;
    });

    it('1. Online + Pending: blocks Confirm, Processing, Shipped, and Delivered', async () => {
        const cases = [
            { current: 'Pending', next: 'Confirmed' },
            { current: 'Confirmed', next: 'Processing' },
            { current: 'Processing', next: 'Shipped' },
            { current: 'Shipped', next: 'Delivered' }
        ];

        for (const [idx, c] of cases.entries()) {
            const id = `6b12985ad1c5ea2e313797b${idx}`;
            orderStore.set(id, makeOrder({
                _id: id,
                paymentMethod: 'Online',
                paymentStatus: 'Pending',
                orderStatus: c.current
            }));

            const res = await patchOrderStatus(id, c.next);
            assert.equal(res.status, 400);
            assert.equal(res.body.success, false);
            assert.equal(
                res.body.message,
                'Payment not received. This order cannot be confirmed or dispatched.'
            );
            assert.equal(res.body.code, 'ONLINE_PAYMENT_REQUIRED');
            assert.equal(orderStore.get(id).orderStatus, c.current);
        }
    });

    it('2. Online + Failed: blocks Confirm, Processing, Shipped, and Delivered', async () => {
        const cases = [
            { current: 'Pending', next: 'Confirmed' },
            { current: 'Confirmed', next: 'Processing' },
            { current: 'Processing', next: 'Shipped' },
            { current: 'Shipped', next: 'Delivered' }
        ];

        for (const [idx, c] of cases.entries()) {
            const id = `6b12985ad1c5ea2e313797c${idx}`;
            orderStore.set(id, makeOrder({
                _id: id,
                paymentMethod: 'Online',
                paymentStatus: 'Failed',
                orderStatus: c.current
            }));

            const res = await patchOrderStatus(id, c.next);
            assert.equal(res.status, 400);
            assert.equal(res.body.success, false);
            assert.equal(
                res.body.message,
                'Payment not received. This order cannot be confirmed or dispatched.'
            );
            assert.equal(orderStore.get(id).orderStatus, c.current);
        }
    });

    it('3. Direct API request bypassing workflow order (Pending -> Shipped) is also blocked for unpaid Online order', async () => {
        const id = '6b12985ad1c5ea2e313797d1';
        orderStore.set(id, makeOrder({
            _id: id,
            paymentMethod: 'Online',
            paymentStatus: 'Pending',
            orderStatus: 'Pending'
        }));

        const res = await patchOrderStatus(id, 'Shipped');
        assert.equal(res.status, 400);
        assert.equal(res.body.success, false);
        assert.equal(orderStore.get(id).orderStatus, 'Pending');
    });

    it('4. Online + Paid: allows full valid lifecycle transitions (Pending -> Confirmed -> Processing -> Shipped -> Delivered)', async () => {
        const id = '6b12985ad1c5ea2e313797e1';
        orderStore.set(id, makeOrder({
            _id: id,
            paymentMethod: 'Online',
            paymentStatus: 'Paid',
            orderStatus: 'Pending'
        }));

        for (const nextStatus of ['Confirmed', 'Processing', 'Shipped', 'Delivered']) {
            const res = await patchOrderStatus(id, nextStatus);
            assert.equal(res.status, 200);
            assert.equal(res.body.success, true);
            assert.equal(res.body.currentStatus, nextStatus);
            assert.equal(res.body.order.orderStatus, nextStatus);
        }
    });

    it('5. COD + Pending: preserves existing workflow (Pending -> Confirmed -> Processing -> Shipped -> Delivered)', async () => {
        const id = '6b12985ad1c5ea2e313797f1';
        orderStore.set(id, makeOrder({
            _id: id,
            paymentMethod: 'COD',
            paymentStatus: 'Pending',
            orderStatus: 'Pending'
        }));

        for (const nextStatus of ['Confirmed', 'Processing', 'Shipped', 'Delivered']) {
            const res = await patchOrderStatus(id, nextStatus);
            assert.equal(res.status, 200);
            assert.equal(res.body.success, true);
            assert.equal(res.body.currentStatus, nextStatus);
            assert.equal(res.body.order.orderStatus, nextStatus);
        }
    });

    it('6. Atomic guard prevents race condition if paymentStatus changes from Paid before atomic update commits', async () => {
        const id = '6b12985ad1c5ea2e313797f2';
        orderStore.set(id, makeOrder({
            _id: id,
            paymentMethod: 'Online',
            paymentStatus: 'Paid',
            orderStatus: 'Pending'
        }));

        // Simulate concurrent mutation changing paymentStatus to Refunded between read and atomic update
        onBeforeAtomicUpdate = () => {
            orderStore.get(id).paymentStatus = 'Refunded';
        };

        const res = await patchOrderStatus(id, 'Confirmed');
        assert.equal(res.status, 409);
        assert.equal(res.body.success, false);
        assert.equal(orderStore.get(id).orderStatus, 'Pending');
    });

    it('7. Online + Pending/Failed: still permits cancellation from Pending', async () => {
        const id = '6b12985ad1c5ea2e313797f3';
        orderStore.set(id, makeOrder({
            _id: id,
            paymentMethod: 'Online',
            paymentStatus: 'Failed',
            orderStatus: 'Pending'
        }));

        const res = await patchOrderStatus(id, 'Cancelled');
        assert.equal(res.status, 200);
        assert.equal(res.body.success, true);
        assert.equal(res.body.currentStatus, 'Cancelled');
    });
});
