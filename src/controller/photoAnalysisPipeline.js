const {
    NEEDS_REVIEW_FOLDER,
    REJECTED_FOLDER_KEY,
    DEFAULT_VILLAGE_SNAP_RADIUS_METERS,
    hasTimestampWatermark,
    parseWatermarkMetadata,
    sanitizeAdminField,
    normalizeAdminSegment,
    extractLocationHintFromCaption,
    extractKopdesSignLocation,
    forwardGeocodeIndonesianPlace,
    resolveVillageScopeFolder,
    extractWatermarkWithGemini,
} = require('../services/photoValidator');
const { guessMimeTypeFromFilename } = require('../utils/pathSafety');

const KOPDES_FRONT_CATEGORY = '01_lokasi_kopdes';

/**
 * Shared single-photo watermark OCR + optional Gemini Vision fallback +
 * strict 5-tier location priority waterfall used by `validationRunner.js` and `inspectorRunner.js`:
 *
 *   Tier 1: WhatsApp Caption (authoritative; auto-fills missing District via OCR/GPS or forward geocode)
 *   Tier 2: Printed Address in Photo Watermark (OCR/Gemini)
 *   Tier 3: GPS Coordinates in Photo Watermark (reverse geocode w/ split-minus, ocean guard & -lat flip)
 *   Tier 4a: Kopdes Front Building Sign ("KOPERASI MERAH PUTIH / DESA ...") + forward geocode
 *   Tier 4b: Same-Batch Kopdes Front Reference (inherits folder from #01 Kopdes Front in same batch)
 *   Tier 5: _needs_review
 */
