const mongoose = require('mongoose');
const crypto = require('crypto');

const Order = require('../models/order');
const Product = require('../models/product');
const User = require('../models/user');
const { sendOrderNotification } = require('../utils/emailService');
const {
    roundCurrency,
    generateRefundId,
    getOrderActualPaidAmount,
    computeAggregateRefundStatus,
    buildStatusHistoryEntry,
    buildAuditLogEntry,
    validateProductsAvailability,
    deductInventoryForOrder,
    restoreOrderInventoryOnce
} = require('../utils/orderHelpers');
const { isOrderShippingLocked, scheduleAutoTrackingSimulation } = require('../utils/orderTracking');
const {
    isPaymentMockMode,
    createMockRazorpayOrder,
    getRazorpayConfig,
    getRazorpayClient,
    toPaise,
    formatRazorpayGatewayError,
    sanitizeGatewayMetadata,
    sanitizeGatewayText,
    verifyRazorpayPaymentSignature,
    verifyRazorpayWebhookSignature
} = require('../utils/razorpay');

const resolvePaymentGatewayContext = () => {
    const mockMode = isPaymentMockMode();
    if (mockMode) {
        const keyId =
            typeof process.env.RAZORPAY_KEY_ID === 'string' && process.env.RAZORPAY_KEY_ID.trim()
                ? process.env.RAZORPAY_KEY_ID.trim()
                : 'rzp_mock_key_id';
        return { mockMode: true, keyId, razorpayClient: null };
    }

    const { keyId } = getRazorpayConfig();
    return {
        mockMode: false,
        keyId,
        razorpayClient: getRazorpayClient()
    };
};

const sendRazorpayConfigErrorIfApplicable = (res, error, logLabel = 'Razorpay Configuration Error:') => {
    if (!error || ![
        'RAZORPAY_CONFIG_MISSING',
        'RAZORPAY_CONFIG_INVALID',
        'RAZORPAY_WEBHOOK_CONFIG_MISSING',
        'PAYMENT_MOCK_MODE_BLOCKED'
    ].includes(error.code)) {
        return false;
    }

    console.error(logLabel, {
        message: error.message,
        name: error.name || 'Error',
        code: error.code,
        statusCode: error.statusCode ?? 500
    });
    res.status(error.statusCode || 500).json({
        success: false,
        ...(error.code === 'PAYMENT_MOCK_MODE_BLOCKED' ? { code: error.code } : {}),
        message: error.message
    });
    return true;
};

const inFlightRazorpayCheckouts = new Map();

const SHIPPING_FIELD_MAX_LENGTHS = {
    recipientName: 100,
    address: 300,
    city: 100,
    state: 100,
    pincode: 10,
    country: 100
};

/**
 * Log structured, secret-safe Razorpay orders.create failure details to the server console.
 * Includes message, name, code, statusCode, sanitized error object, and formatRazorpayGatewayError output.
 */
const logRazorpayOrderCreateError = (gatewayErr, context = {}) => {
    const gatewayErrorDetails = formatRazorpayGatewayError(gatewayErr);
    const isObj = Boolean(gatewayErr && typeof gatewayErr === 'object');
    const rawErrorObj = isObj ? (gatewayErr.error ?? gatewayErr.response?.data?.error ?? null) : null;
    const sanitizedErrorObj = rawErrorObj !== null && rawErrorObj !== undefined
        ? (sanitizeGatewayMetadata(rawErrorObj) ?? null)
        : null;

    const rawMessage = isObj && gatewayErr.message !== undefined && gatewayErr.message !== null
        ? sanitizeGatewayText(gatewayErr.message, 500)
        : null;
    const rawName = isObj && gatewayErr.name
        ? sanitizeGatewayText(gatewayErr.name, 100)
        : null;
    const rawCode = isObj && gatewayErr.code !== undefined && gatewayErr.code !== null
        ? sanitizeGatewayText(gatewayErr.code, 100)
        : null;
    const rawStatusCode = isObj
        ? (gatewayErr.statusCode ?? gatewayErr.status ?? gatewayErr.response?.status ?? null)
        : null;

    console.error('Razorpay orders.create Error:', {
        ...context,
        ...gatewayErrorDetails,
        message: rawMessage || gatewayErrorDetails.message || null,
        name: rawName,
        code: gatewayErrorDetails.code || rawCode || null,
        statusCode: gatewayErrorDetails.statusCode ?? rawStatusCode ?? null,
        ...(rawCode && gatewayErrorDetails.code && rawCode !== gatewayErrorDetails.code
            ? { rawCode }
            : {}),
        error: sanitizedErrorObj,
        formatRazorpayGatewayError: gatewayErrorDetails
    });

    return gatewayErrorDetails;
};

/**
 * Extract safe, structured error details for Mongoose/MongoDB persistence failures.
 */
const formatPersistenceError = (err) => {
    if (!err || typeof err !== 'object') {
        return { message: String(err || 'Unknown persistence error') };
    }

    const details = {
        name: err.name || 'Error',
        message: err.message || 'Unknown persistence error'
    };

    if (err.code !== undefined) {
        details.code = err.code;
    }
    if (err.keyPattern) {
        details.keyPattern = err.keyPattern;
    }
    if (err.path) {
        details.path = err.path;
    }
    if (err.errors && typeof err.errors === 'object') {
        details.validationErrors = Object.fromEntries(
            Object.entries(err.errors).map(([field, valErr]) => [
                field,
                valErr?.message || String(valErr)
            ])
        );
    }

    return details;
};

const generateOrderNumber = () => {
    return `LA${Date.now()}${crypto.randomInt(1000, 9999)}`;
};

const getActorDisplay = (actor, fallback = 'Customer') => {
    if (!actor || typeof actor !== 'object') return fallback;
    return String(actor.name || actor.email || fallback).trim().slice(0, 100);
};

const resolveCustomerContact = async (order) => {
    if (!order) return { email: '', name: 'Valued Client' };
    if (order.user && typeof order.user === 'object' && order.user.email) {
        return {
            email: order.user.email,
            name: order.user.name || order.shippingAddress?.recipientName || 'Valued Client'
        };
    }
    if (order.user && mongoose.isValidObjectId(order.user) && (mongoose.connection.readyState === 1 || User.findById !== mongoose.Model.findById)) {
        try {
            const userDoc = await User.findById(order.user).select('name email');
            if (userDoc?.email) {
                return {
                    email: userDoc.email,
                    name: userDoc.name || order.shippingAddress?.recipientName || 'Valued Client'
                };
            }
        } catch {
            // Ignore lookup failures in mocked test contexts
        }
    }
    return {
        email: '',
        name: order.shippingAddress?.recipientName || 'Valued Client'
    };
};

const recordSafeDiagnostic = async (orderId, message) => {
    try {
        if (!mongoose.isValidObjectId(orderId)) {
            return;
        }

        await Order.updateOne(
            {
                _id: orderId,
                paymentMethod: 'Online',
                paymentStatus: { $ne: 'Paid' }
            },
            {
                $set: {
                    'payment.lastDiagnostic': sanitizeGatewayText(message, 255)
                }
            }
        );
    } catch (err) {
        console.error('Record Payment Diagnostic Error:', err.message);
    }
};

