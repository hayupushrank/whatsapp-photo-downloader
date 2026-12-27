const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { resolveTessdataDir } = require('../utils/appPaths');
const { callGeminiVisionJson } = require('./geminiClient');
const { parseImageDimensions } = require('./batcher');
const { getSopCategoryById } = require('./sopCriteria');

const NEEDS_REVIEW_FOLDER = '_needs_review';
const REJECTED_FOLDER_KEY = '_rejected';
const DEFAULT_VALIDATED_TEMPLATE = 'KDKMP_{district}_{village}';
const DEFAULT_VILLAGE_SNAP_RADIUS_METERS = 500;

function haversineMeters(lat1, lng1, lat2, lng2) {
    const la1 = Number(lat1);
    const ln1 = Number(lng1);
    const la2 = Number(lat2);
    const ln2 = Number(lng2);
    if (
        !Number.isFinite(la1) ||
        !Number.isFinite(ln1) ||
        !Number.isFinite(la2) ||
        !Number.isFinite(ln2)
    ) {
        return Infinity;
    }
    const R = 6371000;
    const toRad = (deg) => (deg * Math.PI) / 180;
    const dLat = toRad(la2 - la1);
    const dLng = toRad(ln2 - ln1);
    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(toRad(la1)) * Math.cos(toRad(la2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function hasTimestampWatermark(meta) {
    if (!meta || typeof meta !== 'object') return false;
    const ts = String(meta.captureTimestamp || '').trim();
    return ts.length >= 6;
}

function coordinateCacheKey(lat, lng) {
    const la = Number(lat);
    const ln = Number(lng);
    if (!Number.isFinite(la) || !Number.isFinite(ln)) return '';
    return `${la.toFixed(4)},${ln.toFixed(4)}`;
}

function normalizeAdminSegment(raw) {
    let s = String(raw || '').trim();
    if (!s) return '';
    s = s
        .replace(/^(?:kecamatan|kec\.?|district|desa|ds\.?|kelurahan|kel\.?|village)\s+/i, '')
        .replace(/\b(?:kecamatan|kec\.?|desa|kelurahan|kel\.?)\b/gi, '')
        .trim();
    return s
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^A-Za-z0-9]+/g, '')
        .toUpperCase();
}

function renderValidatedFolderName(template, { district, village, regency } = {}) {
    const tpl = String(template || '').trim() || DEFAULT_VALIDATED_TEMPLATE;
    const d = normalizeAdminSegment(district);
    const v = normalizeAdminSegment(village);
    const r = normalizeAdminSegment(regency);

    if (!d && !v) {
        return NEEDS_REVIEW_FOLDER;
    }

    const rendered = tpl
        .replace(/\{district\}/gi, d || r || 'UNKNOWN')
        .replace(/\{village\}/gi, v || 'UNKNOWN')
        .replace(/\{regency\}/gi, r || 'UNKNOWN')
        .replace(/[<>:"/\\|?*]/g, '_')
        .replace(/_{2,}/g, '_')
        .replace(/-{2,}/g, '-')
        .replace(/^[_.-]+|[_.-]+$/g, '');

    return rendered || NEEDS_REVIEW_FOLDER;
}

/**
 * Resolve a photo's validated folder within the scope of its village region:
 * 1. Canonical village name match (prevents splits like "Gintung Kidul" vs "Gintungkidul"
 *    or KDKMP_UNKNOWN_VILLAGE when an existing validated folder already knows the district).
 * 2. Proximity village-scope snap within `snapRadiusMeters` (default 500 m) when coordinates
 *    are slightly different within the same village region (never snapping across two
 *    explicitly different official districts).
 * 3. Standard template rendering (`KDKMP_{district}_{village}`).
 */
function resolveVillageScopeFolder({
    lat = null,
    lng = null,
    district = '',
    village = '',
    regency = '',
    template = DEFAULT_VALIDATED_TEMPLATE,
    existingFolders = [],
    snapRadiusMeters = DEFAULT_VILLAGE_SNAP_RADIUS_METERS,
    isSubVillageFallback = false,
} = {}) {
    const validFolders = (Array.isArray(existingFolders) ? existingFolders : []).filter(
        (f) =>
            f &&
            f.folderName &&
            f.folderName !== NEEDS_REVIEW_FOLDER &&
            f.folderName !== REJECTED_FOLDER_KEY &&
            f.status !== 'needs_review' &&
            f.status !== 'rejected'
    );

    const candDistNorm = normalizeAdminSegment(district);
    const candVillNorm = normalizeAdminSegment(village);
    const hasCoords =
        lat !== null &&
        lat !== undefined &&
        lng !== null &&
        lng !== undefined &&
        Number.isFinite(Number(lat)) &&
        Number.isFinite(Number(lng));
    const numLat = hasCoords ? Number(lat) : null;
    const numLng = hasCoords ? Number(lng) : null;

    // 1. Canonical village name match (with district match or missing-district inheritance within 5 km)
    if (candVillNorm) {
        let bestNameMatch = null;
        let bestNameDist = Infinity;
        for (const f of validFolders) {
            const fVillNorm = normalizeAdminSegment(f.village);
            const fDistNorm = normalizeAdminSegment(f.district);
            if (!fVillNorm || fVillNorm !== candVillNorm) continue;

            if (candDistNorm && fDistNorm && candDistNorm !== fDistNorm) continue;

            const fHasCoords =
                f.lat !== null &&
                f.lat !== undefined &&
                f.lng !== null &&
                f.lng !== undefined &&
                Number.isFinite(Number(f.lat)) &&
                Number.isFinite(Number(f.lng));
            const distM = hasCoords && fHasCoords ? haversineMeters(numLat, numLng, f.lat, f.lng) : 0;

            // If district is missing on either side, guard against identically-named villages > 5 km apart
            if ((!candDistNorm || !fDistNorm) && hasCoords && fHasCoords && distM > 5000) {
                continue;
            }

            if (distM < bestNameDist) {
                bestNameDist = distM;
                bestNameMatch = f;
            }
        }

        if (bestNameMatch) {
            return {
                folderName: bestNameMatch.folderName,
                district: bestNameMatch.district || district,
                village: bestNameMatch.village || village,
                regency: bestNameMatch.regency || regency,
                matchedBy: 'village-name',
                distanceMeters: Number.isFinite(bestNameDist) ? Math.round(bestNameDist) : 0,
            };
        }
    }

    // 2. Village-scope coordinate proximity snap (e.g. slightly different coordinates within same village)
    const maxRadius = Math.max(0, Number(snapRadiusMeters) || 0);
    if (hasCoords && maxRadius > 0) {
        let nearest = null;
        let nearestDist = Infinity;
        for (const f of validFolders) {
            if (
                f.lat === null ||
                f.lat === undefined ||
                f.lng === null ||
                f.lng === undefined ||
                !Number.isFinite(Number(f.lat)) ||
                !Number.isFinite(Number(f.lng))
            ) {
                continue;
            }
            const fDistNorm = normalizeAdminSegment(f.district);
            // Never snap across two explicitly different official districts
            if (candDistNorm && fDistNorm && candDistNorm !== fDistNorm) {
                continue;
            }
            const distM = haversineMeters(numLat, numLng, f.lat, f.lng);
            if (distM <= maxRadius && distM < nearestDist) {
                nearestDist = distM;
                nearest = f;
            }
        }

        if (nearest) {
            const nearestVillNorm = normalizeAdminSegment(nearest.village);
            const shouldSnap =
                isSubVillageFallback ||
                !candVillNorm ||
                !candDistNorm ||
                candVillNorm === nearestVillNorm ||
                (candDistNorm && candDistNorm === normalizeAdminSegment(nearest.district));
            if (shouldSnap) {
                return {
                    folderName: nearest.folderName,
                    district: nearest.district || district,
                    village: nearest.village || village,
                    regency: nearest.regency || regency,
                    matchedBy: 'village-proximity',
                    distanceMeters: Math.round(nearestDist),
                };
            }
        }
    }

    // 3. Default template rendering
    const folderName = renderValidatedFolderName(template, { district, village, regency });
    return {
        folderName,
        district,
        village,
        regency,
        matchedBy: 'geocoded',
        distanceMeters: null,
    };
}

function sanitizeOcrNumberToken(raw) {
    return String(raw || '')
        .replace(/[–—−]/g, '-')
        .replace(/[oO]/g, '0')
        .replace(/[lI|]/g, '1')
        .replace(/,/g, '.')
        .replace(/\s+/g, '');
}

/**
 * Parse GPS coordinates, accuracy, capture timestamp, and printed Indonesian address
 * from raw OCR watermark text (AUCMA GPS camera, Timemark, GPS Map Camera, etc.).
 */
function parseWatermarkMetadata(ocrText) {
    const text = String(ocrText || '')
        .replace(/\r/g, '\n')
        .replace(/[–—−]/g, '-');

    let lat = null;
    let lng = null;
    let accuracyMeters = null;
    let captureTimestamp = null;
    let district = '';
    let village = '';
    let regency = '';
    let province = '';
    let rawAddress = '';

    // Never consume '-' as label separator — it belongs to negative southern latitudes!
    const gpsLabeledRe =
        /(?:GPS|Lat(?:itude)?|Koordinat)\s*:?\s*([+-]?\d{1,2}[.,]\d{3,8})\s*[,;\s/]+(?:Lon(?:g|gitude)?\s*:?\s*)?([+-]?\d{1,3}[.,]\d{3,8})/i;
    const gpsGenericRe =
        /([+-]?\d{1,2}\.\d{4,8})\s*[,;\s]+\s*([+-]?\d{1,3}\.\d{4,8})/;
    const gpsFuzzyRe =
        /GPS\s*:?\s*([+-]?[\dOlI]{1,2}[.,][\dOlI]{3,8})\s*[,;\s]+\s*([+-]?[\dOlI]{1,3}[.,][\dOlI]{3,8})/i;

    for (const rx of [gpsLabeledRe, gpsGenericRe, gpsFuzzyRe]) {
        const m = text.match(rx);
        if (m) {
            const parsedLat = parseFloat(sanitizeOcrNumberToken(m[1]));
            const parsedLng = parseFloat(sanitizeOcrNumberToken(m[2]));
            if (
                Number.isFinite(parsedLat) &&
                Number.isFinite(parsedLng) &&
                Math.abs(parsedLat) <= 90 &&
                Math.abs(parsedLng) <= 180 &&
                (Math.abs(parsedLat) > 0.001 || Math.abs(parsedLng) > 0.001)
            ) {
                lat = Number(parsedLat.toFixed(6));
                lng = Number(parsedLng.toFixed(6));
                break;
            }
        }
    }

    const accMatch = text.match(/(?:Akurasi|Accuracy)\s*[±+\-~]?\s*(\d+(?:[.,]\d+)?)\s*m\b/i);
    if (accMatch) {
        const val = parseFloat(accMatch[1].replace(',', '.'));
        if (Number.isFinite(val)) accuracyMeters = val;
    }

    const MONTHS =
        '(?:Jan(?:uari|uary)?|Feb(?:ruari|ruary)?|Mar(?:et|ch)?|Apr(?:il)?|Mei|May|Jun(?:i|e)?|Jul(?:i|y)?|Agu(?:stus)?|Aug(?:ust)?|Sep(?:t|tember)?|Okt(?:ober)?|Oct(?:ober)?|Nov(?:ember)?|Des(?:ember)?|Dec(?:ember)?)';

    const tsAucmaRe = new RegExp(
        `(\\d{1,2}\\s+${MONTHS}\\s+\\d{4})\\s*[•·|\\-,]?\\s*(\\d{1,2}[:.]\\d{2}(?:[:.]\\d{2})?(?:\\s*(?:WIB|WITA|WIT|AM|PM))?)`,
        'i'
    );
    const tsTimemarkRe = new RegExp(
        `(\\d{1,2}[:.]\\d{2}(?:[:.]\\d{2})?)\\s*[|•·\\-\\n\\s]+(\\d{1,2}\\s+${MONTHS}\\s+\\d{4})`,
        'i'
    );
    const tsNumericRe =
        /(\d{4}[/-]\d{1,2}[/-]\d{1,2}|\d{1,2}[/-]\d{1,2}[/-]\d{4})\s+(\d{1,2}[:.]\d{2}(?:[:.]\d{2})?(?:\s*(?:WIB|WITA|WIT|AM|PM))?)/i;

    const mA = text.match(tsAucmaRe);
    const mB = !mA ? text.match(tsTimemarkRe) : null;
    const mC = !mA && !mB ? text.match(tsNumericRe) : null;
    const mDateOnly = !mA && !mB && !mC ? text.match(new RegExp(`(\\d{1,2}\\s+${MONTHS}\\s+\\d{4})`, 'i')) : null;
    if (mA) {
        captureTimestamp = `${mA[1].trim()} ${mA[2].trim()}`;
    } else if (mB) {
        captureTimestamp = `${mB[2].trim()} ${mB[1].trim()}`;
    } else if (mC) {
        captureTimestamp = `${mC[1].trim()} ${mC[2].trim()}`;
    } else if (mDateOnly) {
        captureTimestamp = mDateOnly[1].trim();
    }

    const flattened = text
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .join(', ');

    const kecMatch = flattened.match(/(?:^|,\s*)([^,\n]*?),\s*(?:Kec(?:amatan)?\.?\s+)([A-Za-z][A-Za-z\s'-]{1,45}?)(?=,|\n|$)/i);
    if (kecMatch) {
        const beforeKec = String(kecMatch[1] || '').trim();
        district = String(kecMatch[2] || '').trim();
        if (beforeKec && !/^(?:jl\.?|jalan|gg\.?|gang|rt\.?|rw\.?)\b/i.test(beforeKec)) {
            village = beforeKec.replace(/^(?:desa|ds\.?|kel\.?|kelurahan)\s+/i, '').trim();
        }
    } else {
        const kecOnly = flattened.match(/\b(?:Kec(?:amatan)?\.?\s+)([A-Za-z][A-Za-z\s'-]{1,45}?)(?=,|\n|$)/i);
        if (kecOnly) {
            district = String(kecOnly[1] || '').trim();
        }
        const desaOnly = flattened.match(/\b(?:Desa|Ds\.?|Kelurahan|Kel\.?)\s+([A-Za-z][A-Za-z\s'-]{1,45}?)(?=,|\n|$)/i);
        if (desaOnly) {
            village = String(desaOnly[1] || '').trim();
        }
    }

    const kabMatch = flattened.match(/\b((?:Kabupaten|Kab\.?|Kota)\s+[A-Za-z][A-Za-z\s'-]{1,40}?)(?=,|\n|\d|$)/i);
    if (kabMatch) {
        regency = String(kabMatch[1] || '').trim();
    }

    const provMatch = flattened.match(
        /\b(Jawa Barat|Jawa Tengah|Jawa Timur|DKI Jakarta|Banten|DI Yogyakarta|Bali|Sumatera Utara|Sumatera Barat|Sumatera Selatan|Lampung|Riau|Kalimantan\s+\w+|Sulawesi\s+\w+)\b/i
    );
    if (provMatch) {
        province = String(provMatch[1] || '').trim();
    }

    if (district || village) {
        rawAddress = [village, district ? `Kec. ${district}` : '', regency, province].filter(Boolean).join(', ');
    }

    return {
        lat,
        lng,
        accuracyMeters,
        captureTimestamp,
        district,
        village,
        regency,
        province,
        rawAddress,
        rawText: text.trim(),
    };
}

/**
 * Reusable local OCR runner backed by `tesseract.js` (WASM, zero native dependencies).
 */
class LocalOcrEngine {
    constructor({ cachePath = resolveTessdataDir(), workerFactory = null } = {}) {
        this.cachePath = cachePath;
        this._workerFactory = workerFactory;
        this._worker = null;
        this._initPromise = null;
    }

    async _ensureWorker() {
        if (this._worker) return this._worker;
        if (!this._initPromise) {
            this._initPromise = (async () => {
                if (typeof this._workerFactory === 'function') {
                    this._worker = await this._workerFactory();
                    return this._worker;
                }
                await fsp.mkdir(this.cachePath, { recursive: true });
                const { createWorker } = require('tesseract.js');
                const worker = await createWorker('eng', 1, {
                    cachePath: this.cachePath,
                    logger: () => { },
                });
                this._worker = worker;
                return worker;
            })().catch((err) => {
                this._initPromise = null;
                throw err;
            });
        }
        return this._initPromise;
    }

    /**
     * Run OCR on the bottom 40% watermark band first, then top 30% band, and finally
     * full-image fallback if neither band yielded GPS coordinates or district/village text.
     */
    async extractWatermark(imageBuffer) {
        const worker = await this._ensureWorker();
        const dims = parseImageDimensions(imageBuffer);

        let bottomText = '';
        let topText = '';

        if (dims && dims.width >= 100 && dims.height >= 100) {
            const top = Math.floor(dims.height * 0.60);
            const height = Math.max(40, dims.height - top);
            const bottomRes = await worker.recognize(imageBuffer, {
                rectangle: { left: 0, top, width: dims.width, height },
            });
            bottomText = (bottomRes && bottomRes.data && bottomRes.data.text) || '';
            const parsedBottom = parseWatermarkMetadata(bottomText);
            if (parsedBottom.lat !== null || parsedBottom.district || parsedBottom.village) {
                return parsedBottom;
            }

            const topHeight = Math.max(40, Math.floor(dims.height * 0.30));
            const topRes = await worker.recognize(imageBuffer, {
                rectangle: { left: 0, top: 0, width: dims.width, height: topHeight },
            });
            topText = (topRes && topRes.data && topRes.data.text) || '';
            const parsedTop = parseWatermarkMetadata(`${topText}\n${bottomText}`);
            if (parsedTop.lat !== null || parsedTop.district || parsedTop.village) {
                return parsedTop;
            }
        }

        // Full-image fallback when watermark is outside bottom 40% / top 30% (or unknown dimensions)
        const fullRes = await worker.recognize(imageBuffer);
        const fullText = (fullRes && fullRes.data && fullRes.data.text) || '';
        return parseWatermarkMetadata(fullText || `${topText}\n${bottomText}`);
    }

    async terminate() {
        if (this._worker) {
            try {
                await this._worker.terminate();
            } catch {
                // Ignore termination error
            }
            this._worker = null;
            this._initPromise = null;
        }
    }
}

async function extractWatermarkWithGemini(imageBuffer, mimeType, apiKey, fetchImpl = globalThis.fetch) {
    const prompt =
        'Read ONLY the camera timestamp/location watermark printed on this photo (if any). ' +
        'Return strict JSON with keys: ' +
        '{"lat": number|null, "lng": number|null, "accuracyMeters": number|null, ' +
        '"captureTimestamp": string|null, "district": string, "village": string, "regency": string, "province": string}. ' +
        'If there is no watermark or location text, return nulls and empty strings.';

    const parsed = await callGeminiVisionJson({
        imageBuffer,
        mimeType,
        apiKey,
        prompt,
        fetchImpl,
        errorLabel: 'Gemini Vision API',
    });
    if (!parsed) return null;

    const lat = Number.isFinite(Number(parsed.lat)) ? Number(Number(parsed.lat).toFixed(6)) : null;
    const lng = Number.isFinite(Number(parsed.lng)) ? Number(Number(parsed.lng).toFixed(6)) : null;
    return {
        lat,
        lng,
        accuracyMeters: Number.isFinite(Number(parsed.accuracyMeters)) ? Number(parsed.accuracyMeters) : null,
        captureTimestamp: parsed.captureTimestamp ? String(parsed.captureTimestamp).trim() : null,
        district: String(parsed.district || '').trim(),
        village: String(parsed.village || '').trim(),
        regency: String(parsed.regency || '').trim(),
        province: String(parsed.province || '').trim(),
        rawAddress: [parsed.village, parsed.district, parsed.regency, parsed.province].filter(Boolean).join(', '),
        rawText: cleaned,
    };
}

let lastNominatimRequestAt = 0;

async function politeNominatimWait() {
    const now = Date.now();
    const waitMs = 1100 - (now - lastNominatimRequestAt);
    if (waitMs > 0) {
        await new Promise((r) => setTimeout(r, waitMs));
    }
    lastNominatimRequestAt = Date.now();
}

async function reverseGeocode({
    lat,
    lng,
    googleMapsApiKey = '',
    storage = null,
    fetchImpl = globalThis.fetch,
    skipRateLimit = false,
}) {
    const coordKey = coordinateCacheKey(lat, lng);
    if (!coordKey) {
        throw new Error('Invalid coordinates for reverse geocoding.');
    }

    if (storage && typeof storage.getCachedGeocode === 'function') {
        const cached = storage.getCachedGeocode(coordKey);
        if (cached && (cached.district || cached.village)) {
            return { ...cached, fromCache: true };
        }
    }

    let district = '';
    let village = '';
    let regency = '';
    let province = '';
    let displayName = '';
    let provider = '';
    let isSubVillageFallback = false;

    const gmapsKey = String(googleMapsApiKey || '').trim();
    if (gmapsKey) {
        const url = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${encodeURIComponent(
            `${lat},${lng}`
        )}&language=id&key=${encodeURIComponent(gmapsKey)}`;
        const res = await fetchImpl(url);
        if (!res.ok) throw new Error(`Google Maps Geocoding failed (HTTP ${res.status})`);
        const data = await res.json();
        if (data.status !== 'OK' && data.status !== 'ZERO_RESULTS') {
            throw new Error(`Google Maps Geocoding error: ${data.status} ${data.error_message || ''}`.trim());
        }
        const first = Array.isArray(data.results) ? data.results[0] : null;
        if (first) {
            displayName = first.formatted_address || '';
            for (const comp of first.address_components || []) {
                const types = comp.types || [];
                if (types.includes('administrative_area_level_4') && !village) village = comp.long_name;
                else if (types.includes('administrative_area_level_3') && !district) district = comp.long_name;
                else if (types.includes('administrative_area_level_2') && !regency) regency = comp.long_name;
                else if (types.includes('administrative_area_level_1') && !province) province = comp.long_name;
            }
        }
        provider = 'google-maps';
    } else {
        if (!skipRateLimit) {
            await politeNominatimWait();
        }
        const nomUrl = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
            lat
        )}&lon=${encodeURIComponent(lng)}&zoom=18&addressdetails=1&accept-language=id`;
        const nomRes = await fetchImpl(nomUrl, {
            headers: { 'User-Agent': 'WADriveBatcher/1.0 (local-photo-validator)' },
        });
        if (nomRes.ok) {
            const nom = await nomRes.json();
            const addr = nom.address || {};
            const officialVillage = addr.village || addr.suburb || addr.town_village || '';
            const subVillage = addr.hamlet || addr.neighbourhood || addr.quarter || '';
            village = officialVillage || subVillage;
            isSubVillageFallback = Boolean(!officialVillage && subVillage);
            district = addr.municipality || addr.city_district || addr.district || '';
            regency = addr.county || addr.city || addr.town || '';
            province = addr.state || '';
            displayName = nom.display_name || '';
            provider = 'nominatim';
        }

        if (!district) {
            try {
                const bdcUrl = `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${encodeURIComponent(
                    lat
                )}&longitude=${encodeURIComponent(lng)}&localityLanguage=id`;
                const bdcRes = await fetchImpl(bdcUrl);
                if (bdcRes.ok) {
                    const bdc = await bdcRes.json();
                    const bdcLocality = String(bdc.locality || '').trim();
                    const adminList = Array.isArray(bdc.localityInfo?.administrative)
                        ? bdc.localityInfo.administrative
                        : [];
                    const lvl6or7 = adminList.find((a) => a.adminLevel === 7 || a.adminLevel === 6);
                    if (bdcLocality && bdcLocality.toLowerCase() !== village.toLowerCase()) {
                        district = bdcLocality;
                    } else if (lvl6or7?.name) {
                        district = String(lvl6or7.name).trim();
                    }
                    if (!regency) {
                        const lvl5 = adminList.find((a) => a.adminLevel === 5);
                        if (lvl5?.name) regency = String(lvl5.name).trim();
                    }
                    if (!province && bdc.principalSubdivision) {
                        province = String(bdc.principalSubdivision).trim();
                    }
                    provider = provider ? `${provider}+bigdatacloud` : 'bigdatacloud';
                }
            } catch {
                // Non-fatal fallback
            }
        }

        district = district.replace(/^(?:Kecamatan|Kec\.?)\s+/i, '').trim();
        village = village.replace(/^(?:Desa|Kelurahan|Kel\.?|Dusun|Blok)\s+/i, '').trim();
    }

    const result = {
        coordKey,
        lat: Number(lat),
        lng: Number(lng),
        district,
        village,
        regency,
        province,
        displayName,
        provider: provider || 'unknown',
        isSubVillageFallback,
        fromCache: false,
    };

    if ((district || village) && storage && typeof storage.saveCachedGeocode === 'function') {
        storage.saveCachedGeocode(result);
    }

    return result;
}

/**
 * Build a human-readable SOP-based filename for `validated/` folders
 * (e.g. `05_Label_Freezer_SD616AIC_01.jpg`, or `dup_02_Kendaraan_Tiba_01.jpg`).
 * Falls back to `originalFilename` when `sopCategory` is unset/unclassified.
 */
function buildSopValidatedFilename({
    sopCategory = null,
    originalFilename = 'photo.jpg',
    isDuplicate = false,
    existingFilenames = new Set(),
} = {}) {
    const cleanOrig = path.basename(String(originalFilename || 'photo.jpg'));
    const ext = path.extname(cleanOrig) || '.jpg';
    const catSpec = sopCategory ? getSopCategoryById(sopCategory) : null;
    if (!catSpec || !catSpec.filenamePrefix) {
        return cleanOrig;
    }

    const dupPrefix = isDuplicate || /^dup_/i.test(cleanOrig) ? 'dup_' : '';
    const basePrefix = `${dupPrefix}${catSpec.filenamePrefix}`;
    const lowerExisting = new Set(Array.from(existingFilenames || []).map((n) => String(n).toLowerCase()));

    for (let idx = 1; idx <= 999; idx += 1) {
        const seq = String(idx).padStart(2, '0');
        const candidate = `${basePrefix}_${seq}${ext}`;
        if (!lowerExisting.has(candidate.toLowerCase())) {
            return candidate;
        }
    }
    return `${basePrefix}_${Date.now()}${ext}`;
}

async function copyPhotoToValidatedFolder({
    sourcePath,
    validatedRootDir,
    folderName,
    preferredFilename,
    sha256,
    sopCategory = null,
    isDuplicate = false,
    existingValidatedFilePath = null,
}) {
    const destDir = path.resolve(validatedRootDir, folderName);
    await fsp.mkdir(destDir, { recursive: true });

    const ext = path.extname(preferredFilename || sourcePath) || '.jpg';
    const shortHash = String(sha256 || '').slice(0, 8);
    const prevResolved = existingValidatedFilePath ? path.resolve(existingValidatedFilePath) : null;
    const prevInSameFolder =
        prevResolved &&
        path.dirname(prevResolved).toLowerCase() === destDir.toLowerCase() &&
        fs.existsSync(prevResolved);

    const catSpec = sopCategory ? getSopCategoryById(sopCategory) : null;
    let destName;

    if (catSpec && catSpec.filenamePrefix) {
        const dupPrefix = isDuplicate || /^dup_/i.test(path.basename(preferredFilename || sourcePath)) ? 'dup_' : '';
        const expectedPrefix = `${dupPrefix}${catSpec.filenamePrefix}_`.toLowerCase();

        // If already in this validated folder with the right SOP prefix, keep its stable sequence slot!
        if (prevInSameFolder && path.basename(prevResolved).toLowerCase().startsWith(expectedPrefix)) {
            return { validatedFilePath: prevResolved, validatedFilename: path.basename(prevResolved) };
        }

        const dirEntries = await fsp.readdir(destDir).catch(() => []);
        const occupied = new Set(
            dirEntries.filter((name) => {
                if (!prevInSameFolder) return true;
                return name.toLowerCase() !== path.basename(prevResolved).toLowerCase();
            })
        );
        destName = buildSopValidatedFilename({
            sopCategory,
            originalFilename: preferredFilename || sourcePath,
            isDuplicate,
            existingFilenames: occupied,
        });
    } else {
        destName = path.basename(preferredFilename || sourcePath);
    }

    let destPath = path.join(destDir, destName);

    if (fs.existsSync(destPath)) {
        const existingBuf = await fsp.readFile(destPath).catch(() => null);
        const srcBuf = await fsp.readFile(sourcePath);
        if (existingBuf && existingBuf.equals(srcBuf)) {
            if (prevInSameFolder && prevResolved.toLowerCase() !== destPath.toLowerCase()) {
                await fsp.rm(prevResolved, { force: true }).catch(() => {});
            }
            return { validatedFilePath: destPath, validatedFilename: destName };
        }
        const base = path.basename(destName, ext);
        let counter = 2;
        while (fs.existsSync(destPath)) {
            const suffix = shortHash ? `${shortHash}_${counter}` : `${counter}`;
            destName = `${base}_${suffix}${ext}`;
            destPath = path.join(destDir, destName);
            counter += 1;
        }
    }

    const partPath = path.join(destDir, `.${destName}.part`);
    await fsp.copyFile(sourcePath, partPath);
    await fsp.rename(partPath, destPath);

    // Clean up older filename in the same validated folder when auto-renaming after re-classification
    if (
        prevInSameFolder &&
        prevResolved.toLowerCase() !== destPath.toLowerCase() &&
        prevResolved.toLowerCase() !== path.resolve(sourcePath).toLowerCase()
    ) {
        await fsp.rm(prevResolved, { force: true }).catch(() => {});
    }

    return { validatedFilePath: destPath, validatedFilename: destName };
}

/**
 * Physically move a rejected photo (missing timestamp watermark) out of its raw batch
 * folder into `<rejectedRootDir>/<batchFolderName>/<filename>` with collision safety.
 */
async function movePhotoToRejectedFolder({
    sourcePath,
    rejectedRootDir,
    batchFolderName = '',
    preferredFilename,
    sha256,
}) {
    const safeBatchSubdir = String(batchFolderName || '')
        .trim()
        .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
        .replace(/^\.+|\.+$/g, '')
        .slice(0, 120);
    const destDir = safeBatchSubdir
        ? path.resolve(rejectedRootDir, safeBatchSubdir)
        : path.resolve(rejectedRootDir);
    await fsp.mkdir(destDir, { recursive: true });

    const ext = path.extname(preferredFilename || sourcePath) || '.jpg';
    const shortHash = String(sha256 || '').slice(0, 8);
    let destName = path.basename(preferredFilename || sourcePath);
    let destPath = path.join(destDir, destName);

    if (path.resolve(sourcePath) === path.resolve(destPath)) {
        return {
            rejectedFilePath: destPath,
            rejectedFilename: destName,
            relativeSubpath: safeBatchSubdir ? `${safeBatchSubdir}/${destName}` : destName,
        };
    }

    if (fs.existsSync(destPath)) {
        const existingBuf = await fsp.readFile(destPath).catch(() => null);
        const srcBuf = await fsp.readFile(sourcePath);
        if (existingBuf && existingBuf.equals(srcBuf)) {
            await fsp.rm(sourcePath, { force: true }).catch(() => {});
            return {
                rejectedFilePath: destPath,
                rejectedFilename: destName,
                relativeSubpath: safeBatchSubdir ? `${safeBatchSubdir}/${destName}` : destName,
            };
        }
        const base = path.basename(destName, ext);
        let counter = 2;
        while (fs.existsSync(destPath)) {
            const suffix = shortHash ? `${shortHash}_${counter}` : `${counter}`;
            destName = `${base}_${suffix}${ext}`;
            destPath = path.join(destDir, destName);
            counter += 1;
        }
    }

    try {
        await fsp.rename(sourcePath, destPath);
    } catch (err) {
        if (err && err.code === 'EXDEV') {
            const partPath = path.join(destDir, `.${destName}.part`);
            await fsp.copyFile(sourcePath, partPath);
            await fsp.rename(partPath, destPath);
            await fsp.rm(sourcePath, { force: true });
        } else {
            throw err;
        }
    }

    return {
        rejectedFilePath: destPath,
        rejectedFilename: destName,
        relativeSubpath: safeBatchSubdir ? `${safeBatchSubdir}/${destName}` : destName,
    };
}

function buildValidatedManifest(folderName, photos = []) {
    const groupSet = new Set();
    const senderMap = new Map();
    let district = '';
    let village = '';
    let regency = '';
    let province = '';
    let primaryCoords = null;

    const entries = photos.map((p) => {
        const groupName = p.groupName || '';
        if (groupName) groupSet.add(groupName);

        const senderName = p.senderName || '';
        const senderNumber = p.senderNumber || '';
        const senderKey = `${senderName}|${senderNumber || p.sender || ''}`;
        if (!senderMap.has(senderKey)) {
            senderMap.set(senderKey, {
                senderName: senderName || null,
                senderNumber: senderNumber || null,
                displaySender: p.sender || senderNumber || senderName || 'UnknownSender',
            });
        }

        if (!district && p.district) district = p.district;
        if (!village && p.village) village = p.village;
        if (!regency && p.regency) regency = p.regency;
        if (!province && p.province) province = p.province;

        const hasCoords = Number.isFinite(Number(p.photoLat)) && Number.isFinite(Number(p.photoLng));
        const coordObj = hasCoords
            ? {
                lat: Number(p.photoLat),
                lng: Number(p.photoLng),
                formatted: `${Number(p.photoLat).toFixed(6)}, ${Number(p.photoLng).toFixed(6)}`,
                ...(Number.isFinite(Number(p.photoAccuracyM)) ? { accuracyMeters: Number(p.photoAccuracyM) } : {}),
            }
            : null;

        if (!primaryCoords && coordObj) {
            primaryCoords = coordObj;
        }

        return {
            filename: p.validatedFilePath ? path.basename(p.validatedFilePath) : p.filename,
            originalFilename: p.filename,
            validatedFilePath: p.validatedFilePath || '',
            originalBatchFolder: p.folderName || p.batch || '',
            originalFilePath: p.filePath || '',
            senderName: senderName || null,
            senderNumber: senderNumber || null,
            whatsappGroupName: groupName || null,
            photoUploadedAt: p.timestamp || null,
            photoCapturedAt: p.photoCapturedAt || null,
            photoDownloadedAt: p.downloadedAt || null,
            photoValidatedAt: p.validatedAt || null,
            coordinates: coordObj,
            district: p.district || null,
            village: p.village || null,
            regency: p.regency || null,
            province: p.province || null,
            validationStatus: p.validationStatus || 'validated',
            validationSource: p.validationSource || null,
            validationError: p.validationError || null,
            ...(p.sopCategory ? { sopCategory: p.sopCategory } : {}),
            ...(p.sopConfidence !== null && p.sopConfidence !== undefined
                ? { sopConfidence: Number(p.sopConfidence) }
                : {}),
            ...(p.sopSource ? { sopSource: p.sopSource } : {}),
            ...(p.sopReason ? { sopReason: p.sopReason } : {}),
            ...(p.docAudit ? { docAudit: p.docAudit } : {}),
            ...(p.reviewedAt ? { reviewedAt: p.reviewedAt } : {}),
            ...(p.reviewNote ? { reviewNote: p.reviewNote } : {}),
            sha256: p.sha256 || '',
            caption: p.caption || '',
            isDuplicate: Boolean(p.isDuplicate),
            ...(p.driveUrl ? { driveUrl: p.driveUrl } : {}),
        };
    });

    const folderStatus =
        folderName === REJECTED_FOLDER_KEY
            ? 'rejected'
            : folderName === NEEDS_REVIEW_FOLDER
              ? 'needs_review'
              : 'validated';

    return {
        validatedFolder: folderName,
        status: folderStatus,
        district: district || null,
        village: village || null,
        regency: regency || null,
        province: province || null,
        totalPhotos: entries.length,
        whatsappGroups: Array.from(groupSet),
        senders: Array.from(senderMap.values()),
        coordinatesSummary: primaryCoords,
        updatedAt: new Date().toISOString(),
        photos: entries,
    };
}

async function writeValidatedManifest(validatedRootDir, folderName, photos) {
    const destDir =
        folderName === REJECTED_FOLDER_KEY
            ? path.resolve(validatedRootDir)
            : path.resolve(validatedRootDir, folderName);
    await fsp.mkdir(destDir, { recursive: true });
    const manifest = buildValidatedManifest(folderName, photos);
    const finalPath = path.join(destDir, 'manifest.json');
    const tmpPath = path.join(destDir, '.manifest.json.tmp');
    await fsp.writeFile(tmpPath, JSON.stringify(manifest, null, 2), 'utf8');
    await fsp.rename(tmpPath, finalPath);
    return { manifestPath: finalPath, manifest };
}

module.exports = {
    NEEDS_REVIEW_FOLDER,
    REJECTED_FOLDER_KEY,
    DEFAULT_VALIDATED_TEMPLATE,
    DEFAULT_VILLAGE_SNAP_RADIUS_METERS,
    haversineMeters,
    hasTimestampWatermark,
    coordinateCacheKey,
    normalizeAdminSegment,
    renderValidatedFolderName,
    resolveVillageScopeFolder,
    parseWatermarkMetadata,
    LocalOcrEngine,
    extractWatermarkWithGemini,
    reverseGeocode,
    buildSopValidatedFilename,
    copyPhotoToValidatedFolder,
    movePhotoToRejectedFolder,
    buildValidatedManifest,
    writeValidatedManifest,
};
