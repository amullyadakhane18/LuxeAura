
const express = require('express');
const router = express.Router();

// Controllers
const {
    registerUser,
    verifyEmailOTP,
    customerLogin,
    forgotPassword,
    verifyResetOtp,
    resetPassword,
    updateProfile
} = require('../controllers/userController');

// Customer Authentication Middleware
const { protectUser } = require('../middleware/userAuthMiddleware');
const {
    customerLoginLimiter,
    customerLoginEmailLimiter,
    customerRegisterLimiter,
    verifyOtpLimiter,
    forgotPasswordLimiter,
    forgotPasswordEmailLimiter,
    verifyResetOtpLimiter,
    resetPasswordLimiter
} = require('../middleware/rateLimitMiddleware');

// Registration
router.post('/register', customerRegisterLimiter, registerUser);

// Email Verification
router.post('/verify-otp', verifyOtpLimiter, verifyEmailOTP);

// Customer Login
router.post('/login', customerLoginLimiter, customerLoginEmailLimiter, customerLogin);

// Forgot Password - Send OTP
router.post('/forgot-password', forgotPasswordLimiter, forgotPasswordEmailLimiter, forgotPassword);

// Verify Password Reset OTP
router.post('/verify-reset-otp', verifyResetOtpLimiter, verifyResetOtp);

// Update Customer Profile
router.patch('/profile', protectUser, updateProfile);

// Reset Password
router.post('/reset-password', resetPasswordLimiter, resetPassword);

// Protected Customer Profile
router.get('/profile', protectUser, (req, res) => {
    res.status(200).json({
        success: true,
        message: 'Customer authenticated successfully!',
        user: req.user
    });
});

module.exports = router;