const rollbackDeductedList = async (deductedList, { orderId = null, orderNumber = '', actorId = null, reason = 'Rollback after payment initiation failure' } = {}) => {
    for (const d of (deductedList || []).slice().reverse()) {
        try {
            await Product.findOneAndUpdate(
                { id: d.productId },
                {
                    $inc: { stockQuantity: d.quantity },
                    $set: { inventoryUpdatedAt: new Date() },
                    $push: {
                        inventoryLogs: {
                            action: 'order_restoration',
                            previousQuantity: d.newStockQuantity ?? null,
                            newQuantity: typeof d.newStockQuantity === 'number' ? d.newStockQuantity + d.quantity : 0,
                            delta: d.quantity,
                            orderId,
                            orderNumber,
                            actorId,
                            actorType: 'System',
                            actorName: 'System Rollback',
                            reason,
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
};

const extractIdempotencyKey = (req) => {
    const rawHeader = typeof req.get === 'function'
        ? req.get('Idempotency-Key')
        : req.headers?.['idempotency-key'];
    const hasHeader = rawHeader !== undefined && rawHeader !== null;
    const hasBody = Boolean(
        req.body &&
        typeof req.body === 'object' &&
        Object.prototype.hasOwnProperty.call(req.body, 'idempotencyKey') &&
        req.body.idempotencyKey !== undefined &&
        req.body.idempotencyKey !== null
    );
    const rawBody = hasBody ? req.body.idempotencyKey : undefined;

    if (hasHeader && typeof rawHeader !== 'string') {
        return { error: 'Invalid Idempotency-Key header' };
    }
    if (hasBody && typeof rawBody !== 'string') {
        return { error: 'idempotencyKey must be a string' };
    }

    const trimmedHeader = typeof rawHeader === 'string' ? rawHeader.trim() : '';
    const trimmedBody = typeof rawBody === 'string' ? rawBody.trim() : '';

    if (hasHeader && !trimmedHeader) {
        return { error: 'Idempotency-Key header cannot be empty' };
    }
    if (hasBody && !trimmedBody) {
        return { error: 'idempotencyKey cannot be empty' };
    }
    if (trimmedHeader && trimmedBody && trimmedHeader !== trimmedBody) {
        return { error: 'Conflicting idempotency keys in header and request body' };
    }

    const key = trimmedHeader || trimmedBody;
    if (!key) {
        return { key: null };
    }

    if (key.length > 128 || /[\x00-\x1F\x7F]/.test(key)) {
        return { error: 'Idempotency key must be 1 to 128 printable characters' };
    }

    return { key };
};

const computeOnlineCheckoutPayloadHash = ({ items, shippingAddress, notes }) => {
    const normalizedItems = items
        .map((item) => ({
            productId: String(item.productId).trim(),
            quantity: Number(item.quantity),
            selectedSize: typeof item.selectedSize === 'string' ? item.selectedSize.trim() : ''
        }))
        .sort((a, b) =>
            `${a.productId}::${a.selectedSize}`.localeCompare(`${b.productId}::${b.selectedSize}`)
        );

    const canonical = {
        items: normalizedItems,
        shippingAddress: {
            recipientName: shippingAddress.recipientName.trim(),
            mobile: shippingAddress.mobile.trim(),
            address: shippingAddress.address.trim(),
            city: shippingAddress.city.trim(),
            state: shippingAddress.state.trim(),
            pincode: shippingAddress.pincode.trim(),
            country: shippingAddress.country.trim()
        },
        paymentMethod: 'Online',
        notes: typeof notes === 'string' ? notes.trim().slice(0, 500) : ''
    };

    return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
};

/**
 * Recompute authoritative INR totals strictly from DB Product records.
 * Falls back to existing order item pricing only if a mocked unit test does not mock Product.findOne.
 */
const recomputeAuthoritativeOrderTotals = async (order) => {
    const orderItems = Array.isArray(order.items) ? order.items : [];
    const needsInventoryReservation = !order.inventoryDeducted || Boolean(order.inventoryRestored);

    const { productMap, issues } = await validateProductsAvailability({
        ProductModel: Product,
        items: orderItems,
        requireStockCheck: needsInventoryReservation
    });

    if (issues.length > 0) {
        return { issues };
    }

    let subtotal = 0;
    const verifiedItems = [];

    for (const item of orderItems) {
        const pid = String(item.productId || '').trim();
        const qty = Number(item.quantity);
        const product = productMap.get(pid);
        if (!product) {
            return {
                issues: [{
                    productId: pid,
                    productName: item.productName || pid,
                    code: 'NOT_FOUND',
                    available: 0,
                    requested: qty,
                    message: `Product not found (${pid})`
                }]
            };
        }

        const unitPrice = Number(product.priceINR);
        if (!Number.isFinite(unitPrice) || unitPrice < 0) {
            return {
                errorStatus: 400,
                errorMessage: `Invalid price for ${product.title}`
            };
        }

        const itemSubtotal = roundCurrency(unitPrice * qty);
        subtotal = roundCurrency(subtotal + itemSubtotal);

        verifiedItems.push({
            product: product._id || item.product,
            productId: product.id,
            productName: String(product.title || '').trim().slice(0, 200),
            productImage: String(product.image || item.productImage || '').slice(0, 1000),
            selectedSize: String(item.selectedSize || '').trim(),
            quantity: qty,
            unitPrice,
            subtotal: itemSubtotal
        });
    }

    const discount = 0;
    const shippingCharge = 0;
    const totalAmount = roundCurrency(subtotal - discount + shippingCharge);

    return {
        issues: [],
        verifiedItems,
        subtotal,
        discount,
        shippingCharge,
        totalAmount,
        needsInventoryReservation
    };
};

/**
 * Shared helper to create (or reuse idempotently) a Razorpay Order for an existing Order document.
 */
const createRazorpayOrderForExistingOrder = async ({ order, user, keyId, razorpayClient }) => {
    const mockMode = isPaymentMockMode();
    const effectiveKeyId = keyId || (mockMode
        ? (typeof process.env.RAZORPAY_KEY_ID === 'string' && process.env.RAZORPAY_KEY_ID.trim()
            ? process.env.RAZORPAY_KEY_ID.trim()
            : 'rzp_mock_key_id')
        : getRazorpayConfig().keyId);
    const orderItems = Array.isArray(order.items) ? order.items : [];
    const recomputed = await recomputeAuthoritativeOrderTotals(order);

    if (recomputed.issues && recomputed.issues.length > 0) {
        return {
            status: 400,
            body: {
                success: false,
                code: 'OUT_OF_STOCK',
                message: `Cannot initiate payment: ${recomputed.issues.map((i) => i.message).join('; ')}.`,
                outOfStockItems: recomputed.issues
            }
        };
    }

    if (recomputed.errorStatus) {
        return {
            status: recomputed.errorStatus,
            body: {
                success: false,
                message: recomputed.errorMessage
            }
        };
    }

    const { verifiedItems, subtotal, discount, shippingCharge, totalAmount, needsInventoryReservation } = recomputed;
    const amountInPaise = toPaise(totalAmount);

    if (!Number.isInteger(amountInPaise) || amountInPaise <= 0) {
        return {
            status: 400,
            body: {
                success: false,
                message: 'Order total amount is invalid for payment'
            }
        };
    }

    // Idempotent reuse when an active Pending Razorpay order already exists for the exact same amount and reserved stock
    const existingRzpOrderId = String(order.payment?.razorpayOrderId || '');
    const isExistingMockOrder = existingRzpOrderId.startsWith('order_mock_');
    if (
        order.paymentStatus === 'Pending' &&
        order.payment?.gateway === 'Razorpay' &&
        existingRzpOrderId &&
        isExistingMockOrder === mockMode &&
        Number(order.payment?.amountPaise) === amountInPaise &&
        !needsInventoryReservation
    ) {
        return {
            status: 200,
            body: {
                success: true,
                idempotent: true,
                message: mockMode
                    ? 'Mock Razorpay order retrieved successfully'
                    : 'Razorpay order retrieved successfully',
                keyId: effectiveKeyId,
                razorpayOrderId: existingRzpOrderId,
                amount: amountInPaise,
                currency: order.payment.currency || 'INR',
                orderId: String(order._id),
                orderNumber: order.orderNumber,
                amountINR: totalAmount,
                ...(mockMode ? { mockMode: true } : {})
            }
        };
    }

    const actorName = getActorDisplay(user, 'Customer');
    let reReservedItems = [];

    if (needsInventoryReservation && orderItems.length > 0) {
        try {
            reReservedItems = await deductInventoryForOrder({
                ProductModel: Product,
                items: orderItems,
                orderId: order._id,
                orderNumber: order.orderNumber,
                actorId: user._id,
                actorType: 'Customer',
                actorName
            });
        } catch (stockError) {
            return {
                status: stockError.statusCode || 409,
                body: {
                    success: false,
                    code: stockError.statusCode === 400 ? 'OUT_OF_STOCK' : 'INSUFFICIENT_STOCK',
                    message: stockError.message || 'Insufficient stock to initiate payment'
                }
            };
        }
    }

    let razorpayOrder;
    if (mockMode) {
        razorpayOrder = createMockRazorpayOrder({
            amountInPaise,
            receipt: order.orderNumber
        });
    } else {
        const client = razorpayClient || getRazorpayClient();
        try {
            razorpayOrder = await client.orders.create({
                amount: amountInPaise,
                currency: 'INR',
                receipt: String(order.orderNumber || '').trim().slice(0, 40),
                notes: {
                    orderId: String(order._id),
                    orderNumber: String(order.orderNumber),
                    userId: String(user._id)
                }
            });
            if (!razorpayOrder || typeof razorpayOrder.id !== 'string' || !razorpayOrder.id.trim()) {
                throw new Error('Razorpay orders.create returned an invalid response without an order id');
            }
        } catch (gatewayErr) {
            if (reReservedItems.length > 0) {
                await rollbackDeductedList(reReservedItems, {
                    orderId: order._id,
                    orderNumber: order.orderNumber,
                    actorId: user._id,
                    reason: 'Rollback because Razorpay order creation failed'
                });
            }
            const gatewayErrorDetails = logRazorpayOrderCreateError(gatewayErr, {
                orderId: String(order._id),
                orderNumber: order.orderNumber,
                amountInPaise
            });
            await recordSafeDiagnostic(
                order._id,
                `Razorpay orders.create failed: ${gatewayErrorDetails.description || gatewayErrorDetails.message}`
            );
            return {
                status: 502,
                body: {
                    success: false,
                    message: 'Unable to create Razorpay payment order. Please try again.'
                }
            };
        }
    }

    const now = new Date();
    const currency = razorpayOrder.currency || 'INR';
    const auditEntriesToPush = [
        buildAuditLogEntry({
            eventType: 'PAYMENT_INITIATED',
            actorId: user._id,
            actorType: 'Customer',
            actorName,
            summary: `Created Razorpay order ${razorpayOrder.id} for ₹${totalAmount}`,
            metadata: { razorpayOrderId: razorpayOrder.id, amount: totalAmount, amountPaise: amountInPaise },
            timestamp: now
        })
    ];

    if (reReservedItems.length > 0) {
        auditEntriesToPush.push(
            buildAuditLogEntry({
                eventType: 'STOCK_DEDUCTED',
                actorId: user._id,
                actorType: 'System',
                actorName: 'Inventory Reservation',
                summary: `Re-reserved stock for ${reReservedItems.length} SKU(s) on payment retry`,
                metadata: { deductedItems: reReservedItems, razorpayOrderId: razorpayOrder.id },
                timestamp: now
            })
        );
    }

    let updatedOrder;
    try {
        updatedOrder = await Order.findOneAndUpdate(
            {
                _id: order._id,
                user: user._id,
                paymentMethod: 'Online',
                paymentStatus: { $in: ['Pending', 'Failed'] },
                orderStatus: { $in: ['Pending', 'Confirmed'] }
            },
            {
                $set: {
                    items: verifiedItems,
                    subtotal,
                    discount,
                    shippingCharge,
                    totalAmount,
                    paymentStatus: 'Pending',
                    'payment.gateway': 'Razorpay',
                    'payment.razorpayOrderId': razorpayOrder.id,
                    'payment.txnid': razorpayOrder.id,
                    'payment.amountPaise': amountInPaise,
                    'payment.currency': currency,
                    'payment.lastInitiatedAt': now,
                    'payment.failureReason': '',
                    ...(reReservedItems.length > 0
                        ? { inventoryDeducted: true, inventoryRestored: false }
                        : {})
                },
                $push: {
                    'payment.attempts': {
                        razorpayOrderId: razorpayOrder.id,
                        txnid: razorpayOrder.id,
                        amount: totalAmount,
                        amountPaise: amountInPaise,
                        currency,
                        status: 'Initiated',
                        initiatedAt: now
                    },
                    auditLogs: { $each: auditEntriesToPush }
                }
            },
            { returnDocument: 'after' }
        );
    } catch (persistError) {
        if (reReservedItems.length > 0) {
            await rollbackDeductedList(reReservedItems, {
                orderId: order._id,
                orderNumber: order.orderNumber,
                actorId: user._id,
                reason: 'Rollback because order persistence failed'
            });
        }
        console.error('Razorpay Order Persistence Error (Order.findOneAndUpdate):', {
            orderId: String(order._id),
            orderNumber: order.orderNumber,
            razorpayOrderId: razorpayOrder?.id,
            ...formatPersistenceError(persistError)
        });
        persistError._alreadyLogged = true;
        throw persistError;
    }

    if (!updatedOrder) {
        if (reReservedItems.length > 0) {
            await rollbackDeductedList(reReservedItems, {
                orderId: order._id,
                orderNumber: order.orderNumber,
                actorId: user._id,
                reason: 'Rollback because Razorpay order initiation lost concurrency guard'
            });
        }
        return {
            status: 409,
            body: {
                success: false,
                message: 'Order is no longer eligible for payment'
            }
        };
    }

    return {
        status: 200,
        body: {
            success: true,
            message: mockMode
                ? 'Mock Razorpay order created successfully'
                : 'Razorpay order created successfully',
            keyId: effectiveKeyId,
            razorpayOrderId: razorpayOrder.id,
            amount: amountInPaise,
            currency,
            orderId: String(updatedOrder._id),
            orderNumber: updatedOrder.orderNumber,
            amountINR: totalAmount,
            ...(mockMode ? { mockMode: true } : {})
        }
    };
};

/**
 * CUSTOMER: CREATE RAZORPAY ORDER
 * POST /api/payments/razorpay/create-order
 *
 * Supports:
 * - { orderId } for an existing unpaid Online order (or payment retry)
 * - { items, shippingAddress, notes } for single-step Online checkout creation
 * Never trusts price, discount, tax, shipping, or total amount sent by the frontend.
 */
const createRazorpayOrder = async (req, res) => {
    let flightKey = null;
    let releaseFlight = null;

    try {
        if (!req.user || !req.user._id) {
            return res.status(401).json({
                success: false,
                message: 'Customer authentication required'
            });
        }

        const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body)
            ? req.body
            : {};

        const hasOrderId = Object.prototype.hasOwnProperty.call(body, 'orderId') && body.orderId !== undefined && body.orderId !== null && String(body.orderId).trim() !== '';

        if (!hasOrderId && (!Array.isArray(body.items) || body.items.length === 0)) {
            return res.status(400).json({
                success: false,
                message: 'Order ID or order items are required'
            });
        }

        const { mockMode, keyId, razorpayClient } = resolvePaymentGatewayContext();

        if (hasOrderId) {
            const rawOrderId = body.orderId;
            if (typeof rawOrderId !== 'string' || !mongoose.isValidObjectId(rawOrderId.trim())) {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid order ID'
                });
            }

            const order = await Order.findById(rawOrderId.trim());
            if (!order) {
                return res.status(404).json({
                    success: false,
                    message: 'Order not found'
                });
            }

            if (String(order.user) !== String(req.user._id)) {
                return res.status(403).json({
                    success: false,
                    message: 'Access denied. You do not own this order.'
                });
            }

            if (order.paymentMethod !== 'Online') {
                return res.status(400).json({
                    success: false,
                    message: 'Cash on Delivery orders do not require online payment'
                });
            }

            if (order.paymentStatus === 'Paid') {
                return res.status(400).json({
                    success: false,
                    message: 'Order is already paid'
                });
            }

            if (order.paymentStatus === 'Refunded') {
                return res.status(400).json({
                    success: false,
                    message: 'Refunded orders cannot be paid'
                });
            }

            if (!['Pending', 'Confirmed'].includes(order.orderStatus) || isOrderShippingLocked(order)) {
                return res.status(400).json({
                    success: false,
                    message: `Order with status '${order.orderStatus}' is not eligible for payment`
                });
            }

            const result = await createRazorpayOrderForExistingOrder({
                order,
                user: req.user,
                keyId,
                razorpayClient
            });
            return res.status(result.status).json(result.body);
        }

        // Single-step online checkout creation: { items, shippingAddress, notes }
        const { items, shippingAddress, notes = '' } = body;

        if (!Array.isArray(items) || items.length === 0) {
            return res.status(400).json({
                success: false,
                message: 'Order ID or order items are required'
            });
        }

        if (!shippingAddress || typeof shippingAddress !== 'object' || Array.isArray(shippingAddress)) {
            return res.status(400).json({
                success: false,
                message: 'Shipping address is required'
            });
        }

        const { key: idempotencyKey, error: idempotencyError } = extractIdempotencyKey(req);
        if (idempotencyError) {
            return res.status(400).json({
                success: false,
                message: idempotencyError
            });
        }

        const requiredFields = ['recipientName', 'mobile', 'address', 'city', 'state', 'pincode', 'country'];
        for (const field of requiredFields) {
            if (typeof shippingAddress[field] !== 'string' || !shippingAddress[field].trim()) {
                return res.status(400).json({
                    success: false,
                    message: `${field} is required`
                });
            }
            const maxLen = SHIPPING_FIELD_MAX_LENGTHS[field];
            if (maxLen && shippingAddress[field].trim().length > maxLen) {
                return res.status(400).json({
                    success: false,
                    message: `${field} must not exceed ${maxLen} characters`
                });
            }
        }

        if (!/^\d{10}$/.test(shippingAddress.mobile.trim())) {
            return res.status(400).json({
                success: false,
                message: 'Enter a valid 10-digit mobile number'
            });
        }

        if (items.length > 20) {
            return res.status(400).json({
                success: false,
                message: 'Maximum 20 items allowed per order'
            });
        }

        const itemKeys = new Set();
        for (const item of items) {
            if (!item || typeof item !== 'object' || Array.isArray(item) || typeof item.productId !== 'string' || !item.productId.trim()) {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid order item or product ID'
                });
            }
            const productId = item.productId.trim();
            const quantity = Number(item.quantity);
            const selectedSize = typeof item.selectedSize === 'string' ? item.selectedSize.trim() : '';

            if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20) {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid product ID or quantity'
                });
            }
            if (selectedSize.length > 100) {
                return res.status(400).json({
                    success: false,
                    message: 'Selected size exceeds maximum length'
                });
            }
            const key = `${productId}::${selectedSize}`;
            if (itemKeys.has(key)) {
                return res.status(400).json({
                    success: false,
                    message: 'Duplicate product and size combinations are not allowed. Update the quantity instead.'
                });
            }
            itemKeys.add(key);
        }

        const idempotencyPayloadHash = idempotencyKey
            ? computeOnlineCheckoutPayloadHash({ items, shippingAddress, notes })
            : '';

        if (idempotencyKey) {
            const candidateFlightKey = `${String(req.user._id)}::${idempotencyKey}`;
            while (inFlightRazorpayCheckouts.has(candidateFlightKey)) {
                try {
                    await inFlightRazorpayCheckouts.get(candidateFlightKey);
                } catch {
                    // Ignore primary failure; DB check below determines state
                }
                const replayed = await Order.findOne({ user: req.user._id, idempotencyKey });
                if (replayed) {
                    if (replayed.idempotencyPayloadHash && idempotencyPayloadHash && replayed.idempotencyPayloadHash !== idempotencyPayloadHash) {
                        return res.status(409).json({
                            success: false,
                            code: 'IDEMPOTENCY_KEY_MISMATCH',
                            message: 'Idempotency-Key was already used with a different order payload'
                        });
                    }
                    if (replayed.paymentStatus === 'Paid') {
                        return res.status(400).json({
                            success: false,
                            message: 'Order is already paid'
                        });
                    }
                    const replayResult = await createRazorpayOrderForExistingOrder({
                        order: replayed,
                        user: req.user,
                        keyId,
                        razorpayClient
                    });
                    return res.status(replayResult.status).json(replayResult.body);
                }
            }

            flightKey = candidateFlightKey;
            const flightPromise = new Promise((resolve) => {
                releaseFlight = resolve;
            });
            inFlightRazorpayCheckouts.set(flightKey, flightPromise);

            const existing = await Order.findOne({ user: req.user._id, idempotencyKey });
            if (existing) {
                if (existing.idempotencyPayloadHash && idempotencyPayloadHash && existing.idempotencyPayloadHash !== idempotencyPayloadHash) {
                    return res.status(409).json({
                        success: false,
                        code: 'IDEMPOTENCY_KEY_MISMATCH',
                        message: 'Idempotency-Key was already used with a different order payload'
                    });
                }
                if (existing.paymentStatus === 'Paid') {
                    return res.status(400).json({
                        success: false,
                        message: 'Order is already paid'
                    });
                }
                const result = await createRazorpayOrderForExistingOrder({
                    order: existing,
                    user: req.user,
                    keyId,
                    razorpayClient
                });
                return res.status(result.status).json(result.body);
            }
        }

        const { productMap, issues } = await validateProductsAvailability({
            ProductModel: Product,
            items,
            requireStockCheck: true
        });

        if (issues.length > 0) {
            const allSetupRequired = issues.every((i) => i.code === 'INVENTORY_SETUP_REQUIRED');
            return res.status(400).json({
                success: false,
                code: allSetupRequired ? 'INVENTORY_SETUP_REQUIRED' : 'OUT_OF_STOCK',
                message: allSetupRequired
                    ? issues.map((i) => i.message).join('; ')
                    : `Unable to place order: ${issues.map((i) => i.message).join('; ')}.`,
                outOfStockItems: issues
            });
        }

        const orderItems = [];
        let subtotal = 0;

        for (const item of items) {
            const productId = String(item.productId || '').trim();
            const quantity = Number(item.quantity);
            let selectedSize = typeof item.selectedSize === 'string' ? item.selectedSize.trim() : '';

            const product = productMap.get(productId);
            const availableSizes = Array.isArray(product.availableSizes)
                ? product.availableSizes.map((s) => String(s).trim()).filter(Boolean)
                : [];

            if (availableSizes.length > 1) {
                if (!selectedSize) {
                    return res.status(400).json({
                        success: false,
                        message: `Please select a size for ${product.title}`
                    });
                }
                if (!availableSizes.includes(selectedSize)) {
                    return res.status(400).json({
                        success: false,
                        message: `Selected size '${selectedSize}' is not available for ${product.title}`
                    });
                }
            } else if (availableSizes.length === 1 && !selectedSize) {
                selectedSize = availableSizes[0];
            }

            const unitPrice = Number(product.priceINR);
            if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
                return res.status(400).json({
                    success: false,
                    message: `Invalid price for ${product.title}`
                });
            }

            const itemSubtotal = roundCurrency(unitPrice * quantity);
            subtotal = roundCurrency(subtotal + itemSubtotal);

            orderItems.push({
                product: product._id,
                productId: product.id,
                productName: String(product.title || '').trim().slice(0, 200),
                productImage: String(product.image || '').slice(0, 1000),
                selectedSize,
                quantity,
                unitPrice,
                subtotal: itemSubtotal
            });
        }

        const discount = 0;
        const shippingCharge = 0;
        const totalAmount = roundCurrency(subtotal - discount + shippingCharge);
        const amountInPaise = toPaise(totalAmount);

        if (!Number.isInteger(amountInPaise) || amountInPaise <= 0) {
            return res.status(400).json({
                success: false,
                message: 'Order total amount is invalid for payment'
            });
        }

        const orderNumber = generateOrderNumber();
        const now = new Date();
        const actorName = getActorDisplay(req.user, shippingAddress.recipientName.trim());

        let deductedItems = [];
        try {
            deductedItems = await deductInventoryForOrder({
                ProductModel: Product,
                items: orderItems,
                orderNumber,
                actorId: req.user._id,
                actorType: 'Customer',
                actorName
            });
        } catch (stockError) {
            return res.status(stockError.statusCode || 409).json({
                success: false,
                code: stockError.statusCode === 400 ? 'OUT_OF_STOCK' : 'INSUFFICIENT_STOCK',
                message: stockError.message || 'Insufficient stock'
            });
        }

        let razorpayOrder;
        if (mockMode) {
            razorpayOrder = createMockRazorpayOrder({
                amountInPaise,
                receipt: orderNumber
            });
        } else {
            try {
                razorpayOrder = await razorpayClient.orders.create({
                    amount: amountInPaise,
                    currency: 'INR',
                    receipt: String(orderNumber).trim().slice(0, 40),
                    notes: {
                        orderNumber,
                        userId: String(req.user._id)
                    }
                });
                if (!razorpayOrder || typeof razorpayOrder.id !== 'string' || !razorpayOrder.id.trim()) {
                    throw new Error('Razorpay orders.create returned an invalid response without an order id');
                }
            } catch (gatewayErr) {
                await rollbackDeductedList(deductedItems, {
                    orderNumber,
                    actorId: req.user._id,
                    reason: 'Rollback because Razorpay order creation failed'
                });
                logRazorpayOrderCreateError(gatewayErr, {
                    orderNumber,
                    amountInPaise
                });
                return res.status(502).json({
                    success: false,
                    message: 'Unable to create Razorpay payment order. Please try again.'
                });
            }
        }

        const currency = razorpayOrder.currency || 'INR';

        let createdOrder;
        try {
            createdOrder = await Order.create({
                user: req.user._id,
                orderNumber,
                idempotencyKey: idempotencyKey || null,
                idempotencyPayloadHash,
                items: orderItems,
                shippingAddress: {
                    recipientName: shippingAddress.recipientName.trim(),
                    mobile: shippingAddress.mobile.trim(),
                    address: shippingAddress.address.trim(),
                    city: shippingAddress.city.trim(),
                    state: shippingAddress.state.trim(),
                    pincode: shippingAddress.pincode.trim(),
                    country: shippingAddress.country.trim()
                },
                subtotal,
                discount,
                shippingCharge,
                totalAmount,
                paymentMethod: 'Online',
                paymentStatus: 'Pending',
                orderStatus: 'Pending',
                refundStatus: 'Not Required',
                notes: typeof notes === 'string' ? notes.trim().slice(0, 500) : '',
                inventoryDeducted: true,
                inventoryRestored: false,
                payment: {
                    gateway: 'Razorpay',
                    razorpayOrderId: razorpayOrder.id,
                    razorpayPaymentId: '',
                    txnid: razorpayOrder.id,
                    amountPaise: amountInPaise,
                    currency,
                    lastInitiatedAt: now,
                    attempts: [
                        {
                            razorpayOrderId: razorpayOrder.id,
                            txnid: razorpayOrder.id,
                            amount: totalAmount,
                            amountPaise: amountInPaise,
                            currency,
                            status: 'Initiated',
                            initiatedAt: now
                        }
                    ]
                },
                statusHistory: [
                    buildStatusHistoryEntry({
                        previousStatus: '',
                        newStatus: 'Pending',
                        actorId: req.user._id,
                        actorType: 'Customer',
                        actorName,
                        reason: 'Order placed with online payment pending',
                        timestamp: now
                    })
                ],
                auditLogs: [
                    buildAuditLogEntry({
                        eventType: 'ORDER_CREATED',
                        actorId: req.user._id,
                        actorType: 'Customer',
                        actorName,
                        summary: `Checkout #${orderNumber} initiated via Razorpay`,
                        metadata: { paymentMethod: 'Online', totalAmount, razorpayOrderId: razorpayOrder.id },
                        timestamp: now
                    }),
                    buildAuditLogEntry({
                        eventType: 'STOCK_DEDUCTED',
                        actorId: req.user._id,
                        actorType: 'System',
                        actorName: 'Inventory Reservation',
                        summary: `Reserved stock for ${deductedItems.length} SKU(s) on checkout initiation`,
                        metadata: { deductedItems, razorpayOrderId: razorpayOrder.id },
                        timestamp: now
                    }),
                    buildAuditLogEntry({
                        eventType: 'PAYMENT_INITIATED',
                        actorId: req.user._id,
                        actorType: 'Customer',
                        actorName,
                        summary: `Created Razorpay order ${razorpayOrder.id} for ₹${totalAmount}`,
                        metadata: { razorpayOrderId: razorpayOrder.id, amount: totalAmount, amountPaise: amountInPaise },
                        timestamp: now
                    })
                ]
            });
        } catch (createError) {
            await rollbackDeductedList(deductedItems, {
                orderNumber,
                actorId: req.user._id,
                reason: 'Rollback because order persistence failed'
            });
            console.error('Razorpay Order Persistence Error (Order.create):', {
                orderNumber,
                razorpayOrderId: razorpayOrder?.id,
                ...formatPersistenceError(createError)
            });
            createError._alreadyLogged = true;
            throw createError;
        }

        return res.status(200).json({
            success: true,
            message: mockMode
                ? 'Mock Razorpay order created successfully'
                : 'Razorpay order created successfully',
            keyId,
            razorpayOrderId: razorpayOrder.id,
            amount: amountInPaise,
            currency,
            orderId: String(createdOrder._id),
            orderNumber: createdOrder.orderNumber,
            amountINR: totalAmount,
            ...(mockMode ? { mockMode: true } : {})
        });
    } catch (error) {
        if (sendRazorpayConfigErrorIfApplicable(res, error)) {
            return;
        }

        if (!error?._alreadyLogged) {
            console.error('Create Razorpay Order Error:', formatPersistenceError(error));
        }
        return res.status(500).json({
            success: false,
            message: 'Unable to create Razorpay payment order'
        });
    } finally {
        if (flightKey) {
            inFlightRazorpayCheckouts.delete(flightKey);
            if (typeof releaseFlight === 'function') {
                releaseFlight();
            }
        }
    }
};

