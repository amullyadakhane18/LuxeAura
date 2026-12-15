const crypto = require('crypto');
const Razorpay = require('razorpay');

let customRazorpayClient = null;
let lastMockOrderTimestamp = 0;

const nextMockTimestamp = () => {
    const now = Date.now();
    lastMockOrderTimestamp = now > lastMockOrderTimestamp ? now : lastMockOrderTimestamp + 1;
    return lastMockOrderTimestamp;
};

/**
 * Read the local-only PAYMENT_MOCK_MODE toggle (defaults to false).
 * Strictly blocked whenever NODE_ENV === 'production'.
 */
const isPaymentMockMode = () => {
    const rawMockMode = typeof process.env.PAYMENT_MOCK_MODE === 'string'
        ? process.env.PAYMENT_MOCK_MODE.trim().toLowerCase()
        : '';
    if (rawMockMode !== 'true') {
        return false;
    }

    const nodeEnv = typeof process.env.NODE_ENV === 'string'
        ? process.env.NODE_ENV.trim().toLowerCase()
        : '';
    if (nodeEnv === 'production') {
        const error = new Error('PAYMENT_MOCK_MODE cannot be enabled when NODE_ENV is production');
        error.statusCode = 500;
        error.code = 'PAYMENT_MOCK_MODE_BLOCKED';
        throw error;
    }

    return true;
};

/**
 * Generate a local mock Razorpay order object matching Razorpay's orders.create shape.
 * Throws if mock mode is disabled or blocked in production.
 */
const createMockRazorpayOrder = ({ amountInPaise, receipt = '' }) => {
    if (!isPaymentMockMode()) {
        const error = new Error('Cannot create mock Razorpay order when PAYMENT_MOCK_MODE is disabled');
        error.statusCode = 500;
        error.code = 'PAYMENT_MOCK_MODE_DISABLED';
        throw error;
    }

    return {
        id: `order_mock_${nextMockTimestamp()}`,
        entity: 'order',
        amount: amountInPaise,
        currency: 'INR',
        receipt: String(receipt || '').trim().slice(0, 40),
        status: 'created',
        mockMode: true
    };
};

/**
 * Read and validate Razorpay configuration from environment variables.
 * Never logs or exposes RAZORPAY_KEY_SECRET or RAZORPAY_WEBHOOK_SECRET.
 */
const getRazorpayConfig = ({ requireWebhookSecret = false } = {}) => {
    const keyId = typeof process.env.RAZORPAY_KEY_ID === 'string'
        ? process.env.RAZORPAY_KEY_ID.trim()
        : '';
    const keySecret = typeof process.env.RAZORPAY_KEY_SECRET === 'string'
        ? process.env.RAZORPAY_KEY_SECRET.trim()
        : '';
    const webhookSecret = typeof process.env.RAZORPAY_WEBHOOK_SECRET === 'string'
        ? process.env.RAZORPAY_WEBHOOK_SECRET.trim()
        : '';

    if (!keyId || !keySecret) {
        const error = new Error('Razorpay payment gateway configuration is missing');
        error.statusCode = 500;
        error.code = 'RAZORPAY_CONFIG_MISSING';
        throw error;
    }

    if (requireWebhookSecret && !webhookSecret) {
        const error = new Error('Razorpay webhook configuration is missing');
        error.statusCode = 500;
        error.code = 'RAZORPAY_WEBHOOK_CONFIG_MISSING';
        throw error;
    }

    return {
        keyId,
        keySecret,
        webhookSecret
    };
};

/**
 * Inject a mock Razorpay client in automated tests.
 */
const setRazorpayClientForTest = (client) => {
    customRazorpayClient = client || null;
};

/**
 * Return the configured official Razorpay SDK client (or test mock if injected).
 */
const getRazorpayClient = () => {
    if (customRazorpayClient) {
        return customRazorpayClient;
    }

    const { keyId, keySecret } = getRazorpayConfig();
    return new Razorpay({
        key_id: keyId,
        key_secret: keySecret
    });
};

/**
 * Convert an INR amount into integer paise.
 */
const toPaise = (amountINR) => {
    const num = Number(amountINR);
    if (!Number.isFinite(num) || num <= 0) {
        return 0;
    }
    return Math.round(num * 100);
};

const SENSITIVE_METADATA_KEY_RE = /(secret|password|token|authorization|auth|key_?secret|webhook_?secret)/i;

/**
 * Recursively sanitize gateway error metadata so non-secret fields log cleanly
 * while any accidental credential/secret keys are redacted.
 */
