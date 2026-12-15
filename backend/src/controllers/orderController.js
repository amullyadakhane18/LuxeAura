const mongoose = require('mongoose');
const crypto = require('crypto');

const Order = require('../models/order');
const Product = require('../models/product');
const User = require('../models/user');
const { sendOrderNotification } = require('../utils/emailService');
const {
    ORDER_STATUSES,
    ORDER_STATUS_TRANSITIONS,
    FULFILLMENT_STATUSES,
    CUSTOMER_CANCELLABLE_STATUSES,
    ADMIN_CANCELLABLE_STATUSES,
    REFUND_METHODS,
    REFUND_TRANSITIONS,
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
    DEFAULT_CUSTOMER_STATUS_MESSAGES,
    buildUnifiedTimeline
} = require('../utils/orderHelpers');
const {
    CANCELLABLE_TRACKING_STATUSES,
    LOCKED_NON_SHIPPING_STATUSES,
    SHIPPING_PROGRESSION_STATUSES,
    normalizeTrackingStatus,
    isOrderShippingLocked,
    mapCourierWebhookStatus,
    generateTrackingId,
    advanceOrderTrackingStatus,
    initiateOrderRefund,
    cancelOrderAndTriggerRefund,
    completeOrderRefund,
    formatOrderTrackingSnapshot,
    sanitizeOrderForCustomer,
    scheduleAutoTrackingSimulation,
    cancelAutoTrackingSimulation
} = require('../utils/orderTracking');

// ==========================================
// HELPER: Generate Order Number
// ==========================================

const generateOrderNumber = () => {
    return `LA${Date.now()}${crypto.randomInt(1000, 9999)}`;
};

const getActorDisplay = (actor, fallback = 'System') => {
    if (!actor || typeof actor !== 'object') return fallback;
    return String(actor.name || actor.email || fallback).trim().slice(0, 100);
};

const resolveOrderCustomerContact = async (order) => {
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
            // Ignore lookup failures in mocked tests
        }
    }
    return {
        email: '',
        name: order.shippingAddress?.recipientName || 'Valued Client'
    };
};

const inFlightIdempotentOrders = new Map();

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

const computeOrderPayloadHash = ({ items, shippingAddress, paymentMethod, notes }) => {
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
        paymentMethod,
        notes: typeof notes === 'string' ? notes.trim().slice(0, 500) : ''
    };

    return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
};

const resolveExistingIdempotentOrder = async (userId, idempotencyKey, payloadHash) => {
    if (!idempotencyKey) return null;
    const existing = await Order.findOne({ user: userId, idempotencyKey });
    if (!existing) return null;

    if (
        existing.idempotencyPayloadHash &&
        payloadHash &&
        existing.idempotencyPayloadHash !== payloadHash
    ) {
        const conflictErr = new Error('Idempotency-Key was already used with a different order payload');
        conflictErr.statusCode = 409;
        conflictErr.code = 'IDEMPOTENCY_KEY_MISMATCH';
        throw conflictErr;
    }

    return existing;
};

// ==========================================
// CUSTOMER: CREATE ORDER
// ==========================================

const createOrder = async (req, res) => {
    let flightKey = null;
    let releaseFlight = null;

    try {
        const { items, shippingAddress, paymentMethod, notes = '' } = req.body || {};

        if (!req.user || !req.user._id) {
            return res.status(401).json({
                success: false,
                message: 'Customer authentication required'
            });
        }

        const { key: idempotencyKey, error: idempotencyError } = extractIdempotencyKey(req);
        if (idempotencyError) {
            return res.status(400).json({
                success: false,
                message: idempotencyError
            });
        }

        if (!Array.isArray(items) || items.length === 0) {
            return res.status(400).json({
                success: false,
                message: 'Order items are required'
            });
        }

        if (!shippingAddress || typeof shippingAddress !== 'object') {
            return res.status(400).json({
                success: false,
                message: 'Shipping address is required'
            });
        }

        if (!['COD', 'Online'].includes(paymentMethod)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid payment method'
            });
        }

        const requiredFields = [
            'recipientName',
            'mobile',
            'address',
            'city',
            'state',
            'pincode',
            'country'
        ];

        for (const field of requiredFields) {
            if (
                typeof shippingAddress[field] !== 'string' ||
                !shippingAddress[field].trim()
            ) {
                return res.status(400).json({
                    success: false,
                    message: `${field} is required`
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

        // Validate duplicate product + size combinations
        const itemKeys = new Set();
        const totalQtyByProduct = new Map();

        for (const item of items) {
            if (
                !item ||
                typeof item !== 'object' ||
                Array.isArray(item) ||
                typeof item.productId !== 'string' ||
                !item.productId.trim()
            ) {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid order item or product ID'
                });
            }

            const productId = item.productId.trim();
            const quantity = Number(item.quantity);
            const selectedSize =
                typeof item.selectedSize === 'string' ? item.selectedSize.trim() : '';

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
            totalQtyByProduct.set(productId, (totalQtyByProduct.get(productId) || 0) + quantity);
        }

        const idempotencyPayloadHash = idempotencyKey
            ? computeOrderPayloadHash({ items, shippingAddress, paymentMethod, notes })
            : '';

        if (idempotencyKey) {
            const candidateFlightKey = `${String(req.user._id)}::${idempotencyKey}`;
            while (inFlightIdempotentOrders.has(candidateFlightKey)) {
                try {
                    await inFlightIdempotentOrders.get(candidateFlightKey);
                } catch {
                    // Ignore primary error; DB check below determines if order exists
                }

                const replayedOrder = await resolveExistingIdempotentOrder(
                    req.user._id,
                    idempotencyKey,
                    idempotencyPayloadHash
                );
                if (replayedOrder) {
                    return res.status(200).json({
                        success: true,
                        message: 'Order already created for this idempotency key',
                        idempotentReplay: true,
                        order: replayedOrder
                    });
                }
            }

            flightKey = candidateFlightKey;
            const flightPromise = new Promise((resolve) => {
                releaseFlight = resolve;
            });
            inFlightIdempotentOrders.set(flightKey, flightPromise);

            const existingOrder = await resolveExistingIdempotentOrder(
                req.user._id,
                idempotencyKey,
                idempotencyPayloadHash
            );
            if (existingOrder) {
                return res.status(200).json({
                    success: true,
                    message: 'Order already created for this idempotency key',
                    idempotentReplay: true,
                    order: existingOrder
                });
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
            let selectedSize =
                typeof item.selectedSize === 'string' ? item.selectedSize.trim() : '';

            const product = productMap.get(productId);
            if (!product) {
                return res.status(400).json({
                    success: false,
                    code: 'OUT_OF_STOCK',
                    message: `Product not found: ${productId}`
                });
            }

            // Validate / normalize jewellery size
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
            if (!Number.isFinite(unitPrice) || unitPrice < 0) {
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
                productName: product.title,
                productImage: product.image || '',
                selectedSize,
                quantity,
                unitPrice,
                subtotal: itemSubtotal
            });
        }

        const discount = 0;
        const shippingCharge = 0;
        const totalAmount = roundCurrency(subtotal - discount + shippingCharge);
        const orderNumber = generateOrderNumber();
        const now = new Date();
        const actorName = getActorDisplay(req.user, shippingAddress.recipientName.trim());

        // Atomically deduct inventory BEFORE creating the order; rollback on any failure.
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
                message: stockError.message || 'Insufficient stock'
            });
        }

        let order;
        try {
            order = await Order.create({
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
                paymentMethod,
                paymentStatus: 'Pending',
                orderStatus: 'Pending',
                status: 'pending',
                refundStatus: 'Not Required',
                notes: typeof notes === 'string' ? notes.trim().slice(0, 500) : '',
                inventoryDeducted: true,
                inventoryRestored: false,
                statusHistory: [
                    buildStatusHistoryEntry({
                        previousStatus: '',
                        newStatus: 'Pending',
                        status: 'pending',
                        message: `Order placed via ${paymentMethod}`,
                        location: 'Jaipur Atelier',
                        updatedBy: actorName,
                        actorId: req.user._id,
                        actorType: 'Customer',
                        actorName,
                        reason: `Order placed via ${paymentMethod}`,
                        timestamp: now
                    })
                ],
                auditLogs: [
                    buildAuditLogEntry({
                        eventType: 'ORDER_CREATED',
                        actorId: req.user._id,
                        actorType: 'Customer',
                        actorName,
                        summary: `Order #${orderNumber} placed (${paymentMethod})`,
                        metadata: { paymentMethod, totalAmount },
                        timestamp: now
                    }),
                    buildAuditLogEntry({
                        eventType: 'STOCK_DEDUCTED',
                        actorId: req.user._id,
                        actorType: 'System',
                        actorName: 'Inventory Reservation',
                        summary: `Reserved stock for ${deductedItems.length} SKU(s) on order placement`,
                        metadata: { deductedItems },
                        timestamp: now
                    })
                ]
            });
        } catch (createError) {
            // Rollback deducted inventory if Order.create throws
            for (const d of deductedItems) {
                await Product.findOneAndUpdate(
                    { id: d.productId },
                    {
                        $inc: { stockQuantity: d.quantity },
                        $set: { inventoryUpdatedAt: new Date() },
                        $push: {
                            inventoryLogs: {
                                action: 'order_restoration',
                                previousQuantity: d.newStockQuantity,
                                newQuantity: d.newStockQuantity + d.quantity,
                                delta: d.quantity,
                                orderNumber,
                                actorId: req.user._id,
                                actorType: 'System',
                                actorName: 'System Rollback',
                                reason: 'Rollback because order persistence failed',
                                timestamp: new Date()
                            }
                        }
                    }
                ).catch(() => {});
            }
            throw createError;
        }

        // Send non-blocking order placed notification email
        await sendOrderNotification({
            OrderModel: Order,
            order,
            recipientEmail: req.user.email,
            customerName: actorName,
            eventType: 'ORDER_PLACED',
            eventKey: `ORDER_PLACED:${String(order._id)}`
        });

        return res.status(201).json({
            success: true,
            message: 'Order placed successfully',
            order
        });

    } catch (error) {
        if (error && error.code === 11000 && req.user?._id) {
            const { key: dupKey } = extractIdempotencyKey(req);
            if (dupKey) {
                try {
                    const { items, shippingAddress, paymentMethod, notes = '' } = req.body || {};
                    const dupHash = Array.isArray(items) && shippingAddress
                        ? computeOrderPayloadHash({ items, shippingAddress, paymentMethod, notes })
                        : '';
                    const existingOrder = await resolveExistingIdempotentOrder(
                        req.user._id,
                        dupKey,
                        dupHash
                    );
                    if (existingOrder) {
                        return res.status(200).json({
                            success: true,
                            message: 'Order already created for this idempotency key',
                            idempotentReplay: true,
                            order: existingOrder
                        });
                    }
                } catch (replayError) {
                    if (replayError?.statusCode === 409) {
                        return res.status(409).json({
                            success: false,
                            code: replayError.code,
                            message: replayError.message
                        });
                    }
                }
            }
        }

        if (error && error.statusCode === 409) {
            return res.status(409).json({
                success: false,
                code: error.code,
                message: error.message
            });
        }

        console.error('Create Order Error:', error);

        return res.status(500).json({
            success: false,
            message: 'Unable to create order'
        });
    } finally {
        if (flightKey) {
            inFlightIdempotentOrders.delete(flightKey);
            if (typeof releaseFlight === 'function') {
                releaseFlight();
            }
        }
    }
};

// ==========================================
// CUSTOMER: GET MY ORDERS
// ==========================================

const getMyOrders = async (req, res) => {
    try {
        // Customers only see COD orders or Online orders with verified payment (Paid / Refunded).
        // Unpaid / abandoned Online orders (Pending / Failed) remain hidden from customer My Orders.
        const filter = {
            user: req.user._id,
            $or: [
                { paymentMethod: 'COD' },
                { paymentMethod: 'Online', paymentStatus: { $in: ['Paid', 'Refunded'] } }
            ]
        };

        if (req.query.status && req.query.status !== 'All') {
            if (!ORDER_STATUSES.includes(req.query.status)) {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid order status filter'
                });
            }
            filter.orderStatus = req.query.status;
        }

        const hasPagination = req.query.page !== undefined || req.query.limit !== undefined;
        if (hasPagination) {
            const page = Math.max(1, parseInt(req.query.page, 10) || 1);
            const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 10));

            const [orders, total] = await Promise.all([
                Order.find(filter)
                    .sort({ createdAt: -1 })
                    .skip((page - 1) * limit)
                    .limit(limit),
                Order.countDocuments(filter)
            ]);

            return res.status(200).json({
                success: true,
                count: orders.length,
                total,
                page,
                limit,
                totalPages: Math.max(1, Math.ceil(total / limit)),
                orders: orders.map((ord) => sanitizeOrderForCustomer(ord).orderObj)
            });
        }

        const orders = await Order.find(filter).sort({ createdAt: -1 });

        return res.status(200).json({
            success: true,
            count: orders.length,
            total: orders.length,
            page: 1,
            limit: orders.length || 10,
            totalPages: 1,
            orders: orders.map((ord) => sanitizeOrderForCustomer(ord).orderObj)
        });

    } catch (error) {
        console.error('Get My Orders Error:', error);

        return res.status(500).json({
            success: false,
            message: 'Unable to fetch your orders'
        });
    }
};