async function analyzePhotoWatermarkAndLocation({
    imageBuffer,
    filename = 'photo.jpg',
    mimeType = '',
    existingPhoto = null,
    batchKopdesRef = null,
    settings = {},
    ocrEngine = null,
    geocodeFn = null,
    storage = null,
    knownVillageFolders = [],
    fetchImpl = globalThis.fetch,
    readOnlyGeocode = false,
    reuseExistingOcr = false,
    logFn = () => {},
}) {
    const valSettings = settings.validation || {};
    const resolvedMime = guessMimeTypeFromFilename(filename, mimeType);
    const fallbackPhoto = existingPhoto || {};
    const isKopdesFrontPhoto = fallbackPhoto.sopCategory === KOPDES_FRONT_CATEGORY;

    let meta = {
        lat: null,
        lng: null,
        accuracyMeters: null,
        captureTimestamp: null,
        district: '',
        village: '',
        regency: '',
        province: '',
        kopdesSignVillage: '',
        rawText: '',
        fullImageScanned: false,
    };

    // Reuse already-persisted OCR watermark text from download when complete (avoids double OCR!)
    let reusedPersistedOcr = false;
    if (reuseExistingOcr && !isKopdesFrontPhoto && fallbackPhoto.ocrText && String(fallbackPhoto.ocrText).trim()) {
        const parsedStored = parseWatermarkMetadata(fallbackPhoto.ocrText);
        const mergedLat = parsedStored.lat !== null ? parsedStored.lat : fallbackPhoto.photoLat ?? null;
        const mergedLng = parsedStored.lng !== null ? parsedStored.lng : fallbackPhoto.photoLng ?? null;
        const mergedTs = parsedStored.captureTimestamp || fallbackPhoto.photoCapturedAt || null;
        if (mergedTs && (mergedLat !== null || parsedStored.district || parsedStored.village)) {
            meta = {
                ...parsedStored,
                lat: mergedLat,
                lng: mergedLng,
                captureTimestamp: mergedTs,
                kopdesSignVillage: '',
                fullImageScanned: false,
            };
            reusedPersistedOcr = true;
        }
    }

    if (!reusedPersistedOcr && ocrEngine && typeof ocrEngine.extractWatermark === 'function') {
        try {
            const extracted = await ocrEngine.extractWatermark(imageBuffer, {
                forceFullImage: isKopdesFrontPhoto,
            });
            meta = {
                ...extracted,
                fullImageScanned: Boolean(isKopdesFrontPhoto || extracted?.fullImageScanned),
            };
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
                    kopdesSignVillage: aiMeta.kopdesSignVillage || meta.kopdesSignVillage || '',
                    rawText: aiMeta.rawText
                        ? [meta.rawText, aiMeta.rawText].filter(Boolean).join('\n')
                        : meta.rawText,
                };
                sourceTag = 'gemini';
            }
        } catch (aiErr) {
            logFn('warn', `Gemini OCR fallback skipped for ${filename}: ${aiErr.message}`);
        }
    }

    // Separate watermark printed address from Kopdes building sign text
    const ocrSignHint = extractKopdesSignLocation(meta.rawText || '');
    const signVillage = sanitizeAdminField(meta.kopdesSignVillage || ocrSignHint.village);
    const signDistrict = sanitizeAdminField(ocrSignHint.district);
    const hasKopdesSign = Boolean(signVillage || signDistrict);

    // Note: parseWatermarkMetadata's `desaOnly` regex also matches "DESA IWOI MENDORO" inside a Kopdes sign.
    // Treat it as a Watermark Address ONLY if it isn't solely coming from a Kopdes front wall sign.
    const rawMetaDistrict = sanitizeAdminField(meta.district);
    const rawMetaVillage = sanitizeAdminField(meta.village);
    const isPureKopdesSignOnly =
        hasKopdesSign &&
        !rawMetaDistrict &&
        normalizeAdminSegment(rawMetaVillage) === normalizeAdminSegment(signVillage) &&
        !hasTimestampWatermark(meta);

    const watermarkDistrict = rawMetaDistrict;
    const watermarkVillage = isPureKopdesSignOnly ? '' : rawMetaVillage;
    const ocrRegency = sanitizeAdminField(meta.regency) || sanitizeAdminField(fallbackPhoto.regency);
    const ocrProvince = sanitizeAdminField(meta.province) || sanitizeAdminField(fallbackPhoto.province);

    let effectiveLat = meta.lat !== null ? meta.lat : fallbackPhoto.photoLat ?? null;
    let effectiveLng = meta.lng !== null ? meta.lng : fallbackPhoto.photoLng ?? null;

    // Lazy reverse-geocode helper (runs at most once per photo)
    let cachedReverseGeo = undefined;
    const runReverseGeocodeOnce = async () => {
        if (cachedReverseGeo !== undefined) return cachedReverseGeo;
        if (effectiveLat === null || effectiveLng === null || typeof geocodeFn !== 'function') {
            cachedReverseGeo = null;
            return null;
        }
        const geocodeStorage =
            readOnlyGeocode && storage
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
            if (geo && geo.signFlipped && Number.isFinite(Number(geo.lat))) {
                effectiveLat = Number(geo.lat);
                if (Number.isFinite(Number(geo.lng))) effectiveLng = Number(geo.lng);
            }
            cachedReverseGeo = geo || null;
        } catch (geoErr) {
            cachedReverseGeo = null;
            if (!readOnlyGeocode) throw geoErr;
        }
        return cachedReverseGeo;
    };

    const runForwardGeocode = async (vHint, dHint, rHint) => {
        if ((!vHint && !dHint) || typeof fetchImpl !== 'function') return null;
        try {
            return await forwardGeocodeIndonesianPlace({
                village: vHint,
                district: dHint,
                regency: rHint,
                googleMapsApiKey: valSettings.googleMapsApiKey || '',
                fetchImpl,
            });
        } catch (fwdErr) {
            logFn('warn', `Forward geocode skipped for ${filename}: ${fwdErr.message}`);
            return null;
        }
    };

    let district = '';
    let village = '';
    let regency = ocrRegency;
    let province = ocrProvince;
    let geocodeProvider = null;
    let isSubVillageFallback = false;
    let locationTier = 'none';
    let validationSource = sourceTag;
    let kopdesSignResolved = false;

    // =========================================================================
    // TIER 1: WhatsApp Caption First (authoritative when present)
    // =========================================================================
    const captionHint = extractLocationHintFromCaption(fallbackPhoto.caption || '');
    if (captionHint.village || captionHint.district) {
        locationTier = 'caption';
        village = captionHint.village;
        district = captionHint.district;
        validationSource = 'caption';

        // Keep Caption's Village authoritative; auto-fill missing District (or Village) via OCR/GPS or forward geocode
        if (!district || !village) {
            if (!district && watermarkDistrict) {
                district = watermarkDistrict;
                validationSource = 'caption+ocr-district';
            }
            if (!village && watermarkVillage) {
                village = watermarkVillage;
                validationSource = 'caption+ocr-village';
            }
        }
        if ((!district || !village) && effectiveLat !== null && effectiveLng !== null) {
            const geo = await runReverseGeocodeOnce();
            if (geo) {
                const geoDist = sanitizeAdminField(geo.district);
                const geoVill = sanitizeAdminField(geo.village);
                const sameVillage =
                    !village ||
                    !geoVill ||
                    normalizeAdminSegment(geoVill) === normalizeAdminSegment(village);
                if (!district && geoDist && sameVillage) {
                    district = geoDist;
                    geocodeProvider = geo.provider || 'geocode';
                    validationSource = `caption+${geocodeProvider}${geo.signFlipped ? '+sign-flip' : ''}`;
                }
                if (!village && geoVill) village = geoVill;
                if (!regency && geo.regency) regency = sanitizeAdminField(geo.regency);
                if (!province && geo.province) province = sanitizeAdminField(geo.province);
            }
        }
        if (!district || !village) {
            const fwd = await runForwardGeocode(village, district, regency);
            if (fwd) {
                if (!district && fwd.district) district = fwd.district;
                if (!village && fwd.village) village = fwd.village;
                if (!regency && fwd.regency) regency = fwd.regency;
                if (!province && fwd.province) province = fwd.province;
                if (effectiveLat === null && fwd.lat !== null) effectiveLat = fwd.lat;
                if (effectiveLng === null && fwd.lng !== null) effectiveLng = fwd.lng;
                geocodeProvider = fwd.provider || 'forward-geocode';
                validationSource = `caption+${geocodeProvider}`;
            }
        }
    }

    // =========================================================================
    // TIER 2: Printed Address in Photo Watermark
    // =========================================================================
    if (locationTier === 'none' && (watermarkDistrict || watermarkVillage)) {
        locationTier = 'watermark-address';
        district = watermarkDistrict;
        village = watermarkVillage;
        validationSource = `${sourceTag}-address`;

        if ((!district || !village) && effectiveLat !== null && effectiveLng !== null) {
            const geo = await runReverseGeocodeOnce();
            if (geo) {
                if (!district && geo.district) district = sanitizeAdminField(geo.district);
                if (!village && geo.village) village = sanitizeAdminField(geo.village);
                if (!regency && geo.regency) regency = sanitizeAdminField(geo.regency);
                if (!province && geo.province) province = sanitizeAdminField(geo.province);
                geocodeProvider = geo.provider || 'geocode';
                validationSource = `${sourceTag}-address+${geocodeProvider}`;
            }
        }
        if (!district || !village) {
            const fwd = await runForwardGeocode(village, district, regency);
            if (fwd) {
                if (!district && fwd.district) district = fwd.district;
                if (!village && fwd.village) village = fwd.village;
                if (!regency && fwd.regency) regency = fwd.regency;
                if (!province && fwd.province) province = fwd.province;
                geocodeProvider = fwd.provider || 'forward-geocode';
                validationSource = `${sourceTag}-address+${geocodeProvider}`;
            }
        }
    }

    // =========================================================================
    // TIER 3: GPS Coordinates in Photo Watermark
    // =========================================================================
    if (locationTier === 'none' && effectiveLat !== null && effectiveLng !== null) {
        const geo = await runReverseGeocodeOnce();
        if (geo) {
            const geoDist = sanitizeAdminField(geo.district);
            const geoVill = sanitizeAdminField(geo.village);
            if (geoDist || geoVill) {
                locationTier = 'gps';
                district = geoDist;
                village = geoVill;
                if (geo.regency) regency = sanitizeAdminField(geo.regency);
                if (geo.province) province = sanitizeAdminField(geo.province);
                geocodeProvider = geo.provider || 'geocode';
                isSubVillageFallback = Boolean(geo.isSubVillageFallback);
                validationSource = `${sourceTag}+${geocodeProvider}${geo.signFlipped ? '+sign-flip' : ''}${geo.fromCache ? '(cached)' : ''}`;
            }
        }
    }

    // =========================================================================
    // TIER 4a: Kopdes Front Building Sign ("KOPERASI MERAH PUTIH / DESA ...")
    // =========================================================================
    if (locationTier === 'none') {
        let activeSignVillage = signVillage;
        let activeSignDistrict = signDistrict;

        // If not yet forced full-image OCR and no sign found yet, try full-image OCR now
        if (
            !activeSignVillage &&
            !activeSignDistrict &&
            !meta.fullImageScanned &&
            ocrEngine &&
            typeof ocrEngine.extractWatermark === 'function'
        ) {
            try {
                const fullMeta = await ocrEngine.extractWatermark(imageBuffer, { forceFullImage: true });
                meta = { ...meta, fullImageScanned: true };
                if (fullMeta && fullMeta.rawText && fullMeta.rawText !== meta.rawText) {
                    meta = {
                        ...meta,
                        captureTimestamp: meta.captureTimestamp || fullMeta.captureTimestamp,
                        rawText: [meta.rawText, fullMeta.rawText].filter(Boolean).join('\n'),
                    };
                    const fullSign = extractKopdesSignLocation(fullMeta.rawText);
                    activeSignVillage = fullSign.village;
                    activeSignDistrict = fullSign.district;
                }
            } catch (ocrErr) {
                logFn('warn', `Full-image Kopdes sign OCR skipped for ${filename}: ${ocrErr.message}`);
            }
        }

        if (activeSignVillage || activeSignDistrict) {
            locationTier = 'kopdes-sign';
            village = activeSignVillage;
            district = activeSignDistrict;
            validationSource = 'kopdes-sign';
            kopdesSignResolved = true;

            if (!district || !village) {
                const fwd = await runForwardGeocode(village, district, regency);
                if (fwd) {
                    if (!district && fwd.district) district = fwd.district;
                    if (!village && fwd.village) village = fwd.village;
                    if (!regency && fwd.regency) regency = fwd.regency;
                    if (!province && fwd.province) province = fwd.province;
                    if (effectiveLat === null && fwd.lat !== null) effectiveLat = fwd.lat;
                    if (effectiveLng === null && fwd.lng !== null) effectiveLng = fwd.lng;
                    geocodeProvider = fwd.provider || 'forward-geocode';
                    validationSource = `kopdes-sign+${geocodeProvider}`;
                }
            }
        }
    }

    // =========================================================================
    // TIER 4b: Same-Batch Kopdes Front Reference Inheritance
    // =========================================================================
    if (
        locationTier === 'none' &&
        batchKopdesRef &&
        batchKopdesRef.folderName &&
        batchKopdesRef.folderName !== NEEDS_REVIEW_FOLDER
    ) {
        locationTier = 'batch-kopdes-ref';
        district = sanitizeAdminField(batchKopdesRef.district);
        village = sanitizeAdminField(batchKopdesRef.village);
        if (!regency && batchKopdesRef.regency) regency = sanitizeAdminField(batchKopdesRef.regency);
        if (!province && batchKopdesRef.province) province = sanitizeAdminField(batchKopdesRef.province);
        if (effectiveLat === null && batchKopdesRef.lat !== null && batchKopdesRef.lat !== undefined) {
            effectiveLat = Number(batchKopdesRef.lat);
        }
        if (effectiveLng === null && batchKopdesRef.lng !== null && batchKopdesRef.lng !== undefined) {
            effectiveLng = Number(batchKopdesRef.lng);
        }
        validationSource = batchKopdesRef.sourceFilename
            ? `batch-kopdes-ref(${batchKopdesRef.sourceFilename})`
            : 'batch-kopdes-ref';
    }

    // =========================================================================
    // TIER 5: Resolve Final Folder (Village Scope / _needs_review)
    // =========================================================================
    const snapRadiusMeters =
        valSettings.villageSnapRadiusMeters !== undefined && valSettings.villageSnapRadiusMeters !== null
            ? Number(valSettings.villageSnapRadiusMeters)
            : DEFAULT_VILLAGE_SNAP_RADIUS_METERS;

    let scopeMatch;
    if (locationTier === 'batch-kopdes-ref' && batchKopdesRef?.folderName) {
        scopeMatch = {
            folderName: batchKopdesRef.folderName,
            district,
            village,
            regency,
            matchedBy: 'batch-kopdes-ref',
            distanceMeters: 0,
        };
    } else {
        scopeMatch = resolveVillageScopeFolder({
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
    }

    const hasTimestamp = hasTimestampWatermark(meta);
    const resolvedByTrustedLocation =
        Boolean(scopeMatch.folderName && scopeMatch.folderName !== NEEDS_REVIEW_FOLDER) &&
        (locationTier === 'caption' || locationTier === 'kopdes-sign' || locationTier === 'batch-kopdes-ref');
    const missingWatermarkExempt = !hasTimestamp && resolvedByTrustedLocation;

    return {
        meta,
        sourceTag,
        resolvedMime,
        hasTimestamp,
        missingWatermarkExempt,
        locationTier,
        kopdesSignResolved,
        effectiveLat,
        effectiveLng,
        district,
        village,
        regency,
        province,
        geocodeProvider,
        isSubVillageFallback,
        validationSource,
        scopeMatch,
    };
}

/**
 * Find an already-validated #01 Kopdes Front photo in the same batch for Tier-4b inheritance.
 */
function findBatchKopdesReference(storage, batchId, { excludeFilename = null } = {}) {
    if (!storage || !batchId) return null;
    const parentBatch = typeof storage.getBatchById === 'function' ? storage.getBatchById(batchId) : null;
    const photos = parentBatch?.photos || [];
    const refPhoto = photos.find(
        (p) =>
            (!excludeFilename || p.filename !== excludeFilename) &&
            p.sopCategory === '01_lokasi_kopdes' &&
            p.validationStatus === 'validated' &&
            p.validatedFolder &&
            p.validatedFolder !== NEEDS_REVIEW_FOLDER &&
            p.validatedFolder !== REJECTED_FOLDER_KEY
    );
    if (!refPhoto) return null;
    return {
        folderName: refPhoto.validatedFolder,
        district: refPhoto.district || '',
        village: refPhoto.village || '',
        regency: refPhoto.regency || '',
        province: refPhoto.province || '',
        lat: refPhoto.photoLat ?? null,
        lng: refPhoto.photoLng ?? null,
        sourceFilename: refPhoto.filename,
    };
}

module.exports = {
    analyzePhotoWatermarkAndLocation,
    findBatchKopdesReference,
};
