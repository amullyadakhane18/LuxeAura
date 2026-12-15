const mongoose = require('mongoose');
const {
    isValidHttpUrl,
    computeRefundTotals,
    roundCurrency,
    DEFAULT_CUSTOMER_STATUS_MESSAGES,
    formatCustomerStatusLabel,
    toCustomerFriendlyMessage
} = require('./orderHelpers');
const { getRazorpayClient, toPaise, sanitizeGatewayText } = require('./razorpay');

const canQueryModel = (Model, methodName) => {
    if (!Model || typeof Model[methodName] !== 'function') return false;
    return mongoose.connection.readyState === 1 || Model[methodName] !== mongoose.Model[methodName];
};

const TRACKING_STATUSES = [
    'pending',
    'confirmed',
    'packed',
    'shipped',
    'out_for_delivery',
    'delivered',
    'cancelled',
    'refund_initiated',
    'refunded'
];

const TRACKING_PROGRESSION_STEPS = [
    'pending',
    'confirmed',
    'packed',
    'shipped',
    'out_for_delivery',
    'delivered'
];

const CANCELLABLE_TRACKING_STATUSES = [
    'pending',
    'confirmed',
    'packed',
    'shipped',
    'out_for_delivery'
];

const LOCKED_NON_SHIPPING_STATUSES = [
    'cancelled',
    'refund_initiated',
    'refunded'
];

const SHIPPING_PROGRESSION_STATUSES = [
    'confirmed',
    'packed',
    'shipped',
    'out_for_delivery',
    'delivered'
];

const TRACKING_FORWARD_TRANSITIONS = {
    pending: ['confirmed'],
    confirmed: ['packed'],
    packed: ['shipped'],
    shipped: ['out_for_delivery'],
    out_for_delivery: ['delivered'],
    delivered: []
};

const COURIER_STAGE_SKIP_TRANSITIONS = {
    confirmed: ['packed', 'shipped'],
    packed: ['shipped'],
    shipped: ['out_for_delivery', 'delivered'],
    out_for_delivery: ['delivered']
};

const LOCKED_REFUND_STATUSES = [
    'initiated',
    'completed'
];

const toPlainObject = (val) => {
    if (!val || typeof val !== 'object') return val;
    return typeof val.toObject === 'function' ? val.toObject() : { ...val };
};

const TRACKING_STATUS_TO_ORDER_STATUS = {
    pending: 'Pending',
    confirmed: 'Confirmed',
    packed: 'Packed',
    shipped: 'Shipped',
    out_for_delivery: 'Out for Delivery',
    delivered: 'Delivered',
    cancelled: 'Cancelled',
    refund_initiated: 'Cancelled',
    refunded: 'Cancelled'
};

const ORDER_STATUS_TO_TRACKING_STATUS = {
    pending: 'pending',
    confirmed: 'confirmed',
    processing: 'packed',
    packed: 'packed',
    shipped: 'shipped',
    'out for delivery': 'out_for_delivery',
    out_for_delivery: 'out_for_delivery',
    'out-for-delivery': 'out_for_delivery',
    delivered: 'delivered',
    cancelled: 'cancelled',
    canceled: 'cancelled',
    refund_initiated: 'refund_initiated',
    'refund initiated': 'refund_initiated',
    'refund-initiated': 'refund_initiated',
    refunded: 'refunded'
};

const DEFAULT_STATUS_MESSAGES = DEFAULT_CUSTOMER_STATUS_MESSAGES;

const COURIER_WEBHOOK_STATUS_MAP = {
    'PICKED UP': 'shipped',
    PICKED_UP: 'shipped',
    'IN TRANSIT': 'shipped',
    IN_TRANSIT: 'shipped',
    SHIPPED: 'shipped',
    DISPATCHED: 'shipped',
    MANIFESTED: 'shipped',
    'OUT FOR DELIVERY': 'out_for_delivery',
    OUT_FOR_DELIVERY: 'out_for_delivery',
    OFD: 'out_for_delivery',
    DELIVERED: 'delivered',
    CANCELLED: 'cancelled',
    CANCELED: 'cancelled',
    'RTO INITIATED': 'cancelled',
    RTO_INITIATED: 'cancelled',
    PACKED: 'packed',
    'READY TO SHIP': 'packed',
    READY_TO_SHIP: 'packed',
    CONFIRMED: 'confirmed'
};

const normalizeTrackingStatus = (rawStatus) => {
    if (typeof rawStatus !== 'string') return null;
    const key = rawStatus.trim().toLowerCase().replace(/\s+/g, ' ');
    return ORDER_STATUS_TO_TRACKING_STATUS[key] || null;
};

const isOrderShippingLocked = (order) => {
    if (!order || typeof order !== 'object') return false;
    const primaryStatus = normalizeTrackingStatus(order.status || order.orderStatus || 'pending');
    const secondaryStatus = normalizeTrackingStatus(order.orderStatus || order.status || 'pending');
    if (
        (primaryStatus && LOCKED_NON_SHIPPING_STATUSES.includes(primaryStatus)) ||
        (secondaryStatus && LOCKED_NON_SHIPPING_STATUSES.includes(secondaryStatus))
    ) {
        return true;
    }
    const refundStatus = typeof order.refund?.status === 'string'
        ? order.refund.status.trim().toLowerCase()
        : '';
    return LOCKED_REFUND_STATUSES.includes(refundStatus);
};

const toDisplayOrderStatus = (trackingStatus) => {
    const normalized = normalizeTrackingStatus(trackingStatus);
    if (!normalized) return null;
    return TRACKING_STATUS_TO_ORDER_STATUS[normalized];
};

const mapCourierWebhookStatus = (rawStatus) => {
    if (typeof rawStatus !== 'string') return null;
    const key = rawStatus.trim().toUpperCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
    return COURIER_WEBHOOK_STATUS_MAP[key] || normalizeTrackingStatus(rawStatus);
};

let lastGeneratedTrackingTimestamp = 0;

const nextMonotonicTimestamp = () => {
    const now = Date.now();
    lastGeneratedTrackingTimestamp = now > lastGeneratedTrackingTimestamp
        ? now
        : lastGeneratedTrackingTimestamp + 1;
    return lastGeneratedTrackingTimestamp;
};

const generateTrackingId = () => {
    return `JST-TRK-${nextMonotonicTimestamp()}`;
};