/**
 * Shared verified payment confirmation logic used by both /verify and webhook payment.captured / order.paid.
 */
const confirmPaidOrder = async ({
    order,
    razorpayOrderId,
    razorpayPaymentId,
    mode = '',
    bankRefNum = '',
    gatewayStatus = 'captured',
    gatewayResponseSummary = '',
    actorType = 'System',
    actorName = 'Razorpay Gateway',
    actorId = null
}) => {
    const now = new Date();

    // Already paid idempotency check
    if (order.paymentStatus === 'Paid') {
        const matchesSameOrder =
            order.payment?.razorpayOrderId === razorpayOrderId ||
            (order.payment?.attempts || []).some((a) => a.razorpayOrderId === razorpayOrderId && a.status === 'Success');

        if (matchesSameOrder) {
            return { ok: true, idempotent: true, order };
        }
        return { ok: false, status: 409, code: 'ALREADY_PAID', message: 'Order is already paid' };
    }

    // Late verified payment after cancellation -> record payment, keep Cancelled, flag for refund review
    if (order.orderStatus === 'Cancelled' || isOrderShippingLocked(order)) {
        const lateRefund = {
            refundId: generateRefundId(),
            amount: Number(order.totalAmount),
            reason: `Late Razorpay payment (${razorpayPaymentId}) verified after order cancellation — flagged for refund review`,
            method: 'Original Payment Mode',
            status: 'Pending',
            transactionRef: '',
            failureReason: '',
            notes: `Razorpay Order: ${razorpayOrderId}, Payment: ${razorpayPaymentId}`,
            createdBy: actorId,
            createdByName: actorName,
            createdAt: now,
            processedAt: null,
            updatedBy: actorId,
            updatedByName: actorName
        };

        const hasMatchingAttempt = (order.payment?.attempts || []).some((a) => a.razorpayOrderId === razorpayOrderId);
        const atomicFilter = {
            _id: order._id,
            paymentMethod: 'Online',
            paymentStatus: { $in: ['Pending', 'Failed'] },
            orderStatus: 'Cancelled'
        };
        const setFields = {
            status: 'refund_initiated',
            paymentStatus: 'Paid',
            refundStatus: 'Pending',
            refund: {
                status: 'initiated',
                refundId: lateRefund.refundId,
                amount: Number(order.totalAmount),
                reason: lateRefund.reason,
                initiatedAt: now,
                completedAt: null
            },
            'payment.gateway': 'Razorpay',
            'payment.razorpayOrderId': razorpayOrderId,
            'payment.razorpayPaymentId': razorpayPaymentId,
            'payment.txnid': razorpayOrderId,
            'payment.mode': mode,
            'payment.bankRefNum': bankRefNum,
            'payment.paidAt': now,
            'payment.lastVerifiedAt': now,
            'payment.failureReason': '',
            'payment.lastDiagnostic': 'Late payment verified after order cancellation; flagged for refund review',
            latePaymentReview: {
                flagged: true,
                razorpayOrderId,
                razorpayPaymentId,
                txnid: razorpayPaymentId,
                amount: Number(order.totalAmount),
                mode,
                bankRefNum,
                receivedAt: now,
                note: 'Verified Razorpay payment received after order cancellation; refund review required',
                resolved: false
            }
        };

        if (hasMatchingAttempt) {
            atomicFilter['payment.attempts'] = {
                $elemMatch: {
                    razorpayOrderId,
                    status: { $in: ['Initiated', 'Failed'] }
                }
            };
            setFields['payment.attempts.$.status'] = 'Success';
            setFields['payment.attempts.$.razorpayPaymentId'] = razorpayPaymentId;
            setFields['payment.attempts.$.mode'] = mode;
            setFields['payment.attempts.$.bankRefNum'] = bankRefNum;
            setFields['payment.attempts.$.gatewayStatus'] = gatewayStatus;
            setFields['payment.attempts.$.gatewayResponse'] = gatewayResponseSummary;
            setFields['payment.attempts.$.failureReason'] = '';
            setFields['payment.attempts.$.completedAt'] = now;
        }

        const lateUpdatedOrder = await Order.findOneAndUpdate(
            atomicFilter,
            {
                $set: setFields,
                $push: {
                    refunds: lateRefund,
                    auditLogs: {
                        $each: [
                            buildAuditLogEntry({
                                eventType: 'LATE_PAYMENT_FLAGGED',
                                actorId,
                                actorType,
                                actorName,
                                summary: `Late Razorpay payment ${razorpayPaymentId} (₹${order.totalAmount}) verified for cancelled order; flagged for refund review`,
                                metadata: { razorpayOrderId, razorpayPaymentId, amount: order.totalAmount, mode },
                                timestamp: now
                            }),
                            buildAuditLogEntry({
                                eventType: 'REFUND_CREATED',
                                actorId,
                                actorType,
                                actorName: 'Razorpay Refund Guard',
                                summary: `Pending refund ${lateRefund.refundId} created for late payment ₹${order.totalAmount}`,
                                reason: lateRefund.reason,
                                metadata: { refundId: lateRefund.refundId, amount: order.totalAmount },
                                timestamp: now
                            })
                        ]
                    }
                }
            },
            { returnDocument: 'after' }
        );

        if (lateUpdatedOrder) {
            const contact = await resolveCustomerContact(lateUpdatedOrder);
            await sendOrderNotification({
                OrderModel: Order,
                order: lateUpdatedOrder,
                recipientEmail: contact.email,
                customerName: contact.name,
                eventType: 'REFUND_INITIATED',
                eventKey: `REFUND_INITIATED:${lateRefund.refundId}`,
                refund: lateRefund
            });
            return { ok: true, latePayment: true, order: lateUpdatedOrder };
        }

        const refreshed = await Order.findById(order._id);
        if (refreshed?.paymentStatus === 'Paid' && refreshed.latePaymentReview?.flagged) {
            return { ok: true, idempotent: true, latePayment: true, order: refreshed };
        }
        return { ok: false, status: 409, code: 'CONCURRENCY_CONFLICT', message: 'Order state changed concurrently' };
    }

    // Ensure inventory is deducted once if not currently held
    let newlyDeductedItems = [];
    const needsInventoryDeduction = !order.inventoryDeducted || Boolean(order.inventoryRestored);
    if (needsInventoryDeduction && Array.isArray(order.items) && order.items.length > 0) {
        try {
            newlyDeductedItems = await deductInventoryForOrder({
                ProductModel: Product,
                items: order.items,
                orderId: order._id,
                orderNumber: order.orderNumber,
                actorId,
                actorType,
                actorName
            });
        } catch (stockError) {
            return {
                ok: false,
                status: stockError.statusCode || 409,
                code: stockError.statusCode === 400 ? 'OUT_OF_STOCK' : 'INSUFFICIENT_STOCK',
                message: stockError.message || 'Insufficient stock to confirm paid order'
            };
        }
    }

    const previousOrderStatus = order.orderStatus;
    const auditLogsToPush = [
        buildAuditLogEntry({
            eventType: 'PAYMENT_SUCCESS',
            actorId,
            actorType,
            actorName,
            summary: `Razorpay payment verified (${razorpayPaymentId}) · ₹${order.totalAmount}${mode ? ` via ${mode}` : ''}`,
            metadata: { razorpayOrderId, razorpayPaymentId, mode, bankRefNum, amount: order.totalAmount },
            timestamp: now
        })
    ];

    if (newlyDeductedItems.length > 0) {
        auditLogsToPush.push(
            buildAuditLogEntry({
                eventType: 'STOCK_DEDUCTED',
                actorId,
                actorType: 'System',
                actorName: 'Inventory Reservation',
                summary: `Deducted stock for ${newlyDeductedItems.length} SKU(s) on payment verification`,
                metadata: { deductedItems: newlyDeductedItems, razorpayOrderId, razorpayPaymentId },
                timestamp: now
            })
        );
    }

    const pushPayload = {
        auditLogs: { $each: auditLogsToPush }
    };

    if (previousOrderStatus === 'Pending') {
        pushPayload.statusHistory = buildStatusHistoryEntry({
            previousStatus: 'Pending',
            newStatus: 'Confirmed',
            status: 'confirmed',
            message: 'Payment verified and order confirmed',
            updatedBy: actorName,
            actorId,
            actorType,
            actorName,
            reason: 'Payment verified and order confirmed',
            timestamp: now
        });
    }

    const hasMatchingAttempt = (order.payment?.attempts || []).some(
        (a) => a.razorpayOrderId === razorpayOrderId
    );

    const atomicFilter = {
        _id: order._id,
        paymentMethod: 'Online',
        paymentStatus: { $in: ['Pending', 'Failed'] },
        orderStatus: { $in: ['Pending', 'Confirmed'] }
    };

    const setFields = {
        paymentStatus: 'Paid',
        orderStatus: 'Confirmed',
        status: 'confirmed',
        'payment.gateway': 'Razorpay',
        'payment.razorpayOrderId': razorpayOrderId,
        'payment.razorpayPaymentId': razorpayPaymentId,
        'payment.txnid': razorpayOrderId,
        'payment.mode': mode,
        'payment.bankRefNum': bankRefNum,
        'payment.paidAt': now,
        'payment.lastVerifiedAt': now,
        'payment.failureReason': '',
        'payment.lastDiagnostic': '',
        ...(newlyDeductedItems.length > 0
            ? { inventoryDeducted: true, inventoryRestored: false }
            : {})
    };

    if (hasMatchingAttempt) {
        atomicFilter['payment.attempts'] = {
            $elemMatch: {
                razorpayOrderId,
                status: { $in: ['Initiated', 'Failed'] }
            }
        };
        setFields['payment.attempts.$.status'] = 'Success';
        setFields['payment.attempts.$.razorpayPaymentId'] = razorpayPaymentId;
        setFields['payment.attempts.$.mode'] = mode;
        setFields['payment.attempts.$.bankRefNum'] = bankRefNum;
        setFields['payment.attempts.$.gatewayStatus'] = gatewayStatus;
        setFields['payment.attempts.$.gatewayResponse'] = gatewayResponseSummary;
        setFields['payment.attempts.$.failureReason'] = '';
        setFields['payment.attempts.$.completedAt'] = now;
    }

    const updatedOrder = await Order.findOneAndUpdate(
        atomicFilter,
        {
            $set: setFields,
            $push: pushPayload
        },
        { returnDocument: 'after' }
    );

    if (!updatedOrder) {
        if (newlyDeductedItems.length > 0) {
            await rollbackDeductedList(newlyDeductedItems, {
                orderId: order._id,
                orderNumber: order.orderNumber,
                actorId,
                reason: 'Rollback because payment confirmation lost concurrency guard'
            });
        }

        const latestOrder = await Order.findById(order._id);
        if (latestOrder?.paymentStatus === 'Paid' && latestOrder.payment?.razorpayOrderId === razorpayOrderId) {
            return { ok: true, idempotent: true, order: latestOrder };
        }

        return { ok: false, status: 409, code: 'CONCURRENCY_CONFLICT', message: 'Order payment state changed concurrently' };
    }

    const contact = await resolveCustomerContact(updatedOrder);
    await sendOrderNotification({
        OrderModel: Order,
        order: updatedOrder,
        recipientEmail: contact.email,
        customerName: contact.name,
        eventType: 'ONLINE_PAYMENT_SUCCESS',
        eventKey: `ONLINE_PAYMENT_SUCCESS:${String(updatedOrder._id)}:${razorpayPaymentId}`
    });

    if (previousOrderStatus === 'Pending') {
        await sendOrderNotification({
            OrderModel: Order,
            order: updatedOrder,
            recipientEmail: contact.email,
            customerName: contact.name,
            eventType: 'ORDER_CONFIRMED',
            eventKey: `ORDER_CONFIRMED:${String(updatedOrder._id)}`
        });
        scheduleAutoTrackingSimulation(updatedOrder._id);
    }

    return { ok: true, idempotent: false, order: updatedOrder };
};

