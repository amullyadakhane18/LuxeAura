const crypto = require('crypto');
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');

const RATE_LIMIT_MESSAGE = {
    success: false,
    message: 'Too many requests. Please try again later.'
};

const parsePositiveInt = (value, fallback) => {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const normalizeEmail = (email) => {
    return typeof email === 'string' ? email.trim().toLowerCase() : '';
};

const getEmailHmacKey = () => {
    const dedicatedKey = process.env.RATE_LIMIT_HMAC_KEY;
    if (typeof dedicatedKey === 'string' && dedicatedKey.trim()) {
        return dedicatedKey;
    }

    const jwtSecret = process.env.JWT_SECRET;
    if (typeof jwtSecret === 'string' && jwtSecret.trim()) {
        return crypto
            .createHmac('sha256', jwtSecret)
            .update('luxeaura:rate-limit:email-hmac:v1')
            .digest();
    }

    throw new Error('RATE_LIMIT_HMAC_KEY or JWT_SECRET must be configured for email rate limiting');
};

const hashEmailForRateLimit = (email) => {
    const normalized = normalizeEmail(email);
    if (!normalized) {
        return '';
    }

    return crypto
        .createHmac('sha256', getEmailHmacKey())
        .update(normalized)
        .digest('hex');
};

const getIpKey = (req) => {
    const rawIp = req.ip || req.socket?.remoteAddress || '0.0.0.0';
    return ipKeyGenerator(rawIp);
};

const createLimiter = ({
    windowEnv,
    maxEnv,
    defaultWindowMs,
    defaultMax,
    keyGenerator,
    skip
}) => {
    const options = {
        windowMs: parsePositiveInt(process.env[windowEnv], defaultWindowMs),
        max: parsePositiveInt(process.env[maxEnv], defaultMax),
        standardHeaders: true,
        legacyHeaders: false,
        statusCode: 429,
        message: RATE_LIMIT_MESSAGE
    };

    if (keyGenerator) {
        options.keyGenerator = keyGenerator;
    }

    if (skip) {
        options.skip = skip;
    }

    return rateLimit(options);
};

const createAuthLimiter = ({ windowEnv, maxEnv, defaultWindowMs, defaultMax }) => {
    return createLimiter({
        windowEnv,
        maxEnv,
        defaultWindowMs,
        defaultMax,
        keyGenerator: (req) => getIpKey(req)
    });
};

const createEmailScopedLimiter = ({ windowEnv, maxEnv, defaultWindowMs, defaultMax }) => {
    return createLimiter({
        windowEnv,
        maxEnv,
        defaultWindowMs,
        defaultMax,
        skip: (req) => !normalizeEmail(req.body?.email),
        keyGenerator: (req) => {
            const ipKey = getIpKey(req);
            const emailHash = hashEmailForRateLimit(req.body?.email);
            return `ip:${ipKey}:email:${emailHash}`;
        }
    });
};

// Customer authentication rate limiters
const customerLoginLimiter = createAuthLimiter({
    windowEnv: 'AUTH_LOGIN_WINDOW_MS',
    maxEnv: 'AUTH_LOGIN_MAX',
    defaultWindowMs: 15 * 60 * 1000, // 15 minutes
    defaultMax: 10
});

const customerLoginEmailLimiter = createEmailScopedLimiter({
    windowEnv: 'AUTH_LOGIN_EMAIL_WINDOW_MS',
    maxEnv: 'AUTH_LOGIN_EMAIL_MAX',
    defaultWindowMs: 15 * 60 * 1000, // 15 minutes
    defaultMax: 10
});

const customerRegisterLimiter = createAuthLimiter({
    windowEnv: 'AUTH_REGISTER_WINDOW_MS',
    maxEnv: 'AUTH_REGISTER_MAX',
    defaultWindowMs: 60 * 60 * 1000, // 1 hour
    defaultMax: 5
});

// Stricter rate limiters for OTP verification and password reset
const verifyOtpLimiter = createAuthLimiter({
    windowEnv: 'AUTH_OTP_VERIFY_WINDOW_MS',
    maxEnv: 'AUTH_OTP_VERIFY_MAX',
    defaultWindowMs: 15 * 60 * 1000, // 15 minutes
    defaultMax: 5
});

const forgotPasswordLimiter = createAuthLimiter({
    windowEnv: 'AUTH_FORGOT_PASSWORD_WINDOW_MS',
    maxEnv: 'AUTH_FORGOT_PASSWORD_MAX',
    defaultWindowMs: 15 * 60 * 1000, // 15 minutes
    defaultMax: 5
});

const forgotPasswordEmailLimiter = createEmailScopedLimiter({
    windowEnv: 'AUTH_FORGOT_PASSWORD_EMAIL_WINDOW_MS',
    maxEnv: 'AUTH_FORGOT_PASSWORD_EMAIL_MAX',
    defaultWindowMs: 15 * 60 * 1000, // 15 minutes
    defaultMax: 5
});

const verifyResetOtpLimiter = createAuthLimiter({
    windowEnv: 'AUTH_RESET_OTP_VERIFY_WINDOW_MS',
    maxEnv: 'AUTH_RESET_OTP_VERIFY_MAX',
    defaultWindowMs: 15 * 60 * 1000, // 15 minutes
    defaultMax: 5
});

const resetPasswordLimiter = createAuthLimiter({
    windowEnv: 'AUTH_RESET_PASSWORD_WINDOW_MS',
    maxEnv: 'AUTH_RESET_PASSWORD_MAX',
    defaultWindowMs: 15 * 60 * 1000, // 15 minutes
    defaultMax: 5
});

// Admin login rate limiter
const adminLoginLimiter = createAuthLimiter({
    windowEnv: 'ADMIN_LOGIN_WINDOW_MS',
    maxEnv: 'ADMIN_LOGIN_MAX',
    defaultWindowMs: 15 * 60 * 1000, // 15 minutes
    defaultMax: 5
});

// Authenticated customer & admin operational limiters
const orderCreateLimiter = createLimiter({
    windowEnv: 'ORDER_CREATE_WINDOW_MS',
    maxEnv: 'ORDER_CREATE_MAX',
    defaultWindowMs: 15 * 60 * 1000, // 15 minutes
    defaultMax: 10,
    keyGenerator: (req) => (
        req.user && req.user._id
            ? `user:${String(req.user._id)}`
            : `ip:${getIpKey(req)}`
    )
});

const razorpayCreateOrderLimiter = createLimiter({
    windowEnv: 'RAZORPAY_CREATE_ORDER_WINDOW_MS',
    maxEnv: 'RAZORPAY_CREATE_ORDER_MAX',
    defaultWindowMs: 15 * 60 * 1000, // 15 minutes
    defaultMax: 15,
    keyGenerator: (req) => (
        req.user && req.user._id
            ? `user:${String(req.user._id)}`
            : `ip:${getIpKey(req)}`
    )
});

const razorpayVerifyLimiter = createLimiter({
    windowEnv: 'RAZORPAY_VERIFY_WINDOW_MS',
    maxEnv: 'RAZORPAY_VERIFY_MAX',
    defaultWindowMs: 15 * 60 * 1000, // 15 minutes
    defaultMax: 30,
    keyGenerator: (req) => (
        req.user && req.user._id
            ? `user:${String(req.user._id)}`
            : `ip:${getIpKey(req)}`
    )
});

const imageUploadLimiter = createLimiter({
    windowEnv: 'UPLOAD_IMAGE_WINDOW_MS',
    maxEnv: 'UPLOAD_IMAGE_MAX',
    defaultWindowMs: 15 * 60 * 1000, // 15 minutes
    defaultMax: 30,
    keyGenerator: (req) => (
        req.admin && req.admin._id
            ? `admin:${String(req.admin._id)}`
            : `ip:${getIpKey(req)}`
    )
});

// Public catalog rate limiter
const publicCatalogLimiter = createLimiter({
    windowEnv: 'PUBLIC_CATALOG_WINDOW_MS',
    maxEnv: 'PUBLIC_CATALOG_MAX',
    defaultWindowMs: 60 * 1000, // 1 minute
    defaultMax: 120,
    keyGenerator: (req) => getIpKey(req)
});

module.exports = {
    customerLoginLimiter,
    customerLoginEmailLimiter,
    customerRegisterLimiter,
    verifyOtpLimiter,
    forgotPasswordLimiter,
    forgotPasswordEmailLimiter,
    verifyResetOtpLimiter,
    resetPasswordLimiter,
    adminLoginLimiter,
    orderCreateLimiter,
    razorpayCreateOrderLimiter,
    razorpayVerifyLimiter,
    imageUploadLimiter,
    publicCatalogLimiter,
    normalizeEmail,
    hashEmailForRateLimit
};
