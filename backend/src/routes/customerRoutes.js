
const express = require('express');
const router = express.Router();

const {
    getCustomers,
    getCustomerById,
    updateCustomerStatus,
    getCustomerStats
} = require('../controllers/customerController');

const { protectAdmin } = require('../middleware/authMiddleware');

// All customer management APIs require admin authentication
router.use(protectAdmin);

// GET: Customer statistics
router.get('/stats', getCustomerStats);

// GET: All customers with search, filters and pagination
router.get('/', getCustomers);

// GET: Single customer details
router.get('/:id', getCustomerById);

// PATCH: Activate or deactivate customer
router.patch('/:id/status', updateCustomerStatus);

module.exports = router;
