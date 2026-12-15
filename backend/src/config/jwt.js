const jwt = require('jsonwebtoken');

const MIN_JWT_SECRET_BYTES = 32;

/**
 * Resolve and validate JWT_SECRET from environment variables.
 * Never falls back to a default or hardcoded secret.
 */
const getJwtSecret = () => {
    const secret = process.env.JWT_SECRET;

    if (typeof secret !== 'string' || !secret.trim()) {
        throw new Error('JWT_SECRET is not configured');
    }

    if (Buffer.byteLength(secret, 'utf8') < MIN_JWT_SECRET_BYTES) {
        throw new Error(`JWT_SECRET must be at least ${MIN_JWT_SECRET_BYTES} bytes`);
    }

    return secret;
};

/**
 * Sign a JWT using the shared configured JWT_SECRET.
 */
const signAuthToken = (payload, options = {}) => {
    return jwt.sign(payload, getJwtSecret(), options);
};

/**
 * Verify a JWT using the shared configured JWT_SECRET.
 */
const verifyAuthToken = (token) => {
    return jwt.verify(token, getJwtSecret());
};

module.exports = {
    MIN_JWT_SECRET_BYTES,
    getJwtSecret,
    signAuthToken,
    verifyAuthToken
};