// ==========================================
// CUSTOMER / ADMIN: GET SINGLE ORDER & TRACKING
// ==========================================

const findOrderForCustomerOrAdmin = async (req, id) => {
    if (req.admin) {
        const query = Order.findById(id);
        if (query && typeof query.populate === 'function') {
            return query.populate('user', 'name email mobile');
        }
        return query;
    }
    return Order.findOne({
        _id: id,
        user: req.user._id
    });
};

const attachNormalizedTracking = (order, { customerFacing = false } = {}) => {
    if (customerFacing) {
        return sanitizeOrderForCustomer(order);
    }
    const snapshot = formatOrderTrackingSnapshot(order);
    const plain = typeof order.toObject === 'function' ? order.toObject() : { ...order };
    plain.status = snapshot.status;
    plain.orderStatus = snapshot.orderStatus;
    plain.paymentStatus = snapshot.paymentStatus;
    plain.tracking = snapshot.tracking;
    plain.cancellation = snapshot.cancellation;
    plain.refund = snapshot.refund;
    plain.statusHistory = snapshot.statusHistory;
    return { orderObj: plain, snapshot };
};

const getOrderById = async (req, res) => {
    try {
        const { id } = req.params;

        if (!mongoose.isValidObjectId(id)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid order ID'
            });
        }

        const order = await findOrderForCustomerOrAdmin(req, id);

        if (!order) {
            return res.status(404).json({
                success: false,
                message: 'Order not found'
            });
        }

        const isCustomerRequest = Boolean(req.user && !req.admin);
        const { orderObj, snapshot } = attachNormalizedTracking(order, {
            customerFacing: isCustomerRequest
        });

        return res.status(200).json({
            success: true,
            order: orderObj,
            status: snapshot.status,
            paymentStatus: snapshot.paymentStatus,
            tracking: snapshot.tracking,
            cancellation: snapshot.cancellation,
            refund: snapshot.refund,
            statusHistory: snapshot.statusHistory
        });

    } catch (error) {
        console.error('Get Order Error:', error);

        return res.status(500).json({
            success: false,
            message: 'Unable to fetch order'
        });
    }
};

const getOrderTracking = async (req, res) => {
    try {
        const { id } = req.params;

        if (!mongoose.isValidObjectId(id)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid order ID'
            });
        }

        const order = await findOrderForCustomerOrAdmin(req, id);

        if (!order) {
            return res.status(404).json({
                success: false,
                message: 'Order not found'
            });
        }

        const isCustomerRequest = Boolean(req.user && !req.admin);
        const snapshot = formatOrderTrackingSnapshot(order, {
            customerFacing: isCustomerRequest
        });

        return res.status(200).json({
            success: true,
            orderId: order._id,
            orderNumber: order.orderNumber,
            status: snapshot.status,
            orderStatus: snapshot.orderStatus,
            paymentStatus: snapshot.paymentStatus,
            tracking: snapshot.tracking,
            cancellation: snapshot.cancellation,
            refund: snapshot.refund,
            statusHistory: snapshot.statusHistory
        });
    } catch (error) {
        console.error('Get Order Tracking Error:', error);

        return res.status(500).json({
            success: false,
            message: 'Unable to fetch order tracking'
        });
    }
};

// ==========================================
// CUSTOMER: GET ORDER HISTORY / TIMELINE
// ==========================================

const getMyOrderHistory = async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.isValidObjectId(id)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid order ID'
            });
        }

        const order = await Order.findOne({ _id: id, user: req.user._id });
        if (!order) {
            return res.status(404).json({
                success: false,
                message: 'Order not found'
            });
        }

        return res.status(200).json({
            success: true,
            orderId: order._id,
            orderNumber: order.orderNumber,
            timeline: buildUnifiedTimeline(order, { customerFacing: true })
        });
    } catch (error) {
        console.error('Get My Order History Error:', error);
        return res.status(500).json({
            success: false,
            message: 'Unable to fetch order history'
        });
    }
};

// ==========================================
// SHARED: CANCEL ORDER & TRIGGER REFUND
// ==========================================

const executeOrderCancellation = async ({
    existingOrder,
    ownershipFilter,
    allowedStatuses,
    reason,
    actorId,
    actorType,
    actorName
}) => {
    const now = new Date();
    const previousStatus = existingOrder.orderStatus;

    // Stop any active auto-tracking shipment timers immediately
    cancelAutoTrackingSimulation(existingOrder._id);

    const setFields = {
        orderStatus: 'Cancelled',
        status: 'cancelled',
        cancellation: {
            reason,
            cancelledAt: now,
            cancelledBy: actorName,
            initiatorType: actorType,
            initiatorId: actorId || null,
            initiatorName: actorName
        }
    };

    const auditEntries = [
        buildAuditLogEntry({
            eventType: 'ORDER_CANCELLED',
            actorId: actorId || null,
            actorType,
            actorName,
            summary: `Order cancelled by ${actorType.toLowerCase()} from ${previousStatus}`,
            reason,
            metadata: { previousStatus },
            timestamp: now
        })
    ];

    const pushFields = {
        statusHistory: buildStatusHistoryEntry({
            previousStatus,
            newStatus: 'Cancelled',
            status: 'cancelled',
            message: reason,
            updatedBy: actorName,
            actorId: actorId || null,
            actorType,
            actorName,
            reason,
            timestamp: now
        }),
        auditLogs: { $each: auditEntries }
    };

    const claimedOrder = await Order.findOneAndUpdate(
        {
            ...ownershipFilter,
            orderStatus: existingOrder.orderStatus,
            paymentStatus: existingOrder.paymentStatus
        },
        {
            $set: setFields,
            $push: pushFields
        },
        {
            new: true,
            runValidators: true
        }
    ).populate('user', 'name email mobile');

    if (!claimedOrder) {
        return { conflict: true };
    }

    const restoreResult = await restoreOrderInventoryOnce({
        OrderModel: Order,
        ProductModel: Product,
        order: claimedOrder,
        actorId: actorId || null,
        actorType,
        actorName,
        reason
    });
    if (restoreResult.restored) {
        claimedOrder.inventoryRestored = true;
    }

    cancelAutoTrackingSimulation(claimedOrder._id);

    // Initiate automatic refund if order was already paid
    const workingOrder = typeof claimedOrder.toObject === 'function'
        ? claimedOrder.toObject()
        : { ...claimedOrder };
    const refundOutcome = await initiateOrderRefund(workingOrder, {
        reason,
        cancelledBy: actorName,
        actorId: actorId || null,
        actorType,
        actorName,
        timestamp: now
    });

    let finalOrder = claimedOrder;
    if (refundOutcome.refundInitiated && refundOutcome.refundRecord) {
        const refundHistoryEntry = workingOrder.statusHistory[workingOrder.statusHistory.length - 1];
        const refundUpdatedOrder = await Order.findOneAndUpdate(
            {
                _id: claimedOrder._id,
                status: 'cancelled',
                'refund.status': { $ne: 'initiated' }
            },
            {
                $set: {
                    status: 'refund_initiated',
                    orderStatus: 'Cancelled',
                    refundStatus: workingOrder.refundStatus || 'Pending',
                    refund: workingOrder.refund
                },
                $push: {
                    refunds: refundOutcome.refundRecord,
                    statusHistory: refundHistoryEntry,
                    auditLogs: buildAuditLogEntry({
                        eventType: 'REFUND_CREATED',
                        actorId: actorId || null,
                        actorType: actorType === 'Admin' ? 'Admin' : 'System',
                        actorName: actorType === 'Admin' ? actorName : 'Refund Safety Guard',
                        summary: `Initiated refund ${refundOutcome.refundRecord.refundId} for ₹${refundOutcome.refundRecord.amount}`,
                        reason: refundOutcome.refundRecord.reason,
                        metadata: {
                            refundId: refundOutcome.refundRecord.refundId,
                            amount: refundOutcome.refundRecord.amount
                        },
                        timestamp: refundOutcome.refundRecord.createdAt || now
                    })
                }
            },
            { new: true, runValidators: true }
        ).populate('user', 'name email mobile');

        if (refundUpdatedOrder) {
            finalOrder = refundUpdatedOrder;
        }
    }

    const contact = await resolveOrderCustomerContact(finalOrder);
    await sendOrderNotification({
        OrderModel: Order,
        order: finalOrder,
        recipientEmail: contact.email,
        customerName: contact.name,
        eventType: 'ORDER_CANCELLED',
        eventKey: `ORDER_CANCELLED:${String(finalOrder._id)}`,
        reason
    });

    if (refundOutcome.refundInitiated && refundOutcome.refundRecord) {
        await sendOrderNotification({
            OrderModel: Order,
            order: finalOrder,
            recipientEmail: contact.email,
            customerName: contact.name,
            eventType: 'REFUND_INITIATED',
            eventKey: `REFUND_INITIATED:${refundOutcome.refundRecord.refundId}`,
            refund: refundOutcome.refundRecord
        });
    }

    let refreshed = null;
    if (mongoose.connection.readyState === 1 || Order.findById !== mongoose.Model.findById) {
        const q = Order.findById(finalOrder._id);
        refreshed = q && typeof q.populate === 'function'
            ? await q.populate('user', 'name email mobile')
            : await q;
    }

    const resolvedOrder = refreshed || finalOrder;
    const { orderObj, snapshot } = attachNormalizedTracking(resolvedOrder);

    if (snapshot.status === 'refund_initiated') {
        scheduleAutoTrackingSimulation(resolvedOrder._id);
    }

    return {
        conflict: false,
        order: orderObj,
        snapshot
    };
};

// ==========================================
// CUSTOMER OR ADMIN: CANCEL ORDER
// ==========================================

const cancelOrder = async (req, res) => {
    try {
        const { id } = req.params;
        const rawReason = req.body && typeof req.body.reason === 'string' ? req.body.reason.trim() : '';

        if (!mongoose.isValidObjectId(id)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid order ID'
            });
        }

        if (!req.admin && (!req.user || !req.user._id)) {
            return res.status(401).json({
                success: false,
                message: 'Authentication required'
            });
        }

        const isAdminActor = Boolean(req.admin && !req.user);
        const ownershipFilter = isAdminActor
            ? { _id: id }
            : { _id: id, user: req.user._id };

        const existingOrder = await Order.findOne(ownershipFilter);

        if (!existingOrder) {
            return res.status(404).json({
                success: false,
                message: 'Order not found'
            });
        }

        const allowedStatuses = isAdminActor
            ? ADMIN_CANCELLABLE_STATUSES
            : CUSTOMER_CANCELLABLE_STATUSES;
        const canonicalExistingStatus = normalizeTrackingStatus(
            existingOrder.status || existingOrder.orderStatus || 'pending'
        );

        if (
            isOrderShippingLocked(existingOrder) ||
            !allowedStatuses.includes(existingOrder.orderStatus) ||
            !CANCELLABLE_TRACKING_STATUSES.includes(canonicalExistingStatus)
        ) {
            return res.status(400).json({
                success: false,
                message: 'This order can no longer be cancelled',
                currentStatus: existingOrder.orderStatus,
                allowedStatuses
            });
        }

        const actorType = isAdminActor ? 'Admin' : 'Customer';
        const actorId = isAdminActor ? (req.admin?._id || null) : req.user._id;
        const actorName = isAdminActor
            ? getActorDisplay(req.admin, 'Admin')
            : getActorDisplay(req.user, existingOrder.shippingAddress?.recipientName || 'Customer');
        const reason = rawReason.slice(0, 500) || (isAdminActor ? 'Cancelled by administrator' : 'Cancelled by customer');

        const result = await executeOrderCancellation({
            existingOrder,
            ownershipFilter,
            allowedStatuses,
            reason,
            actorId,
            actorType,
            actorName
        });

        if (result.conflict) {
            return res.status(409).json({
                success: false,
                message: 'Order state changed concurrently. Please refresh and try again.'
            });
        }
        const responsePayload = {
            orderObj: result.order,
            snapshot: result.snapshot
        };

        return res.status(200).json({
            success: true,
            message: 'Order cancelled successfully',
            status: responsePayload.snapshot.status,
            paymentStatus: responsePayload.snapshot.paymentStatus,
            tracking: responsePayload.snapshot.tracking,
            cancellation: responsePayload.snapshot.cancellation,
            refund: responsePayload.snapshot.refund,
            statusHistory: responsePayload.snapshot.statusHistory,
            order: responsePayload.orderObj
        });

    } catch (error) {
        console.error('Cancel Order Error:', error);

        return res.status(500).json({
            success: false,
            message: 'Unable to cancel order'
        });
    }
};

// ==========================================
// ADMIN: GET ALL ORDERS (ADVANCED FILTERS)
// ==========================================