/**
 * CUSTOMER: VERIFY RAZORPAY PAYMENT SIGNATURE
 * POST /api/payments/razorpay/verify
 */
const verifyRazorpayPayment = async (req, res) => {
    try {
        if (!req.user || !req.user._id) {
            return res.status(401).json({
                success: false,
                message: 'Customer authentication required'
            });
        }

        const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body)
            ? req.body
            : {};

        const rawOrderId = body.orderId;
        const razorpayOrderId = typeof body.razorpay_order_id === 'string' ? body.razorpay_order_id.trim() : '';
        const razorpayPaymentId = typeof body.razorpay_payment_id === 'string' ? body.razorpay_payment_id.trim() : '';
        const razorpaySignature = typeof body.razorpay_signature === 'string' ? body.razorpay_signature.trim() : '';

        if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
            return res.status(400).json({
                success: false,
                code: 'MISSING_PAYMENT_FIELDS',
                message: 'razorpay_order_id, razorpay_payment_id, and razorpay_signature are required'
            });
        }

        if (rawOrderId !== undefined && rawOrderId !== null && String(rawOrderId).trim() !== '') {
            if (typeof rawOrderId !== 'string' || !mongoose.isValidObjectId(rawOrderId.trim())) {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid order ID'
                });
            }
        }

        const targetOrderId = typeof rawOrderId === 'string' && rawOrderId.trim() ? rawOrderId.trim() : null;
        const mockMode = isPaymentMockMode();
        const isMockOrderVerification = mockMode && razorpayOrderId.startsWith('order_mock_');

        if (!isMockOrderVerification) {
            const { keySecret } = getRazorpayConfig();

            const isSignatureValid = verifyRazorpayPaymentSignature({
                razorpayOrderId,
                razorpayPaymentId,
                razorpaySignature,
                keySecret
            });

            if (!isSignatureValid) {
                if (targetOrderId) {
                    await recordSafeDiagnostic(targetOrderId, 'Razorpay payment signature verification failed');
                }
                console.warn('Razorpay payment signature verification failed', {
                    orderId: targetOrderId || 'lookup',
                    razorpayOrderId
                });
                return res.status(400).json({
                    success: false,
                    code: 'INVALID_SIGNATURE',
                    message: 'Payment signature verification failed'
                });
            }
        }

        const order = targetOrderId
            ? await Order.findById(targetOrderId)
            : await Order.findOne({ 'payment.razorpayOrderId': razorpayOrderId });

        if (!order) {
            return res.status(404).json({
                success: false,
                message: 'Order not found'
            });
        }

        if (String(order.user) !== String(req.user._id)) {
            return res.status(403).json({
                success: false,
                message: 'Access denied. You do not own this order.'
            });
        }

        if (order.paymentMethod !== 'Online') {
            return res.status(400).json({
                success: false,
                message: 'Cash on Delivery orders cannot be verified online'
            });
        }

        if (order.paymentStatus === 'Refunded') {
            return res.status(400).json({
                success: false,
                message: 'Refunded orders cannot be verified as paid'
            });
        }

        const attempts = Array.isArray(order.payment?.attempts) ? order.payment.attempts : [];
        const matchedAttempt = attempts.find((a) => a.razorpayOrderId === razorpayOrderId);
        const matchesOrderRazorpayId = order.payment?.razorpayOrderId === razorpayOrderId || Boolean(matchedAttempt);

        if (!matchesOrderRazorpayId) {
            await recordSafeDiagnostic(order._id, 'Razorpay order ID mismatch during verification');
            return res.status(400).json({
                success: false,
                code: 'ORDER_MISMATCH',
                message: 'Razorpay order ID does not match this order'
            });
        }

        const expectedPaise = toPaise(order.totalAmount);
        if (matchedAttempt) {
            const attemptPaise = matchedAttempt.amountPaise > 0
                ? Number(matchedAttempt.amountPaise)
                : toPaise(matchedAttempt.amount);
            if (attemptPaise !== expectedPaise) {
                await recordSafeDiagnostic(order._id, 'Razorpay verification amount mismatch');
                return res.status(400).json({
                    success: false,
                    code: 'AMOUNT_MISMATCH',
                    message: 'Payment amount does not match the verified order total'
                });
            }
        } else if (order.payment?.amountPaise > 0 && Number(order.payment.amountPaise) !== expectedPaise) {
            await recordSafeDiagnostic(order._id, 'Razorpay verification amount mismatch');
            return res.status(400).json({
                success: false,
                code: 'AMOUNT_MISMATCH',
                message: 'Payment amount does not match the verified order total'
            });
        }

        const confirmation = await confirmPaidOrder({
            order,
            razorpayOrderId,
            razorpayPaymentId,
            ...(isMockOrderVerification ? { mode: 'mock' } : {}),
            gatewayStatus: 'captured',
            gatewayResponseSummary: isMockOrderVerification
                ? 'Verified via local PAYMENT_MOCK_MODE'
                : 'Verified via Razorpay Checkout signature',
            actorType: 'Customer',
            actorName: getActorDisplay(req.user, 'Customer'),
            actorId: req.user._id
        });

        if (!confirmation.ok) {
            return res.status(confirmation.status || 409).json({
                success: false,
                code: confirmation.code,
                message: confirmation.message
            });
        }

        return res.status(200).json({
            success: true,
            idempotent: Boolean(confirmation.idempotent),
            latePayment: Boolean(confirmation.latePayment),
            message: confirmation.latePayment
                ? 'Payment verified after cancellation; a refund review has been opened'
                : confirmation.idempotent
                    ? 'Payment already verified'
                    : 'Payment verified and order confirmed successfully',
            order: confirmation.order
        });
    } catch (error) {
        if (sendRazorpayConfigErrorIfApplicable(res, error)) {
            return;
        }

        console.error('Verify Razorpay Payment Error:', error.message);
        return res.status(500).json({
            success: false,
            message: 'Unable to verify Razorpay payment'
        });
    }
};