const sanitizeGatewayMetadata = (value, depth = 0) => {
    if (value === null || value === undefined) {
        return undefined;
    }
    if (typeof value === 'string') {
        return sanitizeGatewayText(value, 255);
    }
    if (typeof value === 'number' || typeof value === 'boolean') {
        return value;
    }
    if (depth >= 3) {
        return '[Truncated]';
    }
    if (Array.isArray(value)) {
        return value.slice(0, 20).map((item) => sanitizeGatewayMetadata(item, depth + 1));
    }
    if (typeof value === 'object') {
        const sanitized = {};
        for (const [key, val] of Object.entries(value).slice(0, 25)) {
            if (SENSITIVE_METADATA_KEY_RE.test(key)) {
                sanitized[key] = '[REDACTED]';
            } else {
                const cleanVal = sanitizeGatewayMetadata(val, depth + 1);
                if (cleanVal !== undefined) {
                    sanitized[key] = cleanVal;
                }
            }
        }
        return sanitized;
    }
    return sanitizeGatewayText(String(value), 255);
};

const redactGatewaySecrets = (text) => {
    let redacted = String(text ?? '');
    const secretValues = [
        process.env.RAZORPAY_KEY_SECRET,
        process.env.RAZORPAY_WEBHOOK_SECRET
    ];
    for (const rawSecret of secretValues) {
        const secret = typeof rawSecret === 'string' ? rawSecret.trim() : '';
        if (secret && secret.length >= 4) {
            redacted = redacted.split(secret).join('[REDACTED]');
        }
    }
    return redacted.replace(/\b(Basic|Bearer)\s+[A-Za-z0-9+/=._-]+/gi, '$1 [REDACTED]');
};

/**
 * Extract safe, structured diagnostic details from a Razorpay SDK error
 * (which typically rejects with `{ statusCode, error: { code, description, reason, source, step, metadata } }`
 * and may lack a standard `.message` property).
 */
const formatRazorpayGatewayError = (gatewayErr) => {
    if (!gatewayErr || typeof gatewayErr !== 'object') {
        return {
            message: sanitizeGatewayText(String(gatewayErr || 'Unknown Razorpay gateway error'), 500)
        };
    }

    const apiError =
        gatewayErr.error && typeof gatewayErr.error === 'object'
            ? gatewayErr.error
            : gatewayErr.response?.data?.error && typeof gatewayErr.response.data.error === 'object'
                ? gatewayErr.response.data.error
                : null;

    const statusCode =
        gatewayErr.statusCode ??
        gatewayErr.status ??
        gatewayErr.response?.status ??
        null;

    const name = gatewayErr.name ? sanitizeGatewayText(gatewayErr.name, 100) : '';
    const description = apiError?.description || gatewayErr.description || '';
    const code = apiError?.code || gatewayErr.code || '';
    const reason = apiError?.reason ?? gatewayErr.reason ?? '';
    const source = apiError?.source ?? gatewayErr.source ?? '';
    const step = apiError?.step ?? gatewayErr.step ?? '';
    const field = apiError?.field ?? gatewayErr.field ?? '';
    const rawMetadata = apiError?.metadata ?? gatewayErr.metadata;
    const message =
        gatewayErr.message ||
        description ||
        code ||
        'Razorpay gateway error';

    const details = {
        message: sanitizeGatewayText(message, 500)
    };
    if (name) {
        details.name = name;
    }
    if (statusCode !== null && statusCode !== undefined) {
        details.statusCode = statusCode;
    }
    if (code) {
        details.code = sanitizeGatewayText(code, 100);
    }
    if (description) {
        details.description = sanitizeGatewayText(description, 500);
    }
    if (reason !== undefined && reason !== null && String(reason).trim() !== '') {
        details.reason = sanitizeGatewayText(reason, 200);
    }
    if (source !== undefined && source !== null && String(source).trim() !== '') {
        details.source = sanitizeGatewayText(source, 200);
    }
    if (step !== undefined && step !== null && String(step).trim() !== '') {
        details.step = sanitizeGatewayText(step, 200);
    }
    if (field !== undefined && field !== null && String(field).trim() !== '') {
        details.field = sanitizeGatewayText(field, 100);
    }
    if (rawMetadata !== undefined && rawMetadata !== null) {
        const sanitizedMetadata = sanitizeGatewayMetadata(rawMetadata);
        if (sanitizedMetadata !== undefined) {
            details.metadata = sanitizedMetadata;
        }
    }

    return details;
};