const getAllOrders = async (req, res) => {
    try {
        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 10));

        const filter = {};
        let checkoutStateOr = null;
        let isUnpaidOnlineScope = false;

        const rawCheckoutState = typeof req.query.checkoutState === 'string'
            ? req.query.checkoutState.trim()
            : '';
        const checkoutState = rawCheckoutState || 'confirmed';

        if (checkoutState !== 'all' && checkoutState !== 'All') {
            if (checkoutState === 'confirmed') {
                checkoutStateOr = [
                    { paymentMethod: 'COD' },
                    { paymentMethod: 'Online', paymentStatus: { $in: ['Paid', 'Refunded'] } }
                ];
            } else if (checkoutState === 'unpaid_online') {
                isUnpaidOnlineScope = true;
                filter.paymentMethod = 'Online';
                filter.paymentStatus = { $in: ['Pending', 'Failed'] };
            } else {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid checkout state filter'
                });
            }
        }

        if (req.query.status && req.query.status !== 'All') {
            if (!ORDER_STATUSES.includes(req.query.status)) {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid order status filter'
                });
            }
            filter.orderStatus = req.query.status;
        }

        if (req.query.paymentStatus && req.query.paymentStatus !== 'All') {
            const allowedPayStatuses = ['Pending', 'Paid', 'Failed', 'Refunded'];
            const requestedPayStatuses = String(req.query.paymentStatus)
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean);
            if (
                requestedPayStatuses.length === 0 ||
                requestedPayStatuses.some((s) => !allowedPayStatuses.includes(s))
            ) {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid payment status filter'
                });
            }
            const effectivePayStatuses = isUnpaidOnlineScope
                ? requestedPayStatuses.filter((s) => s === 'Pending' || s === 'Failed')
                : requestedPayStatuses;

            filter.paymentStatus =
                effectivePayStatuses.length === 1
                    ? effectivePayStatuses[0]
                    : { $in: effectivePayStatuses };
        }

        if (req.query.paymentMethod && req.query.paymentMethod !== 'All') {
            if (!['COD', 'Online'].includes(req.query.paymentMethod)) {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid payment method filter'
                });
            }
            if (isUnpaidOnlineScope && req.query.paymentMethod !== 'Online') {
                filter.paymentMethod = { $in: [] };
            } else {
                filter.paymentMethod = req.query.paymentMethod;
            }
        }

        if (req.query.refundStatus && req.query.refundStatus !== 'All') {
            const allowedRefundStatuses = ['Not Required', 'Pending', 'Processing', 'Refunded', 'Failed'];
            if (!allowedRefundStatuses.includes(req.query.refundStatus)) {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid refund status filter'
                });
            }
            filter.refundStatus = req.query.refundStatus;
        }

        if (req.query.latePaymentOnly === 'true') {
            filter['latePaymentReview.flagged'] = true;
            filter['latePaymentReview.resolved'] = { $ne: true };
        }

        if (req.query.startDate || req.query.endDate) {
            filter.createdAt = {};
            if (req.query.startDate) {
                const start = new Date(req.query.startDate);
                if (Number.isNaN(start.getTime())) {
                    return res.status(400).json({
                        success: false,
                        message: 'Invalid startDate filter'
                    });
                }
                filter.createdAt.$gte = start;
            }
            if (req.query.endDate) {
                const end = new Date(req.query.endDate);
                if (Number.isNaN(end.getTime())) {
                    return res.status(400).json({
                        success: false,
                        message: 'Invalid endDate filter'
                    });
                }
                // Include entire end day when date-only string YYYY-MM-DD is provided
                if (/^\d{4}-\d{2}-\d{2}$/.test(String(req.query.endDate).trim())) {
                    end.setUTCHours(23, 59, 59, 999);
                }
                filter.createdAt.$lte = end;
            }
        }

        let searchOr = null;
        if (typeof req.query.search === 'string' && req.query.search.trim()) {
            const escapedSearch = req.query.search
                .trim()
                .slice(0, 120)
                .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const searchRegex = new RegExp(escapedSearch, 'i');

            let matchedUserIds = [];
            try {
                const matchedUsers = await User.find({
                    $or: [
                        { name: searchRegex },
                        { email: searchRegex },
                        { mobile: searchRegex }
                    ]
                }).select('_id');
                matchedUserIds = matchedUsers.map((u) => u._id);
            } catch {
                matchedUserIds = [];
            }

            searchOr = [
                { orderNumber: searchRegex },
                { 'shippingAddress.recipientName': searchRegex },
                { 'shippingAddress.mobile': searchRegex },
                ...(matchedUserIds.length > 0 ? [{ user: { $in: matchedUserIds } }] : [])
            ];
        }

        if (checkoutStateOr && searchOr) {
            filter.$and = [{ $or: checkoutStateOr }, { $or: searchOr }];
        } else if (checkoutStateOr) {
            filter.$or = checkoutStateOr;
        } else if (searchOr) {
            filter.$or = searchOr;
        }

        const confirmedSummaryFilter = {
            $or: [
                { paymentMethod: 'COD' },
                { paymentMethod: 'Online', paymentStatus: { $in: ['Paid', 'Refunded'] } }
            ]
        };
        const unpaidOnlineSummaryFilter = {
            paymentMethod: 'Online',
            paymentStatus: { $in: ['Pending', 'Failed'] }
        };

        const [orders, total, confirmedCount, unpaidOnlineCount] = await Promise.all([
            Order.find(filter)
                .populate('user', 'name email mobile')
                .sort({ createdAt: -1 })
                .skip((page - 1) * limit)
                .limit(limit),

            Order.countDocuments(filter),
            Order.countDocuments(confirmedSummaryFilter),
            Order.countDocuments(unpaidOnlineSummaryFilter)
        ]);

        return res.status(200).json({
            success: true,
            total,
            page,
            limit,
            totalPages: Math.max(1, Math.ceil(total / limit)),
            summary: {
                confirmedCount,
                unpaidOnlineCount,
                totalAll: confirmedCount + unpaidOnlineCount
            },
            orders
        });

    } catch (error) {
        console.error('Admin Get Orders Error:', error);

        return res.status(500).json({
            success: false,
            message: 'Unable to fetch orders'
        });
    }
};

// ==========================================
// ADMIN: GET SINGLE ORDER
// ==========================================

const getAdminOrderById = async (req, res) => {
    try {
        const { id } = req.params;

        if (!mongoose.isValidObjectId(id)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid order ID'
            });
        }

        const order = await Order.findById(id)
            .populate('user', 'name email mobile');

        if (!order) {
            return res.status(404).json({
                success: false,
                message: 'Order not found'
            });
        }

        return res.status(200).json({
            success: true,
            order
        });

    } catch (error) {
        console.error('Admin Get Order Error:', error);

        return res.status(500).json({
            success: false,
            message: 'Unable to fetch order'
        });
    }
};

// ==========================================
// ADMIN: GET ORDER HISTORY / AUDIT TIMELINE
// ==========================================

const getAdminOrderHistory = async (req, res) => {
    try {
        const { id } = req.params;

        if (!mongoose.isValidObjectId(id)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid order ID'
            });
        }

        const order = await Order.findById(id);
        if (!order) {
            return res.status(404).json({
                success: false,
                message: 'Order not found'
            });
        }

        return res.status(200).json({
            success: true,
            orderId: order._id,
            orderNumber: order.orderNumber,
            timeline: buildUnifiedTimeline(order)
        });
    } catch (error) {
        console.error('Admin Get Order History Error:', error);
        return res.status(500).json({
            success: false,
            message: 'Unable to fetch order history'
        });
    }
};

// ==========================================
// ADMIN: UPDATE ORDER STATUS
// ==========================================

const updateOrderStatus = async (req, res) => {
    try {
        const { id } = req.params;
        const { status, reason = '' } = req.body || {};

        if (!mongoose.isValidObjectId(id)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid order ID'
            });
        }

        if (
            typeof status !== 'string' ||
            !ORDER_STATUSES.includes(status)
        ) {
            return res.status(400).json({
                success: false,
                message: 'Invalid order status',
                allowedStatuses: ORDER_STATUSES
            });
        }

        const existingOrder = await Order.findById(id);

        if (!existingOrder) {
            return res.status(404).json({
                success: false,
                message: 'Order not found'
            });
        }

        const currentStatus = existingOrder.orderStatus;

        if (isOrderShippingLocked(existingOrder) && FULFILLMENT_STATUSES.includes(status)) {
            return res.status(400).json({
                success: false,
                message: 'Cannot update shipping status for a cancelled or refunded order',
                currentStatus
            });
        }

        const allowedNextStatuses = ORDER_STATUS_TRANSITIONS[currentStatus] || [];

        if (!allowedNextStatuses.includes(status)) {
            return res.status(400).json({
                success: false,
                message: `Cannot change order status from ${currentStatus} to ${status}`,
                currentStatus,
                allowedNextStatuses
            });
        }

        // P0 Online Payment Safety: Online orders require paymentStatus === 'Paid'
        // before confirming, processing, shipping, or delivering.
        const requiresPaidOnlinePayment =
            existingOrder.paymentMethod === 'Online' &&
            FULFILLMENT_STATUSES.includes(status);

        if (requiresPaidOnlinePayment && existingOrder.paymentStatus !== 'Paid') {
            return res.status(400).json({
                success: false,
                message: 'Payment not received. This order cannot be confirmed or dispatched.',
                code: 'ONLINE_PAYMENT_REQUIRED',
                paymentMethod: existingOrder.paymentMethod,
                paymentStatus: existingOrder.paymentStatus,
                currentStatus,
                requestedStatus: status
            });
        }

        const now = new Date();
        const actorName = getActorDisplay(req.admin, 'Admin');
        const sanitizedReason = typeof reason === 'string' ? reason.trim().slice(0, 500) : '';

        if (status === 'Cancelled') {
            const cancelReason = sanitizedReason || 'Cancelled by administrator';
            const result = await executeOrderCancellation({
                existingOrder,
                ownershipFilter: { _id: id },
                allowedStatuses: [currentStatus],
                reason: cancelReason,
                actorId: req.admin?._id || null,
                actorType: 'Admin',
                actorName
            });

            if (result.conflict) {
                return res.status(409).json({
                    success: false,
                    message: 'Order status or payment status was changed by another request. Please refresh and try again.'
                });
            }

            return res.status(200).json({
                success: true,
                message: 'Order status updated successfully',
                previousStatus: currentStatus,
                currentStatus: result.order.orderStatus,
                status: result.snapshot.status,
                refund: result.snapshot.refund,
                order: result.order
            });
        }

        const atomicFilter = {
            _id: id,
            orderStatus: currentStatus,
            paymentMethod: existingOrder.paymentMethod
        };

        if (requiresPaidOnlinePayment) {
            atomicFilter.paymentStatus = 'Paid';
        }

        const setFields = {
            orderStatus: status,
            status: normalizeTrackingStatus(status) || 'pending'
        };

        const auditEntries = [
            buildAuditLogEntry({
                eventType: 'STATUS_CHANGE',
                actorId: req.admin?._id || null,
                actorType: 'Admin',
                actorName,
                summary: `Order status changed from ${currentStatus} to ${status}`,
                reason: sanitizedReason,
                metadata: { previousStatus: currentStatus, newStatus: status },
                timestamp: now
            })
        ];

        const pushFields = {
            statusHistory: buildStatusHistoryEntry({
                previousStatus: currentStatus,
                newStatus: status,
                actorId: req.admin?._id || null,
                actorType: 'Admin',
                actorName,
                reason: sanitizedReason,
                timestamp: now
            })
        };

        if (status === 'Shipped' && !existingOrder.tracking?.dispatchedAt) {
            setFields['tracking.dispatchedAt'] = now;
        }

        if (status === 'Shipped' && !existingOrder.tracking?.trackingId && !existingOrder.tracking?.trackingNumber) {
            const generatedTrackingId = generateTrackingId();
            setFields['tracking.trackingId'] = generatedTrackingId;
            setFields['tracking.trackingNumber'] = generatedTrackingId;
        }

        if (status === 'Delivered' && !existingOrder.deliveredAt) {
            setFields.deliveredAt = now;
        }

        pushFields.auditLogs = { $each: auditEntries };

        const updatedOrder = await Order.findOneAndUpdate(
            atomicFilter,
            {
                $set: setFields,
                $push: pushFields
            },
            {
                new: true,
                runValidators: true
            }
        ).populate('user', 'name email mobile');

        if (!updatedOrder) {
            return res.status(409).json({
                success: false,
                message: 'Order status or payment status was changed by another request. Please refresh and try again.'
            });
        }

        if (status === 'Delivered') {
            cancelAutoTrackingSimulation(updatedOrder._id);
        } else if (status === 'Confirmed') {
            scheduleAutoTrackingSimulation(updatedOrder._id);
        }

        const emailEventMap = {
            Confirmed: 'ORDER_CONFIRMED',
            Shipped: 'ORDER_SHIPPED',
            Delivered: 'ORDER_DELIVERED'
        };
        const eventType = emailEventMap[status];
        if (eventType) {
            const contact = await resolveOrderCustomerContact(updatedOrder);
            await sendOrderNotification({
                OrderModel: Order,
                order: updatedOrder,
                recipientEmail: contact.email,
                customerName: contact.name,
                eventType,
                eventKey: `${eventType}:${String(updatedOrder._id)}`,
                reason: sanitizedReason
            });
        }

        return res.status(200).json({
            success: true,
            message: 'Order status updated successfully',
            previousStatus: currentStatus,
            currentStatus: updatedOrder.orderStatus,
            order: updatedOrder
        });

    } catch (error) {
        console.error('Update Order Status Error:', error);

        return res.status(500).json({
            success: false,
            message: 'Unable to update order status'
        });
    }
};