const generateMockRefundId = () => {
    return `rfnd_mock_${nextMonotonicTimestamp()}`;
};

const generateManualRefundId = () => {
    return `rfnd_manual_${nextMonotonicTimestamp()}`;
};

const resolveActorType = (updatedBy, explicitActorType) => {
    if (explicitActorType && ['Admin', 'Customer', 'System'].includes(explicitActorType)) {
        return explicitActorType;
    }
    const label = String(updatedBy || '').trim().toLowerCase();
    if (label === 'admin' || label.includes('admin')) return 'Admin';
    if (label === 'customer') return 'Customer';
    return 'System';
};

const appendNonDuplicateStatusHistory = (order, entry) => {
    if (!Array.isArray(order.statusHistory)) {
        order.statusHistory = [];
    }

    const nextNormalized = normalizeTrackingStatus(entry.status || entry.newStatus);
    const lastEntry = order.statusHistory.length > 0
        ? order.statusHistory[order.statusHistory.length - 1]
        : null;
    const lastEntryStatus = lastEntry
        ? normalizeTrackingStatus(lastEntry.status || lastEntry.newStatus)
        : null;

    if (!lastEntry || lastEntryStatus !== nextNormalized) {
        order.statusHistory.push(entry);
        return true;
    }
    return false;
};

/**
 * Advance or update an order's tracking status, tracking metadata, and chronological statusHistory.
 * - Validates forward status progression (allows idempotent same-status metadata updates without duplicating consecutive statusHistory entries).
 * - Auto-generates a `JST-TRK-<timestamp>` trackingId when moving to `shipped` without one.
 */
const advanceOrderTrackingStatus = (order, {
    status,
    message = '',
    location = '',
    trackingId = '',
    courierName = '',
    trackingUrl = '',
    estimatedDelivery = null,
    updatedBy = 'system',
    actorId = null,
    actorType = '',
    actorName = '',
    allowCourierStageSkip = false,
    timestamp = new Date()
} = {}) => {
    if (!order || typeof order !== 'object') {
        const err = new Error('Order document is required');
        err.statusCode = 400;
        throw err;
    }

    const currentStatus = normalizeTrackingStatus(order.status || order.orderStatus || 'pending') || 'pending';
    const nextStatus = status !== undefined && status !== null && String(status).trim() !== ''
        ? normalizeTrackingStatus(String(status))
        : currentStatus;

    if (!nextStatus || !TRACKING_STATUSES.includes(nextStatus)) {
        const err = new Error(`Invalid order tracking status: ${status}`);
        err.statusCode = 400;
        throw err;
    }

    if (isOrderShippingLocked(order) && SHIPPING_PROGRESSION_STATUSES.includes(nextStatus)) {
        const err = new Error('Cannot update shipping status for a cancelled or refunded order');
        err.statusCode = 400;
        throw err;
    }

    if (nextStatus === 'refunded' && currentStatus !== 'refunded') {
        if (currentStatus !== 'refund_initiated' && order.refund?.status !== 'initiated') {
            const err = new Error(`Cannot transition order from '${currentStatus}' to 'refunded'`);
            err.statusCode = 400;
            throw err;
        }
        const refundResult = completeOrderRefund(order, {
            updatedBy,
            actorId,
            actorType,
            actorName,
            message,
            timestamp
        });
        return {
            order,
            previousStatus: currentStatus,
            currentStatus: order.status,
            historyAppended: refundResult.historyAppended
        };
    }

    if (nextStatus !== currentStatus) {
        if (currentStatus === 'delivered' || currentStatus === 'refunded') {
            const err = new Error(`Cannot transition order from terminal status '${currentStatus}' to '${nextStatus}'`);
            err.statusCode = 400;
            throw err;
        }

        if (currentStatus === 'cancelled') {
            if (!['refund_initiated', 'refunded'].includes(nextStatus)) {
                const err = new Error(`Cannot transition order from terminal status '${currentStatus}' to '${nextStatus}'`);
                err.statusCode = 400;
                throw err;
            }
            if (nextStatus === 'refund_initiated' && !isOrderPaidForRefund(order)) {
                const err = new Error('Cannot initiate refund for an unpaid order');
                err.statusCode = 400;
                throw err;
            }
        } else if (currentStatus === 'refund_initiated') {
            if (nextStatus !== 'refunded') {
                const err = new Error(`Cannot transition order from '${currentStatus}' to '${nextStatus}'`);
                err.statusCode = 400;
                throw err;
            }
        } else if (nextStatus === 'refund_initiated' || nextStatus === 'refunded') {
            const err = new Error(`Cannot transition order directly from '${currentStatus}' to '${nextStatus}'`);
            err.statusCode = 400;
            throw err;
        } else if (nextStatus !== 'cancelled') {
            const allowedMap = allowCourierStageSkip ? COURIER_STAGE_SKIP_TRANSITIONS : TRACKING_FORWARD_TRANSITIONS;
            const allowedNext = allowedMap[currentStatus] || TRACKING_FORWARD_TRANSITIONS[currentStatus] || [];
            if (!allowedNext.includes(nextStatus)) {
                const err = new Error(`Invalid forward status transition from '${currentStatus}' to '${nextStatus}'`);
                err.statusCode = 400;
                throw err;
            }
        }
    }

    const cleanUrl = typeof trackingUrl === 'string' ? trackingUrl.trim().slice(0, 1000) : '';
    if (cleanUrl && !isValidHttpUrl(cleanUrl)) {
        const err = new Error('Enter a valid tracking URL starting with http:// or https://');
        err.statusCode = 400;
        throw err;
    }

    const now = timestamp instanceof Date && !Number.isNaN(timestamp.getTime())
        ? timestamp
        : new Date(timestamp || Date.now());

    const existingTracking = order.tracking && typeof order.tracking === 'object' ? toPlainObject(order.tracking) : {};
    const cleanTrackingIdInput = typeof trackingId === 'string' ? trackingId.trim().slice(0, 100) : '';
    const existingTrackingId = String(existingTracking.trackingId || existingTracking.trackingNumber || '').trim();

    let resolvedTrackingId = cleanTrackingIdInput || existingTrackingId;
    if (!resolvedTrackingId && nextStatus === 'shipped') {
        resolvedTrackingId = generateTrackingId();
    }

    const cleanCourier = typeof courierName === 'string' && courierName.trim()
        ? courierName.trim().slice(0, 100)
        : String(existingTracking.courierName || '').trim();

    const resolvedUrl = cleanUrl || String(existingTracking.trackingUrl || '').trim();

    let resolvedEstimatedDelivery = existingTracking.estimatedDelivery || null;
    if (estimatedDelivery !== undefined && estimatedDelivery !== null && String(estimatedDelivery).trim() !== '') {
        const parsedEta = new Date(estimatedDelivery);
        if (Number.isNaN(parsedEta.getTime())) {
            const err = new Error('Invalid estimated delivery date');
            err.statusCode = 400;
            throw err;
        }
        resolvedEstimatedDelivery = parsedEta;
    }

    const updatedByLabel = String(updatedBy || actorName || 'system').trim().slice(0, 100) || 'system';
    const resolvedActorType = resolveActorType(updatedByLabel, actorType);
    const resolvedActorName = String(actorName || updatedByLabel).trim().slice(0, 100);

    order.status = nextStatus;
    order.orderStatus = TRACKING_STATUS_TO_ORDER_STATUS[nextStatus];

    if (nextStatus === 'delivered' && !order.deliveredAt) {
        order.deliveredAt = now;
    }

    const existingHistory = Array.isArray(existingTracking.history) ? existingTracking.history : [];
    const dispatchedAt = existingTracking.dispatchedAt || (nextStatus === 'shipped' ? now : null);

    order.tracking = {
        ...existingTracking,
        trackingId: resolvedTrackingId,
        trackingNumber: resolvedTrackingId,
        courierName: cleanCourier,
        trackingUrl: resolvedUrl,
        estimatedDelivery: resolvedEstimatedDelivery,
        dispatchedAt,
        updatedAt: now,
        updatedByName: resolvedActorName,
        history: existingHistory
    };

    const cleanMessage = (typeof message === 'string' && message.trim()
        ? message.trim()
        : DEFAULT_STATUS_MESSAGES[nextStatus] || `Order moved to ${nextStatus}`).slice(0, 500);
    const cleanLocation = typeof location === 'string' ? location.trim().slice(0, 200) : '';

    const historyAppended = appendNonDuplicateStatusHistory(order, {
        status: nextStatus,
        message: cleanMessage,
        location: cleanLocation,
        updatedBy: updatedByLabel,
        timestamp: now,
        previousStatus: TRACKING_STATUS_TO_ORDER_STATUS[currentStatus] || '',
        newStatus: nextStatus === 'refund_initiated'
            ? 'Refund Initiated'
            : nextStatus === 'refunded'
                ? 'Refunded'
                : TRACKING_STATUS_TO_ORDER_STATUS[nextStatus],
        actorId: actorId || null,
        actorType: resolvedActorType,
        actorName: resolvedActorName,
        reason: cleanMessage
    });

    return {
        order,
        previousStatus: currentStatus,
        currentStatus: nextStatus,
        historyAppended
    };
};