/**
 * Shared payment failure recording & single-time stock release helper.
 */
const recordFailedPayment = async ({
    order,
    razorpayOrderId,
    razorpayPaymentId = '',
    failureReason = 'Payment failed at gateway',
    gatewayStatus = 'failed',
    gatewayResponseSummary = '',
    actorType = 'System',
    actorName = 'Razorpay Gateway',
    actorId = null
}) => {
    if (!order || order.paymentMethod !== 'Online') {
        return { ok: true, ignored: true };
    }

    if (order.paymentStatus === 'Paid' || order.paymentStatus === 'Refunded') {
        return { ok: true, idempotent: true, order };
    }

    const sanitizedReason = sanitizeGatewayText(failureReason || 'Payment failed at gateway', 255);
    const now = new Date();
    const isLatestAttempt = !order.payment?.razorpayOrderId || !razorpayOrderId || order.payment.razorpayOrderId === razorpayOrderId;
    const attempts = Array.isArray(order.payment?.attempts) ? order.payment.attempts : [];
    const matchedAttempt = razorpayOrderId
        ? attempts.find((a) => a.razorpayOrderId === razorpayOrderId)
        : null;

    if (matchedAttempt && matchedAttempt.status === 'Success') {
        return { ok: true, idempotent: true, order };
    }

    if (matchedAttempt && matchedAttempt.status === 'Failed' && (!isLatestAttempt || order.paymentStatus === 'Failed')) {
        // Ensure stock is restored if somehow not yet restored
        if (isLatestAttempt && order.inventoryDeducted && !order.inventoryRestored) {
            await restoreOrderInventoryOnce({
                OrderModel: Order,
                ProductModel: Product,
                order,
                actorId,
                actorType,
                actorName,
                reason: `Razorpay payment failed (${razorpayOrderId || order._id}): ${sanitizedReason}`
            });
        }
        const latest = await Order.findById(order._id);
        return { ok: true, idempotent: true, order: latest || order };
    }

    const atomicFilter = {
        _id: order._id,
        paymentMethod: 'Online',
        paymentStatus: { $in: ['Pending', 'Failed'] }
    };

    const setFields = {
        'payment.lastVerifiedAt': now
    };

    if (isLatestAttempt) {
        setFields.paymentStatus = 'Failed';
        setFields['payment.failureReason'] = sanitizedReason;
        if (razorpayPaymentId) {
            setFields['payment.razorpayPaymentId'] = razorpayPaymentId;
        }
    }

    if (matchedAttempt && matchedAttempt.status === 'Initiated') {
        atomicFilter['payment.attempts'] = {
            $elemMatch: {
                razorpayOrderId,
                status: 'Initiated'
            }
        };
        setFields['payment.attempts.$.status'] = 'Failed';
        setFields['payment.attempts.$.razorpayPaymentId'] = razorpayPaymentId;
        setFields['payment.attempts.$.gatewayStatus'] = gatewayStatus;
        setFields['payment.attempts.$.gatewayResponse'] = sanitizeGatewayText(gatewayResponseSummary || sanitizedReason, 500);
        setFields['payment.attempts.$.failureReason'] = sanitizedReason;
        setFields['payment.attempts.$.completedAt'] = now;
    }

    const updatedOrder = await Order.findOneAndUpdate(
        atomicFilter,
        {
            $set: setFields,
            $push: {
                auditLogs: buildAuditLogEntry({
                    eventType: 'PAYMENT_FAILED',
                    actorId,
                    actorType,
                    actorName,
                    summary: `Razorpay payment attempt ${razorpayOrderId || order.orderNumber} failed`,
                    reason: sanitizedReason,
                    metadata: { razorpayOrderId, razorpayPaymentId, gatewayStatus },
                    timestamp: now
                })
            }
        },
        { returnDocument: 'after' }
    );

    const targetOrder = updatedOrder || (await Order.findById(order._id)) || order;

    if (targetOrder.paymentStatus === 'Paid') {
        return { ok: true, idempotent: true, order: targetOrder };
    }

    if (isLatestAttempt && targetOrder.inventoryDeducted && !targetOrder.inventoryRestored) {
        await restoreOrderInventoryOnce({
            OrderModel: Order,
            ProductModel: Product,
            order: targetOrder,
            actorId,
            actorType,
            actorName,
            reason: `Razorpay payment failed (${razorpayOrderId || targetOrder.orderNumber}): ${sanitizedReason}`
        });
    }

    const refreshed = await Order.findById(targetOrder._id);
    return { ok: true, idempotent: !updatedOrder, order: refreshed || targetOrder };
};