// ==========================================
// ADMIN: CANCEL ELIGIBLE ORDER (DEDICATED)
// ==========================================

const adminCancelOrder = async (req, res) => {
    try {
        const { id } = req.params;
        const { reason = '' } = req.body || {};

        if (!mongoose.isValidObjectId(id)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid order ID'
            });
        }

        const sanitizedReason = typeof reason === 'string' ? reason.trim().slice(0, 500) : '';
        if (!sanitizedReason) {
            return res.status(400).json({
                success: false,
                message: 'Cancellation reason is required'
            });
        }

        const existingOrder = await Order.findById(id);
        if (!existingOrder) {
            return res.status(404).json({
                success: false,
                message: 'Order not found'
            });
        }

        const canonicalAdminCancelStatus = normalizeTrackingStatus(
            existingOrder.status || existingOrder.orderStatus || 'pending'
        );
        if (
            isOrderShippingLocked(existingOrder) ||
            !ADMIN_CANCELLABLE_STATUSES.includes(existingOrder.orderStatus) ||
            !CANCELLABLE_TRACKING_STATUSES.includes(canonicalAdminCancelStatus)
        ) {
            return res.status(400).json({
                success: false,
                message: `Orders in '${existingOrder.orderStatus}' status cannot be cancelled`,
                currentStatus: existingOrder.orderStatus,
                allowedStatuses: ADMIN_CANCELLABLE_STATUSES
            });
        }

        const actorName = getActorDisplay(req.admin, 'Admin');
        const result = await executeOrderCancellation({
            existingOrder,
            ownershipFilter: { _id: id },
            allowedStatuses: ADMIN_CANCELLABLE_STATUSES,
            reason: sanitizedReason,
            actorId: req.admin?._id || null,
            actorType: 'Admin',
            actorName
        });

        if (result.conflict) {
            return res.status(409).json({
                success: false,
                message: 'Order state changed concurrently. Please refresh and try again.'
            });
        }

        const responsePayload = {
            orderObj: result.order,
            snapshot: result.snapshot
        };

        return res.status(200).json({
            success: true,
            message: 'Order cancelled successfully',
            status: responsePayload.snapshot.status,
            paymentStatus: responsePayload.snapshot.paymentStatus,
            tracking: responsePayload.snapshot.tracking,
            cancellation: responsePayload.snapshot.cancellation,
            refund: responsePayload.snapshot.refund,
            statusHistory: responsePayload.snapshot.statusHistory,
            order: responsePayload.orderObj
        });
    } catch (error) {
        console.error('Admin Cancel Order Error:', error);
        return res.status(500).json({
            success: false,
            message: 'Unable to cancel order'
        });
    }
};

// ==========================================
// ADMIN: EXPLICIT ORDER RECOVERY WORKFLOW
// ==========================================

const recoverCancelledOrder = async (req, res) => {
    try {
        const { id } = req.params;
        const { reason = '', targetStatus = 'Pending' } = req.body || {};

        if (!mongoose.isValidObjectId(id)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid order ID'
            });
        }

        const sanitizedReason = typeof reason === 'string' ? reason.trim().slice(0, 500) : '';
        if (!sanitizedReason) {
            return res.status(400).json({
                success: false,
                message: 'An explicit authorization reason is required to recover a cancelled order'
            });
        }

        if (!['Pending', 'Confirmed'].includes(targetStatus)) {
            return res.status(400).json({
                success: false,
                message: 'Cancelled orders can only be recovered to Pending or Confirmed'
            });
        }

        const existingOrder = await Order.findById(id);
        if (!existingOrder) {
            return res.status(404).json({
                success: false,
                message: 'Order not found'
            });
        }

        if (existingOrder.orderStatus !== 'Cancelled') {
            return res.status(400).json({
                success: false,
                message: 'Only cancelled orders can use the recovery workflow'
            });
        }

        const canonicalRecoverStatus = normalizeTrackingStatus(existingOrder.status || existingOrder.orderStatus);
        if (
            canonicalRecoverStatus === 'refund_initiated' ||
            canonicalRecoverStatus === 'refunded' ||
            ['initiated', 'completed'].includes(String(existingOrder.refund?.status || '').toLowerCase()) ||
            ['Pending', 'Processing', 'Refunded'].includes(existingOrder.refundStatus) ||
            existingOrder.paymentStatus === 'Refunded' ||
            (Array.isArray(existingOrder.refunds) &&
                existingOrder.refunds.some((r) => ['Pending', 'Processing', 'Refunded'].includes(r.status)))
        ) {
            return res.status(400).json({
                success: false,
                message: 'Orders with active or completed refunds cannot be recovered'
            });
        }

        if (
            targetStatus === 'Confirmed' &&
            existingOrder.paymentMethod === 'Online' &&
            existingOrder.paymentStatus !== 'Paid'
        ) {
            return res.status(400).json({
                success: false,
                code: 'ONLINE_PAYMENT_REQUIRED',
                message: 'Payment not received. Unpaid Online orders can only be recovered to Pending.'
            });
        }

        const actorName = getActorDisplay(req.admin, 'Admin');
        const now = new Date();

        // Re-deduct stock atomically if inventory was previously restored (or not yet deducted for configured products)
        let reDeducted = false;
        if (existingOrder.inventoryRestored || !existingOrder.inventoryDeducted) {
            try {
                await deductInventoryForOrder({
                    ProductModel: Product,
                    items: existingOrder.items || [],
                    orderId: existingOrder._id,
                    orderNumber: existingOrder.orderNumber,
                    actorId: req.admin?._id || null,
                    actorType: 'Admin',
                    actorName
                });
                reDeducted = true;
            } catch (stockError) {
                return res.status(stockError.statusCode || 409).json({
                    success: false,
                    message: `Cannot recover order: ${stockError.message}`
                });
            }
        }

        const atomicFilter = {
            _id: id,
            orderStatus: 'Cancelled',
            paymentStatus: existingOrder.paymentStatus
        };

        const setFields = {
            orderStatus: targetStatus,
            status: normalizeTrackingStatus(targetStatus) || 'pending',
            ...(reDeducted ? { inventoryDeducted: true, inventoryRestored: false } : {})
        };

        const updatedOrder = await Order.findOneAndUpdate(
            atomicFilter,
            {
                $set: setFields,
                $push: {
                    statusHistory: buildStatusHistoryEntry({
                        previousStatus: 'Cancelled',
                        newStatus: targetStatus,
                        actorId: req.admin?._id || null,
                        actorType: 'Admin',
                        actorName,
                        reason: `Authorized recovery: ${sanitizedReason}`,
                        timestamp: now
                    }),
                    auditLogs: buildAuditLogEntry({
                        eventType: 'ORDER_RECOVERED',
                        actorId: req.admin?._id || null,
                        actorType: 'Admin',
                        actorName,
                        summary: `Cancelled order recovered to ${targetStatus}`,
                        reason: sanitizedReason,
                        metadata: { targetStatus, stockReReserved: reDeducted },
                        timestamp: now
                    })
                }
            },
            { new: true, runValidators: true }
        ).populate('user', 'name email mobile');

        if (!updatedOrder) {
            // Rollback re-deducted stock on concurrency conflict
            if (reDeducted) {
                for (const item of existingOrder.items || []) {
                    await Product.findOneAndUpdate(
                        { id: item.productId },
                        { $inc: { stockQuantity: item.quantity } }
                    ).catch(() => {});
                }
            }
            return res.status(409).json({
                success: false,
                message: 'Order state changed concurrently. Please refresh and try again.'
            });
        }

        return res.status(200).json({
            success: true,
            message: `Order recovered to ${targetStatus} successfully`,
            order: updatedOrder
        });
    } catch (error) {
        console.error('Recover Order Error:', error);
        return res.status(500).json({
            success: false,
            message: 'Unable to recover cancelled order'
        });
    }
};

// ==========================================
// ADMIN: RECORD COD PAYMENT COLLECTION
// ==========================================

const recordCodCollection = async (req, res) => {
    try {
        const { id } = req.params;
        const { collectedAmount, collectedAt, notes = '' } = req.body || {};

        if (!mongoose.isValidObjectId(id)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid order ID'
            });
        }

        const existingOrder = await Order.findById(id);
        if (!existingOrder) {
            return res.status(404).json({
                success: false,
                message: 'Order not found'
            });
        }

        if (existingOrder.paymentMethod !== 'COD') {
            return res.status(400).json({
                success: false,
                message: 'COD collection can only be recorded for Cash on Delivery orders'
            });
        }

        if (existingOrder.orderStatus === 'Cancelled') {
            return res.status(400).json({
                success: false,
                message: 'Cannot record COD collection for a cancelled order'
            });
        }

        if (existingOrder.codCollection?.collected || existingOrder.paymentStatus === 'Paid') {
            return res.status(409).json({
                success: false,
                message: 'COD payment has already been recorded as collected for this order'
            });
        }

        const parsedAmount = roundCurrency(
            collectedAmount !== undefined && collectedAmount !== null && collectedAmount !== ''
                ? Number(collectedAmount)
                : existingOrder.totalAmount
        );

        if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
            return res.status(400).json({
                success: false,
                message: 'Collected amount must be greater than zero'
            });
        }

        if (parsedAmount > roundCurrency(existingOrder.totalAmount)) {
            return res.status(400).json({
                success: false,
                message: `Collected amount (₹${parsedAmount}) cannot exceed payable order amount (₹${existingOrder.totalAmount})`
            });
        }

        let collectionTimestamp = new Date();
        if (collectedAt) {
            const parsedDate = new Date(collectedAt);
            if (Number.isNaN(parsedDate.getTime())) {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid collection date and time'
                });
            }
            collectionTimestamp = parsedDate;
        }

        const actorName = getActorDisplay(req.admin, 'Admin');
        const sanitizedNotes = typeof notes === 'string' ? notes.trim().slice(0, 500) : '';
        const now = new Date();

        const updatedOrder = await Order.findOneAndUpdate(
            {
                _id: id,
                paymentMethod: 'COD',
                orderStatus: { $ne: 'Cancelled' },
                paymentStatus: { $ne: 'Paid' },
                'codCollection.collected': { $ne: true }
            },
            {
                $set: {
                    paymentStatus: 'Paid',
                    codCollection: {
                        collected: true,
                        collectedAmount: parsedAmount,
                        collectedAt: collectionTimestamp,
                        collectedBy: req.admin?._id || null,
                        collectedByName: actorName,
                        notes: sanitizedNotes
                    }
                },
                $push: {
                    auditLogs: buildAuditLogEntry({
                        eventType: 'COD_COLLECTED',
                        actorId: req.admin?._id || null,
                        actorType: 'Admin',
                        actorName,
                        summary: `COD payment collected: ₹${parsedAmount.toLocaleString('en-IN')}`,
                        reason: sanitizedNotes,
                        metadata: {
                            collectedAmount: parsedAmount,
                            collectedAt: collectionTimestamp.toISOString()
                        },
                        timestamp: now
                    })
                }
            },
            { new: true, runValidators: true }
        ).populate('user', 'name email mobile');

        if (!updatedOrder) {
            return res.status(409).json({
                success: false,
                message: 'COD collection was already recorded or order status changed concurrently.'
            });
        }

        return res.status(200).json({
            success: true,
            message: 'COD payment collection recorded successfully',
            order: updatedOrder
        });
    } catch (error) {
        console.error('Record COD Collection Error:', error);
        return res.status(500).json({
            success: false,
            message: 'Unable to record COD payment collection'
        });
    }
};

// ==========================================
// ADMIN: CREATE REFUND RECORD
// ==========================================