const isOrderPaidForRefund = (order) => {
    if (!order || typeof order !== 'object') return false;
    const payStatus = String(order.paymentStatus || '').trim().toLowerCase();
    if (payStatus === 'paid') return true;
    if (payStatus === 'pending' && order.paymentMethod === 'COD') {
        return Boolean(order.codCollection?.collected && Number(order.codCollection.collectedAmount) > 0);
    }
    return false;
};

const resolveRefundAmountForOrder = (order) => {
    if (!isOrderPaidForRefund(order)) return 0;
    const { remainingRefundableAmount } = computeRefundTotals(order);
    if (remainingRefundableAmount > 0) {
        return remainingRefundableAmount;
    }
    const existingActive = Array.isArray(order.refunds)
        ? order.refunds
              .filter((r) => r && r.status !== 'Failed')
              .reduce((sum, r) => sum + (Number(r.amount) || 0), 0)
        : 0;
    const fallbackTotal = roundCurrency(Number(order.totalAmount) || 0);
    return roundCurrency(Math.max(0, fallbackTotal - existingActive));
};

const isNonProductionMockRefundEligible = () => {
    const nodeEnv = typeof process.env.NODE_ENV === 'string'
        ? process.env.NODE_ENV.trim().toLowerCase()
        : '';
    if (nodeEnv === 'production') {
        return false;
    }
    const rawFlag = typeof process.env.PAYMENT_MOCK_MODE === 'string'
        ? process.env.PAYMENT_MOCK_MODE.trim().toLowerCase()
        : '';
    return rawFlag === 'true';
};

/**
 * Initiate a refund on a cancelled paid order (supporting mock/offline mode and real Razorpay API).
 */
