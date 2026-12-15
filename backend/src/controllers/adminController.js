const Admin = require('../models/admin');
const bcrypt = require('bcryptjs');
const { signAuthToken } = require('../config/jwt');
const Product = require('../models/product');
const Category = require('../models/category');
const Order = require('../models/order');
const { roundCurrency } = require('../utils/orderHelpers');

const resolveDateRange = (query = {}) => {
    const { startDate, endDate, range } = query;
    const dateFilter = {};
    const now = new Date();

    if (startDate || endDate) {
        if (startDate) {
            const parsedStart = new Date(startDate);
            if (Number.isNaN(parsedStart.getTime())) {
                return { error: 'Invalid startDate parameter' };
            }
            dateFilter.$gte = parsedStart;
        }
        if (endDate) {
            const parsedEnd = new Date(endDate);
            if (Number.isNaN(parsedEnd.getTime())) {
                return { error: 'Invalid endDate parameter' };
            }
            if (/^\d{4}-\d{2}-\d{2}$/.test(String(endDate).trim())) {
                parsedEnd.setUTCHours(23, 59, 59, 999);
            }
            dateFilter.$lte = parsedEnd;
        }
        return { dateFilter };
    }

    if (range === '7d' || range === '30d' || range === '90d') {
        const days = range === '7d' ? 7 : range === '30d' ? 30 : 90;
        const from = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
        from.setUTCHours(0, 0, 0, 0);
        dateFilter.$gte = from;
        dateFilter.$lte = now;
    }

    return { dateFilter };
};

/**
 * Pure revenue & order statistics calculator (reused in tests and aggregation post-processing).
 */