const createRefund = async (req, res) => {
    try {
        const { id } = req.params;
        const {
            amount,
            reason = '',
            method = 'Original Payment Mode',
            status = 'Pending',
            transactionRef = '',
            notes = ''
        } = req.body || {};

        if (!mongoose.isValidObjectId(id)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid order ID'
            });
        }

        const sanitizedReason = typeof reason === 'string' ? reason.trim().slice(0, 500) : '';
        if (!sanitizedReason) {
            return res.status(400).json({
                success: false,
                message: 'Refund reason is required'
            });
        }

        if (!REFUND_METHODS.includes(method)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid refund method',
                allowedMethods: REFUND_METHODS
            });
        }

        if (!['Pending', 'Processing', 'Refunded'].includes(status)) {
            return res.status(400).json({
                success: false,
                message: 'Initial refund status must be Pending, Processing, or Refunded'
            });
        }

        const sanitizedTxRef = typeof transactionRef === 'string' ? transactionRef.trim().slice(0, 100) : '';
        if (status === 'Refunded' && !sanitizedTxRef) {
            return res.status(400).json({
                success: false,
                message: 'A transaction/reference ID is required to mark a refund as Refunded'
            });
        }

        const existingOrder = await Order.findById(id);
        if (!existingOrder) {
            return res.status(404).json({
                success: false,
                message: 'Order not found'
            });
        }

        const { actualPaidAmount, activeRefundAmount, remainingRefundableAmount } =
            computeRefundTotals(existingOrder);

        if (actualPaidAmount <= 0) {
            return res.status(400).json({
                success: false,
                message: 'Refunds can only be created for orders with verified payment or collected COD funds'
            });
        }

        const parsedAmount = roundCurrency(Number(amount));
        if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
            return res.status(400).json({
                success: false,
                message: 'Refund amount must be greater than zero'
            });
        }

        if (parsedAmount > remainingRefundableAmount) {
            return res.status(400).json({
                success: false,
                message: `Refund amount (₹${parsedAmount}) exceeds remaining refundable balance (₹${remainingRefundableAmount} of ₹${actualPaidAmount} paid)`
            });
        }

        // Prevent duplicate pending refund for identical amount + reason
        const duplicatePending = (existingOrder.refunds || []).some(
            (r) =>
                ['Pending', 'Processing'].includes(r.status) &&
                roundCurrency(r.amount) === parsedAmount &&
                r.reason.toLowerCase() === sanitizedReason.toLowerCase()
        );
        if (duplicatePending) {
            return res.status(409).json({
                success: false,
                message: 'A matching active refund record already exists for this order'
            });
        }

        const now = new Date();
        const actorName = getActorDisplay(req.admin, 'Admin');
        const newRefund = {
            refundId: generateRefundId(),
            amount: parsedAmount,
            reason: sanitizedReason,
            method,
            status,
            transactionRef: sanitizedTxRef,
            failureReason: '',
            notes: typeof notes === 'string' ? notes.trim().slice(0, 500) : '',
            createdBy: req.admin?._id || null,
            createdByName: actorName,
            createdAt: now,
            processedAt: status === 'Refunded' ? now : null,
            updatedBy: req.admin?._id || null,
            updatedByName: actorName
        };

        const projectedRefunds = [...(existingOrder.refunds || []), newRefund];
        const nextAggregateRefundStatus = computeAggregateRefundStatus(projectedRefunds, 'Pending');
        const projectedRefundedTotal = projectedRefunds
            .filter((r) => r.status === 'Refunded')
            .reduce((sum, r) => sum + Number(r.amount || 0), 0);

        const setFields = {
            refundStatus: nextAggregateRefundStatus
        };

        if (roundCurrency(projectedRefundedTotal) >= actualPaidAmount) {
            setFields.paymentStatus = 'Refunded';
            if (existingOrder.latePaymentReview?.flagged) {
                setFields['latePaymentReview.resolved'] = true;
            }
        }

        // Concurrency guard: ensure activeRefundAmount hasn't changed between read and write
        const updatedOrder = await Order.findOneAndUpdate(
            {
                _id: id,
                paymentStatus: existingOrder.paymentStatus,
                refundStatus: existingOrder.refundStatus || 'Not Required',
                $expr: { $eq: [{ $size: { $ifNull: ['$refunds', []] } }, (existingOrder.refunds || []).length] }
            },
            {
                $set: setFields,
                $push: {
                    refunds: newRefund,
                    auditLogs: buildAuditLogEntry({
                        eventType: 'REFUND_CREATED',
                        actorId: req.admin?._id || null,
                        actorType: 'Admin',
                        actorName,
                        summary: `Refund ${newRefund.refundId} created for ₹${parsedAmount} (${status})`,
                        reason: sanitizedReason,
                        metadata: {
                            refundId: newRefund.refundId,
                            amount: parsedAmount,
                            method,
                            status,
                            previousActiveRefunds: activeRefundAmount
                        },
                        timestamp: now
                    })
                }
            },
            { new: true, runValidators: true }
        ).populate('user', 'name email mobile');

        if (!updatedOrder) {
            return res.status(409).json({
                success: false,
                message: 'Order refund state changed concurrently. Please refresh and try again.'
            });
        }

        const contact = await resolveOrderCustomerContact(updatedOrder);
        await sendOrderNotification({
            OrderModel: Order,
            order: updatedOrder,
            recipientEmail: contact.email,
            customerName: contact.name,
            eventType: 'REFUND_INITIATED',
            eventKey: `REFUND_INITIATED:${newRefund.refundId}`,
            refund: newRefund
        });

        return res.status(201).json({
            success: true,
            message: 'Refund record created successfully',
            refund: newRefund,
            order: updatedOrder
        });
    } catch (error) {
        console.error('Create Refund Error:', error);
        return res.status(500).json({
            success: false,
            message: 'Unable to create refund record'
        });
    }
};

// ==========================================
// ADMIN: UPDATE REFUND STATUS
// ==========================================

const updateRefundStatus = async (req, res) => {
    try {
        const { id, refundId } = req.params;
        const {
            status,
            transactionRef = '',
            failureReason = '',
            notes = ''
        } = req.body || {};

        if (!mongoose.isValidObjectId(id)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid order ID'
            });
        }

        if (!['Pending', 'Processing', 'Refunded', 'Failed'].includes(status)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid refund status'
            });
        }

        const existingOrder = await Order.findById(id);
        if (!existingOrder) {
            return res.status(404).json({
                success: false,
                message: 'Order not found'
            });
        }

        const refunds = Array.isArray(existingOrder.refunds) ? existingOrder.refunds : [];
        const targetRefund = refunds.find((r) => r.refundId === refundId);
        if (!targetRefund) {
            return res.status(404).json({
                success: false,
                message: 'Refund record not found'
            });
        }

        const allowedNext = REFUND_TRANSITIONS[targetRefund.status] || [];
        if (!allowedNext.includes(status)) {
            return res.status(400).json({
                success: false,
                message: `Cannot transition refund from ${targetRefund.status} to ${status}`,
                allowedNext
            });
        }

        const sanitizedTxRef = typeof transactionRef === 'string'
            ? transactionRef.trim().slice(0, 100)
            : targetRefund.transactionRef || '';

        if (status === 'Refunded' && !sanitizedTxRef) {
            return res.status(400).json({
                success: false,
                message: 'Transaction/reference ID is required to mark refund as Refunded'
            });
        }

        const sanitizedFailureReason = typeof failureReason === 'string'
            ? failureReason.trim().slice(0, 500)
            : '';
        if (status === 'Failed' && !sanitizedFailureReason) {
            return res.status(400).json({
                success: false,
                message: 'Failure reason is required when marking a refund as Failed'
            });
        }

        // Re-verify cumulative paid limit when moving from Failed back to Pending/Processing
        const actualPaidAmount = getOrderActualPaidAmount(existingOrder);
        const otherActiveAmount = refunds
            .filter((r) => r.refundId !== refundId && ['Pending', 'Processing', 'Refunded'].includes(r.status))
            .reduce((sum, r) => sum + Number(r.amount || 0), 0);

        if (
            ['Pending', 'Processing', 'Refunded'].includes(status) &&
            roundCurrency(otherActiveAmount + Number(targetRefund.amount)) > actualPaidAmount
        ) {
            return res.status(400).json({
                success: false,
                message: 'Total active/completed refunds cannot exceed the amount actually paid'
            });
        }

        const now = new Date();
        const actorName = getActorDisplay(req.admin, 'Admin');
        const sanitizedNotes = typeof notes === 'string' && notes.trim()
            ? notes.trim().slice(0, 500)
            : targetRefund.notes || '';

        const updatedRefundsSnapshot = refunds.map((r) =>
            r.refundId === refundId
                ? {
                      ...r,
                      status,
                      transactionRef: sanitizedTxRef || r.transactionRef,
                      failureReason: status === 'Failed' ? sanitizedFailureReason : '',
                      notes: sanitizedNotes,
                      processedAt: status === 'Refunded' ? now : r.processedAt
                  }
                : r
        );

        const nextAggregateRefundStatus = computeAggregateRefundStatus(updatedRefundsSnapshot, 'Not Required');
        const totalRefunded = updatedRefundsSnapshot
            .filter((r) => r.status === 'Refunded')
            .reduce((sum, r) => sum + Number(r.amount || 0), 0);

        const setFields = {
            refundStatus: nextAggregateRefundStatus,
            'refunds.$.status': status,
            'refunds.$.transactionRef': sanitizedTxRef || targetRefund.transactionRef || '',
            'refunds.$.failureReason': status === 'Failed' ? sanitizedFailureReason : '',
            'refunds.$.notes': sanitizedNotes,
            'refunds.$.updatedBy': req.admin?._id || null,
            'refunds.$.updatedByName': actorName
        };

        const pushFields = {
            auditLogs: buildAuditLogEntry({
                eventType: 'REFUND_UPDATED',
                actorId: req.admin?._id || null,
                actorType: 'Admin',
                actorName,
                summary: `Refund ${refundId} updated from ${targetRefund.status} to ${status}`,
                reason: status === 'Failed' ? sanitizedFailureReason : sanitizedNotes,
                metadata: {
                    refundId,
                    previousStatus: targetRefund.status,
                    newStatus: status,
                    transactionRef: sanitizedTxRef
                },
                timestamp: now
            })
        };

        if (status === 'Refunded') {
            setFields['refunds.$.processedAt'] = now;
            if (roundCurrency(totalRefunded) >= actualPaidAmount) {
                setFields.paymentStatus = 'Refunded';
                const isCancellationRefundFlow =
                    existingOrder.orderStatus === 'Cancelled' ||
                    ['cancelled', 'refund_initiated', 'refunded'].includes(existingOrder.status);
                if (isCancellationRefundFlow) {
                    setFields.status = 'refunded';
                    setFields['refund.status'] = 'completed';
                    setFields['refund.refundId'] = existingOrder.refund?.refundId || refundId;
                    setFields['refund.amount'] = existingOrder.refund?.amount || roundCurrency(totalRefunded);
                    setFields['refund.reason'] = existingOrder.refund?.reason || targetRefund.reason || 'Refund completed';
                    setFields['refund.initiatedAt'] = existingOrder.refund?.initiatedAt || targetRefund.createdAt || now;
                    setFields['refund.completedAt'] = now;
                    pushFields.statusHistory = buildStatusHistoryEntry({
                        previousStatus: 'Refund Initiated',
                        newStatus: 'Refunded',
                        status: 'refunded',
                        message: `Refund ${existingOrder.refund?.refundId || refundId} completed (₹${roundCurrency(totalRefunded)})`,
                        updatedBy: actorName,
                        actorId: req.admin?._id || null,
                        actorType: 'Admin',
                        actorName,
                        reason: sanitizedNotes || `Refund ${refundId} completed`,
                        timestamp: now
                    });
                }
            }
            if (existingOrder.latePaymentReview?.flagged) {
                setFields['latePaymentReview.resolved'] = true;
            }
        }

        const updatedOrder = await Order.findOneAndUpdate(
            {
                _id: id,
                refunds: {
                    $elemMatch: {
                        refundId,
                        status: targetRefund.status
                    }
                }
            },
            {
                $set: setFields,
                $push: pushFields
            },
            { new: true, runValidators: true }
        ).populate('user', 'name email mobile');

        if (updatedOrder && setFields.status === 'refunded') {
            cancelAutoTrackingSimulation(updatedOrder._id);
        }

        if (!updatedOrder) {
            return res.status(409).json({
                success: false,
                message: 'Refund record was updated by another request. Please refresh and try again.'
            });
        }

        const updatedRefund = updatedOrder.refunds?.find((r) => r.refundId === refundId) || {
            ...targetRefund,
            status,
            transactionRef: sanitizedTxRef,
            failureReason: sanitizedFailureReason
        };

        const contact = await resolveOrderCustomerContact(updatedOrder);
        await sendOrderNotification({
            OrderModel: Order,
            order: updatedOrder,
            recipientEmail: contact.email,
            customerName: contact.name,
            eventType: 'REFUND_STATUS_UPDATED',
            eventKey: `REFUND_STATUS_UPDATED:${refundId}:${status}`,
            refund: updatedRefund
        });

        return res.status(200).json({
            success: true,
            message: `Refund ${refundId} updated to ${status}`,
            refund: updatedRefund,
            order: updatedOrder
        });
    } catch (error) {
        console.error('Update Refund Status Error:', error);
        return res.status(500).json({
            success: false,
            message: 'Unable to update refund status'
        });
    }
};

// ==========================================
// ADMIN: UPDATE TRACKING DETAILS & STATUS
// ==========================================

