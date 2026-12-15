
const mongoose = require('mongoose');
const dns = require('dns');
dns.setServers(['8.8.8.8', '8.8.4.4']);

const dotenv = require('dotenv');
const path = require('path');

const Product = require('../models/product');
const products = require('./productData.json');

dotenv.config({ path: path.join(__dirname, '../../.env') });

const seedProducts = async () => {
    try {
        await mongoose.connect(process.env.MONGO_URI);
        console.log('MongoDB Connected');

        for (const product of products) {
            const { formattedPrice, ...productData } = product;

            await Product.findOneAndUpdate(
                { id: productData.id },
                { $set: productData },
                {
                    upsert: true,
                    new: true,
                    runValidators: true,
                    setDefaultsOnInsert: true
                }
            );

            console.log(`Product saved: ${productData.id}`);
        }

        console.log('All 9 products seeded successfully');
    } catch (error) {
        console.error('Product seeding failed:', error.message);
        process.exitCode = 1;
    } finally {
        await mongoose.disconnect();
    }
};

seedProducts();
