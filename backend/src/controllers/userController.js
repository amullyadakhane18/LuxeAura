
const User = require('../models/user');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { signAuthToken } = require('../config/jwt');

const {
    sendOtpEmail,
    sendPasswordResetOtpEmail
} = require('../utils/emailService');

// Generate secure 6-digit OTP
const generateOTP = () => {
    return crypto.randomInt(100000, 1000000).toString();
};

// Hash OTP or reset token
const hashValue = (value) => {
    return crypto.createHash('sha256')
        .update(value)
        .digest('hex');
};

const parsePositiveInt = (value, fallback) => {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const getMaxOtpAttempts = () => parsePositiveInt(process.env.OTP_MAX_ATTEMPTS, 5);
const getOtpExpiryMs = () => parsePositiveInt(process.env.OTP_EXPIRY_MINUTES, 5) * 60 * 1000;
const RESET_TOKEN_EXPIRY_MS = 10 * 60 * 1000;


// ========================================
// 1. CUSTOMER REGISTRATION
// ========================================

const registerUser = async (req, res) => {
    try {
        const { name, email, mobile, password } = req.body;

        if (!name || !email || !mobile || !password) {
            return res.status(400).json({
                success: false,
                message: 'All fields are required'
            });
        }

        if (typeof password !== 'string' || password.length < 8) {
            return res.status(400).json({
                success: false,
                message: 'Password must be at least 8 characters'
            });
        }

        if (typeof email !== 'string' || typeof mobile !== 'string' ||
            !/^[6-9]\d{9}$/.test(mobile.trim())) {
            return res.status(400).json({
                success: false,
                message: 'Enter a valid email and 10-digit Indian mobile number'
            });
        }

        const normalizedEmail = email.toLowerCase().trim();
        const normalizedMobile = mobile.trim();

        const existingUser = await User.findOne({
            $or: [
                { email: normalizedEmail },
                { mobile: normalizedMobile }
            ]
        });

        if (existingUser) {
            return res.status(409).json({
                success: false,
                message: 'Email or mobile number already registered'
            });
        }

        const hashedPassword = await bcrypt.hash(password, 12);
        const otp = generateOTP();

        const otpHash = hashValue(otp);

        const otpExpiresAt = new Date(Date.now() + getOtpExpiryMs());

        const user = await User.create({
            name: name.trim(),
            email: normalizedEmail,
            mobile: normalizedMobile,
            password: hashedPassword,
            isEmailVerified: false,
            otpHash,
            otpExpiresAt,
            otpAttempts: 0
        });

        try {
            await sendOtpEmail(normalizedEmail, otp);
        } catch (emailError) {
            await User.findByIdAndDelete(user._id);
            throw emailError;
        }

        return res.status(201).json({
            success: true,
            message: 'Registration successful. Please check your email for OTP verification.',
            user: {
                id: user._id,
                name: user.name,
                email: user.email,
                isEmailVerified: user.isEmailVerified
            }
        });

    } catch (error) {
        console.error('Customer Registration Error:', error);

        if (error.code === 11000) {
            return res.status(409).json({
                success: false,
                message: 'Email or mobile number already registered'
            });
        }

        return res.status(500).json({
            success: false,
            message: 'Unable to register customer or send OTP email'
        });
    }
};


// ========================================
// 2. VERIFY CUSTOMER EMAIL OTP
// ========================================

const verifyEmailOTP = async (req, res) => {
    try {
        const { email, otp } = req.body;

        if (typeof email !== 'string' || typeof otp !== 'string' ||
            !email.trim() || !/^\d{6}$/.test(otp)) {
            return res.status(400).json({
                success: false,
                message: 'Valid email and 6-digit OTP are required'
            });
        }

        const normalizedEmail = email.toLowerCase().trim();
        const submittedHash = hashValue(otp);
        const now = new Date();
        const maxOtpAttempts = getMaxOtpAttempts();

        // Atomically verify OTP and mark email verified to prevent concurrent reuse
        const verifiedUser = await User.findOneAndUpdate(
            {
                email: normalizedEmail,
                isEmailVerified: false,
                otpHash: submittedHash,
                otpExpiresAt: { $gt: now },
                otpAttempts: { $lt: maxOtpAttempts }
            },
            {
                $set: {
                    isEmailVerified: true,
                    otpHash: null,
                    otpExpiresAt: null,
                    otpAttempts: 0
                }
            },
            { returnDocument: 'after' }
        );

        if (verifiedUser) {
            return res.status(200).json({
                success: true,
                message: 'Email verified successfully!',
                user: {
                    id: verifiedUser._id,
                    name: verifiedUser.name,
                    email: verifiedUser.email,
                    isEmailVerified: verifiedUser.isEmailVerified
                }
            });
        }

        // Atomically increment failed attempts if an active, unexpired OTP exists
        const failedAttemptUser = await User.findOneAndUpdate(
            {
                email: normalizedEmail,
                isEmailVerified: false,
                otpHash: { $ne: null },
                otpExpiresAt: { $gt: now },
                otpAttempts: { $lt: maxOtpAttempts }
            },
            {
                $inc: { otpAttempts: 1 }
            },
            { returnDocument: 'after' }
        );

        if (failedAttemptUser) {
            if (failedAttemptUser.otpAttempts >= maxOtpAttempts) {
                await User.updateOne(
                    { _id: failedAttemptUser._id, otpAttempts: { $gte: maxOtpAttempts } },
                    { $set: { otpHash: null, otpExpiresAt: null } }
                );
                return res.status(400).json({
                    success: false,
                    message: 'Maximum OTP attempts exceeded. Please request a new OTP.'
                });
            }

            return res.status(400).json({
                success: false,
                message: 'Incorrect OTP'
            });
        }

        const user = await User.findOne({ email: normalizedEmail });

        if (!user) {
            return res.status(404).json({
                success: false,
                message: 'Customer not found'
            });
        }

        if (user.isEmailVerified) {
            return res.status(400).json({
                success: false,
                message: 'Email is already verified'
            });
        }

        if (user.otpAttempts >= maxOtpAttempts) {
            return res.status(400).json({
                success: false,
                message: 'Maximum OTP attempts exceeded. Please request a new OTP.'
            });
        }

        if (!user.otpHash || !user.otpExpiresAt) {
            return res.status(400).json({
                success: false,
                message: 'OTP not found. Please request a new OTP.'
            });
        }

        return res.status(400).json({
            success: false,
            message: 'OTP expired. Please request a new OTP.'
        });

    } catch (error) {
        console.error('Customer Email Verification Error:', error);

        return res.status(500).json({
            success: false,
            message: 'Unable to verify OTP'
        });
    }
};


// ========================================
// 3. CUSTOMER LOGIN
// ========================================

const customerLogin = async (req, res) => {
    try {
        const { email, password } = req.body;

        if (typeof email !== 'string' ||
            typeof password !== 'string' ||
            !email.trim() || !password) {
            return res.status(400).json({
                success: false,
                message: 'Email and password are required'
            });
        }

        const user = await User.findOne({
            email: email.toLowerCase().trim()
        });

        if (!user) {
            return res.status(401).json({
                success: false,
                message: 'Invalid email or password'
            });
        }

        if (!user.isActive) {
            return res.status(403).json({
                success: false,
                message: 'Your account is inactive'
            });
        }

        if (!user.isEmailVerified) {
            return res.status(403).json({
                success: false,
                message: 'Please verify your email before login'
            });
        }

        const isPasswordMatch = await bcrypt.compare(
            password,
            user.password
        );

        if (!isPasswordMatch) {
            return res.status(401).json({
                success: false,
                message: 'Invalid email or password'
            });
        }

        const token = signAuthToken(
            {
                id: user._id.toString(),
                role: 'user'
            },
            {
                expiresIn: '7d'
            }
        );

        return res.status(200).json({
            success: true,
            message: 'Login successful',
            token,
            user: {
                id: user._id,
                name: user.name,
                email: user.email,
                mobile: user.mobile
            }
        });

    } catch (error) {
        console.error('Customer Login Error:', error);

        return res.status(500).json({
            success: false,
            message: 'Unable to login'
        });
    }
};


// ========================================
// 4. FORGOT PASSWORD - SEND OTP
// ========================================

const forgotPassword = async (req, res) => {
    try {
        const { email } = req.body;

        if (typeof email !== 'string' || !email.trim()) {
            return res.status(400).json({
                success: false,
                message: 'Email is required'
            });
        }

        const normalizedEmail = email.toLowerCase().trim();

        const user = await User.findOne({
            email: normalizedEmail
        });

        // Same response whether account exists or not
        const successMessage =
            'If an eligible account exists, a password reset OTP will be sent to your email.';

        if (!user || !user.isEmailVerified || !user.isActive) {
            return res.status(200).json({
                success: true,
                message: successMessage
            });
        }

        const otp = generateOTP();

        user.resetOtpHash = hashValue(otp);
        user.resetOtpExpiresAt = new Date(
            Date.now() + getOtpExpiryMs()
        );
        user.resetOtpAttempts = 0;
        user.resetTokenHash = null;
        user.resetTokenExpiresAt = null;

        await user.save();

        try {
            await sendPasswordResetOtpEmail(user.email, otp);
        } catch (emailError) {
            user.resetOtpHash = null;
            user.resetOtpExpiresAt = null;
            user.resetOtpAttempts = 0;
            await user.save();

            throw emailError;
        }

        return res.status(200).json({
            success: true,
            message: successMessage
        });

    } catch (error) {
        console.error('Forgot Password Error:', error);

        return res.status(500).json({
            success: false,
            message: 'Unable to process password reset request'
        });
    }
};


// ========================================
// 5. VERIFY PASSWORD RESET OTP
// ========================================

const verifyResetOtp = async (req, res) => {
    try {
        const { email, otp } = req.body;

        if (typeof email !== 'string' ||
            typeof otp !== 'string' ||
            !email.trim() ||
            !/^\d{6}$/.test(otp)) {
            return res.status(400).json({
                success: false,
                message: 'Valid email and 6-digit OTP are required'
            });
        }

        const normalizedEmail = email.toLowerCase().trim();
        const submittedHash = hashValue(otp);
        const now = new Date();
        const maxOtpAttempts = getMaxOtpAttempts();

        const resetToken = crypto.randomBytes(32).toString('hex');
        const resetTokenHash = hashValue(resetToken);
        const resetTokenExpiresAt = new Date(Date.now() + RESET_TOKEN_EXPIRY_MS);

        // Atomically verify reset OTP, invalidate it, and issue one-time reset token
        const verifiedUser = await User.findOneAndUpdate(
            {
                email: normalizedEmail,
                isActive: true,
                isEmailVerified: true,
                resetOtpHash: submittedHash,
                resetOtpExpiresAt: { $gt: now },
                resetOtpAttempts: { $lt: maxOtpAttempts }
            },
            {
                $set: {
                    resetOtpHash: null,
                    resetOtpExpiresAt: null,
                    resetOtpAttempts: 0,
                    resetTokenHash,
                    resetTokenExpiresAt
                }
            },
            { returnDocument: 'after' }
        );

        if (verifiedUser) {
            return res.status(200).json({
                success: true,
                message: 'OTP verified successfully. You can now reset your password.',
                resetToken
            });
        }

        // Atomically increment failed attempts if an active, unexpired reset OTP exists
        const failedAttemptUser = await User.findOneAndUpdate(
            {
                email: normalizedEmail,
                isActive: true,
                isEmailVerified: true,
                resetOtpHash: { $ne: null },
                resetOtpExpiresAt: { $gt: now },
                resetOtpAttempts: { $lt: maxOtpAttempts }
            },
            {
                $inc: { resetOtpAttempts: 1 }
            },
            { returnDocument: 'after' }
        );

        if (failedAttemptUser) {
            if (failedAttemptUser.resetOtpAttempts >= maxOtpAttempts) {
                await User.updateOne(
                    { _id: failedAttemptUser._id, resetOtpAttempts: { $gte: maxOtpAttempts } },
                    { $set: { resetOtpHash: null, resetOtpExpiresAt: null } }
                );
                return res.status(400).json({
                    success: false,
                    message: 'Maximum OTP attempts exceeded. Please request a new OTP.'
                });
            }

            return res.status(400).json({
                success: false,
                message: 'Incorrect OTP'
            });
        }

        const user = await User.findOne({ email: normalizedEmail });

        if (user && user.isActive && user.isEmailVerified && user.resetOtpAttempts >= maxOtpAttempts) {
            return res.status(400).json({
                success: false,
                message: 'Maximum OTP attempts exceeded. Please request a new OTP.'
            });
        }

        return res.status(400).json({
            success: false,
            message: 'OTP is invalid or expired. Please request a new OTP.'
        });

    } catch (error) {
        console.error('Reset OTP Verification Error:', error);

        return res.status(500).json({
            success: false,
            message: 'Unable to verify password reset OTP'
        });
    }
};


// ========================================
// 6. RESET PASSWORD
// ========================================

const resetPassword = async (req, res) => {
    try {
        const { email, resetToken, newPassword } = req.body;

        if (
            typeof email !== 'string' ||
            typeof resetToken !== 'string' ||
            typeof newPassword !== 'string' ||
            !email.trim() ||
            !resetToken.trim() ||
            !newPassword
        ) {
            return res.status(400).json({
                success: false,
                message: 'Email, reset token and new password are required'
            });
        }

        if (newPassword.length < 8) {
            return res.status(400).json({
                success: false,
                message: 'New password must be at least 8 characters'
            });
        }

        const normalizedEmail = email.toLowerCase().trim();
        const submittedTokenHash = hashValue(resetToken);
        const hashedPassword = await bcrypt.hash(newPassword, 12);
        const now = new Date();

        // Atomically verify reset token, update password, and consume reset token
        const updatedUser = await User.findOneAndUpdate(
            {
                email: normalizedEmail,
                isActive: true,
                isEmailVerified: true,
                resetTokenHash: submittedTokenHash,
                resetTokenExpiresAt: { $gt: now }
            },
            {
                $set: {
                    password: hashedPassword,
                    resetTokenHash: null,
                    resetTokenExpiresAt: null,
                    resetOtpHash: null,
                    resetOtpExpiresAt: null,
                    resetOtpAttempts: 0
                }
            },
            { returnDocument: 'after' }
        );

        if (!updatedUser) {
            return res.status(400).json({
                success: false,
                message: 'Reset token is invalid or expired. Please start again.'
            });
        }

        return res.status(200).json({
            success: true,
            message: 'Password reset successfully. Please login with your new password.'
        });

    } catch (error) {
        console.error('Reset Password Error:', error);

        return res.status(500).json({
            success: false,
            message: 'Unable to reset password'
        });
    }
};


// ========================================
// 7. UPDATE CUSTOMER PROFILE
// ========================================

const updateProfile = async (req, res) => {
        try {
            const body = req.body;
            if (!body || typeof body !== 'object' || Array.isArray(body)) {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid profile update payload'
                });
            }

            const hasName =
                Object.prototype.hasOwnProperty.call(body, 'name') &&
                body.name !== undefined;
            const hasMobile =
                Object.prototype.hasOwnProperty.call(body, 'mobile') &&
                body.mobile !== undefined;

            if (!hasName && !hasMobile) {
                return res.status(400).json({
                    success: false,
                    message: 'Provide at least one profile field to update (name or mobile)'
                });
            }

            const updates = {};

            if (hasName) {
                const { name } = body;
                if (
                    typeof name !== 'string' ||
                    name.trim().length < 2 ||
                    name.trim().length > 80
                ) {
                    return res.status(400).json({
                        success: false,
                        message: 'Name must be between 2 and 80 characters'
                    });
                }
                updates.name = name.trim();
            }

            if (hasMobile) {
                const { mobile } = body;
                if (
                    typeof mobile !== 'string' ||
                    !/^[6-9]\d{9}$/.test(mobile.trim())
                ) {
                    return res.status(400).json({
                        success: false,
                        message: 'Enter a valid 10-digit Indian mobile number'
                    });
                }

                const normalizedMobile = mobile.trim();

                // Check whether mobile number belongs to another customer
                const existingUser = await User.findOne({
                    mobile: normalizedMobile,
                    _id: { $ne: req.user._id }
                });

                if (existingUser) {
                    return res.status(409).json({
                        success: false,
                        message: 'This mobile number is already registered'
                    });
                }

                updates.mobile = normalizedMobile;
            }

            // Update only allowed profile fields
            const updatedUser = await User.findByIdAndUpdate(
                req.user._id,
                { $set: updates },
                {
                    returnDocument: 'after',
                    runValidators: true
                }
            ).select('_id name email mobile isEmailVerified createdAt');

            if (!updatedUser) {
                return res.status(404).json({
                    success: false,
                    message: 'Customer not found'
                });
            }

            return res.status(200).json({
                success: true,
                message: 'Profile updated successfully',
                user: updatedUser
            });

        } catch (error) {
            console.error('Update Profile Error:', error);

            if (error.code === 11000) {
                return res.status(409).json({
                    success: false,
                    message: 'This mobile number is already registered'
                });
            }

            return res.status(500).json({
                success: false,
                message: 'Unable to update customer profile'
            });
        }
    };



    // ========================================
    // EXPORT CONTROLLERS
    // ========================================

    module.exports = {
        registerUser,
        verifyEmailOTP,
        customerLogin,
        forgotPassword,
        verifyResetOtp,
        resetPassword,
        updateProfile
    };
