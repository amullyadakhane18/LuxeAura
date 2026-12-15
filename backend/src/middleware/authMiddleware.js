
const { verifyAuthToken } = require('../config/jwt');
const Admin = require('../models/admin');

const resolveAdminFromHeader = async (req) => {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return { errorStatus: 401, errorMessage: 'Access denied. Please login first.' };
    }

    const token = authHeader.split(' ')[1];

    try {
        const decoded = verifyAuthToken(token);
        if (decoded.role !== 'admin') {
            return { errorStatus: 403, errorMessage: 'Access denied. Admin permission required.' };
        }
        const admin = await Admin.findById(decoded.id).select('-password');

        if (!admin || !admin.isActive || admin.role !== 'admin') {
            return { errorStatus: 403, errorMessage: 'Access denied. Admin permission required.' };
        }

        return { admin };
    } catch (error) {
        return { errorStatus: 401, errorMessage: 'Invalid or expired token. Please login again.' };
    }
};

const protectAdmin = async (req, res, next) => {
    const { admin, errorStatus, errorMessage } = await resolveAdminFromHeader(req);

    if (!admin) {
        return res.status(errorStatus).json({
            success: false,
            message: errorMessage
        });
    }

    // Verified admin ko request ke saath attach karna
    req.admin = admin;
    next();
};

const optionalAdmin = async (req, res, next) => {
    const { admin } = await resolveAdminFromHeader(req);
    if (admin) {
        req.admin = admin;
    }
    next();
};

module.exports = { protectAdmin, optionalAdmin };
