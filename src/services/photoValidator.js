const os = require('os');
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

const WATER_BODY_RE =
    /^(?:laut|selat|samudra|samudera|teluk|perairan)\b|\b(?:sea|ocean|strait|gulf|bay|channel|waters)$/i;

function isWaterBodyName(raw) {
    const s = String(raw || '').trim();
    if (!s) return false;
    return WATER_BODY_RE.test(s);
}

function sanitizeAdminField(raw) {
    const s = String(raw || '').trim();
    if (!s || isWaterBodyName(s)) return '';
    return s;
}

function normalizeAdminSegment(raw) {
    let s = sanitizeAdminField(raw);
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

function renderValidatedFolderName(
    template,
    { district, village, regency } = {},
    { allowIncomplete = false } = {}
) {
    const tpl = String(template || '').trim() || DEFAULT_VALIDATED_TEMPLATE;
    const d = normalizeAdminSegment(district);
    const v = normalizeAdminSegment(village);
    const r = normalizeAdminSegment(regency);

    if (!d && !v) {
        return NEEDS_REVIEW_FOLDER;
    }

    // Never auto-generate KDKMP_*_UNKNOWN or KDKMP_UNKNOWN_* folders when required parts are missing
    if (!allowIncomplete) {
        if (/\{village\}/i.test(tpl) && !v) {
            return NEEDS_REVIEW_FOLDER;
        }
        if (/\{district\}/i.test(tpl) && !d && !r) {
            return NEEDS_REVIEW_FOLDER;
        }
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
            let latToken = sanitizeOcrNumberToken(m[1]);
            const lngToken = sanitizeOcrNumberToken(m[2]);

            // Recover a negative latitude sign split onto the previous line by OCR
            // (e.g. "E-\n4.290032,+122.194793" -> "-4.290032")
            if (!/^[+-]/.test(latToken) && typeof m.index === 'number' && m.index > 0) {
                const matchStartInText = m.index + m[0].indexOf(m[1]);
                const prefixSlice = text.slice(Math.max(0, matchStartInText - 6), matchStartInText);
                if (/[-–—]\s*$/.test(prefixSlice)) {
                    latToken = `-${latToken}`;
                }
            }

            const parsedLat = parseFloat(latToken);
            const parsedLng = parseFloat(lngToken);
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
        `(\\d{1,2}\\s+${MONTHS}\\s+\\d{4})\\s*(?:[•·|\\-,]|\\bat\\b)?\\s*(\\d{1,2}[:.]\\d{2}(?:[:.]\\d{2})?(?:\\s*(?:WIB|WITA|WIT|AM|PM))?)`,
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
    } else {
        // Watermark hashtag regency hint (e.g. "#Konawe Selatan", "#Cirebon")
        const hashLocMatch = text.match(
            /#([A-Z][a-z]+(?:\s+(?:Selatan|Utara|Timur|Barat|Tengah|Tenggara|Daya|Kota|Kab|[A-Z][a-z]+)){0,2})\b/
        );
        if (hashLocMatch && !/^(?:speed|altitude|index|note|gps|map|camera|timestamp)/i.test(hashLocMatch[1])) {
            regency = String(hashLocMatch[1] || '').trim();
        }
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
 * Reusable local OCR worker pool backed by `tesseract.js` (WASM, zero native dependencies).
 * Spawns workers lazily up to `poolSize` so concurrent validation / bulk re-classification
 * requests run in parallel without blocking each other.
 */
class LocalOcrEngine {
    constructor({
        cachePath = resolveTessdataDir(),
        workerFactory = null,
        poolSize = Math.min(3, Math.max(2, Math.floor((os.cpus()?.length || 2) / 2))),
    } = {}) {
        this.cachePath = cachePath;
        this._workerFactory = workerFactory;
        this.poolSize = Math.max(1, Number(poolSize) || 2);
        this._allWorkers = [];
        this._idleWorkers = [];
        this._waiters = [];
        this._creatingCount = 0;
        this._terminated = false;
    }

    async _createOneWorker() {
        if (typeof this._workerFactory === 'function') {
            return this._workerFactory();
        }
        await fsp.mkdir(this.cachePath, { recursive: true });
        const { createWorker } = require('tesseract.js');
        return createWorker('eng', 1, {
            cachePath: this.cachePath,
            logger: () => {},
        });
    }

    async _acquireWorker() {
        this._terminated = false;
        if (this._idleWorkers.length > 0) {
            return this._idleWorkers.pop();
        }
        if (this._allWorkers.length + this._creatingCount < this.poolSize) {
            this._creatingCount += 1;
            try {
                const worker = await this._createOneWorker();
                this._creatingCount -= 1;
                if (this._terminated) {
                    await worker.terminate().catch(() => {});
                    throw new Error('OCR worker pool terminated during initialization.');
                }
                this._allWorkers.push(worker);
                return worker;
            } catch (err) {
                this._creatingCount -= 1;
                throw err;
            }
        }
        return new Promise((resolve, reject) => {
            this._waiters.push({ resolve, reject });
        });
    }

    _releaseWorker(worker) {
        if (!worker) return;
        if (this._terminated) {
            worker.terminate().catch(() => {});
            return;
        }
        if (this._waiters.length > 0) {
            const next = this._waiters.shift();
            next.resolve(worker);
            return;
        }
        this._idleWorkers.push(worker);
    }

    /**
     * Run OCR on the bottom 40% watermark band first, then top 30% band, and finally
     * full-image fallback if neither band yielded GPS coordinates or district/village text.
     */
    async extractWatermark(imageBuffer, { forceFullImage = false } = {}) {
        const worker = await this._acquireWorker();
        try {
            const dims = parseImageDimensions(imageBuffer);

            let bottomText = '';
            let topText = '';

            if (!forceFullImage && dims && dims.width >= 100 && dims.height >= 100) {
                const top = Math.floor(dims.height * 0.6);
                const height = Math.max(40, dims.height - top);
                const bottomRes = await worker.recognize(imageBuffer, {
                    rectangle: { left: 0, top, width: dims.width, height },
                });
                bottomText = (bottomRes && bottomRes.data && bottomRes.data.text) || '';
                const parsedBottom = parseWatermarkMetadata(bottomText);
                if (parsedBottom.lat !== null || parsedBottom.district || parsedBottom.village) {
                    return { ...parsedBottom, fullImageScanned: false };
                }

                const topHeight = Math.max(40, Math.floor(dims.height * 0.3));
                const topRes = await worker.recognize(imageBuffer, {
                    rectangle: { left: 0, top: 0, width: dims.width, height: topHeight },
                });
                topText = (topRes && topRes.data && topRes.data.text) || '';
                const parsedTop = parseWatermarkMetadata(`${topText}\n${bottomText}`);
                if (parsedTop.lat !== null || parsedTop.district || parsedTop.village) {
                    return { ...parsedTop, fullImageScanned: false };
                }
            }

            // Full-image pass (fallback or forced for Kopdes building signage)
            const fullRes = await worker.recognize(imageBuffer);
            const fullText = (fullRes && fullRes.data && fullRes.data.text) || '';
            return {
                ...parseWatermarkMetadata(fullText || `${topText}\n${bottomText}`),
                fullImageScanned: true,
            };
        } finally {
            this._releaseWorker(worker);
        }
    }

    async terminate() {
        this._terminated = true;
        while (this._waiters.length > 0) {
            const waiter = this._waiters.shift();
            waiter.reject(new Error('OCR worker pool terminated.'));
        }
        const toClose = [...this._allWorkers];
        this._allWorkers = [];
        this._idleWorkers = [];
        await Promise.all(
            toClose.map((w) =>
                w && typeof w.terminate === 'function' ? w.terminate().catch(() => {}) : Promise.resolve()
            )
        );
    }
}

async function extractWatermarkWithGemini(imageBuffer, mimeType, apiKey, fetchImpl = globalThis.fetch) {
    const prompt =
        'Read the camera timestamp/location watermark printed on this photo (if any), AND if a "KOPERASI MERAH PUTIH / KOPDESKEL / DESA ..." building sign is visible, read the village name on the sign into kopdesSignVillage. ' +
        'Return strict JSON with keys: ' +
        '{"lat": number|null, "lng": number|null, "accuracyMeters": number|null, ' +
        '"captureTimestamp": string|null, "district": string, "village": string, "regency": string, "province": string, "kopdesSignVillage": string}. ' +
        'If there is no watermark or building sign text, return nulls and empty strings.';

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
    const kopdesSignVillage = sanitizeAdminField(parsed.kopdesSignVillage);
    return {
        lat,
        lng,
        accuracyMeters: Number.isFinite(Number(parsed.accuracyMeters)) ? Number(parsed.accuracyMeters) : null,
        captureTimestamp: parsed.captureTimestamp ? String(parsed.captureTimestamp).trim() : null,
        district: sanitizeAdminField(parsed.district),
        village: sanitizeAdminField(parsed.village),
        regency: sanitizeAdminField(parsed.regency),
        province: sanitizeAdminField(parsed.province),
        kopdesSignVillage,
        rawAddress: [parsed.village, parsed.district, parsed.regency, parsed.province].filter(Boolean).join(', '),
        rawText: kopdesSignVillage ? `KOPERASI MERAH PUTIH DESA ${kopdesSignVillage}` : '',
    };
}

/**
 * Extract village/district from a "KOPERASI MERAH PUTIH / KOP DES KEL" building front sign
 * (e.g. "KOP DES KEL MERAH PUTIH\nKOPERASI\nMERAH PUTIH\nDESA IWOI MENDORO" -> { village: "IWOI MENDORO", district: "" }).
 */
function extractKopdesSignLocation(rawText) {
    const text = String(rawText || '').replace(/\r\n/g, '\n').trim();
    if (!text) return { village: '', district: '', matchedSign: false };

    const hasKopdesSignHeader =
        /\b(?:KOPERASI(?:\s+(?:DESA|KELURAHAN))?\s+MERAH\s+PUTIH|KOP\s*DES\s*KEL|KOPDES(?:KEL)?(?:\s+MERAH\s+PUTIH)?|MERAH\s+PUTIH)\b/i.test(
            text
        );
    if (!hasKopdesSignHeader) {
        return { village: '', district: '', matchedSign: false };
    }

    const cleanSignName = (s) =>
        String(s || '')
            .replace(/\b(?:kecamatan|kec\.?|kabupaten|kab\.?|kota|provinsi|prov\.?|merah\s+putih|koperasi|kopdes.*)\b.*$/i, '')
            .replace(/[^A-Za-z\s'-]+.*$/, '')
            .replace(/\s+/g, ' ')
            .trim();

    let village = '';
    let district = '';

    const signDesaMatch = text.match(
        /(?:MERAH\s+PUTIH|KOPERASI|KOP\s*DES\s*KEL)[\s\S]{0,120}?\b(?:DESA|DS\.?|KELURAHAN|KEL\.?)\s+([A-Za-z][A-Za-z\s'-]{1,45})/i
    );
    if (signDesaMatch) {
        village = cleanSignName(signDesaMatch[1].split('\n')[0]);
    } else {
        const fallbackDesa = text.match(/^\s*(?:DESA|KELURAHAN)\s+([A-Za-z][A-Za-z\s'-]{1,45})/im);
        if (fallbackDesa) {
            village = cleanSignName(fallbackDesa[1]);
        }
    }

    const signKecMatch = text.match(/\b(?:KECAMATAN|KEC\.?)\s+([A-Za-z][A-Za-z\s'-]{1,45})/i);
    if (signKecMatch) {
        district = cleanSignName(signKecMatch[1].split('\n')[0]);
    }

    const cleanV = sanitizeAdminField(village);
    const cleanD = sanitizeAdminField(district);
    return {
        village: cleanV,
        district: cleanD,
        matchedSign: Boolean(cleanV || cleanD),
    };
}

/**
 * Extract Indonesian village/district hints from WhatsApp captions such as:
 *   - "KDMP DESA TIRTA MARTANI NAMA : MUH IMAN DT 8227 KE HP: 0812..." -> { village: "TIRTA MARTANI", district: "" }
 *   - "KDKMP_Gintungkidul_Ciwaringin" -> { village: "Gintungkidul", district: "Ciwaringin" }
 *   - "Desa Tirta Martani, Kec. Baito" -> { village: "Tirta Martani", district: "Baito" }
 */
function extractLocationHintFromCaption(caption) {
    const raw = String(caption || '').replace(/\r\n/g, '\n').trim();
    if (!raw) return { village: '', district: '' };

    const STOP_TAIL_RE =
        /\b(?:nama|hp|no\.?\s*hp|telp|wa|status|driver|supir|sopir|unit|tgl|tanggal|nik|ket|keterangan|done|selesai|terkirim|kendaraan|nopol|plat|dt|b|d|e|f|g|h|k|l|n|r|s|t|w|z)\b.*$/i;

    const cleanPlace = (s) =>
        String(s || '')
            .replace(STOP_TAIL_RE, '')
            .replace(/[:;,()[\]\d].*$/, '')
            .replace(/\s+/g, ' ')
            .trim();

    let village = '';
    let district = '';

    // 1. Explicit "Desa / Kelurahan <name>" and/or "Kec. / Kecamatan <name>"
    const desaMatch = raw.match(/\b(?:DESA|DS\.?|KELURAHAN|KEL\.?)\s+([A-Za-z][A-Za-z\s'-]{1,48})/i);
    if (desaMatch) {
        village = cleanPlace(desaMatch[1]);
    }
    const kecMatch = raw.match(/\b(?:KECAMATAN|KEC\.?)\s+([A-Za-z][A-Za-z\s'-]{1,48})/i);
    if (kecMatch) {
        district = cleanPlace(kecMatch[1]);
    }

    // 2. Underscore pattern: KDKMP_<Village>_<District> or KDMP_<Village>_<District>
    if (!village && !district) {
        const tagMatch = raw.match(/\bKDK?MP[_-]([A-Za-z][A-Za-z0-9-]+)[_-]([A-Za-z][A-Za-z0-9-]+)\b/i);
        if (tagMatch) {
            village = tagMatch[1].replace(/[-_]+/g, ' ').trim();
            district = tagMatch[2].replace(/[-_]+/g, ' ').trim();
        }
    }

    return {
        village: sanitizeAdminField(village),
        district: sanitizeAdminField(district),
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

function buildGeoFetchInit(extra = {}, timeoutMs = 12000) {
    const init = { ...extra };
    if (typeof AbortSignal?.timeout === 'function' && timeoutMs > 0) {
        init.signal = AbortSignal.timeout(timeoutMs);
    }
    return init;
}

async function _lookupCoordinateOnce({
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
        const cachedDist = sanitizeAdminField(cached?.district);
        const cachedVill = sanitizeAdminField(cached?.village);
        if (cached && (cachedDist || cachedVill)) {
            return {
                ...cached,
                district: cachedDist,
                village: cachedVill,
                regency: sanitizeAdminField(cached.regency),
                province: sanitizeAdminField(cached.province),
                fromCache: true,
            };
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
        const res = await fetchImpl(url, buildGeoFetchInit());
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
        const nomRes = await fetchImpl(
            nomUrl,
            buildGeoFetchInit({
                headers: { 'User-Agent': 'WADriveBatcher/1.0 (local-photo-validator)' },
            })
        );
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
                const bdcRes = await fetchImpl(bdcUrl, buildGeoFetchInit());
                if (bdcRes.ok) {
                    const bdc = await bdcRes.json();
                    const bdcLocality = sanitizeAdminField(bdc.locality);
                    const adminList = Array.isArray(bdc.localityInfo?.administrative)
                        ? bdc.localityInfo.administrative
                        : [];
                    const lvl6or7 = adminList.find((a) => a.adminLevel === 7 || a.adminLevel === 6);
                    if (bdcLocality && bdcLocality.toLowerCase() !== village.toLowerCase()) {
                        district = bdcLocality;
                    } else if (lvl6or7?.name) {
                        district = sanitizeAdminField(lvl6or7.name);
                    }
                    if (!regency) {
                        const lvl5 = adminList.find((a) => a.adminLevel === 5);
                        if (lvl5?.name) regency = sanitizeAdminField(lvl5.name);
                    }
                    if (!province && bdc.principalSubdivision) {
                        province = sanitizeAdminField(bdc.principalSubdivision);
                    }
                    provider = provider ? `${provider}+bigdatacloud` : 'bigdatacloud';
                }
            } catch {
                // Non-fatal fallback
            }
        }

        district = sanitizeAdminField(district.replace(/^(?:Kecamatan|Kec\.?)\s+/i, '').trim());
        village = sanitizeAdminField(village.replace(/^(?:Desa|Kelurahan|Kel\.?|Dusun|Blok)\s+/i, '').trim());
        regency = sanitizeAdminField(regency);
        province = sanitizeAdminField(province);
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

async function reverseGeocode({
    lat,
    lng,
    googleMapsApiKey = '',
    storage = null,
    fetchImpl = globalThis.fetch,
    skipRateLimit = false,
}) {
    const primary = await _lookupCoordinateOnce({
        lat,
        lng,
        googleMapsApiKey,
        storage,
        fetchImpl,
        skipRateLimit,
    });

    // Smart Indonesian hemisphere sign-flip recovery:
    // If OCR dropped '-' from a southern-hemisphere latitude (e.g. +4.290032, 122.194793 -> Laut Sulawesi),
    // the primary lookup lands in open water (no valid district or village). Probe (-lat, lng) once;
    // real northern-hemisphere cities (Aceh, Medan, Manado, Tarakan) succeed on primary and never flip!
    const numLat = Number(lat);
    const numLng = Number(lng);
    const isPositiveIndonesiaBand =
        Number.isFinite(numLat) &&
        Number.isFinite(numLng) &&
        numLat > 0.05 &&
        numLat <= 11.5 &&
        numLng >= 94 &&
        numLng <= 142;

    if (!primary.district && !primary.village && isPositiveIndonesiaBand) {
        try {
            const flippedLat = Number((-Math.abs(numLat)).toFixed(6));
            const south = await _lookupCoordinateOnce({
                lat: flippedLat,
                lng: numLng,
                googleMapsApiKey,
                storage,
                fetchImpl,
                skipRateLimit,
            });
            if (south.district || south.village) {
                return {
                    ...south,
                    lat: flippedLat,
                    lng: numLng,
                    signFlipped: true,
                };
            }
        } catch {
            // Fall back cleanly to primary empty result
        }
    }

    return primary;
}

/**
 * Forward-geocode an Indonesian Desa/Kecamatan hint (from WhatsApp caption or OCR)
 * when GPS reverse geocoding is unavailable or incomplete.
 */
async function forwardGeocodeIndonesianPlace({
    village = '',
    district = '',
    regency = '',
    googleMapsApiKey = '',
    fetchImpl = globalThis.fetch,
    skipRateLimit = false,
} = {}) {
    const v = sanitizeAdminField(village);
    const d = sanitizeAdminField(district);
    const r = sanitizeAdminField(regency);
    if (!v && !d) return null;

    const queryParts = [
        v ? `Desa ${v}` : '',
        d ? `Kecamatan ${d}` : '',
        r || '',
        'Indonesia',
    ].filter(Boolean);
    const query = queryParts.join(', ');

    const gmapsKey = String(googleMapsApiKey || '').trim();
    if (gmapsKey) {
        const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(
            query
        )}&region=id&language=id&key=${encodeURIComponent(gmapsKey)}`;
        const res = await fetchImpl(url, buildGeoFetchInit());
        if (!res.ok) return null;
        const data = await res.json();
        const first = Array.isArray(data.results) ? data.results[0] : null;
        if (!first) return null;
        let outDist = '';
        let outVill = '';
        let outReg = '';
        let outProv = '';
        for (const comp of first.address_components || []) {
            const types = comp.types || [];
            if (types.includes('administrative_area_level_4') && !outVill) outVill = comp.long_name;
            else if (types.includes('administrative_area_level_3') && !outDist) outDist = comp.long_name;
            else if (types.includes('administrative_area_level_2') && !outReg) outReg = comp.long_name;
            else if (types.includes('administrative_area_level_1') && !outProv) outProv = comp.long_name;
        }
        const loc = first.geometry?.location;
        return {
            lat: loc && Number.isFinite(Number(loc.lat)) ? Number(loc.lat) : null,
            lng: loc && Number.isFinite(Number(loc.lng)) ? Number(loc.lng) : null,
            district: sanitizeAdminField(outDist.replace(/^(?:Kecamatan|Kec\.?)\s+/i, '').trim()),
            village: sanitizeAdminField(outVill.replace(/^(?:Desa|Kelurahan|Kel\.?)\s+/i, '').trim()),
            regency: sanitizeAdminField(outReg),
            province: sanitizeAdminField(outProv),
            provider: 'google-maps-forward',
        };
    }

    const runNominatimQuery = async (q) => {
        if (!skipRateLimit) {
            await politeNominatimWait();
        }
        const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=id&addressdetails=1&limit=3&accept-language=id&q=${encodeURIComponent(
            q
        )}`;
        const res = await fetchImpl(
            url,
            buildGeoFetchInit({
                headers: { 'User-Agent': 'WADriveBatcher/1.0 (local-photo-validator)' },
            })
        );
        if (!res.ok) return [];
        const data = await res.json();
        return Array.isArray(data) ? data : [];
    };

    let rows = await runNominatimQuery(query);
    if (rows.length === 0 && r) {
        const fallbackQuery = [v ? `Desa ${v}` : '', d ? `Kecamatan ${d}` : '', 'Indonesia']
            .filter(Boolean)
            .join(', ');
        rows = await runNominatimQuery(fallbackQuery);
    }
    if (rows.length === 0) return null;

    // Prefer a result that carries village/municipality/district details
    const best =
        rows.find((row) => row?.address && (row.address.village || row.address.municipality || row.address.city_district)) ||
        rows[0];
    const addr = best.address || {};
    const outVill = sanitizeAdminField(
        String(addr.village || addr.suburb || addr.hamlet || v || '')
            .replace(/^(?:Desa|Kelurahan|Kel\.?|Dusun|Blok)\s+/i, '')
            .trim()
    );
    const outDist = sanitizeAdminField(
        String(addr.municipality || addr.city_district || addr.district || d || '')
            .replace(/^(?:Kecamatan|Kec\.?)\s+/i, '')
            .trim()
    );
    const outReg = sanitizeAdminField(String(addr.county || addr.city || addr.town || r || '').trim());
    const outProv = sanitizeAdminField(String(addr.state || '').trim());

    if (!outDist && !outVill) return null;

    return {
        lat: Number.isFinite(Number(best.lat)) ? Number(Number(best.lat).toFixed(6)) : null,
        lng: Number.isFinite(Number(best.lon)) ? Number(Number(best.lon).toFixed(6)) : null,
        district: outDist,
        village: outVill,
        regency: outReg,
        province: outProv,
        provider: 'nominatim-forward',
    };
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

function sanitizeRejectedSubdir(batchFolderName = '') {
    return String(batchFolderName || '')
        .trim()
        .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
        .replace(/^\.+|\.+$/g, '')
        .slice(0, 120);
}

/**
 * Atomically write a quarantined photo buffer directly into `<rejectedRootDir>/<batchFolderName>/<filename>`.
 */
async function writeBufferToRejectedFolder({ buffer, filename, batchFolderName = '', rejectedRootDir }) {
    const safeBatchSubdir = sanitizeRejectedSubdir(batchFolderName);
    const destDir = safeBatchSubdir
        ? path.resolve(rejectedRootDir, safeBatchSubdir)
        : path.resolve(rejectedRootDir);
    await fsp.mkdir(destDir, { recursive: true });
    const safeName = path.basename(filename);
    const destPath = path.join(destDir, safeName);
    const partPath = path.join(destDir, `.${safeName}.part`);
    await fsp.writeFile(partPath, buffer);
    await fsp.rename(partPath, destPath);
    return {
        rejectedFilePath: destPath,
        rejectedFilename: safeName,
        relativeSubpath: safeBatchSubdir ? `${safeBatchSubdir}/${safeName}` : safeName,
    };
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
    const safeBatchSubdir = sanitizeRejectedSubdir(batchFolderName);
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
    isWaterBodyName,
    sanitizeAdminField,
    normalizeAdminSegment,
    renderValidatedFolderName,
    resolveVillageScopeFolder,
    extractLocationHintFromCaption,
    extractKopdesSignLocation,
    parseWatermarkMetadata,
    LocalOcrEngine,
    extractWatermarkWithGemini,
    reverseGeocode,
    forwardGeocodeIndonesianPlace,
    buildSopValidatedFilename,
    copyPhotoToValidatedFolder,
    writeBufferToRejectedFolder,
    movePhotoToRejectedFolder,
    buildValidatedManifest,
    writeValidatedManifest,
};
