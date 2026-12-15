
const dns = require('dns');

dns.setServers(['8.8.8.8', '8.8.4.4']);

require('dotenv').config();

const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const Admin = require('../models/admin');

const createAdmin = async () => {
    try {
        console.log('Connecting to MongoDB Atlas...');

        await mongoose.connect(process.env.MONGO_URI);

        console.log('MongoDB Connected Successfully');

        const email = 'admin@luxeaura.com';
        const password = process.env.ADMIN_PASSWORD;

        if (!password) {
            throw new Error('ADMIN_PASSWORD is missing in .env');
        }

        const existingAdmin = await Admin.findOne({ email });

        if (existingAdmin) {
            console.log('Admin already exists!');
            return;
        }

        const hashedPassword = await bcrypt.hash(password, 12);

        await Admin.create({
            name: 'LuxeAura Admin',
            email,
            password: hashedPassword,
            role: 'admin'
        });

        console.log('Admin created successfully!');
        console.log('Email:', email);

    } catch (error) {
        console.error('Admin creation failed:', error.message);
    } finally {
        if (mongoose.connection.readyState !== 0) {
            await mongoose.disconnect();
        }
    }
};

createAdmin();
