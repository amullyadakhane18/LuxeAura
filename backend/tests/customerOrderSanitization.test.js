const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const Order = require('../src/models/order');
const {
    toCustomerFriendlyMessage,
    formatCustomerStatusLabel,
    buildCustomerTimeline,
    buildUnifiedTimeline
} = require('../src/utils/orderHelpers');
const {
    formatOrderTrackingSnapshot,
    sanitizeOrderForCustomer
} = require('../src/utils/orderTracking');
const {
    getMyOrders,
    getOrderById,
    getOrderTracking,
    getMyOrderHistory
} = require('../src/controllers/orderController');

function makeRichInternalOrder() {
    const oid = new mongoose.Types.ObjectId('6b1283f7dc971047e03f4ae9');
    const uid = new mongoose.Types.ObjectId('6b1283f7dc971047e03f4ae1');
    const createdAt = new Date('2026-12-01T10:00:00Z');
    const confirmedAt = new Date('2026-12-01T10:01:00Z');
    const cancelledAt = new Date('2026-12-01T10:15:00Z');
    const refundedAt = new Date('2026-12-01T10:20:00Z');

    return {
        _id: oid,
        orderNumber: 'LA1796600001234',
        user: uid,
        items: [
            {
                productId: 'NECK-01',
                productName: 'Maharani Gold Necklace',
                productImage: '/images/neck-01.jpg',
                unitPrice: 125000,
                quantity: 1,
                subtotal: 125000
            }
        ],
        subtotal: 125000,
        discount: 0,
        shippingCharge: 0,
        totalAmount: 125000,
        paymentMethod: 'Online',
        paymentStatus: 'Refunded',
        orderStatus: 'Cancelled',
        status: 'refunded',
        refundStatus: 'Refunded',
        payment: {
            gateway: 'Razorpay',
            razorpayOrderId: 'order_mock_1796600000001',
            razorpayPaymentId: 'pay_mock_1796600000002',
            mode: 'mock',
            bankRefNum: 'BANKREF_INTERNAL',
            lastDiagnostic: 'Verified via local PAYMENT_MOCK_MODE',
            attempts: [
                {
                    razorpayOrderId: 'order_mock_1796600000001',
                    status: 'Success'
                }
            ]
        },
        tracking: {
            trackingId: 'JST-TRK-1796600000100',
            trackingNumber: 'JST-TRK-1796600000100',
            courierName: '',
            trackingUrl: '',
            updatedByName: 'Auto Tracking Simulator',
            history: [
                {
                    status: 'confirmed',
                    message: 'Razorpay payment verified (pay_mock_1796600000002)',
                    location: 'Jaipur',
                    updatedByName: 'Auto Tracking Simulator',
                    updatedAt: confirmedAt
                }
            ]
        },
        cancellation: {
            reason: 'Plans changed before dispatch',
            cancelledAt,
            cancelledBy: 'Meera Kapoor',
            initiatorType: 'Customer',
            initiatorId: uid,
            initiatorName: 'Meera Kapoor'
        },
        refund: {
            status: 'completed',
            refundId: 'rfnd_mock_1796600000200',
            amount: 125000,
            reason: 'Automatic refund on cancellation: Plans changed before dispatch',
            initiatedAt: cancelledAt,
            completedAt: refundedAt
        },
        refunds: [
            {
                refundId: 'rfnd_mock_1796600000200',
                amount: 125000,
                reason: 'Automatic refund on cancellation: Plans changed before dispatch',
                method: 'Original Payment Mode',
                status: 'Refunded',
                notes: 'Mock refund initiated automatically upon cancellation (PAYMENT_MOCK_MODE=true)',
                createdBy: uid,
                createdByName: 'Refund Processor',
                updatedByName: 'Auto Refund Simulator',
                createdAt: cancelledAt,
                processedAt: refundedAt
            }
        ],
        latePaymentReview: {
            flagged: false,
            razorpayOrderId: 'order_mock_1796600000001',
            razorpayPaymentId: 'pay_mock_1796600000002',
            txnid: 'pay_mock_1796600000002'
        },
        statusHistory: [
            {
                _id: new mongoose.Types.ObjectId(),
                status: 'pending',
                previousStatus: '',
                newStatus: 'Pending',
                message: 'Order placed with status Pending',
                updatedBy: 'Meera Kapoor',
                actorType: 'Customer',
                actorName: 'Meera Kapoor',
                timestamp: createdAt
            },
            {
                _id: new mongoose.Types.ObjectId(),
                status: 'confirmed',
                previousStatus: 'Pending',
                newStatus: 'Confirmed',
                message: 'Razorpay payment verified (pay_mock_1796600000002)',
                updatedBy: 'auto-simulation',
                actorType: 'System',
                actorName: 'Auto Tracking Simulator',
                timestamp: confirmedAt
            },
            {
                _id: new mongoose.Types.ObjectId(),
                status: 'out_for_delivery',
                previousStatus: 'Shipped',
                newStatus: 'Out for Delivery',
                message: 'Courier update: OUT_FOR_DELIVERY',
                updatedBy: 'webhook',
                actorType: 'System',
                actorName: 'Courier Webhook',
                timestamp: new Date('2026-12-01T10:10:00Z')
            },
            {
                _id: new mongoose.Types.ObjectId(),
                status: 'refund_initiated',
                previousStatus: 'Cancelled',
                newStatus: 'Refund Initiated',
                message: 'Refund rfnd_mock_1796600000200 initiated for ₹125000',
                updatedBy: 'system',
                actorType: 'System',
                actorName: 'Refund Processor',
                timestamp: cancelledAt
            },
            {
                _id: new mongoose.Types.ObjectId(),
                status: 'refunded',
                previousStatus: 'Refund Initiated',
                newStatus: 'Refunded',
                message: 'Refund rfnd_mock_1796600000200 completed and credited (₹125000)',
                updatedBy: 'auto-simulation',
                actorType: 'System',
                actorName: 'Auto Refund Simulator',
                timestamp: refundedAt
            }
        ],
        auditLogs: [
            {
                _id: new mongoose.Types.ObjectId(),
                eventType: 'ORDER_CREATED',
                actorType: 'Customer',
                actorName: 'Meera Kapoor',
                summary: 'Order #LA1796600001234 placed (Online)',
                timestamp: createdAt
            },
            {
                _id: new mongoose.Types.ObjectId(),
                eventType: 'STOCK_DEDUCTED',
                actorType: 'System',
                actorName: 'Inventory Reservation',
                summary: 'Reserved stock for 1 SKU(s)',
                metadata: { sku: 'NECK-01' },
                timestamp: createdAt
            },
            {
                _id: new mongoose.Types.ObjectId(),
                eventType: 'PAYMENT_INITIATED',
                actorType: 'Customer',
                actorName: 'Meera Kapoor',
                summary: 'Created Razorpay order order_mock_1796600000001 for ₹125000',
                timestamp: createdAt
            },
            {
                _id: new mongoose.Types.ObjectId(),
                eventType: 'PAYMENT_SUCCESS',
                actorType: 'System',
                actorName: 'Razorpay Gateway',
                summary: 'Razorpay payment pay_mock_1796600000002 verified',
                timestamp: confirmedAt
            },
            {
                _id: new mongoose.Types.ObjectId(),
                eventType: 'STOCK_RESTORED',
                actorType: 'System',
                actorName: 'Refund Safety Guard',
                summary: 'Restored stock for 1 SKU(s)',
                timestamp: cancelledAt
            }
        ],
        notificationLog: [
            { eventKey: 'ORDER_CONFIRMED:1', recipientEmail: 'meera@example.com' }
        ],
        createdAt,
        updatedAt: refundedAt
    };
}