const updateOrderTracking = async (req, res) => {
    try {
        const { id } = req.params;

        const {
            status,
            refundStatus: requestedRefundStatus,
            refund: requestedRefundObj,
            transactionRef = '',
            courierName,
            trackingId,
            trackingNumber,
            trackingUrl,
            location = '',
            message = '',
            estimatedDelivery,
            dispatchedAt,
            shippingNotes = '',
            reason = '',
            authorizeCompletedEdit = false
        } = req.body || {};

        if (!mongoose.isValidObjectId(id)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid order ID'
            });
        }

        const stringFields = {
            courierName,
            trackingId,
            trackingNumber,
            trackingUrl,
            location,
            message,
            shippingNotes,
            reason
        };

        for (const [field, val] of Object.entries(stringFields)) {
            if (val !== undefined && val !== null && typeof val !== 'string') {
                return res.status(400).json({
                    success: false,
                    message: `Invalid ${field} value`
                });
            }
        }

        const rawTrackingUrl = typeof trackingUrl === 'string' ? trackingUrl.trim() : '';
        if (rawTrackingUrl && !isValidHttpUrl(rawTrackingUrl)) {
            return res.status(400).json({
                success: false,
                message: 'Enter a valid tracking URL starting with http:// or https://'
            });
        }

        let parsedDispatchedAt = null;
        if (dispatchedAt) {
            const dt = new Date(dispatchedAt);
            if (Number.isNaN(dt.getTime())) {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid dispatch date'
                });
            }
            parsedDispatchedAt = dt;
        }

        let parsedEstimatedDelivery = null;
        if (estimatedDelivery) {
            const eta = new Date(estimatedDelivery);
            if (Number.isNaN(eta.getTime())) {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid estimated delivery date'
                });
            }
            parsedEstimatedDelivery = eta;
        }

        let normalizedRequestedStatus = null;
        if (status !== undefined && status !== null && String(status).trim() !== '') {
            normalizedRequestedStatus = normalizeTrackingStatus(String(status));
            if (!normalizedRequestedStatus) {
                return res.status(400).json({
                    success: false,
                    message: `Invalid order tracking status: ${status}`
                });
            }
        }

        const order = await Order.findById(id);

        if (!order) {
            return res.status(404).json({
                success: false,
                message: 'Order not found'
            });
        }

        if (
            isOrderShippingLocked(order) &&
            normalizedRequestedStatus &&
            SHIPPING_PROGRESSION_STATUSES.includes(normalizedRequestedStatus)
        ) {
            return res.status(400).json({
                success: false,
                message: 'Cannot update shipping status for a cancelled or refunded order'
            });
        }

        if (
            normalizedRequestedStatus &&
            ['confirmed', 'packed', 'shipped', 'out_for_delivery', 'delivered'].includes(normalizedRequestedStatus) &&
            order.paymentMethod === 'Online' &&
            order.paymentStatus !== 'Paid'
        ) {
            return res.status(400).json({
                success: false,
                code: 'ONLINE_PAYMENT_REQUIRED',
                message: 'Payment not received. This order cannot be confirmed or dispatched.'
            });
        }

        const sanitizedReason = typeof reason === 'string' ? reason.trim().slice(0, 500) : '';
        const sanitizedMessage = typeof message === 'string' ? message.trim().slice(0, 500) : '';
        const sanitizedLocation = typeof location === 'string' ? location.trim().slice(0, 200) : '';
        const sanitizedTxRef = typeof transactionRef === 'string' ? transactionRef.trim().slice(0, 100) : '';

        const refundCompleteRequested =
            normalizedRequestedStatus === 'refunded' ||
            String(requestedRefundStatus || requestedRefundObj?.status || '').trim().toLowerCase() === 'completed';

        const now = new Date();
        const actorName = getActorDisplay(req.admin, 'Admin');

        if (refundCompleteRequested) {
            try {
                completeOrderRefund(order, {
                    updatedBy: actorName,
                    actorId: req.admin?._id || null,
                    actorType: 'Admin',
                    actorName,
                    transactionRef: sanitizedTxRef,
                    message: sanitizedMessage || sanitizedReason,
                    timestamp: now
                });
            } catch (refundErr) {
                return res.status(refundErr.statusCode || 400).json({
                    success: false,
                    message: refundErr.message
                });
            }

            if (!Array.isArray(order.auditLogs)) {
                order.auditLogs = [];
            }
            order.auditLogs.push(
                buildAuditLogEntry({
                    eventType: 'REFUND_UPDATED',
                    actorId: req.admin?._id || null,
                    actorType: 'Admin',
                    actorName,
                    summary: `Refund ${order.refund?.refundId || ''} marked completed (refunded)`,
                    reason: sanitizedMessage || sanitizedReason,
                    metadata: {
                        refundId: order.refund?.refundId || '',
                        amount: order.refund?.amount || 0,
                        transactionRef: sanitizedTxRef
                    },
                    timestamp: now
                })
            );

            await order.save();
            if (typeof order.populate === 'function') {
                await order.populate('user', 'name email mobile');
            }
            cancelAutoTrackingSimulation(order._id);

            const contact = await resolveOrderCustomerContact(order);
            await sendOrderNotification({
                OrderModel: Order,
                order,
                recipientEmail: contact.email,
                customerName: contact.name,
                eventType: 'REFUND_STATUS_UPDATED',
                eventKey: `REFUND_STATUS_UPDATED:${order.refund?.refundId || String(order._id)}:Refunded`,
                refund: order.refunds?.[order.refunds.length - 1] || order.refund
            });

            const { orderObj, snapshot } = attachNormalizedTracking(order);
            return res.status(200).json({
                success: true,
                message: 'Refund marked as completed',
                status: snapshot.status,
                paymentStatus: snapshot.paymentStatus,
                tracking: snapshot.tracking,
                cancellation: snapshot.cancellation,
                refund: snapshot.refund,
                statusHistory: snapshot.statusHistory,
                order: orderObj
            });
        }

        if (normalizedRequestedStatus === 'cancelled') {
            try {
                const cancelResult = await cancelOrderAndTriggerRefund(order, {
                    cancelledBy: actorName,
                    reason: sanitizedMessage || sanitizedReason || 'Cancelled by administrator',
                    actorId: req.admin?._id || null,
                    actorType: 'Admin',
                    actorName,
                    timestamp: now
                });

                if (!Array.isArray(order.auditLogs)) {
                    order.auditLogs = [];
                }
                order.auditLogs.push(
                    buildAuditLogEntry({
                        eventType: 'ORDER_CANCELLED',
                        actorId: req.admin?._id || null,
                        actorType: 'Admin',
                        actorName,
                        summary: `Order cancelled via tracking from ${cancelResult.previousStatus}`,
                        reason: order.cancellation?.reason || '',
                        metadata: { previousStatus: cancelResult.previousStatus },
                        timestamp: now
                    })
                );

                await order.save();
                const trackingCancelRestore = await restoreOrderInventoryOnce({
                    OrderModel: Order,
                    ProductModel: Product,
                    order,
                    actorId: req.admin?._id || null,
                    actorType: 'Admin',
                    actorName,
                    reason: order.cancellation?.reason || 'Cancelled via tracking'
                });
                if (trackingCancelRestore.restored) {
                    order.inventoryRestored = true;
                }
                if (typeof order.populate === 'function') {
                    await order.populate('user', 'name email mobile');
                }
                if (order.status === 'refund_initiated') {
                    scheduleAutoTrackingSimulation(order._id);
                }

                const { orderObj, snapshot } = attachNormalizedTracking(order);
                return res.status(200).json({
                    success: true,
                    message: 'Order cancelled successfully',
                    status: snapshot.status,
                    paymentStatus: snapshot.paymentStatus,
                    tracking: snapshot.tracking,
                    cancellation: snapshot.cancellation,
                    refund: snapshot.refund,
                    statusHistory: snapshot.statusHistory,
                    order: orderObj
                });
            } catch (cancelErr) {
                return res.status(cancelErr.statusCode || 400).json({
                    success: false,
                    message: cancelErr.message
                });
            }
        }

        const currentTracking = order.tracking && typeof order.tracking === 'object' ? order.tracking : {};

        const isRtoOrReturnNoteOnly =
            isOrderShippingLocked(order) &&
            !normalizedRequestedStatus &&
            Boolean(sanitizedMessage || sanitizedReason || (typeof shippingNotes === 'string' && shippingNotes.trim())) &&
            courierName === undefined &&
            trackingId === undefined &&
            trackingNumber === undefined &&
            trackingUrl === undefined &&
            !parsedDispatchedAt &&
            !parsedEstimatedDelivery;

        if (!normalizedRequestedStatus && ['Cancelled', 'Delivered'].includes(order.orderStatus) && !isRtoOrReturnNoteOnly) {
            if (authorizeCompletedEdit !== true || !sanitizedReason) {
                return res.status(400).json({
                    success: false,
                    message: `Tracking details cannot be modified for ${order.orderStatus} orders without explicit authorization and reason.`
                });
            }
        }

        const actorNameTracking = actorName;

        const nextCourier = courierName !== undefined
            ? String(courierName || '').trim().slice(0, 100)
            : String(currentTracking.courierName || '').trim().slice(0, 100);
        const resolvedInputTrackingId = trackingId !== undefined
            ? String(trackingId || '').trim().slice(0, 100)
            : trackingNumber !== undefined
                ? String(trackingNumber || '').trim().slice(0, 100)
                : String(currentTracking.trackingId || currentTracking.trackingNumber || '').trim().slice(0, 100);
        const nextUrl = trackingUrl !== undefined
            ? rawTrackingUrl.slice(0, 1000)
            : String(currentTracking.trackingUrl || '').trim().slice(0, 1000);
        const nextNotes = shippingNotes !== undefined
            ? String(shippingNotes || '').trim().slice(0, 500)
            : String(currentTracking.shippingNotes || '').trim().slice(0, 500);
        const finalDispatchedAt = parsedDispatchedAt || currentTracking.dispatchedAt || null;
        const finalEta = parsedEstimatedDelivery || currentTracking.estimatedDelivery || null;

        let previousStatus = normalizeTrackingStatus(order.status || order.orderStatus || 'pending') || 'pending';
        let statusChanged = false;

        if (normalizedRequestedStatus) {
            try {
                const advResult = advanceOrderTrackingStatus(order, {
                    status: normalizedRequestedStatus,
                    message: sanitizedMessage || sanitizedReason || nextNotes,
                    location: sanitizedLocation,
                    trackingId: resolvedInputTrackingId,
                    courierName: nextCourier,
                    trackingUrl: nextUrl,
                    estimatedDelivery: finalEta,
                    updatedBy: actorName,
                    actorId: req.admin?._id || null,
                    actorType: 'Admin',
                    actorName,
                    timestamp: now
                });
                previousStatus = advResult.previousStatus;
                statusChanged = advResult.previousStatus !== advResult.currentStatus;
            } catch (transitionErr) {
                return res.status(transitionErr.statusCode || 400).json({
                    success: false,
                    message: transitionErr.message
                });
            }

            if (finalDispatchedAt && !order.tracking.dispatchedAt) {
                order.tracking.dispatchedAt = finalDispatchedAt;
            }
            if (nextNotes) {
                order.tracking.shippingNotes = nextNotes;
            }
        }

        const existingHistory = Array.isArray(order.tracking?.history) ? order.tracking.history : [];
        const effectiveTrackingId = String(order.tracking?.trackingId || resolvedInputTrackingId || '').trim();
        const historyEntry = {
            courierName: nextCourier,
            trackingNumber: effectiveTrackingId,
            trackingUrl: nextUrl,
            dispatchedAt: order.tracking?.dispatchedAt || finalDispatchedAt,
            shippingNotes: nextNotes,
            reason: sanitizedReason || sanitizedMessage,
            updatedBy: req.admin?._id || null,
            updatedByName: actorName,
            updatedAt: now
        };

        order.tracking = {
            ...(order.tracking && typeof order.tracking === 'object' ? order.tracking : {}),
            trackingId: effectiveTrackingId,
            trackingNumber: effectiveTrackingId,
            courierName: nextCourier,
            trackingUrl: nextUrl,
            estimatedDelivery: order.tracking?.estimatedDelivery || finalEta,
            dispatchedAt: order.tracking?.dispatchedAt || finalDispatchedAt,
            shippingNotes: nextNotes,
            updatedAt: now,
            updatedBy: req.admin?._id || null,
            updatedByName: actorName,
            history: [...existingHistory, historyEntry]
        };

        if (!Array.isArray(order.auditLogs)) {
            order.auditLogs = [];
        }
        order.auditLogs.push(
            buildAuditLogEntry({
                eventType: statusChanged ? 'STATUS_CHANGE' : 'TRACKING_UPDATED',
                actorId: req.admin?._id || null,
                actorType: 'Admin',
                actorName,
                summary: statusChanged
                    ? `Order status updated from ${previousStatus} to ${order.status} (${nextCourier || 'Courier'} · ${effectiveTrackingId || 'No ID'})`
                    : `Tracking updated (${nextCourier || 'Courier'} · ${effectiveTrackingId || 'No number'})`,
                reason: sanitizedMessage || sanitizedReason || nextNotes,
                metadata: {
                    status: order.status,
                    courierName: nextCourier,
                    trackingId: effectiveTrackingId,
                    trackingNumber: effectiveTrackingId,
                    trackingUrl: nextUrl,
                    location: sanitizedLocation
                },
                timestamp: now
            })
        );

        await order.save();
        if (typeof order.populate === 'function') {
            await order.populate('user', 'name email mobile');
        }

        if (['cancelled', 'delivered', 'refunded'].includes(order.status)) {
            cancelAutoTrackingSimulation(order._id);
        } else if (statusChanged && order.status === 'confirmed') {
            scheduleAutoTrackingSimulation(order._id);
        }

        if (statusChanged) {
            const emailEventMap = {
                confirmed: 'ORDER_CONFIRMED',
                shipped: 'ORDER_SHIPPED',
                delivered: 'ORDER_DELIVERED',
                cancelled: 'ORDER_CANCELLED'
            };
            const eventType = emailEventMap[order.status];
            if (eventType) {
                const contact = await resolveOrderCustomerContact(order);
                await sendOrderNotification({
                    OrderModel: Order,
                    order,
                    recipientEmail: contact.email,
                    customerName: contact.name,
                    eventType,
                    eventKey: `${eventType}:${String(order._id)}`,
                    reason: sanitizedMessage || sanitizedReason
                });
            }
        }

        const { orderObj, snapshot } = attachNormalizedTracking(order);

        return res.status(200).json({
            success: true,
            message: 'Tracking details updated successfully',
            status: snapshot.status,
            paymentStatus: snapshot.paymentStatus,
            tracking: snapshot.tracking,
            cancellation: snapshot.cancellation,
            refund: snapshot.refund,
            statusHistory: snapshot.statusHistory,
            order: orderObj
        });

    } catch (error) {
        console.error('Update Tracking Error:', error);

        return res.status(500).json({
            success: false,
            message: 'Unable to update tracking details'
        });
    }
};

