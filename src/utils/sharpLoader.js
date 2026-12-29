let sharpInstance = undefined;

/**
 * Lazy-load the optional `sharp` image processor once across all services.
 */
function getSharp() {
    if (sharpInstance !== undefined) return sharpInstance;
    try {
        sharpInstance = require('sharp');
    } catch {
        sharpInstance = null;
    }
    return sharpInstance;
}

module.exports = {
    getSharp,
};
