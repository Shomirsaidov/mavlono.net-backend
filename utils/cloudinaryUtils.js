const { v2: cloudinary } = require('cloudinary');

/**
 * Uploads a file (Base64 or URL) to Cloudinary.
 * @param {string} file - Base64 string or image URL.
 * @param {object} options - Cloudinary upload options (e.g., folder).
 * @returns {Promise<{url: string, public_id: string}>}
 */
async function uploadToCloudinary(file, options = {}) {
    return new Promise((resolve, reject) => {
        cloudinary.uploader.upload(file, options, (error, result) => {
            if (error) return reject(error);
            resolve({
                url: result.secure_url,
                public_id: result.public_id
            });
        });
    });
}

/**
 * Deletes an asset from Cloudinary using its public_id.
 * @param {string} public_id - The public ID of the asset.
 * @returns {Promise<any>}
 */
async function deleteFromCloudinary(public_id) {
    if (!public_id) return null;
    return new Promise((resolve, reject) => {
        cloudinary.uploader.destroy(public_id, (error, result) => {
            if (error) return reject(error);
            resolve(result);
        });
    });
}

// Extracts the public_id from a Cloudinary delivery URL, or null for any other URL.
function publicIdFromUrl(url) {
    if (typeof url !== 'string') return null;
    const m = url.match(/^https?:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/(?:[^/]+\/)*?(?:v\d+\/)?([^?]+?)(?:\.[a-zA-Z0-9]+)?(?:\?.*)?$/);
    return m ? decodeURIComponent(m[1]) : null;
}

module.exports = {
    uploadToCloudinary,
    deleteFromCloudinary,
    publicIdFromUrl
};
