const crypto = require('crypto');
const mongoose = require('mongoose');

const canQueryModel = (Model, methodName) => {
    if (!Model || typeof Model[methodName] !== 'function') return false;
    return mongoose.connection.readyState === 1 || Model[methodName] !== mongoose.Model[methodName];
};

const ORDER_STATUSES = [
    'Pending',
    'Confirmed',
    'Processing',
    'Packed',
    'Shipped',
    'Out for Delivery',
    'Delivered',
    'Cancelled'
];

const ORDER_STATUS_TRANSITIONS = {
    Pending: ['Confirmed', 'Cancelled'],
    Confirmed: ['Processing', 'Packed', 'Cancelled'],
    Processing: ['Packed', 'Shipped'],
    Packed: ['Shipped', 'Cancelled'],
    Shipped: ['Out for Delivery', 'Delivered'],
    'Out for Delivery': ['Delivered'],
    Delivered: [],
    Cancelled: []
};

const FULFILLMENT_STATUSES = ['Confirmed', 'Processing', 'Packed', 'Shipped', 'Out for Delivery', 'Delivered'];
const CUSTOMER_CANCELLABLE_STATUSES = ['Pending', 'Confirmed', 'Processing', 'Packed', 'Shipped', 'Out for Delivery'];
const ADMIN_CANCELLABLE_STATUSES = ['Pending', 'Confirmed', 'Processing', 'Packed', 'Shipped', 'Out for Delivery'];

const REFUND_STATUSES = ['Not Required', 'Pending', 'Processing', 'Refunded', 'Failed'];
const REFUND_METHODS = [
    'Original Payment Mode',
    'Razorpay Manual',
    'Bank Transfer',
    'UPI',
    'Store Credit',
    'Other'
];

const REFUND_TRANSITIONS = {
    Pending: ['Processing', 'Refunded', 'Failed'],
    Processing: ['Refunded', 'Failed'],
    Failed: ['Pending', 'Processing'],
    Refunded: []
};

const RETURN_STATUSES = ['None', 'Requested', 'Approved', 'Rejected', 'Received', 'Completed'];
const ADMIN_RETURN_TARGET_STATUSES = ['Approved', 'Rejected', 'Received', 'Completed'];
const RETURN_TRANSITIONS = {
    Requested: ['Approved', 'Rejected'],
    Approved: ['Received'],
    Received: ['Completed'],
    Rejected: [],
    Completed: []
};

const getReturnWindowDays = () => {
    const raw = process.env.RETURN_WINDOW_DAYS;
    if (raw === undefined || raw === null || String(raw).trim() === '') {
        return 7;
    }
    const parsed = Number.parseInt(String(raw).trim(), 10);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 7;
};

const resolveDeliveredAt = (order) => {
    if (!order) return null;
    if (order.deliveredAt) {
        const dt = new Date(order.deliveredAt);
        if (!Number.isNaN(dt.getTime())) return dt;
    }

    if (Array.isArray(order.statusHistory)) {
        const deliveredEntries = order.statusHistory
            .filter((entry) => entry && entry.newStatus === 'Delivered' && entry.timestamp)
            .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
        if (deliveredEntries.length > 0) {
            const dt = new Date(deliveredEntries[0].timestamp);
            if (!Number.isNaN(dt.getTime())) return dt;
        }
    }

    if (Array.isArray(order.auditLogs)) {
        const deliveredLogs = order.auditLogs
            .filter(
                (entry) =>
                    entry &&
                    entry.timestamp &&
                    (entry.metadata?.newStatus === 'Delivered' ||
                        String(entry.summary || '').includes('to Delivered'))
            )
            .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
        if (deliveredLogs.length > 0) {
            const dt = new Date(deliveredLogs[0].timestamp);
            if (!Number.isNaN(dt.getTime())) return dt;
        }
    }

    if (order.orderStatus === 'Delivered') {
        const fallback = new Date(order.updatedAt || order.createdAt);
        if (!Number.isNaN(fallback.getTime())) return fallback;
    }

    return null;
};

const computeReturnedItemsValue = (order, returnItems) => {
    if (!order) return 0;
    const orderItems = Array.isArray(order.items) ? order.items : [];
    const targetItems = Array.isArray(returnItems) && returnItems.length > 0 ? returnItems : orderItems;

    // Check if every ordered item is being returned in full quantity
    const isFullOrderReturn =
        orderItems.length > 0 &&
        orderItems.every((oi) => {
            const keySize = String(oi.selectedSize || '').trim();
            const match = targetItems.find(
                (ri) =>
                    String(ri.productId).trim() === String(oi.productId).trim() &&
                    String(ri.selectedSize || '').trim() === keySize
            );
            return match && Number(match.quantity) >= Number(oi.quantity);
        });

    if (isFullOrderReturn) {
        return roundCurrency(order.totalAmount);
    }

    let sum = 0;
    for (const ri of targetItems) {
        const keySize = String(ri.selectedSize || '').trim();
        const match = orderItems.find(
            (oi) =>
                String(oi.productId).trim() === String(ri.productId).trim() &&
                String(oi.selectedSize || '').trim() === keySize
        );
        if (match) {
            sum += Number(match.unitPrice || 0) * Number(ri.quantity || 0);
        }
    }

    return roundCurrency(Math.min(sum, Number(order.totalAmount || 0)));
};

