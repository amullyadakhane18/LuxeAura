
const mongoose = require('mongoose');
const Product = require('../models/product');
const { sanitizeProductPayload } = require('../utils/catalogWhitelist');
const { buildSafeSearchRegex, parsePagination } = require('../utils/queryHelpers');
const {
    previewNextProductId,
    createProductWithGeneratedId,
    isDuplicateProductIdError
} = require('../utils/productIdGenerator');

const setNoCacheHeaders = (res) => {
    res.set({
        'Cache-Control': 'no-store, no-cache, must-revalidate, private',
        Pragma: 'no-cache',
        Expires: '0'
    });
};

const serializeProductWithStock = (product) => {
    if (!product || typeof product !== 'object') {
        return product;
    }

    const plain =
        typeof product.toJSON === 'function'
            ? product.toJSON()
            : typeof product.toObject === 'function'
                ? product.toObject()
                : { ...product };

    const rawStock =
        typeof plain.stockQuantity === 'number' && Number.isFinite(plain.stockQuantity)
            ? plain.stockQuantity
            : typeof plain.stock === 'number' && Number.isFinite(plain.stock)
                ? plain.stock
                : null;

    plain.stockQuantity = rawStock;
    plain.stock = rawStock;
    plain.inventorySetupRequired = rawStock === null;
    plain.inStock =
        typeof rawStock === 'number' &&
        rawStock > 0 &&
        plain.isActive !== false &&
        (!plain.availability || plain.availability === 'In Stock');

    const rawDoc = product && product._doc ? product._doc : plain;
    const hasExplicitEditorial = typeof rawDoc.isEditorial === 'boolean';
    const resolvedEditorial = hasExplicitEditorial
        ? rawDoc.isEditorial
        : Boolean(plain.isEditorialChoice);

    plain.isEditorial = resolvedEditorial;
    plain.isEditorialChoice =
        typeof plain.isEditorialChoice === 'boolean'
            ? plain.isEditorialChoice
            : resolvedEditorial;
    plain.editorialTag = typeof plain.editorialTag === 'string' ? plain.editorialTag : '';

    return plain;
};

const buildProductLookupQuery = (rawId) => {
    const normalizedId = typeof rawId === 'string' ? rawId.trim() : '';
    if (!normalizedId) {
        return { id: '' };
    }
    if (mongoose.isValidObjectId(normalizedId)) {
        return {
            $or: [
                { id: normalizedId },
                { _id: normalizedId }
            ]
        };
    }
    return { id: normalizedId };
};


// GET all products with filters, sorting and pagination
const getProducts = async (req, res) => {
    try {
        const {
            category,
            material,
            minPrice,
            maxPrice,
            sort,
            search,
            page,
            limit,
            status,
            isEditorial
        } = req.query;

        // Filters: Public requests always receive active products only; verified admins can filter by status
        const isAdmin = Boolean(req.admin);
        const filter = {};
        if (!isAdmin) {
            filter.isActive = true;
        } else if (status === 'inactive') {
            filter.isActive = false;
        } else if (status === 'all') {
            // no isActive restriction for verified admin
        } else {
            filter.isActive = true;
        }
        
        // Search functionality (escaped literal regex)
        const searchRegex = buildSafeSearchRegex(search);
        if (searchRegex) {
            filter.$or = [
                { id: searchRegex },
                { title: searchRegex },
                { category: searchRegex },
                { material: searchRegex },
                { gemstone: searchRegex }
            ];
        }

        if (category) {
            filter.categorySlug = category.toLowerCase();
        }

        if (material) {
            filter.materialCategory = material.toLowerCase();
        }

        if (typeof isEditorial === 'string') {
            const normalizedEditorial = isEditorial.trim().toLowerCase();
            if (normalizedEditorial === 'true') {
                const editorialCondition = {
                    $or: [
                        { isEditorial: true },
                        { isEditorial: { $exists: false }, isEditorialChoice: true }
                    ]
                };
                if (filter.$or) {
                    filter.$and = [{ $or: filter.$or }, editorialCondition];
                    delete filter.$or;
                } else {
                    Object.assign(filter, editorialCondition);
                }
            } else if (normalizedEditorial === 'false') {
                const nonEditorialCondition = {
                    $or: [
                        { isEditorial: false },
                        { isEditorial: { $exists: false }, isEditorialChoice: { $ne: true } }
                    ]
                };
                if (filter.$or) {
                    filter.$and = [{ $or: filter.$or }, nonEditorialCondition];
                    delete filter.$or;
                } else {
                    Object.assign(filter, nonEditorialCondition);
                }
            }
        }

        if (minPrice || maxPrice) {
            filter.priceINR = {};

            if (minPrice) {
                filter.priceINR.$gte = Number(minPrice);
            }

            if (maxPrice) {
                filter.priceINR.$lte = Number(maxPrice);
            }
        }

        // Sorting
        let sortOption = {};

        if (sort === 'price_asc') {
            sortOption.priceINR = 1;
        } else if (sort === 'price_desc') {
            sortOption.priceINR = -1;
        } else if (sort === 'newest') {
            sortOption.createdAt = -1;
        } else if (sort === 'editorial') {
            sortOption.updatedAt = -1;
            sortOption.createdAt = -1;
        }

        // Pagination
        const { currentPage, itemsPerPage, skip } = parsePagination(page, limit);

        // Fetch products
        const products = await Product.find(filter)
            .sort(sortOption)
            .skip(skip)
            .limit(itemsPerPage);

        // Total matching products
        const totalProducts = await Product.countDocuments(filter);

        setNoCacheHeaders(res);
        res.status(200).json({
            success: true,
            count: products.length,
            totalProducts,
            currentPage,
            totalPages: Math.ceil(totalProducts / itemsPerPage),
            products: products.map(serializeProductWithStock)
        });

    } catch (error) {
        res.status(500).json({
            success: false,
            message: error.message
        });
    }
};


