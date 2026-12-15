const express = require('express');
const router = express.Router();

const {
    createRazorpayOrder,
    verifyRazorpayPayment,
    reportRazorpayFailure,
    handleRazorpayWebhook
} = require('../controllers/paymentController');
const { protectUser } = require('../middleware/userAuthMiddleware');
const {
    razorpayCreateOrderLimiter,
    razorpayVerifyLimiter
} = require('../middleware/rateLimitMiddleware');

// ===================================
// CUSTOMER RAZORPAY PAYMENT ROUTES
// ===================================

router.post('/razorpay/create-order', protectUser, razorpayCreateOrderLimiter, createRazorpayOrder);
router.post('/razorpay/verify', protectUser, razorpayVerifyLimiter, verifyRazorpayPayment);
router.post('/razorpay/failure', protectUser, razorpayVerifyLimiter, reportRazorpayFailure);

// ===================================
// RAZORPAY WEBHOOK ROUTE (PUBLIC, RAW BODY)
// ===================================
// Authenticated via X-Razorpay-Signature HMAC-SHA256 over raw request body.
router.post('/razorpay/webhook', handleRazorpayWebhook);

module.exports = router;
