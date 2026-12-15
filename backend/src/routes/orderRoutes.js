const express = require('express');
const router = express.Router();

const {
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
} = require('../controllers/orderController');

// Separate authentication middleware
const { protectUser, protectUserOrAdmin } = require('../middleware/userAuthMiddleware');
const { protectAdmin } = require('../middleware/authMiddleware');
const { orderCreateLimiter } = require('../middleware/rateLimitMiddleware');

// ===================================
// COURIER WEBHOOK ROUTE
// ===================================

router.post('/tracking-webhook', handleTrackingWebhook);

// ===================================
// ADMIN ORDER ROUTES
// ===================================

router.get('/admin/all', protectAdmin, getAllOrders);
router.get('/admin/:id', protectAdmin, getAdminOrderById);
router.get('/admin/:id/history', protectAdmin, getAdminOrderHistory);
router.patch('/admin/:id/status', protectAdmin, updateOrderStatus);
router.post('/admin/:id/cancel', protectAdmin, adminCancelOrder);
router.post('/admin/:id/recover', protectAdmin, recoverCancelledOrder);
router.post('/admin/:id/cod-collection', protectAdmin, recordCodCollection);
router.post('/admin/:id/refunds', protectAdmin, createRefund);
router.patch('/admin/:id/refunds/:refundId', protectAdmin, updateRefundStatus);
router.patch('/admin/:id/tracking', protectAdmin, updateOrderTracking);
router.patch('/:id/tracking', protectAdmin, updateOrderTracking);
router.patch('/admin/:id/return', protectAdmin, updateReturnStatus);

// ===================================
// CUSTOMER ORDER ROUTES
// ===================================

router.post('/', protectUser, orderCreateLimiter, createOrder);
router.get('/my-orders', protectUser, getMyOrders);
router.get('/:id/tracking', protectUserOrAdmin, getOrderTracking);
router.get('/:id/history', protectUser, getMyOrderHistory);
router.get('/:id', protectUserOrAdmin, getOrderById);
router.post('/:id/cancel', protectUserOrAdmin, cancelOrder);
router.patch('/:id/cancel', protectUserOrAdmin, cancelOrder);
router.post('/:id/return', protectUser, requestOrderReturn);

module.exports = router;