const initiateOrderRefund = async (order, {
    reason = 'Order cancelled',
    cancelledBy = 'customer',
    actorId = null,
    actorType = '',
    actorName = '',
    razorpayClient = null,
    timestamp = new Date()
} = {}) => {
    if (!order || typeof order !== 'object') {
        const err = new Error('Order document is required');
        err.statusCode = 400;
        throw err;
    }

    const currentStatus = normalizeTrackingStatus(order.status || order.orderStatus || 'pending') || 'pending';
    const payStatusLower = String(order.paymentStatus || '').trim().toLowerCase();
    const existingRefundState = String(order.refund?.status || '').trim().toLowerCase();

    // Prevent duplicate refund initiation if already initiated or completed
    if (
        currentStatus === 'refund_initiated' ||
        currentStatus === 'refunded' ||
        existingRefundState === 'initiated' ||
        existingRefundState === 'completed' ||
        payStatusLower === 'refunded'
    ) {
        return {
            refundInitiated: false,
            alreadyInitiated: true,
            refund: order.refund,
            refundRecord: null
        };
    }

    const refundAmount = resolveRefundAmountForOrder(order);
    if (refundAmount <= 0) {
        if (!order.refund || typeof order.refund !== 'object') {
            order.refund = {
                status: 'none',
                refundId: '',
                amount: 0,
                reason: '',
                initiatedAt: null,
                completedAt: null
            };
        }
        return {
            refundInitiated: false,
            refund: order.refund,
            refundRecord: null
        };
    }

    const now = timestamp instanceof Date && !Number.isNaN(timestamp.getTime())
        ? timestamp
        : new Date(timestamp || Date.now());
    const refundTs = new Date(now.getTime() + 1);

    const nodeEnv = typeof process.env.NODE_ENV === 'string'
        ? process.env.NODE_ENV.trim().toLowerCase()
        : '';
    const isProduction = nodeEnv === 'production';
    const isMockMode = isNonProductionMockRefundEligible();
    const razorpayPaymentId = String(order.payment?.razorpayPaymentId || order.razorpayPaymentId || '').trim();
    const cleanReason = String(reason || 'Order cancelled').trim().slice(0, 420);
    const refundReason = `Automatic refund on cancellation: ${cleanReason}`.slice(0, 500);
    const resolvedActorType = resolveActorType(cancelledBy, actorType);
    const resolvedActorName = String(actorName || cancelledBy || resolvedActorType).trim().slice(0, 100);
    const updatedByLabel = String(cancelledBy || resolvedActorName || 'system').trim().slice(0, 100);

    let refundId = '';
    let gatewayTransactionRef = '';
    let gatewayNotes = 'Created automatically upon cancellation of paid order';

    if (isMockMode) {
        refundId = generateMockRefundId();
        gatewayNotes = 'Automatic refund initiated upon cancellation';
    } else if (razorpayPaymentId && !razorpayPaymentId.startsWith('pay_mock_')) {
        let client = razorpayClient;
        if (!client) {
            try {
                client = getRazorpayClient();
            } catch {
                client = null;
            }
        }

        if (client && client.payments && typeof client.payments.refund === 'function') {
            try {
                const rzpRefund = await client.payments.refund(razorpayPaymentId, {
                    amount: toPaise(refundAmount),
                    notes: {
                        orderId: String(order._id || ''),
                        orderNumber: String(order.orderNumber || ''),
                        reason: cleanReason.slice(0, 200)
                    }
                });
                if (rzpRefund && typeof rzpRefund.id === 'string' && rzpRefund.id.trim()) {
                    refundId = rzpRefund.id.trim().slice(0, 100);
                    gatewayTransactionRef = refundId;
                    gatewayNotes = `Razorpay refund initiated for payment ${razorpayPaymentId}`;
                }
            } catch (gatewayErr) {
                const safeErr = sanitizeGatewayText(gatewayErr?.error?.description || gatewayErr?.message || 'Razorpay refund API unavailable', 200);
                console.error('Razorpay Refund Initiation Warning:', {
                    orderId: String(order._id || ''),
                    razorpayPaymentId,
                    message: safeErr
                });
                gatewayNotes = `Refund recorded as initiated (gateway fallback: ${safeErr})`.slice(0, 500);
            }
        }

        if (!refundId) {
            refundId = isProduction ? generateManualRefundId() : generateMockRefundId();
        }
    } else {
        refundId = isProduction ? generateManualRefundId() : generateMockRefundId();
        gatewayNotes = 'Automatic refund initiated upon cancellation';
    }

    order.refund = {
        status: 'initiated',
        refundId,
        amount: refundAmount,
        reason: refundReason,
        initiatedAt: refundTs,
        completedAt: null
    };
    order.status = 'refund_initiated';
    order.orderStatus = 'Cancelled';
    order.refundStatus = 'Pending';

    const refundRecord = {
        refundId,
        amount: refundAmount,
        reason: refundReason,
        method: order.paymentMethod === 'Online' ? 'Original Payment Mode' : 'Bank Transfer',
        status: 'Pending',
        transactionRef: gatewayTransactionRef,
        failureReason: '',
        notes: gatewayNotes,
        createdBy: actorId || null,
        createdByName: resolvedActorName,
        createdAt: refundTs,
        processedAt: null,
        updatedBy: actorId || null,
        updatedByName: resolvedActorName
    };

    if (!Array.isArray(order.refunds)) {
        order.refunds = [];
    }
    order.refunds.push(refundRecord);

    appendNonDuplicateStatusHistory(order, {
        status: 'refund_initiated',
        message: `Refund initiated for ₹${Number(refundAmount || 0).toLocaleString('en-IN')}`,
        location: '',
        updatedBy: updatedByLabel,
        timestamp: refundTs,
        previousStatus: 'Cancelled',
        newStatus: 'Refund Initiated',
        actorId: actorId || null,
        actorType: 'System',
        actorName: 'Refund Processor',
        reason: refundReason
    });

    return {
        refundInitiated: true,
        refund: order.refund,
        refundRecord
    };
};

/**
 * Cancel an eligible order before delivery, stop active shipment timers,
 * record cancellation details & statusHistory, and automatically initiate a refund if already paid.
 */
const cancelOrderAndTriggerRefund = async (order, {
    cancelledBy = 'customer',
    reason = '',
    actorId = null,
    actorType = '',
    actorName = '',
    razorpayClient = null,
    timestamp = new Date()
} = {}) => {
    if (!order || typeof order !== 'object') {
        const err = new Error('Order document is required');
        err.statusCode = 400;
        throw err;
    }

    const currentStatus = normalizeTrackingStatus(order.status || order.orderStatus || 'pending') || 'pending';
    if (isOrderShippingLocked(order) || !CANCELLABLE_TRACKING_STATUSES.includes(currentStatus)) {
        const err = new Error('This order can no longer be cancelled');
        err.statusCode = 400;
        err.currentStatus = order.orderStatus || currentStatus;
        err.allowedStatuses = CANCELLABLE_TRACKING_STATUSES;
        throw err;
    }

    // Stop any active auto-tracking shipment timers immediately
    if (order._id) {
        cancelAutoTrackingSimulation(order._id);
    }

    const now = timestamp instanceof Date && !Number.isNaN(timestamp.getTime())
        ? timestamp
        : new Date(timestamp || Date.now());
    const resolvedActorType = resolveActorType(cancelledBy, actorType);
    const resolvedActorName = String(actorName || cancelledBy || resolvedActorType).trim().slice(0, 100);
    const cancelledByLabel = String(cancelledBy || resolvedActorName || resolvedActorType).trim().slice(0, 100);
    const cleanReason = (typeof reason === 'string' && reason.trim()
        ? reason.trim()
        : (resolvedActorType === 'Admin' ? 'Cancelled by administrator' : 'Cancelled by customer')).slice(0, 500);

    const previousDisplayStatus = order.orderStatus || TRACKING_STATUS_TO_ORDER_STATUS[currentStatus] || 'Pending';

    order.status = 'cancelled';
    order.orderStatus = 'Cancelled';
    order.cancellation = {
        ...(order.cancellation && typeof order.cancellation === 'object' ? toPlainObject(order.cancellation) : {}),
        reason: cleanReason,
        cancelledAt: now,
        cancelledBy: cancelledByLabel,
        initiatorType: resolvedActorType,
        initiatorId: actorId || null,
        initiatorName: resolvedActorName
    };

    appendNonDuplicateStatusHistory(order, {
        status: 'cancelled',
        message: cleanReason,
        location: '',
        updatedBy: cancelledByLabel,
        timestamp: now,
        previousStatus: previousDisplayStatus,
        newStatus: 'Cancelled',
        actorId: actorId || null,
        actorType: resolvedActorType,
        actorName: resolvedActorName,
        reason: cleanReason
    });

    const refundOutcome = await initiateOrderRefund(order, {
        reason: cleanReason,
        cancelledBy: cancelledByLabel,
        actorId,
        actorType: resolvedActorType,
        actorName: resolvedActorName,
        razorpayClient,
        timestamp: now
    });

    return {
        order,
        previousStatus: currentStatus,
        currentStatus: order.status,
        cancelled: true,
        refundInitiated: refundOutcome.refundInitiated,
        refund: refundOutcome.refund,
        refundRecord: refundOutcome.refundRecord
    };
};

