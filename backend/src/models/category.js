
const mongoose = require('mongoose');

const categorySchema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: true,
            trim: true
        },

        slug: {
            type: String,
            required: true,
            unique: true,
            lowercase: true,
            trim: true,
            enum: [
                'earrings',
                'necklaces',
                'rings',
                'bracelets',
                'bangles',
                'pendants'
            ]
        },

        hero: {
            title: String,
            subtitle: String,
            kicker: String,
            description: String,
            image: String,
            badgeText: String,
            curationLabel: String
        },

        shortcuts: [
            {
                id: String,
                name: String,
                filterType: String,
                image: String,
                tagline: String
            }
        ],

        editorialSection: {
            title: String,
            subtitle: String,
            description: String,
            quote: String,
            image: String,
            badge: String
        },

        isActive: {
            type: Boolean,
            default: true
        }
    },
    {
        timestamps: true
    }
);

module.exports = mongoose.model('Category', categorySchema);