function makeResCollector() {
    const out = { statusCode: 200, body: null };
    return {
        out,
        status(code) {
            out.statusCode = code;
            return this;
        },
        json(payload) {
            out.body = payload;
            return payload;
        }
    };
}

describe('Customer Order, Timeline & Status Message Sanitization', () => {
    const origFind = Order.find;
    const origFindOne = Order.findOne;
    const origFindById = Order.findById;

    afterEach(() => {
        Order.find = origFind;
        Order.findOne = origFindOne;
        Order.findById = origFindById;
    });

    it('1. Maps internal statusHistory & gateway messages to polite customer messages without leaking IDs or snake_case', () => {
        assert.equal(formatCustomerStatusLabel('out_for_delivery'), 'Out for Delivery');
        assert.equal(formatCustomerStatusLabel('refund_initiated'), 'Refund Initiated');
        assert.equal(formatCustomerStatusLabel('refunded'), 'Refund Credited');

        assert.equal(
            toCustomerFriendlyMessage('Refund rfnd_mock_1796600000200 initiated for ₹125000', 'refund_initiated', { amount: 125000 }),
            'Refund initiated for ₹1,25,000'
        );
        assert.equal(
            toCustomerFriendlyMessage('Refund rfnd_mock_1796600000200 completed and credited (₹125000)', 'refunded'),
            'Refund credited to your original payment method'
        );
        assert.equal(
            toCustomerFriendlyMessage('Razorpay payment verified (pay_mock_1796600000002)', 'confirmed'),
            'Payment verified and order confirmed'
        );
        assert.equal(
            toCustomerFriendlyMessage('Courier update: OUT_FOR_DELIVERY', 'out_for_delivery'),
            'Out for delivery'
        );
        assert.equal(
            toCustomerFriendlyMessage('Historical order record (pre-audit log)', 'packed'),
            'Packed and ready for dispatch'
        );
        assert.equal(
            toCustomerFriendlyMessage('Travelling out of city', 'cancelled'),
            'Travelling out of city'
        );
    });

    it('2. Customer timeline hides internal system audit logs, _id, actorType/actorName, and mock IDs while Admin retains full audit trail', () => {
        const order = makeRichInternalOrder();

        const customerTimeline = buildCustomerTimeline(order);
        const serializedCustomer = JSON.stringify(customerTimeline);

        assert.ok(customerTimeline.length >= 5);
        assert.ok(!serializedCustomer.includes('STOCK_DEDUCTED'));
        assert.ok(!serializedCustomer.includes('STOCK_RESTORED'));
        assert.ok(!serializedCustomer.includes('PAYMENT_INITIATED'));
        assert.ok(!serializedCustomer.includes('rfnd_mock_'));
        assert.ok(!serializedCustomer.includes('order_mock_'));
        assert.ok(!serializedCustomer.includes('pay_mock_'));
        assert.ok(!serializedCustomer.includes('actorType'));
        assert.ok(!serializedCustomer.includes('actorName'));
        assert.ok(!serializedCustomer.includes('Refund Safety Guard'));
        assert.ok(!serializedCustomer.includes('Auto Tracking Simulator'));

        // Admin timeline still gets full internal audit trail
        const adminTimeline = buildUnifiedTimeline(order);
        assert.ok(adminTimeline.some((ev) => ev.eventType === 'STOCK_DEDUCTED'));
        assert.ok(adminTimeline.some((ev) => ev.actorName === 'Refund Safety Guard'));
    });

    it('3. Customer order endpoints (getMyOrders, getOrderById, getOrderTracking, getMyOrderHistory) sanitize payloads while Admin sees full tracking metadata', async () => {
        const sampleOrder = makeRichInternalOrder();
        const uid = sampleOrder.user;

        Order.find = () => ({
            sort: async () => [sampleOrder]
        });
        Order.findOne = async () => sampleOrder;
        Order.findById = () => ({
            populate: async () => sampleOrder
        });

        const myOrdersRes = makeResCollector();
        await getMyOrders({ user: { _id: uid }, query: {} }, myOrdersRes);
        assert.equal(myOrdersRes.out.statusCode, 200);
        const custOrder = myOrdersRes.out.body.orders[0];
        assert.equal(custOrder.auditLogs, undefined);
        assert.equal(custOrder.notificationLog, undefined);
        assert.equal(custOrder.payment.lastDiagnostic, undefined);
        assert.equal(custOrder.payment.attempts, undefined);
        assert.equal(custOrder.payment.mode, undefined);
        assert.equal(custOrder.refunds[0].notes, undefined);
        assert.equal(custOrder.statusHistory[0].updatedBy, undefined);
        assert.equal(custOrder.statusHistory[0].actorType, undefined);

        const detailCustRes = makeResCollector();
        await getOrderById({ params: { id: String(sampleOrder._id) }, user: { _id: uid } }, detailCustRes);
        assert.equal(detailCustRes.out.statusCode, 200);
        assert.equal(detailCustRes.out.body.order.auditLogs, undefined);
        assert.equal(detailCustRes.out.body.tracking.updatedByName, undefined);
        assert.equal(
            detailCustRes.out.body.statusHistory.some((h) => /rfnd_mock_|pay_mock_|Courier update:/i.test(h.message)),
            false
        );

        const trackCustRes = makeResCollector();
        await getOrderTracking({ params: { id: String(sampleOrder._id) }, user: { _id: uid } }, trackCustRes);
        assert.equal(trackCustRes.out.statusCode, 200);
        assert.equal(trackCustRes.out.body.statusHistory[1].actorType, undefined);
        assert.equal(trackCustRes.out.body.statusHistory[2].message, 'Out for delivery');

        const histCustRes = makeResCollector();
        await getMyOrderHistory({ params: { id: String(sampleOrder._id) }, user: { _id: uid } }, histCustRes);
        assert.equal(histCustRes.out.statusCode, 200);
        assert.ok(histCustRes.out.body.timeline.length >= 5);
        assert.equal(histCustRes.out.body.timeline[0].actorType, undefined);
        assert.equal(histCustRes.out.body.timeline[0].id, undefined);

        // Admin snapshot still retains actor metadata
        const adminSnapshot = formatOrderTrackingSnapshot(sampleOrder);
        assert.equal(adminSnapshot.statusHistory[1].actorName, 'Auto Tracking Simulator');
        const sanitized = sanitizeOrderForCustomer(sampleOrder);
        assert.equal(sanitized.snapshot.statusHistory[1].actorName, undefined);
    });
});