/**
 * Mark an initiated/pending refund on a cancelled order as completed (`refunded`).
 */
const completeOrderRefund = (order, {
    updatedBy = 'admin',
    actorId = null,
    actorType = '',
    actorName = '',
    transactionRef = '',
    message = '',
    skipCancelSimulation = false,
    timestamp = new Date()
} = {}) => {
    if (!order || typeof order !== 'object') {
        const err = new Error('Order document is required');
        err.statusCode = 400;
        throw err;
    }

    const currentStatus = normalizeTrackingStatus(order.status || order.orderStatus || 'pending') || 'pending';
    const hasInitiatedRefund = Boolean(
        currentStatus === 'refund_initiated' ||
        order.refund?.status === 'initiated' ||
        order.refund?.status === 'requested' ||
        ['Pending', 'Processing'].includes(order.refundStatus) ||
        (Array.isArray(order.refunds) && order.refunds.some((r) => ['Pending', 'Processing'].includes(r.status)))
    );

    if (currentStatus === 'refunded' || order.refund?.status === 'completed') {
        return {
            order,
            alreadyCompleted: true,
            historyAppended: false
        };
    }

    if (!['cancelled', 'refund_initiated'].includes(currentStatus) && !hasInitiatedRefund) {
        const err = new Error(`Order in status '${currentStatus}' does not have an active refund to complete`);
        err.statusCode = 400;
        throw err;
    }

    if (!hasInitiatedRefund && !isOrderPaidForRefund(order)) {
        const err = new Error('Cannot complete refund for an unpaid order');
        err.statusCode = 400;
        throw err;
    }

    if (order._id && !skipCancelSimulation) {
        cancelAutoTrackingSimulation(order._id);
    }

    const now = timestamp instanceof Date && !Number.isNaN(timestamp.getTime())
        ? timestamp
        : new Date(timestamp || Date.now());
    const resolvedActorType = resolveActorType(updatedBy, actorType);
    const resolvedActorName = String(actorName || updatedBy || resolvedActorType).trim().slice(0, 100);
    const updatedByLabel = String(updatedBy || resolvedActorName || 'admin').trim().slice(0, 100);

    const existingRefund = order.refund && typeof order.refund === 'object' ? order.refund : {};
    const firstRefundRecord = Array.isArray(order.refunds) && order.refunds.length > 0 ? order.refunds[0] : null;
    const cleanTxRef = typeof transactionRef === 'string' ? transactionRef.trim().slice(0, 100) : '';
    const resolvedRefundId = String(existingRefund.refundId || firstRefundRecord?.refundId || cleanTxRef || generateMockRefundId()).trim();
    const resolvedAmount = Number(existingRefund.amount) > 0
        ? Number(existingRefund.amount)
        : Number(firstRefundRecord?.amount) > 0
            ? Number(firstRefundRecord.amount)
            : roundCurrency(Number(order.totalAmount) || 0);
    const resolvedReason = String(existingRefund.reason || firstRefundRecord?.reason || 'Refund completed').trim().slice(0, 500);

    order.status = 'refunded';
    order.orderStatus = 'Cancelled';
    order.paymentStatus = 'Refunded';
    order.refundStatus = 'Refunded';
    order.refund = {
        status: 'completed',
        refundId: resolvedRefundId,
        amount: resolvedAmount,
        reason: resolvedReason,
        initiatedAt: existingRefund.initiatedAt || firstRefundRecord?.createdAt || now,
        completedAt: now
    };

    if (Array.isArray(order.refunds) && order.refunds.length > 0) {
        order.refunds = order.refunds.map((r) => {
            if (!r || r.status === 'Failed' || r.status === 'Refunded') return toPlainObject(r);
            const plainR = toPlainObject(r);
            return {
                ...plainR,
                status: 'Refunded',
                transactionRef: cleanTxRef || plainR.transactionRef || resolvedRefundId,
                processedAt: now,
                updatedBy: actorId || plainR.updatedBy || null,
                updatedByName: resolvedActorName
            };
        });
    } else if (resolvedAmount > 0) {
        order.refunds = [{
            refundId: resolvedRefundId,
            amount: resolvedAmount,
            reason: resolvedReason,
            method: order.paymentMethod === 'Online' ? 'Original Payment Mode' : 'Bank Transfer',
            status: 'Refunded',
            transactionRef: cleanTxRef || resolvedRefundId,
            failureReason: '',
            notes: 'Refund marked completed',
            createdBy: actorId || null,
            createdByName: resolvedActorName,
            createdAt: order.refund.initiatedAt || now,
            processedAt: now,
            updatedBy: actorId || null,
            updatedByName: resolvedActorName
        }];
    }

    const cleanMessage = (typeof message === 'string' && message.trim()
        ? message.trim()
        : DEFAULT_CUSTOMER_STATUS_MESSAGES.refunded).slice(0, 500);

    const historyAppended = appendNonDuplicateStatusHistory(order, {
        status: 'refunded',
        message: cleanMessage,
        location: '',
        updatedBy: updatedByLabel,
        timestamp: now,
        previousStatus: 'Refund Initiated',
        newStatus: 'Refunded',
        actorId: actorId || null,
        actorType: resolvedActorType,
        actorName: resolvedActorName,
        reason: cleanMessage
    });

    return {
        order,
        alreadyCompleted: false,
        historyAppended
    };
};

