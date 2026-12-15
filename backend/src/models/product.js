
const mongoose = require('mongoose');

const productSchema = new mongoose.Schema(
    {
        id: {
            type: String,
            required: true,
            trim: true
        },

        title: {
            type: String,
            required: true,
            trim: true
        },

        category: {
            type: String,
            required: true
        },

        categorySlug: {
            type: String,
            enum: [
                'earrings',
                'necklaces',
                'rings',
                'bracelets',
                'bangles',
                'pendants'
            ]
        },

        materialCategory: {
            type: String,
            enum: ['gold', 'silver', 'diamond']
        },

        subCategory: String,

        priceINR: {
            type: Number,
            required: true,
            min: 0
        },

        material: String,
        gemstone: String,
        karat: String,

        image: {
            type: String,
            required: true
        },

        secondaryImage: String,
        gallery: [String],

        description: {
            type: String,
            required: true
        },

        longDescription: String,

        specifications: [
            {
                label: String,
                value: String
            }
        ],

        availableSizes: [String],
        careInstructions: [String],

        isEditorial: {
            type: Boolean,
            default: false
        },

        editorialTag: {
            type: String,
            trim: true,
            default: ''
        },

        isEditorialChoice: {
            type: Boolean,
            default: false
        },

        layoutVariant: {
            type: String,
            enum: [
                'featured-wide',
                'tall-editorial',
                'compact-offset',
                'panoramic'
            ]
        },

        badge: {
            type: String,
            enum: [
                'New Arrival',
                'Bestseller',
                'Pièce Unique',
                'Limited Edition'
            ]
        },

        availability: {
            type: String,
            enum: [
                'In Stock',
                'Available in Salon',
                'Made to Order'
            ],
            default: 'In Stock'
        },

        // Numeric inventory quantity; null means inventory has not been configured by an admin yet.
        stockQuantity: {
            type: Number,
            default: null,
            min: 0
        },

        inventoryConfigured: {
            type: Boolean,
            default: false
        },

        inventoryUpdatedAt: {
            type: Date,
            default: null
        },

        inventoryLogs: {
            type: [
                {
                    action: {
                        type: String,
                        enum: [
                            'initial_setup',
                            'admin_adjustment',
                            'order_deduction',
                            'order_restoration',
                            'return_restock'
                        ],
                        required: true
                    },
                    previousQuantity: {
                        type: Number,
                        default: null
                    },
                    newQuantity: {
                        type: Number,
                        required: true,
                        min: 0
                    },
                    delta: {
                        type: Number,
                        required: true
                    },
                    orderId: {
                        type: mongoose.Schema.Types.ObjectId,
                        ref: 'Order',
                        default: null
                    },
                    orderNumber: {
                        type: String,
                        default: '',
                        trim: true,
                        maxlength: 64
                    },
                    actorId: {
                        type: mongoose.Schema.Types.ObjectId,
                        default: null
                    },
                    actorType: {
                        type: String,
                        enum: ['Admin', 'Customer', 'System'],
                        default: 'System'
                    },
                    actorName: {
                        type: String,
                        default: '',
                        trim: true,
                        maxlength: 100
                    },
                    reason: {
                        type: String,
                        default: '',
                        trim: true,
                        maxlength: 500
                    },
                    timestamp: {
                        type: Date,
                        default: Date.now
                    }
                }
            ],
            default: []
        },

        relatedProductIds: [String],

        isActive: {
            type: Boolean,
            default: true
        }
    },
    {
        timestamps: true,
        id: false,
        toJSON: { virtuals: true },
        toObject: { virtuals: true }
    }
);

// Generate formatted price from actual price
productSchema.virtual('formattedPrice').get(function () {
    return new Intl.NumberFormat('en-IN', {
        style: 'currency',
        currency: 'INR',
        maximumFractionDigits: 0
    }).format(this.priceINR);
});

productSchema.virtual('inventorySetupRequired').get(function () {
    return (
        this.stockQuantity === null ||
        this.stockQuantity === undefined ||
        !Number.isFinite(Number(this.stockQuantity))
    );
});

productSchema.virtual('stock').get(function () {
    return typeof this.stockQuantity === 'number' && Number.isFinite(this.stockQuantity)
        ? this.stockQuantity
        : null;
});

productSchema.virtual('inStock').get(function () {
    return (
        typeof this.stockQuantity === 'number' &&
        Number.isFinite(this.stockQuantity) &&
        this.stockQuantity > 0 &&
        this.isActive !== false &&
        (!this.availability || this.availability === 'In Stock')
    );
});

productSchema.index(
    { id: 1 },
    {
        unique: true,
        partialFilterExpression: { id: { $type: 'string' } }
    }
);

module.exports =
    mongoose.models.Product ||
    mongoose.model('Product', productSchema);