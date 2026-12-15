
const express = require('express');
const router = express.Router();

const {
    getCategories,
    getCategoryById,
    createCategory,
    updateCategory,
    deleteCategory
} = require('../controllers/categoryController');

const { protectAdmin, optionalAdmin } = require('../middleware/authMiddleware');
const { publicCatalogLimiter } = require('../middleware/rateLimitMiddleware');

// Admin-only listing & detail APIs (must be before /:id)
router.get('/admin', protectAdmin, getCategories);
router.get('/admin/:id', protectAdmin, getCategoryById);

// Public APIs (verified admins may also query inactive via token)
router.get('/', publicCatalogLimiter, optionalAdmin, getCategories);
router.get('/:id', publicCatalogLimiter, optionalAdmin, getCategoryById);

// Admin-only APIs
router.post('/', protectAdmin, createCategory);
router.put('/:id', protectAdmin, updateCategory);
router.delete('/:id', protectAdmin, deleteCategory);

module.exports = router;
