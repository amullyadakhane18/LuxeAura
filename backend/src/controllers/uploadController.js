
const cloudinary = require('../config/cloudinary');

const uploadImage = async (req, res) => {
    try {
        // Check whether image is selected
        if (!req.file) {
            return res.status(400).json({
                success: false,
                message: 'Please select an image'
            });
        }

        // Upload image to Cloudinary
        const uploadStream = cloudinary.uploader.upload_stream(
            {
                folder: 'luxeaura/products',
                resource_type: 'image'
            },
            (error, result) => {
                if (error) {
                    return res.status(500).json({
                        success: false,
                        message: 'Image upload failed',
                        error: error.message
                    });
                }

                return res.status(200).json({
                    success: true,
                    message: 'Image uploaded successfully',
                    imageUrl: result.secure_url,
                    publicId: result.public_id
                });
            }
        );

        uploadStream.end(req.file.buffer);

    } catch (error) {
        return res.status(500).json({
            success: false,
            message: error.message
        });
    }
};

module.exports = { uploadImage };