const computeDashboardOrderAnalytics = (orders = []) => {
    const orderStats = {
        totalOrders: 0,
        pendingOrders: 0,
        confirmedOrders: 0,
        processingOrders: 0,
        shippedOrders: 0,
        deliveredOrders: 0,
        cancelledOrders: 0,
        pendingPayments: 0,
        paidOnlineOrders: 0,
        codCollections: 0,
        pendingRefunds: 0,
        completedRefunds: 0,
        latePaymentReviews: 0
    };

    let orderValue = 0;
    let paidOnlineRevenue = 0;
    let codCollectedRevenue = 0;
    let nonCancelledRefundedAmount = 0;
    let totalRefundedAmount = 0;
    let pendingRefundsAmount = 0;

    const dailyMap = new Map();

    for (const order of orders) {
        if (!order) continue;
        orderStats.totalOrders += 1;

        switch (order.orderStatus) {
            case 'Pending':
                orderStats.pendingOrders += 1;
                break;
            case 'Confirmed':
                orderStats.confirmedOrders += 1;
                break;
            case 'Processing':
            case 'Packed':
                orderStats.processingOrders += 1;
                break;
            case 'Shipped':
            case 'Out for Delivery':
                orderStats.shippedOrders += 1;
                break;
            case 'Delivered':
                orderStats.deliveredOrders += 1;
                break;
            case 'Cancelled':
                orderStats.cancelledOrders += 1;
                break;
        }

        const isCancelled = order.orderStatus === 'Cancelled';
        const isCodCollected =
            order.paymentMethod === 'COD' &&
            (order.codCollection?.collected === true ||
                order.paymentStatus === 'Paid' ||
                order.paymentStatus === 'Refunded');
        const isOnlinePaid =
            order.paymentMethod === 'Online' &&
            (order.paymentStatus === 'Paid' || order.paymentStatus === 'Refunded');

        if (!isCancelled && (order.paymentStatus === 'Pending' || order.paymentStatus === 'Failed')) {
            orderStats.pendingPayments += 1;
        }
        if (!isCancelled && isOnlinePaid) {
            orderStats.paidOnlineOrders += 1;
        }
        if (!isCancelled && isCodCollected) {
            orderStats.codCollections += 1;
        }
        if (order.latePaymentReview?.flagged && !order.latePaymentReview?.resolved) {
            orderStats.latePaymentReviews += 1;
        }

        const refunds = Array.isArray(order.refunds) ? order.refunds : [];
        let orderRefundedNonCancelled = 0;
        for (const r of refunds) {
            const amt = Number(r?.amount) || 0;
            if (r?.status === 'Pending' || r?.status === 'Processing') {
                orderStats.pendingRefunds += 1;
                pendingRefundsAmount += amt;
            } else if (r?.status === 'Refunded') {
                orderStats.completedRefunds += 1;
                totalRefundedAmount += amt;
                if (!isCancelled) {
                    orderRefundedNonCancelled += amt;
                    nonCancelledRefundedAmount += amt;
                }
            }
        }

        const orderTotal = Number(order.totalAmount) || 0;
        let orderPaidContribution = 0;

        if (!isCancelled) {
            orderValue += orderTotal;
            if (isOnlinePaid) {
                paidOnlineRevenue += orderTotal;
                orderPaidContribution = orderTotal;
            } else if (isCodCollected) {
                const codAmt = Number(order.codCollection?.collectedAmount) > 0
                    ? Number(order.codCollection.collectedAmount)
                    : orderTotal;
                codCollectedRevenue += codAmt;
                orderPaidContribution = codAmt;
            }
        }

        const createdDate = order.createdAt ? new Date(order.createdAt) : null;
        if (createdDate && !Number.isNaN(createdDate.getTime())) {
            const dateKey = createdDate.toISOString().slice(0, 10);
            const bucket = dailyMap.get(dateKey) || {
                date: dateKey,
                orderCount: 0,
                orderValue: 0,
                paidRevenue: 0,
                netRevenue: 0
            };
            bucket.orderCount += 1;
            if (!isCancelled) {
                bucket.orderValue = roundCurrency(bucket.orderValue + orderTotal);
                bucket.paidRevenue = roundCurrency(bucket.paidRevenue + orderPaidContribution);
                bucket.netRevenue = roundCurrency(
                    Math.max(0, bucket.paidRevenue - orderRefundedNonCancelled)
                );
            }
            dailyMap.set(dateKey, bucket);
        }
    }

    const paidRevenue = roundCurrency(paidOnlineRevenue + codCollectedRevenue);
    const netRevenue = roundCurrency(Math.max(0, paidRevenue - nonCancelledRefundedAmount));

    const dailyTrend = Array.from(dailyMap.values()).sort((a, b) =>
        a.date.localeCompare(b.date)
    );

    return {
        orderStats,
        revenueStats: {
            orderValue: roundCurrency(orderValue),
            paidOnlineRevenue: roundCurrency(paidOnlineRevenue),
            codCollectedRevenue: roundCurrency(codCollectedRevenue),
            paidRevenue,
            completedRefundsAmount: roundCurrency(totalRefundedAmount),
            nonCancelledRefundedAmount: roundCurrency(nonCancelledRefundedAmount),
            pendingRefundsAmount: roundCurrency(pendingRefundsAmount),
            netRevenue
        },
        charts: {
            dailyTrend,
            statusBreakdown: [
                { status: 'Pending', count: orderStats.pendingOrders },
                { status: 'Confirmed', count: orderStats.confirmedOrders },
                { status: 'Processing', count: orderStats.processingOrders },
                { status: 'Shipped', count: orderStats.shippedOrders },
                { status: 'Delivered', count: orderStats.deliveredOrders },
                { status: 'Cancelled', count: orderStats.cancelledOrders }
            ],
            paymentBreakdown: [
                {
                    method: 'Online (Paid)',
                    count: orderStats.paidOnlineOrders,
                    amount: roundCurrency(paidOnlineRevenue)
                },
                {
                    method: 'COD (Collected)',
                    count: orderStats.codCollections,
                    amount: roundCurrency(codCollectedRevenue)
                },
                {
                    method: 'Pending / Uncollected',
                    count: orderStats.pendingPayments,
                    amount: roundCurrency(Math.max(0, orderValue - paidRevenue))
                }
            ]
        }
    };
};

