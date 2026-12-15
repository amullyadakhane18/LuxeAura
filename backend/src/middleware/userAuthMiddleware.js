
const { verifyAuthToken } = require('../config/jwt');
const User = require('../models/user');
const Admin = require('../models/admin');

const protectUser = async (req, res, next) => {
    try {
        // Authorization header se token lena
        const authHeader = req.headers.authorization;

        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            return res.status(401).json({
                success: false,
                message: 'Access denied. Please login first.'
            });
        }

        const token = authHeader.split(' ')[1];

        // JWT token verify karna
        const decoded = verifyAuthToken(token);

        // Database mein customer verify karna
        const user = await User.findById(decoded.id).select(
            '-password -otpHash -otpExpiresAt -otpAttempts -resetOtpHash -resetOtpExpiresAt -resetOtpAttempts -resetTokenHash -resetTokenExpiresAt -__v'
        );

        if (!user || !user.isActive || decoded.role !== 'user') {
            return res.status(403).json({
                success: false,
                message: 'Access denied. Customer permission required.'
            });
        }

        // Verified customer ko request ke saath attach karna
        req.user = user;

        next();

    } catch (error) {
        return res.status(401).json({
            success: false,
            message: 'Invalid or expired token. Please login again.'
        });
    }
};

const protectUserOrAdmin = async (req, res, next) => {
    try {
        const authHeader = req.headers.authorization;

        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            return res.status(401).json({
                success: false,
                message: 'Access denied. Please login first.'
            });
        }

        const token = authHeader.split(' ')[1];
        const decoded = verifyAuthToken(token);

        if (decoded.role === 'admin') {
            const admin = await Admin.findById(decoded.id).select('-password');
            if (!admin || !admin.isActive || admin.role !== 'admin') {
                return res.status(403).json({
                    success: false,
                    message: 'Access denied. Admin permission required.'
                });
            }
            req.admin = admin;
            return next();
        }

        if (decoded.role === 'user') {
            const user = await User.findById(decoded.id).select(
                '-password -otpHash -otpExpiresAt -otpAttempts -resetOtpHash -resetOtpExpiresAt -resetOtpAttempts -resetTokenHash -resetTokenExpiresAt -__v'
            );
            if (!user || !user.isActive) {
                return res.status(403).json({
                    success: false,
                    message: 'Access denied. Customer permission required.'
                });
            }
            req.user = user;
            return next();
        }

        return res.status(403).json({
            success: false,
            message: 'Access denied.'
        });
    } catch (error) {
        return res.status(401).json({
            success: false,
            message: 'Invalid or expired token. Please login again.'
        });
    }
};

module.exports = { protectUser, protectUserOrAdmin };
