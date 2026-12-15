
const express = require('express');
const router = express.Router();

const {
    getProducts,
    getProductById,
    getNextProductId,
    createProduct,
    updateProduct,
    updateProductInventory,
    deleteProduct,
    restoreProduct
} = require('../controllers/productController');

const { protectAdmin, optionalAdmin } = require('../middleware/authMiddleware');
const { publicCatalogLimiter } = require('../middleware/rateLimitMiddleware');
const upload = require('../middleware/uploadMiddleware');

const parseMultipartProductBody = (req, res, next) => {
    if (typeof req.is === 'function' && req.is('multipart/form-data')) {
        return upload.any()(req, res, (error) => {
            if (error) {
                return res.status(400).json({
                    success: false,
                    message: error.message || 'Invalid multipart product payload'
                });
            }
            return next();
        });
    }
    return next();
};

// Admin-only listing & detail APIs (must be before /:id)
router.get('/admin', protectAdmin, getProducts);
router.get('/admin/:id', protectAdmin, getProductById);
router.get('/next-id', protectAdmin, getNextProductId);

// Public APIs (verified admins may also query inactive via token)
router.get('/', publicCatalogLimiter, optionalAdmin, getProducts);
router.get('/:id', publicCatalogLimiter, optionalAdmin, getProductById);

// Admin-only APIs
router.post('/', protectAdmin, parseMultipartProductBody, createProduct);
router.put('/:id', protectAdmin, parseMultipartProductBody, updateProduct);
router.patch('/:id/inventory', protectAdmin, updateProductInventory);
router.delete('/:id', protectAdmin, deleteProduct);
router.patch('/:id/restore', protectAdmin, restoreProduct);

module.exports = router;