/**
 * Normalize an order's tracking, cancellation, refund, and chronological statusHistory snapshot for API responses.
 * When customerFacing is true, omits internal actor metadata and sanitizes messages for end customers.
 */
const formatOrderTrackingSnapshot = (order, { customerFacing = false } = {}) => {
    if (!order) return null;
    const status = normalizeTrackingStatus(order.status || order.orderStatus || 'pending') || 'pending';
    const orderStatus = order.orderStatus || TRACKING_STATUS_TO_ORDER_STATUS[status];
    const rawTracking = order.tracking || {};
    const trackingId = String(rawTracking.trackingId || rawTracking.trackingNumber || '').trim();
    const rawTrackingHistory = Array.isArray(rawTracking.history) ? rawTracking.history : [];

    const tracking = {
        trackingId,
        trackingNumber: trackingId,
        courierName: String(rawTracking.courierName || '').trim(),
        trackingUrl: String(rawTracking.trackingUrl || '').trim(),
        estimatedDelivery: rawTracking.estimatedDelivery || null,
        dispatchedAt: rawTracking.dispatchedAt || null,
        shippingNotes: String(rawTracking.shippingNotes || '').trim(),
        updatedAt: rawTracking.updatedAt || null,
        ...(customerFacing ? {} : { updatedByName: String(rawTracking.updatedByName || '').trim() }),
        history: customerFacing
            ? rawTrackingHistory.map((item) => {
                  const plainItem = toPlainObject(item);
                  const entryStatus = normalizeTrackingStatus(plainItem.status || 'pending') || 'pending';
                  return {
                      status: plainItem.status || entryStatus,
                      location: String(plainItem.location || '').trim(),
                      message: toCustomerFriendlyMessage(plainItem.message || '', entryStatus),
                      updatedAt: plainItem.updatedAt || null
                  };
              })
            : rawTrackingHistory
    };

    const rawCancel = order.cancellation || {};
    const rawCancelReason = String(rawCancel.reason || '').trim();
    const cancellation = {
        cancelledAt: rawCancel.cancelledAt || null,
        cancelledBy: String(rawCancel.cancelledBy || rawCancel.initiatorName || rawCancel.initiatorType || '').trim(),
        reason: customerFacing ? toCustomerFriendlyMessage(rawCancelReason, 'cancelled') : rawCancelReason,
        ...(customerFacing
            ? {}
            : {
                  initiatorType: rawCancel.initiatorType || null,
                  initiatorName: String(rawCancel.initiatorName || '').trim()
              })
    };

    const rawRefund = order.refund || {};
    const fallbackRefundRec = Array.isArray(order.refunds) && order.refunds.length > 0
        ? order.refunds[order.refunds.length - 1]
        : null;
    let derivedRefundStatus = rawRefund.status;
    if (!derivedRefundStatus || derivedRefundStatus === 'none') {
        if (status === 'refunded' || order.refundStatus === 'Refunded') derivedRefundStatus = 'completed';
        else if (status === 'refund_initiated' || ['Pending', 'Processing'].includes(order.refundStatus)) derivedRefundStatus = 'initiated';
        else if (order.refundStatus === 'Failed') derivedRefundStatus = 'failed';
        else derivedRefundStatus = 'none';
    }

    const refundAmount = Number(rawRefund.amount) > 0
        ? Number(rawRefund.amount)
        : Number(fallbackRefundRec?.amount || 0);
    const rawRefundReason = String(rawRefund.reason || fallbackRefundRec?.reason || '').trim();
    const refundReasonStatus = derivedRefundStatus === 'completed' ? 'refunded' : 'refund_initiated';

    const refund = {
        status: derivedRefundStatus,
        refundId: String(rawRefund.refundId || fallbackRefundRec?.refundId || '').trim(),
        amount: refundAmount,
        reason: customerFacing
            ? (rawRefundReason
                  ? toCustomerFriendlyMessage(rawRefundReason, refundReasonStatus, { amount: refundAmount })
                  : '')
            : rawRefundReason,
        initiatedAt: rawRefund.initiatedAt || fallbackRefundRec?.createdAt || null,
        completedAt: rawRefund.completedAt || fallbackRefundRec?.processedAt || null
    };

    const rawHistory = Array.isArray(order.statusHistory) ? order.statusHistory : [];
    const statusHistory = rawHistory
        .map((entry) => {
            const normalized = normalizeTrackingStatus(entry.status || entry.newStatus) || String(entry.status || entry.newStatus || '').toLowerCase();
            const label = formatCustomerStatusLabel(entry.newStatus || normalized);
            const rawMessage = entry.message || entry.reason || '';
            const rawEntryReason = entry.reason || entry.message || '';
            const cleanMsg = customerFacing
                ? toCustomerFriendlyMessage(rawMessage, normalized, { amount: refundAmount || Number(order.totalAmount || 0) })
                : rawMessage;
            const cleanReason = customerFacing
                ? toCustomerFriendlyMessage(rawEntryReason, normalized, { amount: refundAmount || Number(order.totalAmount || 0) })
                : rawEntryReason;

            const baseEntry = {
                status: normalized,
                label,
                message: cleanMsg,
                location: entry.location || '',
                timestamp: entry.timestamp,
                previousStatus: entry.previousStatus || '',
                newStatus: entry.newStatus || TRACKING_STATUS_TO_ORDER_STATUS[normalized] || '',
                reason: cleanReason
            };

            if (!customerFacing) {
                baseEntry.updatedBy = entry.updatedBy || entry.actorName || entry.actorType || 'system';
                baseEntry.actorType = entry.actorType || 'System';
                baseEntry.actorName = entry.actorName || entry.updatedBy || '';
            }

            return baseEntry;
        })
        .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

    return {
        status,
        orderStatus,
        paymentStatus: order.paymentStatus || 'Pending',
        tracking,
        cancellation,
        refund,
        statusHistory
    };
};

/**
 * Strip internal backend diagnostics, auditLogs, notificationLog, and actor metadata
 * from an order object before returning it to a customer endpoint.
 */