/**
 * CUSTOMER: REPORT RAZORPAY CLIENT FAILURE
 * POST /api/payments/razorpay/failure
 */
const reportRazorpayFailure = async (req, res) => {
    try {
        if (!req.user || !req.user._id) {
            return res.status(401).json({
                success: false,
                message: 'Customer authentication required'
            });
        }

        const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body)
            ? req.body
            : {};
        const orderId = typeof body.orderId === 'string' ? body.orderId.trim() : '';

        if (!orderId || !mongoose.isValidObjectId(orderId)) {
            return res.status(400).json({
                success: false,
                message: 'Valid order ID is required'
            });
        }

        const order = await Order.findById(orderId);
        if (!order) {
            return res.status(404).json({
                success: false,
                message: 'Order not found'
            });
        }

        if (String(order.user) !== String(req.user._id)) {
            return res.status(403).json({
                success: false,
                message: 'Access denied. You do not own this order.'
            });
        }

        if (order.paymentMethod !== 'Online') {
            return res.status(400).json({
                success: false,
                message: 'Only online orders can report gateway failures'
            });
        }

        const razorpayOrderId = typeof body.razorpay_order_id === 'string'
            ? body.razorpay_order_id.trim()
            : order.payment?.razorpayOrderId || '';
        const razorpayPaymentId = typeof body.razorpay_payment_id === 'string'
            ? body.razorpay_payment_id.trim()
            : '';
        const failureReason = body.description || body.reason || 'Payment failed or cancelled at Razorpay checkout';

        const result = await recordFailedPayment({
            order,
            razorpayOrderId,
            razorpayPaymentId,
            failureReason,
            gatewayStatus: sanitizeGatewayText(body.code || 'failed', 32),
            gatewayResponseSummary: sanitizeGatewayText(failureReason, 500),
            actorType: 'Customer',
            actorName: getActorDisplay(req.user, 'Customer'),
            actorId: req.user._id
        });

        return res.status(200).json({
            success: true,
            message: 'Payment failure recorded',
            order: result.order
        });
    } catch (error) {
        console.error('Report Razorpay Failure Error:', error.message);
        return res.status(500).json({
            success: false,
            message: 'Unable to record payment failure'
        });
    }
};