/**
 * Sanitize gateway text fields before storing diagnostics or audit notes.
 */
const sanitizeGatewayText = (value, maxLength = 255) => {
    const cleaned = redactGatewaySecrets(value)
        .replace(/[\r\n\x00-\x1F\x7F]+/g, ' ')
        .trim();
    return maxLength > 0 ? cleaned.slice(0, maxLength) : cleaned;
};

/**
 * Constant-time hex digest comparison after length check.
 */
const timingSafeHexEqual = (expectedHex, receivedHex) => {
    if (typeof expectedHex !== 'string' || typeof receivedHex !== 'string') {
        return false;
    }
    const normalizedReceived = receivedHex.trim().toLowerCase();
    const normalizedExpected = expectedHex.trim().toLowerCase();

    if (!/^[0-9a-f]{64}$/.test(normalizedExpected) || !/^[0-9a-f]{64}$/.test(normalizedReceived)) {
        return false;
    }

    const expectedBuf = Buffer.from(normalizedExpected, 'utf8');
    const receivedBuf = Buffer.from(normalizedReceived, 'utf8');

    if (expectedBuf.length !== receivedBuf.length) {
        return false;
    }

    return crypto.timingSafeEqual(expectedBuf, receivedBuf);
};

/**
 * Generate Razorpay Checkout payment signature:
 * HMAC-SHA256 hex digest of `${razorpayOrderId}|${razorpayPaymentId}` using RAZORPAY_KEY_SECRET.
 */
const generateRazorpayPaymentSignature = ({ razorpayOrderId, razorpayPaymentId, keySecret }) => {
    return crypto
        .createHmac('sha256', String(keySecret))
        .update(`${String(razorpayOrderId)}|${String(razorpayPaymentId)}`)
        .digest('hex');
};

/**
 * Verify Razorpay Checkout payment signature using crypto.timingSafeEqual.
 */
const verifyRazorpayPaymentSignature = ({
    razorpayOrderId,
    razorpayPaymentId,
    razorpaySignature,
    keySecret
}) => {
    if (
        typeof razorpayOrderId !== 'string' ||
        !razorpayOrderId.trim() ||
        typeof razorpayPaymentId !== 'string' ||
        !razorpayPaymentId.trim() ||
        typeof razorpaySignature !== 'string' ||
        !razorpaySignature.trim() ||
        typeof keySecret !== 'string' ||
        !keySecret.trim()
    ) {
        return false;
    }

    const expectedHex = generateRazorpayPaymentSignature({
        razorpayOrderId: razorpayOrderId.trim(),
        razorpayPaymentId: razorpayPaymentId.trim(),
        keySecret
    });

    return timingSafeHexEqual(expectedHex, razorpaySignature);
};

/**
 * Generate Razorpay webhook HMAC-SHA256 signature over raw request body bytes.
 */
const generateRazorpayWebhookSignature = ({ rawBody, webhookSecret }) => {
    const bodyBuf = Buffer.isBuffer(rawBody)
        ? rawBody
        : Buffer.from(String(rawBody ?? ''), 'utf8');

    return crypto
        .createHmac('sha256', String(webhookSecret))
        .update(bodyBuf)
        .digest('hex');
};

/**
 * Verify X-Razorpay-Signature header against raw request body using crypto.timingSafeEqual.
 */
const verifyRazorpayWebhookSignature = ({ rawBody, signature, webhookSecret }) => {
    if (!rawBody || typeof signature !== 'string' || !signature.trim() || typeof webhookSecret !== 'string' || !webhookSecret.trim()) {
        return false;
    }

    const bodyBuf = Buffer.isBuffer(rawBody)
        ? rawBody
        : Buffer.from(String(rawBody), 'utf8');

    if (bodyBuf.length === 0) {
        return false;
    }

    const expectedHex = generateRazorpayWebhookSignature({
        rawBody: bodyBuf,
        webhookSecret
    });

    return timingSafeHexEqual(expectedHex, signature);
};

module.exports = {
    isPaymentMockMode,
    createMockRazorpayOrder,
    getRazorpayConfig,
    getRazorpayClient,
    setRazorpayClientForTest,
    toPaise,
    formatRazorpayGatewayError,
    sanitizeGatewayMetadata,
    sanitizeGatewayText,
    timingSafeHexEqual,
    generateRazorpayPaymentSignature,
    verifyRazorpayPaymentSignature,
    generateRazorpayWebhookSignature,
    verifyRazorpayWebhookSignature
};