const sanitizeOrderForCustomer = (order) => {
    if (!order) return null;
    const plain = toPlainObject(order);
    const snapshot = formatOrderTrackingSnapshot(plain, { customerFacing: true });

    delete plain.auditLogs;
    delete plain.notificationLog;

    plain.status = snapshot.status;
    plain.orderStatus = snapshot.orderStatus;
    plain.paymentStatus = snapshot.paymentStatus;
    plain.tracking = snapshot.tracking;
    plain.cancellation = snapshot.cancellation;
    plain.refund = snapshot.refund;
    plain.statusHistory = snapshot.statusHistory;

    if (plain.payment && typeof plain.payment === 'object') {
        const cleanPay = { ...plain.payment };
        delete cleanPay.lastDiagnostic;
        delete cleanPay.attempts;
        delete cleanPay.bankRefNum;
        if (cleanPay.mode === 'mock') {
            delete cleanPay.mode;
        }
        plain.payment = cleanPay;
    }

    if (Array.isArray(plain.refunds)) {
        plain.refunds = plain.refunds.map((ref) => {
            const r = toPlainObject(ref);
            const refState = r.status === 'Refunded' ? 'refunded' : 'refund_initiated';
            return {
                refundId: r.refundId || '',
                amount: Number(r.amount || 0),
                reason: r.reason ? toCustomerFriendlyMessage(r.reason, refState, { amount: r.amount }) : '',
                method: r.method || 'Original Payment Mode',
                status: r.status || 'Pending',
                failureReason: r.failureReason ? toCustomerFriendlyMessage(r.failureReason, 'cancelled') : '',
                createdAt: r.createdAt || null,
                processedAt: r.processedAt || null
            };
        });
    }

    if (plain.returnRequest && typeof plain.returnRequest === 'object') {
        const ret = toPlainObject(plain.returnRequest);
        plain.returnRequest = {
            status: ret.status || 'None',
            reason: ret.reason || '',
            notes: ret.notes || '',
            requestedAt: ret.requestedAt || null,
            reviewedAt: ret.reviewedAt || null,
            receivedAt: ret.receivedAt || null,
            completedAt: ret.completedAt || null,
            adminNotes: ret.adminNotes || '',
            restocked: Boolean(ret.restocked),
            history: Array.isArray(ret.history)
                ? ret.history.map((h) => ({
                      previousStatus: h.previousStatus || '',
                      newStatus: h.newStatus || '',
                      reason: h.reason || '',
                      notes: h.notes || '',
                      timestamp: h.timestamp || null
                  }))
                : []
        };
    }

    if (plain.latePaymentReview && typeof plain.latePaymentReview === 'object') {
        plain.latePaymentReview = {
            flagged: Boolean(plain.latePaymentReview.flagged),
            amount: Number(plain.latePaymentReview.amount || 0),
            receivedAt: plain.latePaymentReview.receivedAt || null,
            resolved: Boolean(plain.latePaymentReview.resolved),
            note: plain.latePaymentReview.note
                ? 'Payment received after order cancellation; refund review is in progress.'
                : ''
        };
    }

    return { orderObj: plain, snapshot };
};

// ==========================================
// DEV-ONLY AUTO TRACKING SIMULATION
// ==========================================

const AUTO_SIMULATION_STEPS = [
    {
        status: 'packed',
        message: 'Order packed and quality-checked at LuxeAura Jaipur Atelier',
        location: 'Jaipur Atelier Facility'
    },
    {
        status: 'shipped',
        message: 'Insured parcel handed over to courier partner',
        location: 'Jaipur Dispatch Hub',
        courierName: 'LuxeAura Insured Express'
    },
    {
        status: 'out_for_delivery',
        message: 'Shipment is out for delivery with armored courier executive',
        location: 'Destination City Hub'
    },
    {
        status: 'delivered',
        message: 'Order delivered to recipient',
        location: 'Delivered at Shipping Address'
    }
];

const NEXT_SIMULATION_STEP = {
    confirmed: AUTO_SIMULATION_STEPS[0],
    packed: AUTO_SIMULATION_STEPS[1],
    shipped: AUTO_SIMULATION_STEPS[2],
    out_for_delivery: AUTO_SIMULATION_STEPS[3]
};

const activeSimulationTimers = new Map();

/**
 * Dev-only simulation toggle.
 * Strictly returns false whenever NODE_ENV === 'production'.
 */
const isAutoTrackingSimulationEnabled = () => {
    const nodeEnv = typeof process.env.NODE_ENV === 'string'
        ? process.env.NODE_ENV.trim().toLowerCase()
        : '';
    if (nodeEnv === 'production') {
        return false;
    }

    const rawFlag = typeof process.env.AUTO_TRACKING_SIMULATION === 'string'
        ? process.env.AUTO_TRACKING_SIMULATION.trim().toLowerCase()
        : '';
    return rawFlag === 'true';
};

const getAutoTrackingStepMs = () => {
    const raw = process.env.AUTO_TRACKING_STEP_MS;
    if (raw === undefined || raw === null || String(raw).trim() === '') {
        return 20000;
    }
    const parsed = Number.parseInt(String(raw).trim(), 10);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 20000;
};

const cancelAutoTrackingSimulation = (orderId) => {
    const key = String(orderId || '');
    const timer = activeSimulationTimers.get(key);
    if (timer) {
        clearTimeout(timer);
        activeSimulationTimers.delete(key);
    }
};

const clearAllAutoTrackingSimulations = () => {
    for (const timer of activeSimulationTimers.values()) {
        clearTimeout(timer);
    }
    activeSimulationTimers.clear();
};

