
const express = require('express');
const router = express.Router();

const {
    adminLogin,
    getDashboardStats
} = require('../controllers/adminController');
const { getProducts, getProductById } = require('../controllers/productController');
const { getCategories, getCategoryById } = require('../controllers/categoryController');

const { protectAdmin } = require('../middleware/authMiddleware');
const { adminLoginLimiter } = require('../middleware/rateLimitMiddleware');

// ADMIN LOGIN
router.post('/login', adminLoginLimiter, adminLogin);

// ADMIN DASHBOARD
router.get('/dashboard', protectAdmin, getDashboardStats);

// PROTECTED ADMIN CATALOG LISTING & DETAIL ENDPOINTS
router.get('/products', protectAdmin, getProducts);
router.get('/products/:id', protectAdmin, getProductById);
router.get('/categories', protectAdmin, getCategories);
router.get('/categories/:id', protectAdmin, getCategoryById);

module.exports = router;
