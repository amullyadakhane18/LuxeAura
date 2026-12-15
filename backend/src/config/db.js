
const dns = require('dns');

// Use Google DNS before connecting to MongoDB
dns.setServers(['8.8.8.8', '8.8.4.4']);

const mongoose = require('mongoose');

const connectDB = async () => {
    try {
        if (!process.env.MONGO_URI) {
            throw new Error('MONGO_URI is missing from environment variables');
        }

        await mongoose.connect(process.env.MONGO_URI, {
            serverSelectionTimeoutMS: 15000
        });

        console.log('MongoDB Atlas Connected Successfully');
    } catch (error) {
        console.error('MongoDB Connection Failed:', error.message);

        if (error.reason?.servers) {
            for (const [address, server] of error.reason.servers) {
                console.log('\nServer:', address);
                console.log('Server Error:', server.error?.message || 'No detailed error');
            }
        }

        process.exit(1);
    }
};

module.exports = connectDB;