const persistSimulatedOrder = async (OrderModel, order, expectedStatus) => {
    const setPayload = {
        status: order.status,
        orderStatus: order.orderStatus,
        ...(order.paymentStatus !== undefined ? { paymentStatus: order.paymentStatus } : {}),
        ...(order.refundStatus !== undefined ? { refundStatus: order.refundStatus } : {}),
        deliveredAt: order.deliveredAt || null,
        tracking: toPlainObject(order.tracking) || {},
        ...(order.cancellation !== undefined ? { cancellation: toPlainObject(order.cancellation) } : {}),
        ...(order.refund !== undefined ? { refund: toPlainObject(order.refund) } : {}),
        refunds: Array.isArray(order.refunds) ? order.refunds.map(toPlainObject) : [],
        statusHistory: Array.isArray(order.statusHistory) ? order.statusHistory.map(toPlainObject) : []
    };
    if (canQueryModel(OrderModel, 'findOneAndUpdate')) {
        const isRefundStep = order.status === 'refunded';
        const filter = isRefundStep
            ? {
                  _id: order._id,
                  status: { $ne: 'refunded' },
                  'refund.status': { $ne: 'completed' }
              }
            : {
                  _id: order._id,
                  orderStatus: { $ne: 'Cancelled' },
                  status: { $in: [expectedStatus, null, undefined] }
              };
        const updated = await OrderModel.findOneAndUpdate(
            filter,
            { $set: setPayload },
            { returnDocument: 'after' }
        );
        return updated || null;
    }
    if (typeof order.save === 'function') {
        await order.save();
        return order;
    }
    if (OrderModel && typeof OrderModel.findByIdAndUpdate === 'function') {
        await OrderModel.findByIdAndUpdate(
            order._id,
            { $set: setPayload },
            { returnDocument: 'after' }
        );
        return order;
    }
    if (OrderModel && typeof OrderModel.updateOne === 'function') {
        await OrderModel.updateOne(
            { _id: order._id },
            { $set: setPayload }
        );
    }
    return order;
};

/**
 * Schedule automatic dev-only status progression:
 * - Normal paid/confirmed orders: confirmed -> packed -> shipped -> out_for_delivery -> delivered.
 * - Paid cancelled orders (refund_initiated): refund_initiated -> refunded after one step.
 * Stops cleanly if disabled, production, unpaid cancelled, delivered, or refunded.
 */
const scheduleAutoTrackingSimulation = (orderId, options = {}) => {
    if (!orderId || !isAutoTrackingSimulationEnabled()) {
        return false;
    }

    const key = String(orderId);
    cancelAutoTrackingSimulation(key);

    const OrderModel = options.OrderModel || require('../models/order');
    const stepMs = Number.isFinite(Number(options.stepMs)) && Number(options.stepMs) > 0
        ? Number(options.stepMs)
        : getAutoTrackingStepMs();
    const onStep = typeof options.onStep === 'function' ? options.onStep : null;

    const scheduleNext = () => {
        if (!isAutoTrackingSimulationEnabled()) {
            activeSimulationTimers.delete(key);
            return;
        }

        const timer = setTimeout(async () => {
            if (!isAutoTrackingSimulationEnabled() || activeSimulationTimers.get(key) !== timer) {
                return;
            }

            try {
                const order = await OrderModel.findById(key);
                if (activeSimulationTimers.get(key) !== timer) {
                    return;
                }
                if (!order) {
                    activeSimulationTimers.delete(key);
                    return;
                }

                const currentStatus = normalizeTrackingStatus(order.status || order.orderStatus || 'pending');
                if (!currentStatus || currentStatus === 'cancelled' || currentStatus === 'delivered' || currentStatus === 'refunded') {
                    activeSimulationTimers.delete(key);
                    return;
                }

                if (currentStatus === 'refund_initiated' || order.refund?.status === 'initiated') {
                    completeOrderRefund(order, {
                        updatedBy: 'auto-simulation',
                        actorType: 'System',
                        actorName: 'Auto Refund Simulator',
                        message: 'Refund credited to original payment method',
                        skipCancelSimulation: true
                    });

                    if (activeSimulationTimers.get(key) !== timer) {
                        return;
                    }
                    const persistedRefund = await persistSimulatedOrder(OrderModel, order, currentStatus);
                    if (!persistedRefund) {
                        activeSimulationTimers.delete(key);
                        return;
                    }

                    if (onStep) {
                        onStep(order, 'refunded');
                    }
                    activeSimulationTimers.delete(key);
                    return;
                }

                if (isOrderShippingLocked(order)) {
                    activeSimulationTimers.delete(key);
                    return;
                }

                const nextStep = NEXT_SIMULATION_STEP[currentStatus];
                if (!nextStep) {
                    activeSimulationTimers.delete(key);
                    return;
                }

                advanceOrderTrackingStatus(order, {
                    status: nextStep.status,
                    message: nextStep.message,
                    location: nextStep.location,
                    courierName: order.tracking?.courierName || nextStep.courierName || '',
                    updatedBy: 'auto-simulation',
                    actorType: 'System',
                    actorName: 'Auto Tracking Simulator'
                });

                if (activeSimulationTimers.get(key) !== timer) {
                    return;
                }
                const persistedStep = await persistSimulatedOrder(OrderModel, order, currentStatus);
                if (!persistedStep) {
                    activeSimulationTimers.delete(key);
                    return;
                }

                if (onStep) {
                    onStep(order, nextStep.status);
                }

                if (nextStep.status === 'delivered') {
                    activeSimulationTimers.delete(key);
                } else if (activeSimulationTimers.get(key) === timer) {
                    scheduleNext();
                }
            } catch (err) {
                console.error(`Auto Tracking Simulation Error (${key}):`, err.message);
                activeSimulationTimers.delete(key);
            }
        }, stepMs);

        if (typeof timer.unref === 'function') {
            timer.unref();
        }
        activeSimulationTimers.set(key, timer);
    };

    scheduleNext();
    return true;
};

module.exports = {
    TRACKING_STATUSES,
    TRACKING_PROGRESSION_STATUSES: TRACKING_PROGRESSION_STEPS,
    TRACKING_PROGRESSION_STEPS,
    TRACKING_FORWARD_TRANSITIONS,
    CANCELLABLE_TRACKING_STATUSES,
    LOCKED_NON_SHIPPING_STATUSES,
    SHIPPING_PROGRESSION_STATUSES,
    TRACKING_STATUS_TO_ORDER_STATUS,
    ORDER_STATUS_TO_TRACKING_STATUS,
    COURIER_WEBHOOK_STATUS_MAP,
    normalizeTrackingStatus,
    isOrderShippingLocked,
    toDisplayOrderStatus,
    mapCourierWebhookStatus,
    generateTrackingId,
    generateMockRefundId,
    advanceOrderTrackingStatus,
    initiateOrderRefund,
    cancelOrderAndTriggerRefund,
    completeOrderRefund,
    formatOrderTrackingSnapshot,
    sanitizeOrderForCustomer,
    isAutoTrackingSimulationEnabled,
    getAutoTrackingStepMs,
    scheduleAutoTrackingSimulation,
    cancelAutoTrackingSimulation,
    clearAllAutoTrackingSimulations
};