const roundCurrency = (value) => {
    const num = Number(value);
    if (!Number.isFinite(num)) return 0;
    return Math.round(num * 100) / 100;
};

const generateRefundId = () => {
    return `REF-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
};

const isProductInventoryConfigured = (product) => {
    return (
        product !== null &&
        product !== undefined &&
        typeof product.stockQuantity === 'number' &&
        Number.isInteger(product.stockQuantity) &&
        product.stockQuantity >= 0
    );
};

/**
 * Compute actual amount paid for an order based strictly on verified payments or recorded COD collection.
 */
const getOrderActualPaidAmount = (order) => {
    if (!order) return 0;

    const payStatusLower = String(order.paymentStatus || '').trim().toLowerCase();
    const isPaidOrRefunded = payStatusLower === 'paid' || payStatusLower === 'refunded';

    if (order.paymentMethod === 'Online') {
        if (isPaidOrRefunded) {
            return roundCurrency(order.totalAmount);
        }
        if (order.latePaymentReview?.flagged && Number(order.latePaymentReview.amount) > 0) {
            return roundCurrency(order.latePaymentReview.amount);
        }
        return 0;
    }

    if (order.paymentMethod === 'COD') {
        if (order.codCollection?.collected && Number(order.codCollection.collectedAmount) > 0) {
            return roundCurrency(order.codCollection.collectedAmount);
        }
        if (isPaidOrRefunded) {
            return roundCurrency(order.totalAmount);
        }
        return 0;
    }

    if (isPaidOrRefunded) {
        return roundCurrency(order.totalAmount);
    }

    return 0;
};

const computeRefundTotals = (order) => {
    const refunds = Array.isArray(order?.refunds) ? order.refunds : [];
    let refundedAmount = 0;
    let activeRefundAmount = 0; // Pending + Processing + Refunded

    for (const r of refunds) {
        const amt = Number(r?.amount) || 0;
        if (r?.status === 'Refunded') {
            refundedAmount += amt;
            activeRefundAmount += amt;
        } else if (r?.status === 'Pending' || r?.status === 'Processing') {
            activeRefundAmount += amt;
        }
    }

    const actualPaidAmount = getOrderActualPaidAmount(order);
    return {
        actualPaidAmount: roundCurrency(actualPaidAmount),
        refundedAmount: roundCurrency(refundedAmount),
        activeRefundAmount: roundCurrency(activeRefundAmount),
        remainingRefundableAmount: roundCurrency(Math.max(0, actualPaidAmount - activeRefundAmount))
    };
};

const computeAggregateRefundStatus = (refunds, fallback = 'Not Required') => {
    if (!Array.isArray(refunds) || refunds.length === 0) {
        return fallback;
    }

    if (refunds.some((r) => r.status === 'Processing')) return 'Processing';
    if (refunds.some((r) => r.status === 'Pending')) return 'Pending';
    if (refunds.some((r) => r.status === 'Refunded')) return 'Refunded';
    if (refunds.some((r) => r.status === 'Failed')) return 'Failed';
    return fallback;
};

const STATUS_TO_TRACKING_KEY = {
    Pending: 'pending',
    Confirmed: 'confirmed',
    Processing: 'packed',
    Packed: 'packed',
    Shipped: 'shipped',
    'Out for Delivery': 'out_for_delivery',
    Delivered: 'delivered',
    Cancelled: 'cancelled'
};

const buildStatusHistoryEntry = ({
    previousStatus,
    newStatus,
    status = '',
    message = '',
    location = '',
    updatedBy = '',
    actorId = null,
    actorType = 'System',
    actorName = '',
    reason = '',
    timestamp = new Date()
}) => {
    const normalizedStatus = status || STATUS_TO_TRACKING_KEY[String(newStatus)] || String(newStatus || '').toLowerCase();
    const cleanReason = String(reason || message || '').trim().slice(0, 500);
    const cleanActor = String(updatedBy || actorName || actorType || '').trim().slice(0, 100);
    return {
        status: normalizedStatus,
        message: cleanReason,
        location: String(location || '').trim().slice(0, 200),
        updatedBy: cleanActor,
        previousStatus: String(previousStatus || ''),
        newStatus: String(newStatus),
        actorId,
        actorType,
        actorName: String(actorName || '').trim().slice(0, 100),
        reason: cleanReason,
        timestamp
    };
};

const buildAuditLogEntry = ({
    eventType,
    actorId = null,
    actorType = 'System',
    actorName = '',
    summary,
    reason = '',
    metadata = {},
    timestamp = new Date()
}) => ({
    eventType: String(eventType).slice(0, 64),
    actorId,
    actorType,
    actorName: String(actorName || '').trim().slice(0, 100),
    summary: String(summary || '').trim().slice(0, 300),
    reason: String(reason || '').trim().slice(0, 500),
    metadata,
    timestamp
});

/**
 * Atomically deduct stock for all items in an order.
 * Aggregates quantities per productId so multi-size items for the same SKU deduct atomically.
 * Automatically rolls back prior deductions if any product fails the stock check.
 */
const deductInventoryForOrder = async ({
    ProductModel,
    items,
    orderId = null,
    orderNumber = '',
    actorId = null,
    actorType = 'Customer',
    actorName = ''
}) => {
    const qtyByProductId = new Map();
    for (const item of items) {
        const pid = String(item.productId).trim();
        qtyByProductId.set(pid, (qtyByProductId.get(pid) || 0) + Number(item.quantity));
    }

    const deductedList = [];

    try {
        for (const [productId, totalQty] of qtyByProductId.entries()) {
            const now = new Date();
            const updatedProduct = await ProductModel.findOneAndUpdate(
                {
                    id: productId,
                    isActive: { $ne: false },
                    availability: 'In Stock',
                    stockQuantity: { $type: 'number', $gte: totalQty }
                },
                {
                    $inc: { stockQuantity: -totalQty },
                    $set: { inventoryUpdatedAt: now },
                    $push: {
                        inventoryLogs: {
                            action: 'order_deduction',
                            previousQuantity: null,
                            newQuantity: 0,
                            delta: -totalQty,
                            orderId,
                            orderNumber,
                            actorId,
                            actorType,
                            actorName,
                            reason: `Reserved for order ${orderNumber || ''}`.trim(),
                            timestamp: now
                        }
                    }
                },
                { returnDocument: 'after' }
            );

            if (!updatedProduct) {
                const current = await ProductModel.findOne({ id: productId }).select(
                    'id title isActive availability stockQuantity'
                );

                let errorMessage = `Insufficient stock for ${productId}`;
                let statusCode = 409;
                if (!current || current.isActive === false) {
                    errorMessage = `Product not found or inactive: ${current?.title || productId}`;
                    statusCode = 404;
                } else if (current.availability !== 'In Stock') {
                    errorMessage = `${current.title} is currently unavailable`;
                    statusCode = 400;
                } else if (!isProductInventoryConfigured(current)) {
                    errorMessage = `Inventory setup is required for ${current.title} before orders can be placed.`;
                    statusCode = 400;
                } else {
                    errorMessage = `Insufficient stock for ${current.title}. Available: ${current.stockQuantity}, requested: ${totalQty}.`;
                    statusCode = 409;
                }

                const err = new Error(errorMessage);
                err.statusCode = statusCode;
                throw err;
            }

            // Fix the newQuantity/previousQuantity snapshot in the pushed log entry if possible
            if (Array.isArray(updatedProduct.inventoryLogs) && updatedProduct.inventoryLogs.length > 0) {
                const lastLog = updatedProduct.inventoryLogs[updatedProduct.inventoryLogs.length - 1];
                if (lastLog && lastLog.action === 'order_deduction') {
                    const prevQty = updatedProduct.stockQuantity + totalQty;
                    if (typeof ProductModel.updateOne === 'function') {
                        await ProductModel.updateOne(
                            { _id: updatedProduct._id, 'inventoryLogs._id': lastLog._id },
                            {
                                $set: {
                                    'inventoryLogs.$.previousQuantity': prevQty,
                                    'inventoryLogs.$.newQuantity': updatedProduct.stockQuantity
                                }
                            }
                        ).catch(() => {});
                    }
                }
            }

            deductedList.push({
                productId,
                productTitle: updatedProduct.title,
                quantity: totalQty,
                newStockQuantity: updatedProduct.stockQuantity
            });
        }

        return deductedList;
    } catch (error) {
        // Rollback any already-deducted items in reverse order
        for (const deducted of deductedList.reverse()) {
            try {
                await ProductModel.findOneAndUpdate(
                    { id: deducted.productId },
                    {
                        $inc: { stockQuantity: deducted.quantity },
                        $set: { inventoryUpdatedAt: new Date() },
                        $push: {
                            inventoryLogs: {
                                action: 'order_restoration',
                                previousQuantity: null,
                                newQuantity: deducted.newStockQuantity + deducted.quantity,
                                delta: deducted.quantity,
                                orderId,
                                orderNumber,
                                actorId,
                                actorType: 'System',
                                actorName: 'System Rollback',
                                reason: 'Rollback after failed order checkout',
                                timestamp: new Date()
                            }
                        }
                    },
                    { returnDocument: 'after' }
                );
            } catch (rollbackErr) {
                console.error('Inventory Rollback Error:', rollbackErr.message);
            }
        }

        throw error;
    }
};

/**
 * Validate all line items in an order/cart against Product availability, active flag, and stockQuantity.
 * Collects every out-of-stock, insufficient-stock, inactive, or unconfigured item so callers can return a clear 400 error.
 */
const validateProductsAvailability = async ({
    ProductModel,
    items,
    requireStockCheck = true
}) => {
    const qtyByProductId = new Map();
    for (const item of items || []) {
        const pid = String(item?.productId || '').trim();
        const qty = Number(item?.quantity) || 0;
        if (pid) {
            qtyByProductId.set(pid, (qtyByProductId.get(pid) || 0) + qty);
        }
    }

    const productMap = new Map();
    const issues = [];

    for (const [productId, requestedQty] of qtyByProductId.entries()) {
        const product = await ProductModel.findOne({ id: productId });
        if (!product) {
            issues.push({
                productId,
                productName: productId,
                code: 'NOT_FOUND',
                available: 0,
                requested: requestedQty,
                message: `Product not found (${productId})`
            });
            continue;
        }

        productMap.set(productId, product);

        if (product.isActive === false) {
            issues.push({
                productId,
                productName: product.title,
                code: 'INACTIVE',
                available: 0,
                requested: requestedQty,
                message: `${product.title} is inactive and unavailable`
            });
            continue;
        }

        if (product.availability && product.availability !== 'In Stock') {
            issues.push({
                productId,
                productName: product.title,
                code: 'UNAVAILABLE',
                available: 0,
                requested: requestedQty,
                message: `${product.title} is currently ${product.availability}`
            });
            continue;
        }

        const resolvedStock =
            typeof product.stockQuantity === 'number' && Number.isFinite(product.stockQuantity)
                ? product.stockQuantity
                : typeof product.stock === 'number' && Number.isFinite(product.stock)
                    ? product.stock
                    : null;

        if (requireStockCheck && typeof resolvedStock === 'number' && resolvedStock <= 0) {
            issues.push({
                productId,
                productName: product.title,
                code: 'OUT_OF_STOCK',
                available: 0,
                requested: requestedQty,
                message: `${product.title} is out of stock`
            });
            continue;
        }

        if (!isProductInventoryConfigured(product)) {
            issues.push({
                productId,
                productName: product.title,
                code: 'INVENTORY_SETUP_REQUIRED',
                available: null,
                requested: requestedQty,
                message: `Inventory setup is required for ${product.title} before orders can be placed`
            });
            continue;
        }

        if (requireStockCheck) {
            if (product.stockQuantity < requestedQty) {
                issues.push({
                    productId,
                    productName: product.title,
                    code: 'INSUFFICIENT_STOCK',
                    available: product.stockQuantity,
                    requested: requestedQty,
                    message: `${product.title} has only ${product.stockQuantity} left (requested ${requestedQty})`
                });
            }
        }
    }

    return { productMap, issues };
};

/**
 * Atomically restore stock exactly once for a cancelled or failed-payment order that previously deducted inventory.
 */
const restoreOrderInventoryOnce = async ({
    OrderModel,
    ProductModel,
    order,
    actorId = null,
    actorType = 'System',
    actorName = '',
    reason = 'Order cancelled'
}) => {
    if (!order || !order.inventoryDeducted || order.inventoryRestored) {
        return { restored: false, items: [] };
    }

    // Claim restoration atomically on the order first to guarantee at-most-once restoration under concurrency
    const claimedOrder = await OrderModel.findOneAndUpdate(
        {
            _id: order._id,
            inventoryDeducted: true,
            inventoryRestored: { $ne: true }
        },
        {
            $set: { inventoryRestored: true }
        },
        { returnDocument: 'after' }
    );

    if (!claimedOrder) {
        return { restored: false, items: [] };
    }

    const qtyByProductId = new Map();
    for (const item of order.items || []) {
        const pid = String(item.productId).trim();
        qtyByProductId.set(pid, (qtyByProductId.get(pid) || 0) + Number(item.quantity));
    }

    const restoredItems = [];
    const now = new Date();

    for (const [productId, qty] of qtyByProductId.entries()) {
        const updatedProduct = await ProductModel.findOneAndUpdate(
            { id: productId },
            {
                $inc: { stockQuantity: qty },
                $set: { inventoryUpdatedAt: now, inventoryConfigured: true },
                $push: {
                    inventoryLogs: {
                        action: 'order_restoration',
                        previousQuantity: null,
                        newQuantity: 0,
                        delta: qty,
                        orderId: order._id,
                        orderNumber: order.orderNumber,
                        actorId,
                        actorType,
                        actorName,
                        reason,
                        timestamp: now
                    }
                }
            },
            { returnDocument: 'after' }
        );

        if (updatedProduct && typeof updatedProduct.stockQuantity === 'number') {
            restoredItems.push({
                productId,
                quantity: qty,
                newStockQuantity: updatedProduct.stockQuantity
            });
        }
    }

    if (restoredItems.length > 0 && canQueryModel(OrderModel, 'updateOne')) {
        const isFailureReason = String(reason || '').toLowerCase().includes('fail');
        await OrderModel.updateOne(
            { _id: order._id },
            {
                $push: {
                    auditLogs: buildAuditLogEntry({
                        eventType: 'STOCK_RESTORED',
                        actorId,
                        actorType,
                        actorName,
                        summary: `Restored inventory for ${restoredItems.length} SKU(s) ${isFailureReason ? 'on payment failure' : 'on cancellation'}`,
                        reason,
                        metadata: { restoredItems },
                        timestamp: now
                    })
                }
            }
        ).catch(() => {});
    }

    return { restored: true, items: restoredItems };
};

/**
 * Safely restock inspected returned jewellery items at-most-once.
 * Separate from cancellation `restoreOrderInventoryOnce()` and logs `return_restock`.
 */
const restockReturnedOrderItemsOnce = async ({
    OrderModel,
    ProductModel,
    order,
    itemsToRestock = null,
    actorId = null,
    actorType = 'Admin',
    actorName = '',
    reason = 'Returned jewellery inspected and restocked'
}) => {
    if (!order || order.returnRequest?.restocked) {
        return { restocked: false, items: [] };
    }

    const now = new Date();
    const claimedOrder = await OrderModel.findOneAndUpdate(
        {
            _id: order._id,
            'returnRequest.restocked': { $ne: true }
        },
        {
            $set: {
                'returnRequest.restocked': true,
                'returnRequest.restockedAt': now
            }
        },
        { returnDocument: 'after' }
    );

    if (!claimedOrder) {
        return { restocked: false, items: [] };
    }

    const sourceItems =
        Array.isArray(itemsToRestock) && itemsToRestock.length > 0
            ? itemsToRestock
            : Array.isArray(order.returnRequest?.items) && order.returnRequest.items.length > 0
                ? order.returnRequest.items
                : order.items || [];

    const qtyByProductId = new Map();
    for (const item of sourceItems) {
        const pid = String(item.productId || '').trim();
        const qty = Number(item.quantity);
        if (pid && Number.isInteger(qty) && qty > 0) {
            qtyByProductId.set(pid, (qtyByProductId.get(pid) || 0) + qty);
        }
    }

    const restockedItems = [];

    for (const [productId, qty] of qtyByProductId.entries()) {
        const updatedProduct = await ProductModel.findOneAndUpdate(
            { id: productId },
            {
                $inc: { stockQuantity: qty },
                $set: { inventoryUpdatedAt: now, inventoryConfigured: true },
                $push: {
                    inventoryLogs: {
                        action: 'return_restock',
                        previousQuantity: null,
                        newQuantity: 0,
                        delta: qty,
                        orderId: order._id,
                        orderNumber: order.orderNumber,
                        actorId,
                        actorType,
                        actorName,
                        reason,
                        timestamp: now
                    }
                }
            },
            { returnDocument: 'after' }
        );

        if (updatedProduct && typeof updatedProduct.stockQuantity === 'number') {
            restockedItems.push({
                productId,
                quantity: qty,
                newStockQuantity: updatedProduct.stockQuantity
            });
        }
    }

    if (canQueryModel(OrderModel, 'updateOne')) {
        await OrderModel.updateOne(
            { _id: order._id },
            {
                $set: {
                    'returnRequest.restockedItems': restockedItems
                },
                $push: {
                    auditLogs: buildAuditLogEntry({
                        eventType: 'RETURN_RESTOCKED',
                        actorId,
                        actorType,
                        actorName,
                        summary: `Restocked ${restockedItems.length} returned SKU(s) into inventory`,
                        reason,
                        metadata: { restockedItems },
                        timestamp: now
                    })
                }
            }
        ).catch(() => {});
    }

    return { restocked: true, items: restockedItems, restockedAt: now };
};

const isValidHttpUrl = (value) => {
    if (typeof value !== 'string' || !value.trim()) return false;
    try {
        const parsed = new URL(value.trim());
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
};

const TRACKING_STATUS_DISPLAY_LABELS = {
    pending: 'Order Placed',
    confirmed: 'Order Confirmed',
    packed: 'Packed',
    shipped: 'Shipped',
    out_for_delivery: 'Out for Delivery',
    delivered: 'Delivered',
    cancelled: 'Order Cancelled',
    refund_initiated: 'Refund Initiated',
    refunded: 'Refund Credited'
};

const DEFAULT_CUSTOMER_STATUS_MESSAGES = {
    pending: 'Order placed and awaiting confirmation',
    confirmed: 'Order confirmed',
    packed: 'Packed and ready for dispatch',
    shipped: 'Order shipped via insured courier partner',
    out_for_delivery: 'Out for delivery',
    delivered: 'Delivered',
    cancelled: 'Order cancelled',
    refund_initiated: 'Refund initiated to your original payment method',
    refunded: 'Refund credited to your original payment method'
};

const normalizeCustomerTrackingKey = (rawStatus) => {
    const key = String(rawStatus || 'pending').trim().toLowerCase().replace(/\s+/g, ' ');
    switch (key) {
        case 'confirmed':
            return 'confirmed';
        case 'packed':
        case 'processing':
            return 'packed';
        case 'shipped':
            return 'shipped';
        case 'out for delivery':
        case 'out_for_delivery':
        case 'out-for-delivery':
            return 'out_for_delivery';
        case 'delivered':
            return 'delivered';
        case 'cancelled':
        case 'canceled':
            return 'cancelled';
        case 'refund_initiated':
        case 'refund initiated':
        case 'refund-initiated':
            return 'refund_initiated';
        case 'refunded':
            return 'refunded';
        default:
            return 'pending';
    }
};

const formatCustomerStatusLabel = (rawStatus) => {
    const raw = String(rawStatus || '').trim();
    if (/^return\s+/i.test(raw)) {
        return raw;
    }
    const key = normalizeCustomerTrackingKey(raw);
    return TRACKING_STATUS_DISPLAY_LABELS[key] || 'Order Placed';
};

const toCustomerFriendlyMessage = (rawText, rawStatus, { amount = 0 } = {}) => {
    const key = normalizeCustomerTrackingKey(rawStatus);
    const defaultMsg = DEFAULT_CUSTOMER_STATUS_MESSAGES[key] || 'Order updated';
    const trimmed = String(rawText || '').trim();

    if (!trimmed) {
        if (/^return\s+/i.test(String(rawStatus || ''))) {
            return String(rawStatus).trim();
        }
        return defaultMsg;
    }

    if (
        /\bPAYMENT_MOCK_MODE\b|\bauto-?simulation\b|Auto (?:Tracking|Refund) Simulator|Historical order record|Inventory Reservation|System Rollback|Refund Safety Guard|Razorpay Refund Guard|Courier webhook updated status/i.test(
            trimmed
        )
    ) {
        return defaultMsg;
    }

    if (
        /^(?:Order status changed from|Order moved to|Shipping status updated to|Order placed with status|Current order status:|Courier update:)\s*/i.test(
            trimmed
        )
    ) {
        return defaultMsg;
    }

    if (/^Razorpay payment verified/i.test(trimmed)) {
        return 'Payment verified and order confirmed';
    }

    if (/Late Razorpay payment\s*\([^)]+\)\s*verified after order cancellation/i.test(trimmed)) {
        return 'Payment received after cancellation — refund review initiated';
    }

    if (/Automatic refund on cancellation:/i.test(trimmed)) {
        const afterColon = trimmed.split(':').slice(1).join(':').trim();
        const formattedAmt = Number(amount) > 0 ? Number(amount).toLocaleString('en-IN') : '';
        if (afterColon && !/rfnd_|pay_|order_/i.test(afterColon)) {
            return formattedAmt
                ? `Refund initiated for ₹${formattedAmt} (${afterColon})`
                : `Refund initiated (${afterColon})`;
        }
        return formattedAmt
            ? `Refund initiated for ₹${formattedAmt}`
            : DEFAULT_CUSTOMER_STATUS_MESSAGES.refund_initiated;
    }

    if (/\brfnd_(?:mock|manual|rzp)?[a-z0-9_]*\b/i.test(trimmed) || (key === 'refund_initiated' && /\brefund\b/i.test(trimmed))) {
        if (key === 'refunded' || /\b(?:completed|credited)\b/i.test(trimmed)) {
            return DEFAULT_CUSTOMER_STATUS_MESSAGES.refunded;
        }
        const amountMatch = trimmed.match(/₹\s*([\d,]+(?:\.\d+)?)/);
        const numericAmount = amountMatch
            ? Number(amountMatch[1].replace(/,/g, ''))
            : Number(amount || 0);
        if (Number.isFinite(numericAmount) && numericAmount > 0) {
            return `Refund initiated for ₹${numericAmount.toLocaleString('en-IN')}`;
        }
        return DEFAULT_CUSTOMER_STATUS_MESSAGES.refund_initiated;
    }

    const cleaned = trimmed
        .replace(/\s*\(\s*(?:pay|order|rfnd|rzp)_[a-z0-9_]+\s*\)/gi, '')
        .replace(/\b(?:pay|order|rfnd)_(?:mock|manual|rzp)?[a-z0-9_]+\b/gi, '')
        .replace(/\bout_for_delivery\b/gi, 'out for delivery')
        .replace(/\brefund_initiated\b/gi, 'refund initiated')
        .replace(/\breturn_restock\b/gi, 'returned item restocked')
        .replace(/\s{2,}/g, ' ')
        .trim();

    if (!cleaned) {
        return defaultMsg;
    }

    return cleaned;
};

/**
 * Build unified chronological timeline from statusHistory + auditLogs (or synthesize legacy baseline).
 * When customerFacing is true, filters internal system/inventory/mock logs and strips internal IDs & actor metadata.
 */
const buildCustomerTimeline = (order) => {
    if (!order) return [];

    const events = [];
    const refundAmount = Number(order.refund?.amount || order.totalAmount || 0);
    const seen = new Set();

    const pushUnique = (entry) => {
        const key = `${entry.eventType}|${entry.summary}|${entry.timestamp ? new Date(entry.timestamp).getTime() : ''}`;
        if (seen.has(key)) return;
        seen.add(key);
        events.push(entry);
    };

    if (Array.isArray(order.statusHistory) && order.statusHistory.length > 0) {
        for (const sh of order.statusHistory) {
            const rawTarget = sh.newStatus || sh.status || 'Pending';
            const statusKey = normalizeCustomerTrackingKey(sh.status || rawTarget);
            const label = formatCustomerStatusLabel(rawTarget);
            const summary = toCustomerFriendlyMessage(
                sh.message || sh.reason || '',
                sh.status || rawTarget,
                { amount: refundAmount }
            );
            const cleanedReason = sh.reason
                ? toCustomerFriendlyMessage(sh.reason, sh.status || rawTarget, { amount: refundAmount })
                : '';
            const showReason =
                cleanedReason &&
                cleanedReason.toLowerCase() !== summary.toLowerCase() &&
                !/^(?:Customer|Admin|System)$/i.test(cleanedReason)
                    ? cleanedReason
                    : '';

            let eventType = sh.previousStatus ? 'STATUS_CHANGE' : 'ORDER_CREATED';
            if (statusKey === 'cancelled') eventType = 'ORDER_CANCELLED';
            else if (statusKey === 'refund_initiated') eventType = 'REFUND_INITIATED';
            else if (statusKey === 'refunded') eventType = 'REFUND_COMPLETED';
            else if (/^return\s+/i.test(String(rawTarget))) eventType = 'RETURN_UPDATED';

            pushUnique({
                source: 'status',
                eventType,
                label,
                summary,
                reason: showReason,
                location: String(sh.location || '').trim(),
                timestamp: sh.timestamp || order.createdAt
            });
        }
    }

    if (Array.isArray(order.auditLogs) && order.auditLogs.length > 0) {
        for (const log of order.auditLogs) {
            if (log.eventType === 'PAYMENT_SUCCESS') {
                pushUnique({
                    source: 'status',
                    eventType: 'PAYMENT_SUCCESS',
                    label: 'Payment Confirmed',
                    summary: 'Online payment verified',
                    reason: '',
                    location: '',
                    timestamp: log.timestamp
                });
            } else if (log.eventType === 'LATE_PAYMENT_FLAGGED') {
                pushUnique({
                    source: 'status',
                    eventType: 'LATE_PAYMENT_FLAGGED',
                    label: 'Refund Review Opened',
                    summary: 'Payment received after order cancellation — refund review initiated',
                    reason: '',
                    location: '',
                    timestamp: log.timestamp
                });
            } else if (log.eventType === 'ORDER_RECOVERED') {
                pushUnique({
                    source: 'status',
                    eventType: 'ORDER_RECOVERED',
                    label: 'Order Restored',
                    summary: 'Order restored to active processing',
                    reason: log.reason ? toCustomerFriendlyMessage(log.reason, 'pending') : '',
                    location: '',
                    timestamp: log.timestamp
                });
            }
        }
    }

    if (events.length === 0) {
        pushUnique({
            source: 'legacy',
            eventType: 'ORDER_CREATED',
            label: 'Order Placed',
            summary: `Order #${order.orderNumber} placed (${order.paymentMethod})`,
            reason: '',
            location: '',
            timestamp: order.createdAt
        });

        if (order.orderStatus && order.orderStatus !== 'Pending') {
            const label = formatCustomerStatusLabel(order.orderStatus);
            pushUnique({
                source: 'legacy',
                eventType: 'STATUS_CHANGE',
                label,
                summary: DEFAULT_CUSTOMER_STATUS_MESSAGES[normalizeCustomerTrackingKey(order.orderStatus)] || label,
                reason: '',
                location: '',
                timestamp: order.updatedAt || order.createdAt
            });
        }
    }

    events.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
    return events;
};

