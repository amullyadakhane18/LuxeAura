
const mongoose = require('mongoose');

// ==========================================
// ORDER ITEM SCHEMA
// ==========================================

const orderItemSchema = new mongoose.Schema({
    product: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Product',
        required: true
    },
    productId: {
        type: String,
        required: true,
        trim: true
    },
    productName: {
        type: String,
        required: true,
        trim: true,
        maxlength: 200
    },
    productImage: {
        type: String,
        default: '',
        maxlength: 1000
    },
    selectedSize: {
        type: String,
        default: '',
        trim: true,
        maxlength: 100
    },
    quantity: {
        type: Number,
        required: true,
        min: 1,
        max: 20
    },
    unitPrice: {
        type: Number,
        required: true,
        min: 0
    },
    subtotal: {
        type: Number,
        required: true,
        min: 0
    }
}, { _id: false });

// ==========================================
// SHIPPING ADDRESS SCHEMA
// ==========================================

const shippingAddressSchema = new mongoose.Schema({
    recipientName: {
        type: String,
        required: true,
        trim: true,
        maxlength: 100
    },
    mobile: {
        type: String,
        required: true,
        trim: true,
        match: /^\d{10}$/
    },
    address: {
        type: String,
        required: true,
        trim: true,
        maxlength: 300
    },
    city: {
        type: String,
        required: true,
        trim: true,
        maxlength: 100
    },
    state: {
        type: String,
        required: true,
        trim: true,
        maxlength: 100
    },
    pincode: {
        type: String,
        required: true,
        trim: true,
        maxlength: 10
    },
    country: {
        type: String,
        required: true,
        trim: true,
        default: 'India',
        maxlength: 100
    }
}, { _id: false });

// ==========================================
// ORDER SCHEMA
// ==========================================

