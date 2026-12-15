
require('dotenv').config();

const dns = require('dns');
dns.setServers(['8.8.8.8', '8.8.4.4']);

const mongoose = require('mongoose');
const Category = require('../models/category');
const categoryData = require('./categoryData');

const seedCategoryMetadata = async () => {
    try {
        await mongoose.connect(process.env.MONGO_URI);
        console.log('MongoDB Connected');

        console.log('Categories loaded from file:', categoryData.length);

        for (const category of categoryData) {
            const result = await Category.updateOne(
                { slug: category.slug },
                {
                    $set: {
                        name: category.name,
                        hero: category.hero,
                        shortcuts: category.shortcuts,
                        editorialSection: category.editorialSection
                    }
                },
                { runValidators: true }
            );

            if (result.matchedCount === 0) {
                console.log(`Category not found: ${category.slug}`);
            } else {
                console.log(`Updated category: ${category.name}`);
            }
        }

        console.log('Category metadata seeding completed');
    } catch (error) {
        console.error('Category seeding failed:', error.message);
    } finally {
        await mongoose.disconnect();
    }
};

seedCategoryMetadata();
