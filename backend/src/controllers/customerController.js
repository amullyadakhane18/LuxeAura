


const User = require('../models/user');
const mongoose = require('mongoose');

// GET: All customers with search, filters and pagination
const getCustomers = async (req, res) => {
    try {
        const {
            search = '',
            status = 'all',
            verification = 'all',
            page = 1,
            limit = 10
        } = req.query;

        const currentPage = Math.max(1, parseInt(page, 10) || 1);
        const pageSize = Math.min(
            100,
            Math.max(1, parseInt(limit, 10) || 10)
        );

        const filter = {};

        // Search by name, email or mobile
        if (search.trim()) {
            const searchRegex = new RegExp(
                search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
                'i'
            );

            filter.$or = [
                { name: searchRegex },
                { email: searchRegex },
                { mobile: searchRegex }
            ];
        }

        // Active / Inactive filter
        if (status === 'active') {
            filter.isActive = true;
        } else if (status === 'inactive') {
            filter.isActive = false;
        }

        // Email verification filter
        if (verification === 'verified') {
            filter.isEmailVerified = true;
        } else if (verification === 'unverified') {
            filter.isEmailVerified = false;
        }

        const [customers, totalCustomers] = await Promise.all([
            User.find(filter)
                .select('name email mobile isEmailVerified isMobileVerified isActive createdAt updatedAt')
                .sort({ createdAt: -1 })
                .skip((currentPage - 1) * pageSize)
                .limit(pageSize)
                .lean(),

            User.countDocuments(filter)
        ]);

        return res.status(200).json({
            success: true,
            customers,
            pagination: {
                currentPage,
                limit: pageSize,
                totalCustomers,
                totalPages: Math.ceil(totalCustomers / pageSize)
            }
        });

    } catch (error) {
        console.error('Get Customers Error:', error);

        return res.status(500).json({
            success: false,
            message: 'Unable to fetch customers'
        });
    }
};


// GET: Single customer details
const getCustomerById = async (req, res) => {
    try {
        const { id } = req.params;

        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid customer ID'
            });
        }

        const customer = await User.findById(id)
            .select('name email mobile isEmailVerified isMobileVerified isActive createdAt updatedAt')
            .lean();

        if (!customer) {
            return res.status(404).json({
                success: false,
                message: 'Customer not found'
            });
        }

        return res.status(200).json({
            success: true,
            customer
        });

    } catch (error) {
        console.error('Get Customer Details Error:', error);

        return res.status(500).json({
            success: false,
            message: 'Unable to fetch customer details'
        });
    }
};


// PATCH: Activate or deactivate customer account
const updateCustomerStatus = async (req, res) => {
    try {
        const { id } = req.params;
        const { isActive } = req.body;

        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid customer ID'
            });
        }

        if (typeof isActive !== 'boolean') {
            return res.status(400).json({
                success: false,
                message: 'isActive must be true or false'
            });
        }

        const customer = await User.findByIdAndUpdate(
            id,
            { $set: { isActive } },
            { new: true, runValidators: true }
        )
            .select('name email mobile isEmailVerified isActive createdAt updatedAt');

        if (!customer) {
            return res.status(404).json({
                success: false,
                message: 'Customer not found'
            });
        }

        return res.status(200).json({
            success: true,
            message: `Customer account ${isActive ? 'activated' : 'deactivated'} successfully`,
            customer
        });

    } catch (error) {
        console.error('Update Customer Status Error:', error);

        return res.status(500).json({
            success: false,
            message: 'Unable to update customer status'
        });
    }
};


// GET: Customer statistics
const getCustomerStats = async (req, res) => {
    try {
        const [
            totalCustomers,
            activeCustomers,
            inactiveCustomers,
            verifiedCustomers,
            unverifiedCustomers
        ] = await Promise.all([
            User.countDocuments(),
            User.countDocuments({ isActive: true }),
            User.countDocuments({ isActive: false }),
            User.countDocuments({ isEmailVerified: true }),
            User.countDocuments({ isEmailVerified: false })
        ]);

        return res.status(200).json({
            success: true,
            stats: {
                totalCustomers,
                activeCustomers,
                inactiveCustomers,
                verifiedCustomers,
                unverifiedCustomers
            }
        });

    } catch (error) {
        console.error('Customer Stats Error:', error);

        return res.status(500).json({
            success: false,
            message: 'Unable to fetch customer statistics'
        });
    }
};


module.exports = {
    getCustomers,
    getCustomerById,
    updateCustomerStatus,
    getCustomerStats
};
