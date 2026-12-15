
const path = require('path');

require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const connectDB = require('./config/db');
const { getJwtSecret } = require('./config/jwt');
const app = require('./app');

// Start server after MongoDB connection
const startServer = async () => {
    try {
        getJwtSecret();
        await connectDB();

        const PORT = process.env.PORT || 5000;

        app.listen(PORT, () => {
            console.log(`Server running on port ${PORT}`);
        });

    } catch (error) {
        console.error('Server startup failed:', error.message);
        process.exit(1);
    }
};

startServer();
