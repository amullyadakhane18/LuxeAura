
const Category = require('../models/category');
const { sanitizeCategoryPayload } = require('../utils/catalogWhitelist');

// GET: Fetch categories (public receives active only; verified admin supports all/inactive)
const getCategories = async (req, res) => {
    try {
        const filter = {};
        if (!req.admin) {
            filter.isActive = true;
        } else if (req.query.status === 'inactive') {
            filter.isActive = false;
        } else if (req.query.status === 'all' || req.query.all === 'true') {
            // all categories for verified admin
        } else {
            filter.isActive = true;
        }

        const categories = await Category.find(filter)
            .sort({ name: 1 });

        res.status(200).json({
            success: true,
            count: categories.length,
            categories
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: error.message
        });
    }
};

// GET: Fetch single category by MongoDB ID
const getCategoryById = async (req, res) => {
    try {
        const query = { _id: req.params.id };
        if (!req.admin) {
            query.isActive = true;
        }

        const category = await Category.findOne(query);

        if (!category) {
            return res.status(404).json({
                success: false,
                message: 'Category not found'
            });
        }

        res.status(200).json({
            success: true,
            category
        });
    } catch (error) {
        res.status(400).json({
            success: false,
            message: error.message
        });
    }
};

// POST: Create category
const createCategory = async (req, res) => {
    try {
        const { data, error } = sanitizeCategoryPayload(req.body, { isUpdate: false });
        if (error) {
            return res.status(400).json({
                success: false,
                message: error
            });
        }

        const existingCategory = await Category.findOne({ slug: data.slug });

        if (existingCategory) {
            return res.status(409).json({
                success: false,
                message: 'Category already exists'
            });
        }

        const category = await Category.create(data);

        res.status(201).json({
            success: true,
            message: 'Category created successfully',
            category
        });
    } catch (error) {
        res.status(400).json({
            success: false,
            message: error.message
        });
    }
};

// PUT: Update category
const updateCategory = async (req, res) => {
    try {
        const { data, error } = sanitizeCategoryPayload(req.body, { isUpdate: true });
        if (error) {
            return res.status(400).json({
                success: false,
                message: error
            });
        }

        const category = await Category.findByIdAndUpdate(
            req.params.id,
            { $set: data },
            {
                new: true,
                runValidators: true
            }
        );

        if (!category) {
            return res.status(404).json({
                success: false,
                message: 'Category not found'
            });
        }

        res.status(200).json({
            success: true,
            message: 'Category updated successfully',
            category
        });
    } catch (error) {
        res.status(400).json({
            success: false,
            message: error.message
        });
    }
};

// DELETE: Soft delete category
const deleteCategory = async (req, res) => {
    try {
        const category = await Category.findByIdAndUpdate(
            req.params.id,
            { isActive: false },
            { new: true }
        );

        if (!category) {
            return res.status(404).json({
                success: false,
                message: 'Category not found'
            });
        }

        res.status(200).json({
            success: true,
            message: 'Category deactivated successfully',
            category
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: error.message
        });
    }
};

module.exports = {
    getCategories,
    getCategoryById,
    createCategory,
    updateCategory,
    deleteCategory
};