// ==========================================
// WEBHOOK: COURIER TRACKING UPDATE (SHIPROCKET-COMPATIBLE)
// ==========================================

const verifyTrackingWebhookSecret = (req) => {
    const expectedSecret = typeof process.env.TRACKING_WEBHOOK_SECRET === 'string'
        ? process.env.TRACKING_WEBHOOK_SECRET.trim()
        : '';
    if (!expectedSecret) {
        const nodeEnv = typeof process.env.NODE_ENV === 'string'
            ? process.env.NODE_ENV.trim().toLowerCase()
            : '';
        return nodeEnv !== 'production';
    }

    const headerSecret =
        (typeof req.get === 'function' ? req.get('x-api-key') || req.get('x-webhook-secret') : null) ||
        req.headers?.['x-api-key'] ||
        req.headers?.['x-webhook-secret'];

    if (typeof headerSecret !== 'string' || !headerSecret.trim()) {
        return false;
    }

    const expectedHash = crypto.createHash('sha256').update(expectedSecret).digest();
    const receivedHash = crypto.createHash('sha256').update(headerSecret.trim()).digest();
    return crypto.timingSafeEqual(expectedHash, receivedHash);
};

const handleTrackingWebhook = async (req, res) => {
    try {
        if (!verifyTrackingWebhookSecret(req)) {
            return res.status(401).json({
                success: false,
                message: 'Invalid or missing tracking webhook secret'
            });
        }

        const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body)
            ? req.body
            : {};

        const rawStatus = body.current_status ?? body.status ?? body.shipment_status ?? '';
        const mappedStatus = mapCourierWebhookStatus(String(rawStatus || ''));
        if (!mappedStatus) {
            return res.status(400).json({
                success: false,
                message: 'Unsupported or missing courier tracking status'
            });
        }

        const trackingId = String(
            body.trackingId ||
            body.tracking_id ||
            body.trackingNumber ||
            body.tracking_number ||
            body.awb ||
            body.awb_code ||
            ''
        ).trim().slice(0, 100);

        const orderNumber = String(
            body.orderNumber ||
            body.order_number ||
            body.order_id ||
            body.channel_order_id ||
            ''
        ).trim().slice(0, 100);

        if (!trackingId && !orderNumber) {
            return res.status(400).json({
                success: false,
                message: 'trackingId or orderNumber is required'
            });
        }

        let order = null;
        if (trackingId) {
            order = await Order.findOne({
                $or: [
                    { 'tracking.trackingId': trackingId },
                    { 'tracking.trackingNumber': trackingId }
                ]
            });
        }
        if (!order && orderNumber) {
            order = await Order.findOne({ orderNumber });
        }

        if (!order) {
            return res.status(404).json({
                success: false,
                message: 'Order not found for tracking webhook'
            });
        }

        if (
            ['confirmed', 'packed', 'shipped', 'out_for_delivery', 'delivered'].includes(mappedStatus) &&
            order.paymentMethod === 'Online' &&
            order.paymentStatus !== 'Paid'
        ) {
            return res.status(400).json({
                success: false,
                code: 'ONLINE_PAYMENT_REQUIRED',
                message: 'Cannot advance tracking for unpaid Online order'
            });
        }

        const latestScan = Array.isArray(body.scans) && body.scans.length > 0 ? body.scans[0] : null;
        const courierName = String(body.courierName || body.courier_name || body.courier || '').trim().slice(0, 100);
        const trackingUrl = String(body.trackingUrl || body.tracking_url || '').trim().slice(0, 1000);
        const estimatedDelivery = body.estimatedDelivery || body.estimated_delivery || body.etd || null;
        const location = String(
            body.location || body.current_location || body.city || latestScan?.location || ''
        ).trim().slice(0, 200);
        const message = String(
            body.message || body.activity || body.current_status_body || latestScan?.activity || DEFAULT_CUSTOMER_STATUS_MESSAGES[mappedStatus] || ''
        ).trim().slice(0, 500);
        const eventTimestamp = body.timestamp || body.current_timestamp || latestScan?.date || new Date();

        const actorName = courierName ? `${courierName} Webhook` : 'Courier Webhook';

        let advResult;
        try {
            if (mappedStatus === 'cancelled') {
                advResult = await cancelOrderAndTriggerRefund(order, {
                    cancelledBy: actorName,
                    reason: message,
                    actorType: 'System',
                    actorName,
                    timestamp: eventTimestamp
                });
            } else {
                advResult = advanceOrderTrackingStatus(order, {
                    status: mappedStatus,
                    message,
                    location,
                    trackingId,
                    courierName,
                    trackingUrl,
                    estimatedDelivery,
                    updatedBy: 'webhook',
                    actorType: 'System',
                    actorName,
                    allowCourierStageSkip: true,
                    timestamp: eventTimestamp
                });
            }
        } catch (transitionErr) {
            return res.status(transitionErr.statusCode || 400).json({
                success: false,
                message: transitionErr.message
            });
        }

        const now = new Date();
        if (!Array.isArray(order.auditLogs)) {
            order.auditLogs = [];
        }
        order.auditLogs.push(
            buildAuditLogEntry({
                eventType: 'TRACKING_WEBHOOK_UPDATED',
                actorType: 'System',
                actorName,
                summary: `Courier webhook updated status to ${order.status}`,
                reason: message,
                metadata: {
                    rawStatus: String(rawStatus).trim(),
                    mappedStatus,
                    trackingId: order.tracking?.trackingId || trackingId,
                    location
                },
                timestamp: now
            })
        );

        await order.save();

        if ((order.status === 'cancelled' || order.status === 'refund_initiated') && order.inventoryDeducted && !order.inventoryRestored) {
            const whRestore = await restoreOrderInventoryOnce({
                OrderModel: Order,
                ProductModel: Product,
                order,
                actorType: 'System',
                actorName,
                reason: message || 'Cancelled via courier webhook'
            });
            if (whRestore.restored) {
                order.inventoryRestored = true;
            }
        }

        if (order.status === 'delivered' || order.status === 'cancelled' || order.status === 'refunded') {
            cancelAutoTrackingSimulation(order._id);
        } else if (order.status === 'refund_initiated') {
            scheduleAutoTrackingSimulation(order._id);
        }

        if (advResult.previousStatus !== advResult.currentStatus) {
            const emailEventMap = {
                shipped: 'ORDER_SHIPPED',
                delivered: 'ORDER_DELIVERED',
                cancelled: 'ORDER_CANCELLED',
                refund_initiated: 'ORDER_CANCELLED'
            };
            const eventType = emailEventMap[order.status];
            if (eventType) {
                const contact = await resolveOrderCustomerContact(order);
                await sendOrderNotification({
                    OrderModel: Order,
                    order,
                    recipientEmail: contact.email,
                    customerName: contact.name,
                    eventType,
                    eventKey: `${eventType}:${String(order._id)}`,
                    reason: message
                });
            }
        }

        const { orderObj, snapshot } = attachNormalizedTracking(order);

        return res.status(200).json({
            success: true,
            message: 'Tracking webhook processed',
            status: snapshot.status,
            orderStatus: snapshot.orderStatus,
            paymentStatus: snapshot.paymentStatus,
            tracking: snapshot.tracking,
            cancellation: snapshot.cancellation,
            refund: snapshot.refund,
            statusHistory: snapshot.statusHistory,
            order: orderObj
        });
    } catch (error) {
        console.error('Tracking Webhook Error:', error);
        return res.status(500).json({
            success: false,
            message: 'Unable to process tracking webhook'
        });
    }
};

// ==========================================
// CUSTOMER: REQUEST RETURN FOR DELIVERED ORDER
// ==========================================