// ADMIN LOGIN
const adminLogin = async (req, res) => {
    try {
        const { email, password } = req.body;

        if (!email || !password) {
            return res.status(400).json({
                success: false,
                message: 'Email and password are required'
            });
        }

        const admin = await Admin.findOne({
            email: email.toLowerCase().trim(),
            isActive: true
        });

        if (!admin) {
            return res.status(401).json({
                success: false,
                message: 'Invalid email or password'
            });
        }

        const isPasswordValid = await bcrypt.compare(
            password,
            admin.password
        );

        if (!isPasswordValid) {
            return res.status(401).json({
                success: false,
                message: 'Invalid email or password'
            });
        }

        const token = signAuthToken(
            {
                id: admin._id,
                role: admin.role
            },
            {
                expiresIn: process.env.JWT_EXPIRES_IN || '1d'
            }
        );

        return res.status(200).json({
            success: true,
            message: 'Admin login successful',
            token,
            admin: {
                id: admin._id,
                name: admin.name,
                email: admin.email,
                role: admin.role
            }
        });

    } catch (error) {
        return res.status(500).json({
            success: false,
            message: error.message
        });
    }
};

// ADMIN DASHBOARD STATS
const getDashboardStats = async (req, res) => {
    try {
        const { dateFilter, error: dateError } = resolveDateRange(req.query);
        if (dateError) {
            return res.status(400).json({
                success: false,
                message: dateError
            });
        }

        const orderMatchStage = Object.keys(dateFilter).length > 0
            ? [{ $match: { createdAt: dateFilter } }]
            : [];

        const orderAnalyticsPipeline = [
            ...orderMatchStage,
            {
                $project: {
                    orderStatus: 1,
                    paymentMethod: 1,
                    paymentStatus: 1,
                    totalAmount: 1,
                    codCollection: 1,
                    latePaymentReview: 1,
                    refunds: 1,
                    createdAt: 1
                }
            }
        ];

        const [
            totalProducts,
            activeProducts,
            inactiveProducts,
            unconfiguredInventoryProducts,
            outOfStockProducts,
            lowStockProducts,
            totalCategories,
            recentProducts,
            orderAggResult
        ] = await Promise.all([
            Product.countDocuments({}),
            Product.countDocuments({ isActive: true }),
            Product.countDocuments({ isActive: false }),
            Product.countDocuments({
                isActive: true,
                availability: 'In Stock',
                $or: [{ stockQuantity: null }, { stockQuantity: { $exists: false } }]
            }),
            Product.countDocuments({
                isActive: true,
                stockQuantity: 0
            }),
            Product.countDocuments({
                isActive: true,
                stockQuantity: { $gt: 0, $lte: 3 }
            }),
            Category.countDocuments({ isActive: true }),
            Product.find({})
                .sort({ createdAt: -1 })
                .limit(5)
                .select('id title priceINR image category isActive stockQuantity inventoryConfigured createdAt'),
            Order.aggregate(orderAnalyticsPipeline)
        ]);

        // Handle both real order documents from MongoDB and minimal mocked results in unit tests
        const orderDocs = Array.isArray(orderAggResult)
            ? orderAggResult.filter((doc) => doc && typeof doc.orderStatus === 'string')
            : [];
        const analytics = computeDashboardOrderAnalytics(orderDocs);

        return res.status(200).json({
            success: true,
            message: 'Dashboard data fetched successfully',

            stats: {
                totalProducts,
                activeProducts,
                inactiveProducts,
                totalCategories,
                unconfiguredInventoryProducts,
                outOfStockProducts,
                lowStockProducts
            },

            orderStats: analytics.orderStats,
            revenueStats: analytics.revenueStats,
            charts: analytics.charts,
            recentProducts
        });

    } catch (error) {
        return res.status(500).json({
            success: false,
            message: error.message
        });
    }
};

// EXPORT CONTROLLERS
module.exports = {
    adminLogin,
    getDashboardStats,
    computeDashboardOrderAnalytics
};
