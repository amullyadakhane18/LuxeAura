
const express = require('express');
const router = express.Router();

const { protectAdmin } = require('../middleware/authMiddleware');
const { imageUploadLimiter } = require('../middleware/rateLimitMiddleware');
const upload = require('../middleware/uploadMiddleware');
const { uploadImage } = require('../controllers/uploadController');

// Admin protected image upload route
router.post(
    '/image',
    protectAdmin,
    imageUploadLimiter,
    (req, res, next) => {
        upload.single('image')(req, res, (error) => {
            if (error) {
                return res.status(400).json({
                    success: false,
                    message: error.message
                });
            }

            next();
        });
    },
    uploadImage
);

module.exports = router;