/**
 * Build unified chronological timeline from statusHistory + auditLogs (or synthesize legacy baseline).
 */
const buildUnifiedTimeline = (order, { customerFacing = false } = {}) => {
    if (customerFacing) {
        return buildCustomerTimeline(order);
    }
    if (!order) return [];

    const events = [];

    if (Array.isArray(order.auditLogs) && order.auditLogs.length > 0) {
        for (const log of order.auditLogs) {
            events.push({
                id: log._id ? String(log._id) : undefined,
                source: 'audit',
                eventType: log.eventType,
                actorType: log.actorType,
                actorName: log.actorName || log.actorType,
                summary: log.summary,
                reason: log.reason || '',
                metadata: log.metadata || {},
                timestamp: log.timestamp
            });
        }
    }

    if (Array.isArray(order.statusHistory) && order.statusHistory.length > 0) {
        const hasStatusAudit = events.some(
            (e) => e.eventType === 'STATUS_CHANGE' || e.eventType === 'ORDER_CREATED'
        );
        if (!hasStatusAudit) {
            for (const sh of order.statusHistory) {
                events.push({
                    id: sh._id ? String(sh._id) : undefined,
                    source: 'status',
                    eventType: sh.previousStatus ? 'STATUS_CHANGE' : 'ORDER_CREATED',
                    actorType: sh.actorType,
                    actorName: sh.actorName || sh.actorType,
                    summary: sh.previousStatus
                        ? `Order status changed from ${sh.previousStatus} to ${sh.newStatus}`
                        : `Order placed with status ${sh.newStatus}`,
                    reason: sh.reason || '',
                    metadata: {
                        previousStatus: sh.previousStatus,
                        newStatus: sh.newStatus
                    },
                    timestamp: sh.timestamp
                });
            }
        }
    }

    // Legacy fallback for old orders without history arrays
    if (events.length === 0) {
        events.push({
            source: 'legacy',
            eventType: 'ORDER_CREATED',
            actorType: 'Customer',
            actorName: 'Customer',
            summary: `Order #${order.orderNumber} placed (${order.paymentMethod})`,
            reason: '',
            metadata: { newStatus: 'Pending' },
            timestamp: order.createdAt
        });

        if (order.orderStatus && order.orderStatus !== 'Pending') {
            events.push({
                source: 'legacy',
                eventType: 'STATUS_CHANGE',
                actorType: 'System',
                actorName: 'System',
                summary: `Current order status: ${order.orderStatus}`,
                reason: 'Historical order record (pre-audit log)',
                metadata: { newStatus: order.orderStatus },
                timestamp: order.updatedAt || order.createdAt
            });
        }
    }

    events.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
    return events;
};