const requestOrderReturn = async (req, res) => {
    try {
        const { id } = req.params;
        const { reason = '', notes = '', items } = req.body || {};

        if (!req.user || !req.user._id) {
            return res.status(401).json({
                success: false,
                message: 'Customer authentication required'
            });
        }

        if (!mongoose.isValidObjectId(id)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid order ID'
            });
        }

        const sanitizedReason = typeof reason === 'string' ? reason.trim().slice(0, 500) : '';
        if (!sanitizedReason) {
            return res.status(400).json({
                success: false,
                message: 'Return reason is required'
            });
        }

        const sanitizedNotes = typeof notes === 'string' ? notes.trim().slice(0, 1000) : '';

        const order = await Order.findById(id);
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

        if (order.orderStatus === 'Cancelled' || order.paymentStatus === 'Refunded') {
            return res.status(400).json({
                success: false,
                code: 'RETURN_INELIGIBLE_ORDER',
                message: 'Cancelled or already refunded orders are not eligible for return'
            });
        }

        if (order.orderStatus !== 'Delivered') {
            return res.status(400).json({
                success: false,
                code: 'RETURN_REQUIRES_DELIVERED',
                message: 'Return requests are only allowed for delivered orders'
            });
        }

        if (order.returnRequest?.status && order.returnRequest.status !== 'None') {
            return res.status(409).json({
                success: false,
                code: 'RETURN_ALREADY_REQUESTED',
                message: `A return request already exists for this order (${order.returnRequest.status})`
            });
        }

        const now = new Date();
        const windowDays = getReturnWindowDays();
        const deliveredAt = resolveDeliveredAt(order);

        if (!deliveredAt) {
            return res.status(400).json({
                success: false,
                message: 'Delivery timestamp unavailable for return eligibility check'
            });
        }

        const deadlineMs = deliveredAt.getTime() + windowDays * 24 * 60 * 60 * 1000;
        if (now.getTime() > deadlineMs) {
            return res.status(400).json({
                success: false,
                code: 'RETURN_WINDOW_EXPIRED',
                windowDays,
                message: `Return eligibility window (${windowDays} days from delivery) has expired`
            });
        }

        const orderItems = Array.isArray(order.items) ? order.items : [];
        let normalizedItems = [];

        if (items === undefined || items === null) {
            normalizedItems = orderItems.map((oi) => ({
                productId: String(oi.productId).trim(),
                productName: oi.productName || '',
                selectedSize: String(oi.selectedSize || '').trim(),
                quantity: Number(oi.quantity)
            }));
        } else {
            if (!Array.isArray(items) || items.length === 0) {
                return res.status(400).json({
                    success: false,
                    message: 'Select at least one valid item to return'
                });
            }

            const seenKeys = new Set();
            for (const entry of items) {
                if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
                    return res.status(400).json({
                        success: false,
                        message: 'Invalid return item entry'
                    });
                }

                const pid = typeof entry.productId === 'string' ? entry.productId.trim() : '';
                const reqSize = typeof entry.selectedSize === 'string' ? entry.selectedSize.trim() : '';
                const qty = Number(entry.quantity);

                if (!pid || !Number.isInteger(qty) || qty < 1) {
                    return res.status(400).json({
                        success: false,
                        message: 'Each return item must specify a valid productId and positive integer quantity'
                    });
                }

                const matchingOrderItem = orderItems.find(
                    (oi) =>
                        String(oi.productId).trim() === pid &&
                        String(oi.selectedSize || '').trim() === reqSize
                ) || (!reqSize ? orderItems.find((oi) => String(oi.productId).trim() === pid) : null);

                if (!matchingOrderItem) {
                    return res.status(400).json({
                        success: false,
                        message: `Item ${pid} was not found in this order`
                    });
                }

                const resolvedSize = String(matchingOrderItem.selectedSize || '').trim();
                const itemKey = `${pid}::${resolvedSize}`;
                if (seenKeys.has(itemKey)) {
                    return res.status(400).json({
                        success: false,
                        message: 'Duplicate items in return request are not allowed'
                    });
                }
                seenKeys.add(itemKey);

                if (qty > Number(matchingOrderItem.quantity)) {
                    return res.status(400).json({
                        success: false,
                        message: `Return quantity (${qty}) exceeds ordered quantity (${matchingOrderItem.quantity}) for ${matchingOrderItem.productName}`
                    });
                }

                normalizedItems.push({
                    productId: pid,
                    productName: matchingOrderItem.productName || '',
                    selectedSize: resolvedSize,
                    quantity: qty
                });
            }
        }

        const actorName = getActorDisplay(req.user, order.shippingAddress?.recipientName || 'Customer');

        const updatedOrder = await Order.findOneAndUpdate(
            {
                _id: id,
                user: req.user._id,
                orderStatus: 'Delivered',
                paymentStatus: { $ne: 'Refunded' },
                $or: [
                    { 'returnRequest.status': { $exists: false } },
                    { 'returnRequest.status': 'None' },
                    { 'returnRequest.status': null }
                ]
            },
            {
                $set: {
                    returnRequest: {
                        status: 'Requested',
                        reason: sanitizedReason,
                        notes: sanitizedNotes,
                        items: normalizedItems,
                        requestedAt: now,
                        requestedBy: req.user._id,
                        requestedByName: actorName,
                        reviewedAt: null,
                        reviewedBy: null,
                        reviewedByName: '',
                        receivedAt: null,
                        completedAt: null,
                        adminNotes: '',
                        restocked: false,
                        restockedAt: null,
                        restockedItems: [],
                        history: [
                            {
                                previousStatus: 'None',
                                newStatus: 'Requested',
                                actorId: req.user._id,
                                actorType: 'Customer',
                                actorName,
                                reason: sanitizedReason,
                                notes: sanitizedNotes,
                                timestamp: now
                            }
                        ]
                    }
                },
                $push: {
                    statusHistory: buildStatusHistoryEntry({
                        previousStatus: 'Delivered',
                        newStatus: 'Return Requested',
                        actorId: req.user._id,
                        actorType: 'Customer',
                        actorName,
                        reason: sanitizedReason,
                        timestamp: now
                    }),
                    auditLogs: buildAuditLogEntry({
                        eventType: 'RETURN_REQUESTED',
                        actorId: req.user._id,
                        actorType: 'Customer',
                        actorName,
                        summary: 'Customer submitted a return request',
                        reason: sanitizedReason,
                        metadata: {
                            returnStatus: 'Requested',
                            windowDays,
                            items: normalizedItems
                        },
                        timestamp: now
                    })
                }
            },
            { returnDocument: 'after', runValidators: true }
        );

        if (!updatedOrder) {
            return res.status(409).json({
                success: false,
                message: 'A return request already exists or order eligibility changed concurrently.'
            });
        }

        await sendOrderNotification({
            OrderModel: Order,
            order: updatedOrder,
            recipientEmail: req.user.email,
            customerName: actorName,
            eventType: 'RETURN_REQUESTED',
            eventKey: `RETURN_REQUESTED:${String(updatedOrder._id)}`,
            reason: sanitizedReason
        });

        return res.status(201).json({
            success: true,
            message: 'Return request submitted successfully',
            order: updatedOrder
        });
    } catch (error) {
        console.error('Request Order Return Error:', error);
        return res.status(500).json({
            success: false,
            message: 'Unable to submit return request'
        });
    }
};

// ==========================================
// ADMIN: UPDATE RETURN REQUEST LIFECYCLE
// ==========================================

const updateReturnStatus = async (req, res) => {
    try {
        const { id } = req.params;
        const { status, adminNotes, restock = false } = req.body || {};

        if (!mongoose.isValidObjectId(id)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid order ID'
            });
        }

        if (typeof status !== 'string' || !ADMIN_RETURN_TARGET_STATUSES.includes(status)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid return status',
                allowedStatuses: ADMIN_RETURN_TARGET_STATUSES
            });
        }

        if (typeof restock !== 'boolean') {
            return res.status(400).json({
                success: false,
                message: 'restock must be a boolean'
            });
        }

        if (restock && !['Received', 'Completed'].includes(status)) {
            return res.status(400).json({
                success: false,
                message: 'Inventory restock is only permitted when marking a return as Received or Completed'
            });
        }

        const existingOrder = await Order.findById(id);
        if (!existingOrder) {
            return res.status(404).json({
                success: false,
                message: 'Order not found'
            });
        }

        const currentReturnStatus = existingOrder.returnRequest?.status || 'None';
        if (currentReturnStatus === 'None') {
            return res.status(400).json({
                success: false,
                message: 'No return request exists for this order'
            });
        }

        const allowedNextStatuses = RETURN_TRANSITIONS[currentReturnStatus] || [];
        if (!allowedNextStatuses.includes(status)) {
            return res.status(400).json({
                success: false,
                message: `Cannot change return status from ${currentReturnStatus} to ${status}`,
                currentReturnStatus,
                allowedNextStatuses
            });
        }

        const hasAdminNotes = Object.prototype.hasOwnProperty.call(req.body || {}, 'adminNotes');
        const sanitizedAdminNotes = typeof adminNotes === 'string'
            ? adminNotes.trim().slice(0, 1000)
            : '';

        if (status === 'Rejected' && !sanitizedAdminNotes) {
            return res.status(400).json({
                success: false,
                message: 'Admin notes/reason are required when rejecting a return request'
            });
        }

        const now = new Date();
        const actorName = getActorDisplay(req.admin, 'Admin');

        const setFields = {
            'returnRequest.status': status
        };

        if (hasAdminNotes) {
            setFields['returnRequest.adminNotes'] = sanitizedAdminNotes;
        }

        if (status === 'Approved' || status === 'Rejected') {
            setFields['returnRequest.reviewedAt'] = now;
            setFields['returnRequest.reviewedBy'] = req.admin?._id || null;
            setFields['returnRequest.reviewedByName'] = actorName;
        } else if (status === 'Received') {
            setFields['returnRequest.receivedAt'] = now;
        } else if (status === 'Completed') {
            setFields['returnRequest.completedAt'] = now;
        }

        const auditEntries = [
            buildAuditLogEntry({
                eventType: 'RETURN_STATUS_CHANGE',
                actorId: req.admin?._id || null,
                actorType: 'Admin',
                actorName,
                summary: `Return status changed from ${currentReturnStatus} to ${status}`,
                reason: sanitizedAdminNotes,
                metadata: { previousReturnStatus: currentReturnStatus, newReturnStatus: status },
                timestamp: now
            })
        ];

        let createdRefund = null;
        if (status === 'Approved' || status === 'Completed') {
            const { actualPaidAmount, remainingRefundableAmount } = computeRefundTotals(existingOrder);
            const hasExistingReturnRefund = (existingOrder.refunds || []).some(
                (r) =>
                    ['Pending', 'Processing', 'Refunded'].includes(r.status) &&
                    String(r.notes || '').includes('[Return Request]')
            );

            if (actualPaidAmount > 0 && remainingRefundableAmount > 0 && !hasExistingReturnRefund) {
                const returnValue = computeReturnedItemsValue(
                    existingOrder,
                    existingOrder.returnRequest?.items
                );
                const refundAmount = roundCurrency(Math.min(returnValue, remainingRefundableAmount));

                if (refundAmount > 0) {
                    createdRefund = {
                        refundId: generateRefundId(),
                        amount: refundAmount,
                        reason: `Refund initiated for return (${status}): ${existingOrder.returnRequest?.reason || 'Customer return'}`.slice(0, 500),
                        method: existingOrder.paymentMethod === 'Online' ? 'Original Payment Mode' : 'Bank Transfer',
                        status: 'Pending',
                        transactionRef: '',
                        failureReason: '',
                        notes: `[Return Request] Created automatically on return ${status.toLowerCase()}`,
                        createdBy: req.admin?._id || null,
                        createdByName: actorName,
                        createdAt: now,
                        processedAt: null,
                        updatedBy: req.admin?._id || null,
                        updatedByName: actorName
                    };

                    const projectedRefunds = [...(existingOrder.refunds || []), createdRefund];
                    setFields.refundStatus = computeAggregateRefundStatus(projectedRefunds, 'Pending');

                    auditEntries.push(
                        buildAuditLogEntry({
                            eventType: 'REFUND_CREATED',
                            actorId: req.admin?._id || null,
                            actorType: 'Admin',
                            actorName,
                            summary: `Pending refund ${createdRefund.refundId} created for ₹${refundAmount} on return ${status.toLowerCase()}`,
                            reason: createdRefund.reason,
                            metadata: { refundId: createdRefund.refundId, amount: refundAmount },
                            timestamp: now
                        })
                    );
                }
            }
        }

        const atomicFilter = {
            _id: id,
            'returnRequest.status': currentReturnStatus
        };

        if (createdRefund) {
            atomicFilter.$expr = {
                $eq: [
                    { $size: { $ifNull: ['$refunds', []] } },
                    (existingOrder.refunds || []).length
                ]
            };
        }

        const pushFields = {
            'returnRequest.history': {
                previousStatus: currentReturnStatus,
                newStatus: status,
                actorId: req.admin?._id || null,
                actorType: 'Admin',
                actorName,
                reason: sanitizedAdminNotes,
                notes: sanitizedAdminNotes,
                timestamp: now
            },
            statusHistory: buildStatusHistoryEntry({
                previousStatus: `Return ${currentReturnStatus}`,
                newStatus: `Return ${status}`,
                actorId: req.admin?._id || null,
                actorType: 'Admin',
                actorName,
                reason: sanitizedAdminNotes,
                timestamp: now
            }),
            auditLogs: { $each: auditEntries }
        };

        if (createdRefund) {
            pushFields.refunds = createdRefund;
        }

        let updatedOrder = await Order.findOneAndUpdate(
            atomicFilter,
            {
                $set: setFields,
                $push: pushFields
            },
            { returnDocument: 'after', runValidators: true }
        ).populate('user', 'name email mobile');

        if (!updatedOrder) {
            return res.status(409).json({
                success: false,
                message: 'Return or refund state was modified concurrently. Please refresh and try again.'
            });
        }

        let restockResult = { restocked: false, items: [] };
        if (restock && ['Received', 'Completed'].includes(status)) {
            restockResult = await restockReturnedOrderItemsOnce({
                OrderModel: Order,
                ProductModel: Product,
                order: updatedOrder,
                itemsToRestock: updatedOrder.returnRequest?.items,
                actorId: req.admin?._id || null,
                actorType: 'Admin',
                actorName,
                reason: sanitizedAdminNotes || `Restocked returned items for order #${updatedOrder.orderNumber}`
            });

            if (restockResult.restocked) {
                const refreshed = await Order.findById(id).populate('user', 'name email mobile');
                if (refreshed) {
                    updatedOrder = refreshed;
                }
            }
        }

        const contact = await resolveOrderCustomerContact(updatedOrder);
        await sendOrderNotification({
            OrderModel: Order,
            order: updatedOrder,
            recipientEmail: contact.email,
            customerName: contact.name,
            eventType: 'RETURN_STATUS_UPDATED',
            eventKey: `RETURN_STATUS_UPDATED:${String(updatedOrder._id)}:${status}`,
            reason: sanitizedAdminNotes
        });

        if (createdRefund) {
            await sendOrderNotification({
                OrderModel: Order,
                order: updatedOrder,
                recipientEmail: contact.email,
                customerName: contact.name,
                eventType: 'REFUND_INITIATED',
                eventKey: `REFUND_INITIATED:${createdRefund.refundId}`,
                refund: createdRefund
            });
        }

        return res.status(200).json({
            success: true,
            message: `Return status updated to ${status}`,
            previousReturnStatus: currentReturnStatus,
            currentReturnStatus: status,
            restockResult,
            order: updatedOrder
        });
    } catch (error) {
        console.error('Update Return Status Error:', error);
        return res.status(500).json({
            success: false,
            message: 'Unable to update return status'
        });
    }
};

// ==========================================
// EXPORT CONTROLLERS
// ==========================================

module.exports = {
    createOrder,
    getMyOrders,
    getOrderById,
    getOrderTracking,
    getMyOrderHistory,
    cancelOrder,
    requestOrderReturn,
    getAllOrders,
    getAdminOrderById,
    getAdminOrderHistory,
    updateOrderStatus,
    adminCancelOrder,
    recoverCancelledOrder,
    recordCodCollection,
    createRefund,
    updateRefundStatus,
    updateOrderTracking,
    handleTrackingWebhook,
    updateReturnStatus
};
