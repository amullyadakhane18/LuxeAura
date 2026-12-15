
const cloudinary = require('cloudinary').v2;

const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
const apiKey = process.env.CLOUDINARY_API_KEY?.trim();
const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim();

console.log('Cloudinary Configuration Check:', {
    cloudName: cloudName,
    apiKeyPresent: !!apiKey,
    apiSecretPresent: !!apiSecret,
    apiSecretLength: apiSecret?.length
});

cloudinary.config({
    cloud_name: cloudName,
    api_key: apiKey,
    api_secret: apiSecret
});

module.exports = cloudinary;