module.exports = {
    ORDER_STATUSES,
    ORDER_STATUS_TRANSITIONS,
    FULFILLMENT_STATUSES,
    CUSTOMER_CANCELLABLE_STATUSES,
    ADMIN_CANCELLABLE_STATUSES,
    REFUND_STATUSES,
    REFUND_METHODS,
    REFUND_TRANSITIONS,
    RETURN_STATUSES,
    ADMIN_RETURN_TARGET_STATUSES,
    RETURN_TRANSITIONS,
    getReturnWindowDays,
    resolveDeliveredAt,
    computeReturnedItemsValue,
    roundCurrency,
    generateRefundId,
    isProductInventoryConfigured,
    getOrderActualPaidAmount,
    computeRefundTotals,
    computeAggregateRefundStatus,
    buildStatusHistoryEntry,
    buildAuditLogEntry,
    validateProductsAvailability,
    deductInventoryForOrder,
    restoreOrderInventoryOnce,
    restockReturnedOrderItemsOnce,
    isValidHttpUrl,
    TRACKING_STATUS_DISPLAY_LABELS,
    DEFAULT_CUSTOMER_STATUS_MESSAGES,
    normalizeCustomerTrackingKey,
    formatCustomerStatusLabel,
    toCustomerFriendlyMessage,
    buildCustomerTimeline,
    buildUnifiedTimeline
};