// GET single product by custom product ID
const getProductById = async (req, res) => {
    try {
        const query = { id: req.params.id };
        if (!req.admin) {
            query.isActive = true;
        }

        const product = await Product.findOne(query);

        if (!product) {
            return res.status(404).json({
                success: false,
                message: 'Product not found'
            });
        }

        setNoCacheHeaders(res);
        res.status(200).json({
            success: true,
            product: serializeProductWithStock(product)
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: error.message
        });
    }
};

// GET next auto-generated sequential product ID preview by category
const getNextProductId = async (req, res) => {
    try {
        const category = typeof req.query?.category === 'string' ? req.query.category : '';
        const preview = await previewNextProductId(category);

        res.status(200).json({
            success: true,
            category: preview.category,
            prefix: preview.prefix,
            nextId: preview.nextId
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: error.message || 'Unable to compute next product ID'
        });
    }
};

// CREATE a new product
const createProduct = async (req, res) => {
    try {
        const isMultipart = Boolean(typeof req.is === 'function' && req.is('multipart/form-data'));
        const { data, error } = sanitizeProductPayload(req.body, { isUpdate: false, isMultipart });
        if (error) {
            return res.status(400).json({
                success: false,
                message: error
            });
        }

        if (typeof data.stockQuantity === 'number') {
            data.inventoryLogs = [
                {
                    action: 'initial_setup',
                    previousQuantity: null,
                    newQuantity: data.stockQuantity,
                    delta: data.stockQuantity,
                    actorId: req.admin?._id || null,
                    actorType: 'Admin',
                    actorName: req.admin?.name || 'Admin',
                    reason: 'Initial inventory configured on product creation',
                    timestamp: new Date()
                }
            ];
        }

        const product = data.id
            ? await Product.create(data)
            : await createProductWithGeneratedId(data);

        res.status(201).json({
            success: true,
            message: 'Product created successfully',
            productId: product.id,
            product: serializeProductWithStock(product)
        });

    } catch (error) {
        if (isDuplicateProductIdError(error)) {
            return res.status(409).json({
                success: false,
                message: 'A product with this SKU / ID already exists'
            });
        }

        const statusCode = error && Number.isInteger(error.statusCode) ? error.statusCode : 400;
        res.status(statusCode).json({
            success: false,
            message: error.message
        });
    }
};

// UPDATE product
const updateProduct = async (req, res) => {
    try {
        const isMultipart = Boolean(typeof req.is === 'function' && req.is('multipart/form-data'));
        const { data, error } = sanitizeProductPayload(req.body, {
            isUpdate: true,
            routeProductId: req.params.id,
            isMultipart
        });
        if (error) {
            return res.status(400).json({
                success: false,
                message: error
            });
        }

        let logEntry = null;
        if (typeof data.stockQuantity === 'number') {
            const existing = await Product.findOne({ id: req.params.id }).select('stockQuantity');
            if (!existing) {
                return res.status(404).json({
                    success: false,
                    message: 'Product not found'
                });
            }
            const prevQty = typeof existing.stockQuantity === 'number' ? existing.stockQuantity : null;
            logEntry = {
                action: prevQty === null ? 'initial_setup' : 'admin_adjustment',
                previousQuantity: prevQty,
                newQuantity: data.stockQuantity,
                delta: prevQty === null ? data.stockQuantity : data.stockQuantity - prevQty,
                actorId: req.admin?._id || null,
                actorType: 'Admin',
                actorName: req.admin?.name || 'Admin',
                reason: prevQty === null ? 'Initial inventory setup via product edit' : 'Stock updated via product edit',
                timestamp: new Date()
            };
        }

        const updateOp = { $set: data };
        if (logEntry) {
            updateOp.$push = { inventoryLogs: logEntry };
        }

        const product = await Product.findOneAndUpdate(
            {
                id: req.params.id
            },
            updateOp,
            {
                new: true,
                runValidators: true
            }
        );

        if (!product) {
            return res.status(404).json({
                success: false,
                message: 'Product not found'
            });
        }

        res.status(200).json({
            success: true,
            message: 'Product updated successfully',
            product: serializeProductWithStock(product)
        });

    } catch (error) {
        res.status(400).json({
            success: false,
            message: error.message
        });
    }
};

