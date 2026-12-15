
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');

const productRoutes = require('./routes/productRoutes');
const categoryRoutes = require('./routes/categoryRoutes');
const adminRoutes = require('./routes/adminRoutes');
const userRoutes = require('./routes/userRoutes');
const customerRoutes = require('./routes/customerRoutes');
const orderRoutes = require('./routes/orderRoutes');
const paymentRoutes = require('./routes/paymentRoutes');
const uploadRoutes = require('./routes/uploadRoutes');

const app = express();

const resolveTrustProxy = (rawValue = process.env.TRUST_PROXY) => {
    if (rawValue === undefined || rawValue === null) {
        return 0;
    }

    if (typeof rawValue === 'boolean') {
        throw new Error('Invalid TRUST_PROXY value: boolean values are not allowed. Use 0 or a non-negative integer hop count.');
    }

    const trimmed = String(rawValue).trim();
    if (!trimmed) {
        return 0;
    }

    if (trimmed.toLowerCase() === 'true' || trimmed.toLowerCase() === 'false') {
        throw new Error(`Invalid TRUST_PROXY value "${trimmed}": boolean values are not allowed. Use 0 or a non-negative integer hop count.`);
    }

    if (!/^\d+$/.test(trimmed)) {
        throw new Error(`Invalid TRUST_PROXY value "${trimmed}": must be 0 or a positive integer hop count.`);
    }

    const hopCount = Number.parseInt(trimmed, 10);
    if (!Number.isSafeInteger(hopCount) || hopCount < 0) {
        throw new Error(`Invalid TRUST_PROXY value "${trimmed}": must be a valid non-negative integer hop count.`);
    }

    return hopCount;
};

app.set('trust proxy', resolveTrustProxy(process.env.TRUST_PROXY));
app.resolveTrustProxy = resolveTrustProxy;

const getAllowedOrigins = () => {
    const rawOrigins = process.env.ALLOWED_ORIGINS;

    if (typeof rawOrigins === 'string' && rawOrigins.trim()) {
        return rawOrigins
            .split(',')
            .map((origin) => origin.trim().replace(/\/+$/, ''))
            .filter(Boolean);
    }

    return ['http://localhost:4200'];
};

const isLocalDevOrigin = (origin) => {
    try {
        const parsed = new URL(origin);
        if (parsed.origin !== origin) {
            return false;
        }
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            return false;
        }
        const hostname = parsed.hostname.toLowerCase();
        return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
    } catch {
        return false;
    }
};

const isOriginAllowed = (origin) => {
    const normalizedOrigin = origin.trim().replace(/\/+$/, '');
    const allowedOrigins = getAllowedOrigins();

    if (allowedOrigins.includes(normalizedOrigin)) {
        return true;
    }

    const isProduction = String(process.env.NODE_ENV || '').trim().toLowerCase() === 'production';
    const strictOrigins = String(process.env.STRICT_CORS_ORIGINS || '').trim().toLowerCase() === 'true';

    // Allow dynamic loopback dev server ports (e.g. ng serve fallback ports) outside production
    if (!isProduction && !strictOrigins && isLocalDevOrigin(normalizedOrigin)) {
        return true;
    }

    return false;
};

const corsOptions = {
    origin: (origin, callback) => {
        // Allow requests without an Origin header (e.g., server-to-server, Postman, curl)
        if (!origin) {
            return callback(null, true);
        }

        if (isOriginAllowed(origin)) {
            return callback(null, true);
        }

        const corsError = new Error('Not allowed by CORS');
        corsError.statusCode = 403;
        return callback(corsError);
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'x-api-key', 'x-webhook-secret'],
    optionsSuccessStatus: 204
};

// Security & Core Middleware
app.use(helmet());
app.use(cors(corsOptions));
// Preserve exact raw request body bytes for Razorpay webhook signature verification
app.use('/api/payments/razorpay/webhook', express.raw({ type: 'application/json', limit: '1mb' }));
app.use(express.json({
    verify: (req, res, buf) => {
        if (buf && buf.length > 0) {
            req.rawBody = buf;
        }
    }
}));
app.use(express.urlencoded({ extended: true }));

// API Routes
app.use('/api/products', productRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/admin/customers', customerRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/upload', uploadRoutes);

// Authentication APIs
app.use('/api/admin', adminRoutes);
app.use('/api/users', userRoutes);

app.get('/', (req, res) => {
    res.status(200).json({
        success: true,
        message: 'Welcome to LuxeAura Backend API'
    });
});

app.get('/api/health', (req, res) => {
    res.status(200).json({
        success: true,
        message: 'LuxeAura backend is running'
    });
});

app.use((err, req, res, next) => {
    if (err && err.statusCode === 403 && err.message === 'Not allowed by CORS') {
        return res.status(403).json({
            success: false,
            message: 'Origin not allowed by CORS'
        });
    }

    if (err && err.type === 'entity.parse.failed') {
        return res.status(400).json({
            success: false,
            message: 'Malformed JSON request body'
        });
    }

    return next(err);
});

module.exports = app;