/**
 * RAZORPAY WEBHOOK HANDLER (RAW BODY)
 * POST /api/payments/razorpay/webhook
 */
const handleRazorpayWebhook = async (req, res) => {
    try {
        const mockMode = isPaymentMockMode();
        const signature = typeof req.get === 'function'
            ? req.get('X-Razorpay-Signature')
            : req.headers?.['x-razorpay-signature'];

        const rawBody = Buffer.isBuffer(req.body)
            ? req.body
            : Buffer.isBuffer(req.rawBody)
                ? req.rawBody
                : typeof req.body === 'string'
                    ? Buffer.from(req.body, 'utf8')
                    : null;

        if (!rawBody || rawBody.length === 0) {
            return res.status(400).json({
                success: false,
                code: 'INVALID_WEBHOOK_SIGNATURE',
                message: 'Missing webhook signature or request body'
            });
        }

        let preParsedPayload = null;
        if (mockMode) {
            try {
                preParsedPayload = JSON.parse(rawBody.toString('utf8'));
            } catch {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid webhook JSON payload'
                });
            }
        }

        const preEntities = preParsedPayload?.payload && typeof preParsedPayload.payload === 'object'
            ? preParsedPayload.payload
            : {};
        const preOrderId = String(
            preEntities.payment?.entity?.order_id ||
            preEntities.order?.entity?.id ||
            ''
        ).trim();
        const isMockWebhook = mockMode && preOrderId.startsWith('order_mock_');

        if (!isMockWebhook) {
            if (!signature) {
                return res.status(400).json({
                    success: false,
                    code: 'INVALID_WEBHOOK_SIGNATURE',
                    message: 'Missing webhook signature or request body'
                });
            }

            const { webhookSecret } = getRazorpayConfig({ requireWebhookSecret: true });

            const isValid = verifyRazorpayWebhookSignature({
                rawBody,
                signature,
                webhookSecret
            });

            if (!isValid) {
                console.warn('Razorpay webhook signature verification failed');
                return res.status(400).json({
                    success: false,
                    code: 'INVALID_WEBHOOK_SIGNATURE',
                    message: 'Invalid Razorpay webhook signature'
                });
            }
        }

        let payload = preParsedPayload;
        if (!payload) {
            try {
                payload = JSON.parse(rawBody.toString('utf8'));
            } catch {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid webhook JSON payload'
                });
            }
        }

        const event = typeof payload?.event === 'string' ? payload.event.trim() : '';
        const entities = payload?.payload && typeof payload.payload === 'object' ? payload.payload : {};

        if (event === 'payment.captured' || event === 'order.paid') {
            const paymentEntity = entities.payment?.entity || {};
            const orderEntity = entities.order?.entity || {};

            const razorpayOrderId = String(paymentEntity.order_id || orderEntity.id || '').trim();
            const razorpayPaymentId = String(paymentEntity.id || '').trim();
            const amountPaise = Number(paymentEntity.amount || orderEntity.amount_paid || orderEntity.amount || 0);
            const notesOrderId = paymentEntity.notes?.orderId || orderEntity.notes?.orderId || '';

            if (!razorpayOrderId) {
                return res.status(400).json({
                    success: false,
                    message: 'Missing Razorpay order ID in webhook payload'
                });
            }

            let order = await Order.findOne({ 'payment.razorpayOrderId': razorpayOrderId });
            if (!order) {
                order = await Order.findOne({ 'payment.attempts.razorpayOrderId': razorpayOrderId });
            }
            if (!order && typeof notesOrderId === 'string' && mongoose.isValidObjectId(notesOrderId.trim())) {
                order = await Order.findById(notesOrderId.trim());
            }

            if (!order || order.paymentMethod !== 'Online' || order.paymentStatus === 'Refunded') {
                return res.status(200).json({
                    success: true,
                    ignored: true,
                    message: 'Webhook acknowledged'
                });
            }

            const expectedPaise = toPaise(order.totalAmount);
            if (amountPaise > 0 && amountPaise !== expectedPaise) {
                await recordSafeDiagnostic(order._id, 'Razorpay webhook amount mismatch');
                return res.status(400).json({
                    success: false,
                    code: 'AMOUNT_MISMATCH',
                    message: 'Webhook payment amount does not match order total'
                });
            }

            const mode = sanitizeGatewayText(paymentEntity.method || '', 32);
            const bankRefNum = sanitizeGatewayText(
                paymentEntity.acquirer_data?.rrn ||
                paymentEntity.acquirer_data?.bank_transaction_id ||
                paymentEntity.acquirer_data?.upi_transaction_id ||
                paymentEntity.acquirer_data?.auth_code ||
                '',
                64
            );
            const effectivePaymentId = razorpayPaymentId || order.payment?.razorpayPaymentId || `rzp_paid_${razorpayOrderId}`;

            const confirmation = await confirmPaidOrder({
                order,
                razorpayOrderId,
                razorpayPaymentId: effectivePaymentId,
                mode,
                bankRefNum,
                gatewayStatus: sanitizeGatewayText(paymentEntity.status || event, 32),
                gatewayResponseSummary: sanitizeGatewayText(`Webhook ${event}: ${paymentEntity.status || 'paid'}`, 500),
                actorType: 'System',
                actorName: 'Razorpay Webhook'
            });

            if (!confirmation.ok) {
                return res.status(confirmation.status || 409).json({
                    success: false,
                    code: confirmation.code,
                    message: confirmation.message
                });
            }

            return res.status(200).json({
                success: true,
                idempotent: Boolean(confirmation.idempotent),
                latePayment: Boolean(confirmation.latePayment),
                message: 'Razorpay payment event processed'
            });
        }

        if (event === 'payment.failed') {
            const paymentEntity = entities.payment?.entity || {};
            const razorpayOrderId = String(paymentEntity.order_id || '').trim();
            const razorpayPaymentId = String(paymentEntity.id || '').trim();
            const notesOrderId = paymentEntity.notes?.orderId || '';

            let order = razorpayOrderId
                ? await Order.findOne({ 'payment.razorpayOrderId': razorpayOrderId })
                : null;
            if (!order && razorpayOrderId) {
                order = await Order.findOne({ 'payment.attempts.razorpayOrderId': razorpayOrderId });
            }
            if (!order && typeof notesOrderId === 'string' && mongoose.isValidObjectId(notesOrderId.trim())) {
                order = await Order.findById(notesOrderId.trim());
            }

            if (!order || order.paymentMethod !== 'Online') {
                return res.status(200).json({
                    success: true,
                    ignored: true,
                    message: 'Webhook acknowledged'
                });
            }

            const failureReason =
                paymentEntity.error_description ||
                paymentEntity.error_reason ||
                paymentEntity.error_code ||
                'Payment failed at Razorpay';

            await recordFailedPayment({
                order,
                razorpayOrderId,
                razorpayPaymentId,
                failureReason,
                gatewayStatus: sanitizeGatewayText(paymentEntity.status || 'failed', 32),
                gatewayResponseSummary: sanitizeGatewayText(
                    [paymentEntity.error_code, paymentEntity.error_reason, paymentEntity.error_description]
                        .filter(Boolean)
                        .join(' | '),
                    500
                ),
                actorType: 'System',
                actorName: 'Razorpay Webhook'
            });

            return res.status(200).json({
                success: true,
                message: 'Razorpay payment.failed event processed'
            });
        }

        if (event === 'refund.processed') {
            const refundEntity = entities.refund?.entity || {};
            const paymentEntity = entities.payment?.entity || {};
            const razorpayRefundId = sanitizeGatewayText(refundEntity.id || '', 100);
            const razorpayPaymentId = sanitizeGatewayText(refundEntity.payment_id || paymentEntity.id || '', 64);
            const razorpayOrderId = sanitizeGatewayText(paymentEntity.order_id || '', 64);
            const notesOrderId = refundEntity.notes?.orderId || paymentEntity.notes?.orderId || '';
            const notesRefundId = refundEntity.notes?.refundId || '';

            let order = razorpayPaymentId
                ? await Order.findOne({ 'payment.razorpayPaymentId': razorpayPaymentId })
                : null;
            if (!order && razorpayPaymentId) {
                order = await Order.findOne({ 'payment.attempts.razorpayPaymentId': razorpayPaymentId });
            }
            if (!order && razorpayOrderId) {
                order = await Order.findOne({ 'payment.razorpayOrderId': razorpayOrderId });
            }
            if (!order && typeof notesOrderId === 'string' && mongoose.isValidObjectId(notesOrderId.trim())) {
                order = await Order.findById(notesOrderId.trim());
            }

            if (!order || order.paymentMethod !== 'Online') {
                return res.status(200).json({
                    success: true,
                    ignored: true,
                    message: 'Webhook acknowledged'
                });
            }

            const existingRefunds = Array.isArray(order.refunds) ? order.refunds : [];
            if (
                razorpayRefundId &&
                existingRefunds.some((r) => r.transactionRef === razorpayRefundId && r.status === 'Refunded')
            ) {
                return res.status(200).json({
                    success: true,
                    idempotent: true,
                    message: 'Refund already recorded'
                });
            }

            const refundAmountINR = roundCurrency(Number(refundEntity.amount || 0) / 100);
            if (!Number.isFinite(refundAmountINR) || refundAmountINR <= 0) {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid refund amount in webhook payload'
                });
            }

            const now = new Date();
            const matchedPending = existingRefunds.find(
                (r) =>
                    ['Pending', 'Processing'].includes(r.status) &&
                    ((notesRefundId && r.refundId === notesRefundId) ||
                        roundCurrency(r.amount) === refundAmountINR)
            ) || existingRefunds.find((r) => ['Pending', 'Processing'].includes(r.status));

            const actualPaidAmount = getOrderActualPaidAmount(order) || roundCurrency(order.totalAmount);

            if (matchedPending) {
                const updatedSnapshot = existingRefunds.map((r) =>
                    r.refundId === matchedPending.refundId
                        ? { ...r, status: 'Refunded', transactionRef: razorpayRefundId || r.transactionRef, processedAt: now }
                        : r
                );
                const nextRefundStatus = computeAggregateRefundStatus(updatedSnapshot, 'Refunded');
                const totalRefunded = updatedSnapshot
                    .filter((r) => r.status === 'Refunded')
                    .reduce((sum, r) => sum + Number(r.amount || 0), 0);

                const setFields = {
                    refundStatus: nextRefundStatus,
                    'refunds.$.status': 'Refunded',
                    'refunds.$.transactionRef': razorpayRefundId || matchedPending.transactionRef || '',
                    'refunds.$.processedAt': now,
                    'refunds.$.updatedByName': 'Razorpay Webhook'
                };
                if (roundCurrency(totalRefunded) >= actualPaidAmount) {
                    setFields.paymentStatus = 'Refunded';
                    if (order.latePaymentReview?.flagged) {
                        setFields['latePaymentReview.resolved'] = true;
                    }
                }

                const updatedOrder = await Order.findOneAndUpdate(
                    {
                        _id: order._id,
                        refunds: {
                            $elemMatch: {
                                refundId: matchedPending.refundId,
                                status: matchedPending.status
                            }
                        }
                    },
                    {
                        $set: setFields,
                        $push: {
                            auditLogs: buildAuditLogEntry({
                                eventType: 'REFUND_UPDATED',
                                actorType: 'System',
                                actorName: 'Razorpay Webhook',
                                summary: `Refund ${matchedPending.refundId} processed via Razorpay (${razorpayRefundId})`,
                                metadata: {
                                    refundId: matchedPending.refundId,
                                    razorpayRefundId,
                                    amount: matchedPending.amount
                                },
                                timestamp: now
                            })
                        }
                    },
                    { returnDocument: 'after' }
                );

                if (updatedOrder) {
                    const contact = await resolveCustomerContact(updatedOrder);
                    await sendOrderNotification({
                        OrderModel: Order,
                        order: updatedOrder,
                        recipientEmail: contact.email,
                        customerName: contact.name,
                        eventType: 'REFUND_STATUS_UPDATED',
                        eventKey: `REFUND_STATUS_UPDATED:${matchedPending.refundId}:Refunded`,
                        refund: { ...matchedPending, status: 'Refunded', transactionRef: razorpayRefundId }
                    });
                }

                return res.status(200).json({
                    success: true,
                    message: 'Razorpay refund.processed event updated existing refund'
                });
            }

            // No pre-existing pending refund -> create a Refunded record from Razorpay webhook
            const newRefund = {
                refundId: generateRefundId(),
                amount: Math.min(refundAmountINR, actualPaidAmount),
                reason: sanitizeGatewayText(refundEntity.notes?.reason || 'Refund processed via Razorpay', 500),
                method: 'Original Payment Mode',
                status: 'Refunded',
                transactionRef: razorpayRefundId,
                failureReason: '',
                notes: `Razorpay Refund ID: ${razorpayRefundId}`,
                createdBy: null,
                createdByName: 'Razorpay Webhook',
                createdAt: now,
                processedAt: now,
                updatedBy: null,
                updatedByName: 'Razorpay Webhook'
            };

            const projectedRefunds = [...existingRefunds, newRefund];
            const nextRefundStatus = computeAggregateRefundStatus(projectedRefunds, 'Refunded');
            const totalRefunded = projectedRefunds
                .filter((r) => r.status === 'Refunded')
                .reduce((sum, r) => sum + Number(r.amount || 0), 0);

            const setFields = {
                refundStatus: nextRefundStatus
            };
            if (roundCurrency(totalRefunded) >= actualPaidAmount) {
                setFields.paymentStatus = 'Refunded';
                if (order.latePaymentReview?.flagged) {
                    setFields['latePaymentReview.resolved'] = true;
                }
            }

            const updatedOrder = await Order.findOneAndUpdate(
                {
                    _id: order._id,
                    'refunds.transactionRef': { $ne: razorpayRefundId }
                },
                {
                    $set: setFields,
                    $push: {
                        refunds: newRefund,
                        auditLogs: buildAuditLogEntry({
                            eventType: 'REFUND_CREATED',
                            actorType: 'System',
                            actorName: 'Razorpay Webhook',
                            summary: `Razorpay refund ${razorpayRefundId} processed for ₹${newRefund.amount}`,
                            reason: newRefund.reason,
                            metadata: { refundId: newRefund.refundId, razorpayRefundId, amount: newRefund.amount },
                            timestamp: now
                        })
                    }
                },
                { returnDocument: 'after' }
            );

            if (updatedOrder) {
                const contact = await resolveCustomerContact(updatedOrder);
                await sendOrderNotification({
                    OrderModel: Order,
                    order: updatedOrder,
                    recipientEmail: contact.email,
                    customerName: contact.name,
                    eventType: 'REFUND_STATUS_UPDATED',
                    eventKey: `REFUND_STATUS_UPDATED:${newRefund.refundId}:Refunded`,
                    refund: newRefund
                });
            }

            return res.status(200).json({
                success: true,
                message: 'Razorpay refund.processed event recorded'
            });
        }

        return res.status(200).json({
            success: true,
            ignored: true,
            event,
            message: 'Webhook acknowledged'
        });
    } catch (error) {
        if (sendRazorpayConfigErrorIfApplicable(res, error, 'Razorpay Webhook Configuration Error:')) {
            return;
        }

        console.error('Razorpay Webhook Error:', error.message);
        return res.status(500).json({
            success: false,
            message: 'Unable to process Razorpay webhook'
        });
    }
};

module.exports = {
    createRazorpayOrder,
    createRazorpayOrderForExistingOrder,
    verifyRazorpayPayment,
    reportRazorpayFailure,
    handleRazorpayWebhook
};