// ADMIN: CONFIGURE OR ADJUST PRODUCT INVENTORY
const updateProductInventory = async (req, res) => {
    try {
        const { stockQuantity, reason } = req.body || {};
        const hasBlankStringQty = typeof stockQuantity === 'string' && stockQuantity.trim() === '';
        const parsedQty = Number(stockQuantity);

        if (
            stockQuantity === undefined ||
            stockQuantity === null ||
            typeof stockQuantity === 'boolean' ||
            Array.isArray(stockQuantity) ||
            hasBlankStringQty ||
            !Number.isInteger(parsedQty) ||
            parsedQty < 0
        ) {
            return res.status(400).json({
                success: false,
                message: 'stockQuantity must be a valid non-negative integer'
            });
        }

        if (reason !== undefined && reason !== null && typeof reason !== 'string') {
            return res.status(400).json({
                success: false,
                message: 'reason must be a text string'
            });
        }

        const lookupQuery = buildProductLookupQuery(req.params.id);
        const existing = await Product.findOne(lookupQuery);
        if (!existing) {
            return res.status(404).json({
                success: false,
                message: 'Product not found'
            });
        }

        const prevQty = typeof existing.stockQuantity === 'number' ? existing.stockQuantity : null;
        const delta = prevQty === null ? parsedQty : parsedQty - prevQty;
        const now = new Date();
        const trimmedReason = typeof reason === 'string' && reason.trim()
            ? reason.trim().slice(0, 500)
            : (prevQty === null ? 'Initial inventory setup by admin' : 'Manual inventory adjustment by admin');
        const actorName = String(req.admin?.name || 'Admin').trim().slice(0, 100) || 'Admin';
        const updateFilter = existing._id ? { _id: existing._id } : lookupQuery;

        const product = await Product.findOneAndUpdate(
            updateFilter,
            {
                $set: {
                    stockQuantity: parsedQty,
                    inventoryConfigured: true,
                    inventoryUpdatedAt: now
                },
                $push: {
                    inventoryLogs: {
                        action: prevQty === null ? 'initial_setup' : 'admin_adjustment',
                        previousQuantity: prevQty,
                        newQuantity: parsedQty,
                        delta,
                        actorId: req.admin?._id || null,
                        actorType: 'Admin',
                        actorName,
                        reason: trimmedReason,
                        timestamp: now
                    }
                }
            },
            { new: true, runValidators: true }
        );

        if (!product) {
            return res.status(404).json({
                success: false,
                message: 'Product not found'
            });
        }

        return res.status(200).json({
            success: true,
            message: 'Product inventory updated successfully',
            product: serializeProductWithStock(product)
        });
    } catch (error) {
        const statusCode =
            error && (error.name === 'ValidationError' || error.name === 'CastError') ? 400 : 500;
        return res.status(statusCode).json({
            success: false,
            message: error.message || 'Unable to update product inventory'
        });
    }
};

// SOFT DELETE product
const deleteProduct = async (req, res) => {
    try {
        const product = await Product.findOneAndUpdate(
            {
                id: req.params.id,
                isActive: true
            },
            {
                isActive: false
            },
            {
                new: true
            }
        );

        if (!product) {
            return res.status(404).json({
                success: false,
                message: 'Product not found'
            });
        }

        res.status(200).json({
            success: true,
            message: 'Product deleted successfully',
            product
        });

    } catch (error) {
        res.status(500).json({
            success: false,
            message: error.message
        });
    }
};

// RESTORE product
const restoreProduct = async (req, res) => {
    try {
        const product = await Product.findOneAndUpdate(
            {
                id: req.params.id,
                isActive: false
            },
            {
                isActive: true
            },
            {
                new: true
            }
        );

        if (!product) {
            return res.status(404).json({
                success: false,
                message: 'Inactive product not found'
            });
        }

        res.status(200).json({
            success: true,
            message: 'Product restored successfully',
            product
        });

    } catch (error) {
        res.status(500).json({
            success: false,
            message: error.message
        });
    }
};




module.exports = {
    getProducts,
    getProductById,
    getNextProductId,
    createProduct,
    updateProduct,
    updateProductInventory,
    deleteProduct,
    restoreProduct
};