const orderSchema = new mongoose.Schema({

    user: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
        index: true
    },

    orderNumber: {
        type: String,
        required: true,
        unique: true,
        trim: true
    },

    idempotencyKey: {
        type: String,
        default: null,
        trim: true,
        maxlength: 128
    },

    idempotencyPayloadHash: {
        type: String,
        default: '',
        maxlength: 64
    },

    items: {
        type: [orderItemSchema],
        required: true,
        validate: [
            {
                validator: value =>
                    Array.isArray(value) &&
                    value.length > 0 &&
                    value.length <= 20,
                message: 'Order must contain between 1 and 20 items'
            },
            {
                validator: function (items) {
                    const keys = items.map(
                        item => `${item.productId}::${String(item.selectedSize || '').trim()}`
                    );
                    return new Set(keys).size === keys.length;
                },
                message: 'Duplicate product and size combinations are not allowed in an order'
            }
        ]
    },

    shippingAddress: {
        type: shippingAddressSchema,
        required: true
    },

    subtotal: {
        type: Number,
        required: true,
        min: 0
    },

    discount: {
        type: Number,
        default: 0,
        min: 0
    },

    shippingCharge: {
        type: Number,
        default: 0,
        min: 0
    },

    totalAmount: {
        type: Number,
        required: true,
        min: 0
    },

    paymentMethod: {
        type: String,
        enum: ['COD', 'Online'],
        required: true
    },

    paymentStatus: {
        type: String,
        enum: ['Pending', 'Paid', 'Failed', 'Refunded'],
        default: 'Pending'
    },

    orderStatus: {
        type: String,
        enum: [
            'Pending',
            'Confirmed',
            'Processing',
            'Packed',
            'Shipped',
            'Out for Delivery',
            'Delivered',
            'Cancelled'
        ],
        default: 'Pending'
    },

    status: {
        type: String,
        enum: [
            'pending',
            'confirmed',
            'packed',
            'shipped',
            'out_for_delivery',
            'delivered',
            'cancelled',
            'refund_initiated',
            'refunded'
        ],
        default: 'pending'
    },

    deliveredAt: {
        type: Date,
        default: null
    },

    tracking: {
        trackingId: {
            type: String,
            default: '',
            trim: true,
            maxlength: 100
        },
        courierName: {
            type: String,
            default: '',
            maxlength: 100
        },
        trackingNumber: {
            type: String,
            default: '',
            maxlength: 100
        },
        trackingUrl: {
            type: String,
            default: '',
            maxlength: 1000
        },
        estimatedDelivery: {
            type: Date,
            default: null
        },
        dispatchedAt: {
            type: Date,
            default: null
        },
        shippingNotes: {
            type: String,
            default: '',
            maxlength: 500
        },
        updatedAt: {
            type: Date,
            default: null
        },
        updatedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Admin',
            default: null
        },
        updatedByName: {
            type: String,
            default: '',
            maxlength: 100
        },
        history: {
            type: [
                {
                    courierName: { type: String, default: '', maxlength: 100 },
                    trackingNumber: { type: String, default: '', maxlength: 100 },
                    trackingUrl: { type: String, default: '', maxlength: 1000 },
                    dispatchedAt: { type: Date, default: null },
                    shippingNotes: { type: String, default: '', maxlength: 500 },
                    reason: { type: String, default: '', maxlength: 500 },
                    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
                    updatedByName: { type: String, default: '', maxlength: 100 },
                    updatedAt: { type: Date, default: Date.now }
                }
            ],
            default: []
        }
    },

    codCollection: {
        collected: {
            type: Boolean,
            default: false
        },
        collectedAmount: {
            type: Number,
            default: 0,
            min: 0
        },
        collectedAt: {
            type: Date,
            default: null
        },
        collectedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Admin',
            default: null
        },
        collectedByName: {
            type: String,
            default: '',
            maxlength: 100
        },
        notes: {
            type: String,
            default: '',
            maxlength: 500
        }
    },

    cancellation: {
        reason: {
            type: String,
            default: '',
            maxlength: 500
        },
        cancelledAt: {
            type: Date,
            default: null
        },
        cancelledBy: {
            type: String,
            default: '',
            trim: true,
            maxlength: 100
        },
        initiatorType: {
            type: String,
            enum: ['Customer', 'Admin', 'System', null],
            default: null
        },
        initiatorId: {
            type: mongoose.Schema.Types.ObjectId,
            default: null
        },
        initiatorName: {
            type: String,
            default: '',
            maxlength: 100
        }
    },

    refund: {
        status: {
            type: String,
            enum: ['none', 'requested', 'initiated', 'completed', 'failed'],
            default: 'none'
        },
        refundId: {
            type: String,
            default: '',
            trim: true,
            maxlength: 100
        },
        amount: {
            type: Number,
            default: 0,
            min: 0
        },
        reason: {
            type: String,
            default: '',
            trim: true,
            maxlength: 500
        },
        initiatedAt: {
            type: Date,
            default: null
        },
        completedAt: {
            type: Date,
            default: null
        }
    },

    latePaymentReview: {
        flagged: {
            type: Boolean,
            default: false
        },
        razorpayOrderId: {
            type: String,
            default: '',
            trim: true,
            maxlength: 64
        },
        razorpayPaymentId: {
            type: String,
            default: '',
            trim: true,
            maxlength: 64
        },
        txnid: {
            type: String,
            default: '',
            trim: true,
            maxlength: 64
        },
        amount: {
            type: Number,
            default: 0,
            min: 0
        },
        mode: {
            type: String,
            default: '',
            trim: true,
            maxlength: 32
        },
        bankRefNum: {
            type: String,
            default: '',
            trim: true,
            maxlength: 64
        },
        receivedAt: {
            type: Date,
            default: null
        },
        note: {
            type: String,
            default: '',
            maxlength: 500
        },
        resolved: {
            type: Boolean,
            default: false
        }
    },

    refundStatus: {
        type: String,
        enum: ['Not Required', 'Pending', 'Processing', 'Refunded', 'Failed'],
        default: 'Not Required'
    },

    returnRequest: {
        status: {
            type: String,
            enum: ['None', 'Requested', 'Approved', 'Rejected', 'Received', 'Completed'],
            default: 'None'
        },
        reason: {
            type: String,
            default: '',
            trim: true,
            maxlength: 500
        },
        notes: {
            type: String,
            default: '',
            trim: true,
            maxlength: 1000
        },
        items: {
            type: [
                {
                    productId: { type: String, required: true, trim: true },
                    productName: { type: String, default: '', trim: true, maxlength: 200 },
                    selectedSize: { type: String, default: '', trim: true, maxlength: 100 },
                    quantity: { type: Number, required: true, min: 1, max: 20 }
                }
            ],
            default: []
        },
        requestedAt: {
            type: Date,
            default: null
        },
        requestedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            default: null
        },
        requestedByName: {
            type: String,
            default: '',
            maxlength: 100
        },
        reviewedAt: {
            type: Date,
            default: null
        },
        reviewedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Admin',
            default: null
        },
        reviewedByName: {
            type: String,
            default: '',
            maxlength: 100
        },
        receivedAt: {
            type: Date,
            default: null
        },
        completedAt: {
            type: Date,
            default: null
        },
        adminNotes: {
            type: String,
            default: '',
            trim: true,
            maxlength: 1000
        },
        restocked: {
            type: Boolean,
            default: false
        },
        restockedAt: {
            type: Date,
            default: null
        },
        restockedItems: {
            type: [
                {
                    productId: { type: String, required: true, trim: true },
                    quantity: { type: Number, required: true, min: 1 },
                    newStockQuantity: { type: Number, default: null }
                }
            ],
            default: []
        },
        history: {
            type: [
                {
                    previousStatus: { type: String, default: '' },
                    newStatus: { type: String, required: true },
                    actorId: { type: mongoose.Schema.Types.ObjectId, default: null },
                    actorType: {
                        type: String,
                        enum: ['Admin', 'Customer', 'System'],
                        required: true
                    },
                    actorName: { type: String, default: '', maxlength: 100 },
                    reason: { type: String, default: '', maxlength: 500 },
                    notes: { type: String, default: '', maxlength: 1000 },
                    timestamp: { type: Date, default: Date.now }
                }
            ],
            default: []
        }
    },

    refunds: {
        type: [
            {
                refundId: {
                    type: String,
                    required: true,
                    trim: true,
                    maxlength: 64
                },
                amount: {
                    type: Number,
                    required: true,
                    min: 0.01
                },
                reason: {
                    type: String,
                    required: true,
                    trim: true,
                    maxlength: 500
                },
                method: {
                    type: String,
                    enum: [
                        'Original Payment Mode',
                        'Razorpay Manual',
                        'Bank Transfer',
                        'UPI',
                        'Store Credit',
                        'Other'
                    ],
                    default: 'Original Payment Mode'
                },
                status: {
                    type: String,
                    enum: ['Pending', 'Processing', 'Refunded', 'Failed'],
                    default: 'Pending'
                },
                transactionRef: {
                    type: String,
                    default: '',
                    trim: true,
                    maxlength: 100
                },
                failureReason: {
                    type: String,
                    default: '',
                    trim: true,
                    maxlength: 500
                },
                notes: {
                    type: String,
                    default: '',
                    trim: true,
                    maxlength: 500
                },
                createdBy: {
                    type: mongoose.Schema.Types.ObjectId,
                    default: null
                },
                createdByName: {
                    type: String,
                    default: '',
                    maxlength: 100
                },
                createdAt: {
                    type: Date,
                    default: Date.now
                },
                processedAt: {
                    type: Date,
                    default: null
                },
                updatedBy: {
                    type: mongoose.Schema.Types.ObjectId,
                    default: null
                },
                updatedByName: {
                    type: String,
                    default: '',
                    maxlength: 100
                }
            }
        ],
        default: []
    },

    statusHistory: {
        type: [
            {
                status: {
                    type: String,
                    default: '',
                    maxlength: 64
                },
                message: {
                    type: String,
                    default: '',
                    maxlength: 500
                },
                location: {
                    type: String,
                    default: '',
                    maxlength: 200
                },
                updatedBy: {
                    type: String,
                    default: '',
                    maxlength: 100
                },
                previousStatus: {
                    type: String,
                    default: ''
                },
                newStatus: {
                    type: String,
                    default: ''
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
                    maxlength: 100
                },
                reason: {
                    type: String,
                    default: '',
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

    auditLogs: {
        type: [
            {
                eventType: {
                    type: String,
                    required: true,
                    maxlength: 64
                },
                actorId: {
                    type: mongoose.Schema.Types.ObjectId,
                    default: null
                },
                actorType: {
                    type: String,
                    enum: ['Admin', 'Customer', 'System'],
                    required: true
                },
                actorName: {
                    type: String,
                    default: '',
                    maxlength: 100
                },
                summary: {
                    type: String,
                    required: true,
                    maxlength: 300
                },
                reason: {
                    type: String,
                    default: '',
                    maxlength: 500
                },
                metadata: {
                    type: mongoose.Schema.Types.Mixed,
                    default: {}
                },
                timestamp: {
                    type: Date,
                    default: Date.now
                }
            }
        ],
        default: []
    },

    inventoryDeducted: {
        type: Boolean,
        default: false
    },

    inventoryRestored: {
        type: Boolean,
        default: false
    },

    notificationLog: {
        type: [
            {
                eventKey: { type: String, required: true, maxlength: 120 },
                type: { type: String, required: true, maxlength: 64 },
                recipient: { type: String, default: '', maxlength: 150 },
                status: { type: String, enum: ['Sent', 'Failed', 'Skipped'], default: 'Sent' },
                error: { type: String, default: '', maxlength: 300 },
                sentAt: { type: Date, default: Date.now }
            }
        ],
        default: []
    },

    notes: {
        type: String,
        default: '',
        maxlength: 500
    },

    payment: {
        gateway: {
            type: String,
            enum: ['Razorpay', null],
            default: null
        },
        razorpayOrderId: {
            type: String,
            default: '',
            trim: true,
            maxlength: 64
        },
        razorpayPaymentId: {
            type: String,
            default: '',
            trim: true,
            maxlength: 64
        },
        txnid: {
            type: String,
            default: '',
            trim: true,
            maxlength: 64
        },
        amountPaise: {
            type: Number,
            default: 0,
            min: 0
        },
        currency: {
            type: String,
            default: 'INR',
            trim: true,
            maxlength: 10
        },
        mode: {
            type: String,
            default: '',
            trim: true,
            maxlength: 32
        },
        bankRefNum: {
            type: String,
            default: '',
            trim: true,
            maxlength: 64
        },
        lastInitiatedAt: {
            type: Date,
            default: null
        },
        paidAt: {
            type: Date,
            default: null
        },
        lastVerifiedAt: {
            type: Date,
            default: null
        },
        failureReason: {
            type: String,
            default: '',
            trim: true,
            maxlength: 255
        },
        lastDiagnostic: {
            type: String,
            default: '',
            trim: true,
            maxlength: 255
        },
        attempts: {
            type: [
                {
                    razorpayOrderId: {
                        type: String,
                        required: true,
                        trim: true,
                        maxlength: 64
                    },
                    razorpayPaymentId: {
                        type: String,
                        default: '',
                        trim: true,
                        maxlength: 64
                    },
                    txnid: {
                        type: String,
                        default: '',
                        trim: true,
                        maxlength: 64
                    },
                    amount: {
                        type: Number,
                        required: true,
                        min: 0
                    },
                    amountPaise: {
                        type: Number,
                        default: 0,
                        min: 0
                    },
                    currency: {
                        type: String,
                        default: 'INR',
                        trim: true,
                        maxlength: 10
                    },
                    status: {
                        type: String,
                        enum: ['Initiated', 'Success', 'Failed'],
                        default: 'Initiated'
                    },
                    mode: {
                        type: String,
                        default: '',
                        trim: true,
                        maxlength: 32
                    },
                    bankRefNum: {
                        type: String,
                        default: '',
                        trim: true,
                        maxlength: 64
                    },
                    gatewayStatus: {
                        type: String,
                        default: '',
                        trim: true,
                        maxlength: 32
                    },
                    gatewayResponse: {
                        type: String,
                        default: '',
                        trim: true,
                        maxlength: 500
                    },
                    failureReason: {
                        type: String,
                        default: '',
                        trim: true,
                        maxlength: 255
                    },
                    initiatedAt: {
                        type: Date,
                        default: Date.now
                    },
                    completedAt: {
                        type: Date,
                        default: null
                    }
                }
            ],
            default: []
        }
    }

}, { timestamps: true });

// ==========================================
// INDEXES
// ==========================================

orderSchema.index({ user: 1, createdAt: -1 });
orderSchema.index(
    { user: 1, idempotencyKey: 1 },
    {
        unique: true,
        partialFilterExpression: { idempotencyKey: { $type: 'string' } }
    }
);
orderSchema.index({ orderStatus: 1, createdAt: -1 });
orderSchema.index({ paymentMethod: 1, paymentStatus: 1, createdAt: -1 });
orderSchema.index({ refundStatus: 1, createdAt: -1 });
orderSchema.index({ 'returnRequest.status': 1, createdAt: -1 });
orderSchema.index({ 'payment.razorpayOrderId': 1 });
orderSchema.index({ 'payment.razorpayPaymentId': 1 });
orderSchema.index({ 'tracking.trackingId': 1 });
orderSchema.index({ 'tracking.trackingNumber': 1 });

// Keep canonical tracking status & trackingId synced with legacy orderStatus & trackingNumber
const ORDER_TO_CANONICAL_STATUS = {
    Pending: 'pending',
    Confirmed: 'confirmed',
    Processing: 'packed',
    Packed: 'packed',
    Shipped: 'shipped',
    'Out for Delivery': 'out_for_delivery',
    Delivered: 'delivered',
    Cancelled: 'cancelled'
};

const CANONICAL_TO_ORDER_STATUS = {
    pending: 'Pending',
    confirmed: 'Confirmed',
    packed: 'Packed',
    shipped: 'Shipped',
    out_for_delivery: 'Out for Delivery',
    delivered: 'Delivered',
    cancelled: 'Cancelled',
    refund_initiated: 'Cancelled',
    refunded: 'Cancelled'
};

orderSchema.pre('validate', function syncOrderTrackingFields() {
    if (this.isModified('status') && !this.isModified('orderStatus') && CANONICAL_TO_ORDER_STATUS[this.status]) {
        this.orderStatus = CANONICAL_TO_ORDER_STATUS[this.status];
    } else if (
        this.orderStatus &&
        ORDER_TO_CANONICAL_STATUS[this.orderStatus] &&
        !(this.orderStatus === 'Cancelled' && (this.status === 'refund_initiated' || this.status === 'refunded'))
    ) {
        this.status = ORDER_TO_CANONICAL_STATUS[this.orderStatus];
    }

    if (this.tracking) {
        if (this.tracking.trackingId && !this.tracking.trackingNumber) {
            this.tracking.trackingNumber = this.tracking.trackingId;
        } else if (this.tracking.trackingNumber && !this.tracking.trackingId) {
            this.tracking.trackingId = this.tracking.trackingNumber;
        }
    }
});

// ==========================================
// EXPORT MODEL
// ==========================================

module.exports =
    mongoose.models.Order ||
    mongoose.model('Order', orderSchema);
