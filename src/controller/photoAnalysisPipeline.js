const {
    DEFAULT_VILLAGE_SNAP_RADIUS_METERS,
    hasTimestampWatermark,
    resolveVillageScopeFolder,
    extractWatermarkWithGemini,
} = require('../services/photoValidator');
const { guessMimeTypeFromFilename } = require('../utils/pathSafety');

/**
 * Shared single-photo watermark OCR + optional Gemini Vision fallback + Reverse Geocode +
 * Village-Scope folder resolution pipeline used by `validationRunner.js` and `inspectorRunner.js`.
 */
async function analyzePhotoWatermarkAndLocation({
    imageBuffer,
    filename = 'photo.jpg',
    mimeType = '',
    existingPhoto = null,
    settings = {},
    ocrEngine = null,
    geocodeFn = null,
    storage = null,
    knownVillageFolders = [],
    fetchImpl = globalThis.fetch,
    readOnlyGeocode = false,
    logFn = () => {},
}) {
    const valSettings = settings.validation || {};
    const resolvedMime = guessMimeTypeFromFilename(filename, mimeType);

    let meta = {
        lat: null,
        lng: null,
        accuracyMeters: null,
        captureTimestamp: null,
        district: '',
        village: '',
        regency: '',
        province: '',
        rawText: '',
    };

    if (ocrEngine && typeof ocrEngine.extractWatermark === 'function') {
        try {
            meta = await ocrEngine.extractWatermark(imageBuffer);
        } catch (err) {
            logFn('warn', `OCR failed for ${filename}: ${err.message}`);
        }
    }

    let sourceTag = 'ocr';
    const missingTimestamp = !hasTimestampWatermark(meta);
    const missingLocation = meta.lat === null && !meta.district && !meta.village;
    if ((missingTimestamp || missingLocation) && valSettings.geminiApiKey) {
        try {
            const aiMeta = await extractWatermarkWithGemini(
                imageBuffer,
                resolvedMime,
                valSettings.geminiApiKey,
                fetchImpl
            );
            if (aiMeta) {
                meta = {
                    ...meta,
                    lat: aiMeta.lat !== null ? aiMeta.lat : meta.lat,
                    lng: aiMeta.lng !== null ? aiMeta.lng : meta.lng,
                    accuracyMeters: aiMeta.accuracyMeters ?? meta.accuracyMeters,
                    captureTimestamp: aiMeta.captureTimestamp || meta.captureTimestamp,
                    district: aiMeta.district || meta.district,
                    village: aiMeta.village || meta.village,
                    regency: aiMeta.regency || meta.regency,
                    province: aiMeta.province || meta.province,
                    rawText: aiMeta.rawText || meta.rawText,
                };
                sourceTag = 'gemini';
            }
        } catch (aiErr) {
            logFn('warn', `Gemini OCR fallback skipped for ${filename}: ${aiErr.message}`);
        }
    }

    const fallbackPhoto = existingPhoto || {};
    let district = meta.district || fallbackPhoto.district || '';
    let village = meta.village || fallbackPhoto.village || '';
    let regency = meta.regency || fallbackPhoto.regency || '';
    let province = meta.province || fallbackPhoto.province || '';
    const effectiveLat = meta.lat !== null ? meta.lat : fallbackPhoto.photoLat ?? null;
    const effectiveLng = meta.lng !== null ? meta.lng : fallbackPhoto.photoLng ?? null;

    let validationSource = sourceTag;
    let geocodeProvider = null;
    let isSubVillageFallback = false;

    if (effectiveLat !== null && effectiveLng !== null && typeof geocodeFn === 'function') {
        const geocodeStorage = readOnlyGeocode && storage
            ? {
                  getCachedGeocode: (key) => storage.getCachedGeocode(key),
                  saveCachedGeocode: () => {},
              }
            : storage;
        try {
            const geo = await geocodeFn({
                lat: effectiveLat,
                lng: effectiveLng,
                googleMapsApiKey: valSettings.googleMapsApiKey || '',
                storage: geocodeStorage,
                fetchImpl,
            });
            if (geo) {
                if (geo.district) district = geo.district;
                if (geo.village) village = geo.village;
                if (geo.regency) regency = geo.regency;
                if (geo.province) province = geo.province;
                geocodeProvider = geo.provider || 'geocode';
                isSubVillageFallback = Boolean(geo.isSubVillageFallback);
                validationSource = `${sourceTag}+${geocodeProvider}${geo.fromCache ? '(cached)' : ''}`;
            }
        } catch (geoErr) {
            if (!readOnlyGeocode) throw geoErr;
        }
    } else if (district || village) {
        validationSource = `${sourceTag}-address`;
    }

    const snapRadiusMeters =
        valSettings.villageSnapRadiusMeters !== undefined && valSettings.villageSnapRadiusMeters !== null
            ? Number(valSettings.villageSnapRadiusMeters)
            : DEFAULT_VILLAGE_SNAP_RADIUS_METERS;

    const scopeMatch = resolveVillageScopeFolder({
        lat: effectiveLat,
        lng: effectiveLng,
        district,
        village,
        regency,
        template: valSettings.folderTemplate,
        existingFolders: knownVillageFolders,
        snapRadiusMeters,
        isSubVillageFallback,
    });

    if (scopeMatch.district) district = scopeMatch.district;
    if (scopeMatch.village) village = scopeMatch.village;
    if (scopeMatch.regency) regency = scopeMatch.regency;
    if (scopeMatch.matchedBy === 'village-proximity') {
        validationSource = `${validationSource}+village-snap(${scopeMatch.distanceMeters}m)`;
    } else if (scopeMatch.matchedBy === 'village-name') {
        validationSource = `${validationSource}+village-merge`;
    }

    return {
        meta,
        sourceTag,
        resolvedMime,
        hasTimestamp: hasTimestampWatermark(meta),
        effectiveLat,
        effectiveLng,
        district,
        village,
        regency,
        province,
        geocodeProvider,
        validationSource,
        scopeMatch,
    };
}

module.exports = { analyzePhotoWatermarkAndLocation };
