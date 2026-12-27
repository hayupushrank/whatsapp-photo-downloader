#!/usr/bin/env node
'use strict';

/**
 * Lossless PDF SOP Example Extractor & Local CLIP Model Bootstrapper.
 *
 * Extracts all 37 official example photos (34 required #01-#14 + 3 optional #15 3-ply strips)
 * from DOKUMENTASI_POD_KDMP.pdf into a flat `samples/` directory using the app's canonical
 * `filenamePrefix` + descriptive sub-slot names, and optionally trains the local SOP CLIP
 * prototype head in SQLite (`data/wa_foto.db`) across all 15 categories.
 *
 * Usage:
 *   node scripts/extract-pdf-samples.js --pdf "<path-to-pdf>" [--out samples] [--train] [--required-only]
 */

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const PROJECT_ROOT = path.resolve(__dirname, '..');

/**
 * Canonical 37-photo mapping for the 12-page DOKUMENTASI_POD_KDMP.pdf.
 * Ordered visually per page: top-to-bottom (y descending, 40pt row band), then left-to-right (x ascending).
 *
 * Note on PDF shared XObjects (#11 vs #12):
 * Page 10 (#12 Interior) reuses 3 JPEG objects from Pages 8-9 (#11 Power & Temp).
 * All 37 files are written to `samples/`, while CLIP training assigns those 3 interior-focused
 * visuals exclusively to `12_interior_kelengkapan` (4 samples) and trains `11_unit_menyala_indikator_suhu`
 * on its 5 dedicated powered-on / LED temperature display photos so classes never conflict.
 */
const PDF_SOP_SLOT_SPECS = [
    // Page 1: #01 Kopdes Front & #02 Delivery Truck
    { page: 1, slot: 0, filename: '01_Lokasi_Kopdes_01.jpg', categoryId: '01_lokasi_kopdes', required: true, trainEligible: true },
    { page: 1, slot: 1, filename: '02_Kendaraan_Tiba_01.jpg', categoryId: '02_kendaraan_tiba', required: true, trainEligible: true },

    // Page 2: #03 Cargo in Truck (top) & #04 Unloaded Boxes (bottom)
    { page: 2, slot: 0, filename: '03_Barang_Di_Kendaraan_01.jpg', categoryId: '03_barang_di_kendaraan', required: true, trainEligible: true },
    { page: 2, slot: 1, filename: '04_Barang_Diturunkan_01.jpg', categoryId: '04_barang_diturunkan', required: true, trainEligible: true },

    // Page 3: #05 Freezer SD-616AIC Labels (2 Serial + 2 QR CartonBox)
    { page: 3, slot: 0, filename: '05_Label_Freezer_SD616AIC_01_Serial.jpg', categoryId: '05_label_freezer_sd616aic', required: true, trainEligible: true },
    { page: 3, slot: 1, filename: '05_Label_Freezer_SD616AIC_02_Serial.jpg', categoryId: '05_label_freezer_sd616aic', required: true, trainEligible: true },
    { page: 3, slot: 2, filename: '05_Label_Freezer_SD616AIC_03_QR.jpg', categoryId: '05_label_freezer_sd616aic', required: true, trainEligible: true },
    { page: 3, slot: 3, filename: '05_Label_Freezer_SD616AIC_04_QR.jpg', categoryId: '05_label_freezer_sd616aic', required: true, trainEligible: true },

    // Page 4: #06 Showcase SC-469AI Labels (2 Serial + 2 QR CartonBox)
    { page: 4, slot: 0, filename: '06_Label_Showcase_SC469AI_01_Serial.jpg', categoryId: '06_label_showcase_sc469ai', required: true, trainEligible: true },
    { page: 4, slot: 1, filename: '06_Label_Showcase_SC469AI_02_Serial.jpg', categoryId: '06_label_showcase_sc469ai', required: true, trainEligible: true },
    { page: 4, slot: 2, filename: '06_Label_Showcase_SC469AI_03_QR.jpg', categoryId: '06_label_showcase_sc469ai', required: true, trainEligible: true },
    { page: 4, slot: 3, filename: '06_Label_Showcase_SC469AI_04_QR.jpg', categoryId: '06_label_showcase_sc469ai', required: true, trainEligible: true },

    // Page 5: #07 Goods Handover
    { page: 5, slot: 0, filename: '07_Serah_Terima_Barang_01.jpg', categoryId: '07_serah_terima_barang', required: true, trainEligible: true },

    // Page 6: #08 Documents (BAPB Hal 1, BAPB Hal 2, Surat Jalan AUCMA, Delivery Note WILOG)
    { page: 6, slot: 0, filename: '08_Dokumen_BAPB_Surat_Jalan_01_BAPB_Hal1.jpg', categoryId: '08_dokumen_bapb_surat_jalan', required: true, trainEligible: true },
    { page: 6, slot: 1, filename: '08_Dokumen_BAPB_Surat_Jalan_02_BAPB_Hal2.jpg', categoryId: '08_dokumen_bapb_surat_jalan', required: true, trainEligible: true },
    { page: 6, slot: 2, filename: '08_Dokumen_BAPB_Surat_Jalan_03_SuratJalan_AUCMA.jpg', categoryId: '08_dokumen_bapb_surat_jalan', required: true, trainEligible: true },
    { page: 6, slot: 3, filename: '08_Dokumen_BAPB_Surat_Jalan_04_DeliveryNote_WILOG.jpg', categoryId: '08_dokumen_bapb_surat_jalan', required: true, trainEligible: true },

    // Page 7: #09 Babinsa Signing (top) & #10 All Units Installed (bottom)
    { page: 7, slot: 0, filename: '09_Babinsa_Tanda_Tangan_01.jpg', categoryId: '09_babinsa_tanda_tangan', required: true, trainEligible: true },
    { page: 7, slot: 1, filename: '10_Unit_Terpasang_01.jpg', categoryId: '10_unit_terpasang', required: true, trainEligible: true },

    // Page 8: #11 Powered On & Temp Display — Freezers (4 photos)
    { page: 8, slot: 0, filename: '11_Unit_Menyala_Suhu_01_Freezer1.jpg', categoryId: '11_unit_menyala_indikator_suhu', required: true, trainEligible: false, sharedWith: '12_Interior_Unit_02_Freezer2.jpg' },
    { page: 8, slot: 1, filename: '11_Unit_Menyala_Suhu_02_DisplayFreezer1.jpg', categoryId: '11_unit_menyala_indikator_suhu', required: true, trainEligible: true },
    { page: 8, slot: 2, filename: '11_Unit_Menyala_Suhu_03_Freezer2.jpg', categoryId: '11_unit_menyala_indikator_suhu', required: true, trainEligible: true },
    { page: 8, slot: 3, filename: '11_Unit_Menyala_Suhu_04_DisplayFreezer2.jpg', categoryId: '11_unit_menyala_indikator_suhu', required: true, trainEligible: true },

    // Page 9: #11 Powered On & Temp Display — Showcases (4 photos)
    { page: 9, slot: 0, filename: '11_Unit_Menyala_Suhu_05_Showcase1.jpg', categoryId: '11_unit_menyala_indikator_suhu', required: true, trainEligible: false, sharedWith: '12_Interior_Unit_03_Showcase1.jpg' },
    { page: 9, slot: 1, filename: '11_Unit_Menyala_Suhu_06_DisplayShowcase1.jpg', categoryId: '11_unit_menyala_indikator_suhu', required: true, trainEligible: true },
    { page: 9, slot: 2, filename: '11_Unit_Menyala_Suhu_07_Showcase2.jpg', categoryId: '11_unit_menyala_indikator_suhu', required: true, trainEligible: false, sharedWith: '12_Interior_Unit_04_Showcase2.jpg' },
    { page: 9, slot: 3, filename: '11_Unit_Menyala_Suhu_08_DisplayShowcase2.jpg', categoryId: '11_unit_menyala_indikator_suhu', required: true, trainEligible: true },

    // Page 10: #12 Interior Condition & Racks/Baskets (4 photos)
    { page: 10, slot: 0, filename: '12_Interior_Unit_01_Freezer1.jpg', categoryId: '12_interior_kelengkapan', required: true, trainEligible: true },
    { page: 10, slot: 1, filename: '12_Interior_Unit_02_Freezer2.jpg', categoryId: '12_interior_kelengkapan', required: true, trainEligible: true },
    { page: 10, slot: 2, filename: '12_Interior_Unit_03_Showcase1.jpg', categoryId: '12_interior_kelengkapan', required: true, trainEligible: true },
    { page: 10, slot: 3, filename: '12_Interior_Unit_04_Showcase2.jpg', categoryId: '12_interior_kelengkapan', required: true, trainEligible: true },

    // Page 11: #13 Electrical Setup (top row, 2 photos) & #14 Installation Handover (bottom, 1 photo)
    { page: 11, slot: 0, filename: '13_Instalasi_Listrik_01_Stopkontak_Duct.jpg', categoryId: '13_instalasi_listrik', required: true, trainEligible: true },
    { page: 11, slot: 1, filename: '13_Instalasi_Listrik_02_Antar_Unit.jpg', categoryId: '13_instalasi_listrik', required: true, trainEligible: true },
    { page: 11, slot: 2, filename: '14_Serah_Terima_Instalasi_01.jpg', categoryId: '14_serah_terima_instalasi', required: true, trainEligible: true },

    // Page 12: #15 3-Ply Copy Distribution Strips (3 optional photos)
    { page: 12, slot: 0, filename: '15_Rangkap_3Ply_Dokumen_01_Merah_KDMP.jpg', categoryId: '15_rangkap_dokumen_3_ply', required: false, trainEligible: true },
    { page: 12, slot: 1, filename: '15_Rangkap_3Ply_Dokumen_02_Hijau_AUCMA.jpg', categoryId: '15_rangkap_dokumen_3_ply', required: false, trainEligible: true },
    { page: 12, slot: 2, filename: '15_Rangkap_3Ply_Dokumen_03_Biru_WILOG.jpg', categoryId: '15_rangkap_dokumen_3_ply', required: false, trainEligible: true },
];

/**
 * Parse top-level indirect objects (`N 0 obj ... endobj`) from a PDF Buffer.
 */
function parsePdfObjects(pdfBuffer) {
    const latin1 = pdfBuffer.toString('latin1');
    const objects = new Map();
    const objRegex = /(?:^|[\r\n])(\d+)\s+\d+\s+obj\b/g;
    let match;
    while ((match = objRegex.exec(latin1))) {
        const id = match[1];
        const bodyStart = match.index + match[0].length;
        const bodyEnd = latin1.indexOf('endobj', bodyStart);
        if (bodyEnd === -1) continue;
        objects.set(id, {
            id,
            bodyStart,
            bodyEnd,
            raw: latin1.slice(bodyStart, bodyEnd),
        });
    }
    return objects;
}

/**
 * Extract raw stream Buffer for a parsed PDF object (using numeric /Length when available).
 */
function extractObjectStreamBuffer(pdfBuffer, obj, objects) {
    if (!obj) return null;
    const streamIdx = obj.raw.indexOf('stream');
    if (streamIdx === -1) return null;

    const header = obj.raw.slice(0, streamIdx);
    let dataOffset = streamIdx + 6;
    if (obj.raw[dataOffset] === '\r' && obj.raw[dataOffset + 1] === '\n') {
        dataOffset += 2;
    } else if (obj.raw[dataOffset] === '\n' || obj.raw[dataOffset] === '\r') {
        dataOffset += 1;
    }

    const absStart = obj.bodyStart + dataOffset;
    let declaredLen = null;
    const lenRefMatch = header.match(/\/Length\s+(\d+)\s+\d+\s+R/);
    const lenNumMatch = header.match(/\/Length\s+(\d+)(?!\s+\d+\s+R)/);
    if (lenRefMatch && objects && objects.has(lenRefMatch[1])) {
        const parsed = parseInt(objects.get(lenRefMatch[1]).raw.trim(), 10);
        if (Number.isFinite(parsed) && parsed > 0) declaredLen = parsed;
    } else if (lenNumMatch) {
        const parsed = parseInt(lenNumMatch[1], 10);
        if (Number.isFinite(parsed) && parsed > 0) declaredLen = parsed;
    }

    if (declaredLen !== null && absStart + declaredLen <= obj.bodyEnd) {
        return {
            header,
            buffer: pdfBuffer.subarray(absStart, absStart + declaredLen),
        };
    }

    const endStreamIdx = obj.raw.indexOf('endstream', dataOffset);
    if (endStreamIdx === -1) return null;
    let absEnd = obj.bodyStart + endStreamIdx;
    while (absEnd > absStart && (pdfBuffer[absEnd - 1] === 0x0a || pdfBuffer[absEnd - 1] === 0x0d)) {
        absEnd -= 1;
    }
    return {
        header,
        buffer: pdfBuffer.subarray(absStart, absEnd),
    };
}

/**
 * Resolve page object IDs in exact PDF document order via /Type /Pages /Kids tree.
 */
function resolveOrderedPageIds(objects) {
    const pageRoots = [];
    for (const obj of objects.values()) {
        if (/\/Type\s*\/Pages\b/.test(obj.raw) && !/\/Parent\s+\d+/.test(obj.raw)) {
            pageRoots.push(obj.id);
        }
    }

    const ordered = [];
    const visited = new Set();
    function walk(nodeId) {
        if (!nodeId || visited.has(nodeId) || !objects.has(nodeId)) return;
        visited.add(nodeId);
        const raw = objects.get(nodeId).raw;
        if (/\/Type\s*\/Pages\b/.test(raw)) {
            const kidsMatch = raw.match(/\/Kids\s*\[([\s\S]*?)\]/);
            if (kidsMatch) {
                for (const km of kidsMatch[1].matchAll(/(\d+)\s+\d+\s+R/g)) {
                    walk(km[1]);
                }
            }
            return;
        }
        if (/\/Type\s*\/Page\b(?!s)/.test(raw)) {
            ordered.push(nodeId);
        }
    }

    for (const rootId of pageRoots) {
        walk(rootId);
    }

    if (ordered.length > 0) return ordered;

    // Fallback: collect all /Type /Page objects in ascending numeric order
    return [...objects.values()]
        .filter((o) => /\/Type\s*\/Page\b(?!s)/.test(o.raw))
        .sort((a, b) => Number(a.id) - Number(b.id))
        .map((o) => o.id);
}

/**
 * Extract all visually-ordered embedded JPEG images per page from a PDF Buffer.
 * Visual sorting: top-to-bottom (`y` descending within 40pt row bands), then left-to-right (`x` ascending).
 */
function parsePdfPageImages(pdfBuffer) {
    const objects = parsePdfObjects(pdfBuffer);
    const pageIds = resolveOrderedPageIds(objects);
    const pages = [];

    for (let pageIdx = 0; pageIdx < pageIds.length; pageIdx += 1) {
        const pageId = pageIds[pageIdx];
        const pageObj = objects.get(pageId);
        if (!pageObj) continue;

        // Build /XObject name -> objectId map (handles inline or indirect /XObject dict)
        let xobjSource = pageObj.raw;
        const xobjRefMatch = pageObj.raw.match(/\/XObject\s+(\d+)\s+\d+\s+R/);
        if (xobjRefMatch && objects.has(xobjRefMatch[1])) {
            xobjSource = objects.get(xobjRefMatch[1]).raw;
        }
        const xobjMap = new Map();
        for (const xm of xobjSource.matchAll(/\/([A-Za-z0-9_.-]+)\s+(\d+)\s+\d+\s+R/g)) {
            const targetObj = objects.get(xm[2]);
            if (targetObj && /\/Subtype\s*\/Image\b/.test(targetObj.raw)) {
                xobjMap.set(xm[1], xm[2]);
            }
        }

        // Gather page content streams
        const contentRefIds = [];
        const singleContent = pageObj.raw.match(/\/Contents\s+(\d+)\s+\d+\s+R/);
        const arrayContent = pageObj.raw.match(/\/Contents\s*\[([\s\S]*?)\]/);
        if (arrayContent) {
            for (const cm of arrayContent[1].matchAll(/(\d+)\s+\d+\s+R/g)) {
                contentRefIds.push(cm[1]);
            }
        } else if (singleContent) {
            contentRefIds.push(singleContent[1]);
        }

        let contentText = '';
        for (const cid of contentRefIds) {
            const cObj = objects.get(cid);
            const streamInfo = extractObjectStreamBuffer(pdfBuffer, cObj, objects);
            if (!streamInfo) continue;
            if (/\/Filter\s*\/FlateDecode/.test(streamInfo.header)) {
                contentText += '\n' + zlib.inflateSync(streamInfo.buffer).toString('latin1');
            } else {
                contentText += '\n' + streamInfo.buffer.toString('latin1');
            }
        }

        // Find all `a b c d x y cm` followed by `/ImageName Do` placements
        const placements = [];
        const drawRegex = /([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s+cm[\s\r\n]+\/([A-Za-z0-9_.-]+)\s+Do/g;
        let dm;
        while ((dm = drawRegex.exec(contentText))) {
            const name = dm[7];
            const objId = xobjMap.get(name);
            if (!objId) continue;
            placements.push({
                name,
                objId,
                drawWidth: parseFloat(dm[1]),
                drawHeight: parseFloat(dm[4]),
                x: parseFloat(dm[5]),
                y: parseFloat(dm[6]),
            });
        }

        // Visual reading order: top-to-bottom (y descending, 40pt row tolerance), then left-to-right (x ascending)
        placements.sort((a, b) => {
            if (Math.abs(b.y - a.y) > 40) return b.y - a.y;
            return a.x - b.x;
        });

        const images = [];
        for (const place of placements) {
            const imgObj = objects.get(place.objId);
            const streamInfo = extractObjectStreamBuffer(pdfBuffer, imgObj, objects);
            if (!streamInfo) continue;
            const filterMatch = streamInfo.header.match(/\/Filter\s*(\[[^\]]+\]|\/\w+)/);
            const filter = filterMatch ? filterMatch[1] : '';
            if (!/DCTDecode/.test(filter)) {
                throw new Error(
                    `Unsupported non-JPEG image filter "${filter || 'none'}" on page ${pageIdx + 1} (obj ${place.objId}).`
                );
            }
            const jpegBuf = Buffer.from(streamInfo.buffer);
            // Validate JPEG SOI (FF D8) and EOI (FF D9)
            if (jpegBuf.length < 4 || jpegBuf[0] !== 0xff || jpegBuf[1] !== 0xd8) {
                throw new Error(`Invalid JPEG SOI header on page ${pageIdx + 1} (obj ${place.objId}).`);
            }
            // Trim trailing padding bytes after EOI if any exist
            let endIdx = jpegBuf.length;
            if (!(jpegBuf[endIdx - 2] === 0xff && jpegBuf[endIdx - 1] === 0xd9)) {
                const eoi = jpegBuf.lastIndexOf(Buffer.from([0xff, 0xd9]));
                if (eoi !== -1) endIdx = eoi + 2;
            }
            const cleanJpeg = endIdx === jpegBuf.length ? jpegBuf : jpegBuf.subarray(0, endIdx);
            if (cleanJpeg[cleanJpeg.length - 2] !== 0xff || cleanJpeg[cleanJpeg.length - 1] !== 0xd9) {
                throw new Error(`Invalid JPEG EOI marker on page ${pageIdx + 1} (obj ${place.objId}).`);
            }

            const width = Number(streamInfo.header.match(/\/Width\s+(\d+)/)?.[1] || 0);
            const height = Number(streamInfo.header.match(/\/Height\s+(\d+)/)?.[1] || 0);
            const sha256 = crypto.createHash('sha256').update(cleanJpeg).digest('hex');

            images.push({
                ...place,
                page: pageIdx + 1,
                width,
                height,
                bytes: cleanJpeg.length,
                sha256,
                buffer: cleanJpeg,
            });
        }

        pages.push({
            page: pageIdx + 1,
            pageObjId: pageId,
            images,
        });
    }

    return pages;
}

/**
 * Extract official SOP sample images from DOKUMENTASI_POD_KDMP.pdf into `outDir`.
 */
async function extractSopSamplesFromPdf({
    pdfPath,
    outDir = path.join(PROJECT_ROOT, 'samples'),
    includeOptional = true,
} = {}) {
    if (!pdfPath || !fs.existsSync(pdfPath)) {
        throw new Error(`PDF file not found: ${pdfPath}`);
    }
    const pdfBuffer = await fsp.readFile(pdfPath);
    const pages = parsePdfPageImages(pdfBuffer);
    const pageMap = new Map(pages.map((p) => [p.page, p]));

    const resolvedOutDir = path.resolve(outDir);
    await fsp.mkdir(resolvedOutDir, { recursive: true });

    const specsToExtract = includeOptional
        ? PDF_SOP_SLOT_SPECS
        : PDF_SOP_SLOT_SPECS.filter((s) => s.required);

    const extracted = [];
    for (const spec of specsToExtract) {
        const pageInfo = pageMap.get(spec.page);
        if (!pageInfo || !pageInfo.images[spec.slot]) {
            throw new Error(
                `Missing expected image at page ${spec.page}, slot ${spec.slot} (${spec.filename}). ` +
                    `Found ${pageInfo ? pageInfo.images.length : 0} image(s) on page ${spec.page}.`
            );
        }
        const img = pageInfo.images[spec.slot];
        const targetPath = path.join(resolvedOutDir, spec.filename);
        await fsp.writeFile(targetPath, img.buffer);

        extracted.push({
            filename: spec.filename,
            categoryId: spec.categoryId,
            required: spec.required,
            trainEligible: spec.trainEligible,
            sharedWith: spec.sharedWith || null,
            page: spec.page,
            slot: spec.slot,
            pdfObjectId: img.objId,
            width: img.width,
            height: img.height,
            bytes: img.bytes,
            sha256: img.sha256,
        });
    }

    const manifest = {
        generatedAt: new Date().toISOString(),
        sourcePdf: path.basename(pdfPath),
        totalFiles: extracted.length,
        requiredFiles: extracted.filter((e) => e.required).length,
        optionalFiles: extracted.filter((e) => !e.required).length,
        trainEligibleFiles: extracted.filter((e) => e.trainEligible).length,
        samples: extracted,
    };
    const manifestPath = path.join(resolvedOutDir, 'manifest.json');
    await fsp.writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

    return {
        outDir: resolvedOutDir,
        manifestPath,
        manifest,
        extracted,
    };
}

/**
 * Bootstrap-train the local SOP CLIP prototype head in SQLite using the extracted samples.
 * Strictly idempotent by `sampleRef = "pdf_sample:<filename>"` and preserves existing manual samples.
 */
async function trainSopModelFromSamples({
    samplesDir = path.join(PROJECT_ROOT, 'samples'),
    manifestEntries = null,
    storage = null,
    classifier = null,
    dbPath = null,
} = {}) {
    const resolvedDir = path.resolve(samplesDir);
    let entries = manifestEntries;
    if (!Array.isArray(entries)) {
        const manifestPath = path.join(resolvedDir, 'manifest.json');
        if (!fs.existsSync(manifestPath)) {
            throw new Error(`Sample manifest not found: ${manifestPath}`);
        }
        const parsed = JSON.parse(await fsp.readFile(manifestPath, 'utf8'));
        entries = Array.isArray(parsed?.samples) ? parsed.samples : [];
    }

    let ownedStorage = false;
    let activeStorage = storage;
    if (!activeStorage) {
        const { StateStorage } = require('../src/storage/StateStorage');
        activeStorage = dbPath ? new StateStorage(dbPath) : new StateStorage();
        await activeStorage.init();
        ownedStorage = true;
    }

    try {
        let activeClassifier = classifier;
        if (!activeClassifier) {
            const { SopPhotoClassifier } = require('../src/services/sopVisionClassifier');
            activeClassifier = new SopPhotoClassifier({
                storage: activeStorage,
                logFn: (lvl, msg) => console.log(`[${String(lvl).toUpperCase()}] ${msg}`),
            });
        }

        const existingSamples = activeStorage.getSopTrainingSamples();
        const existingRefs = new Set(existingSamples.map((s) => String(s.sampleRef || '').trim()).filter(Boolean));

        let trainedCount = 0;
        let skippedExisting = 0;
        let skippedShared = 0;
        const perCategory = {};

        for (const entry of entries) {
            if (!entry.trainEligible) {
                skippedShared += 1;
                continue;
            }
            const sampleRef = `pdf_sample:${entry.filename}`;
            if (existingRefs.has(sampleRef)) {
                skippedExisting += 1;
                continue;
            }
            const filePath = path.join(resolvedDir, entry.filename);
            const buf = await fsp.readFile(filePath);
            await activeClassifier.addTrainingSampleFromBuffer({
                imageBuffer: buf,
                categoryId: entry.categoryId,
                source: 'pdf_sample',
                sampleRef,
            });
            existingRefs.add(sampleRef);
            trainedCount += 1;
            perCategory[entry.categoryId] = (perCategory[entry.categoryId] || 0) + 1;
        }

        const finalSummary = activeClassifier.syncTrainedSamplesFromStorage();
        return {
            trainedCount,
            skippedExisting,
            skippedShared,
            perCategory,
            ...finalSummary,
        };
    } finally {
        if (ownedStorage && activeStorage && typeof activeStorage.close === 'function') {
            activeStorage.close();
        }
    }
}

function parseCliArgs(argv) {
    const args = {
        pdf: '',
        out: path.join(PROJECT_ROOT, 'samples'),
        train: false,
        requiredOnly: false,
        dbPath: '',
    };
    for (let i = 0; i < argv.length; i += 1) {
        const token = argv[i];
        if (token === '--pdf' && argv[i + 1]) {
            args.pdf = argv[++i];
        } else if (token === '--out' && argv[i + 1]) {
            args.out = argv[++i];
        } else if (token === '--db' && argv[i + 1]) {
            args.dbPath = argv[++i];
        } else if (token === '--train') {
            args.train = true;
        } else if (token === '--required-only') {
            args.requiredOnly = true;
        }
    }
    return args;
}

async function main() {
    const args = parseCliArgs(process.argv.slice(2));
    if (!args.pdf) {
        console.error(
            'Usage: node scripts/extract-pdf-samples.js --pdf "<path-to-DOKUMENTASI_POD_KDMP.pdf>" [--out samples] [--train] [--required-only]'
        );
        process.exit(1);
    }

    const result = await extractSopSamplesFromPdf({
        pdfPath: args.pdf,
        outDir: args.out,
        includeOptional: !args.requiredOnly,
    });
    console.log(
        `Extracted ${result.extracted.length} image(s) (${result.manifest.requiredFiles} required, ` +
            `${result.manifest.optionalFiles} optional) into ${result.outDir}`
    );

    if (args.train) {
        console.log('Bootstrapping local SOP CLIP prototype classifier from extracted samples...');
        const trainResult = await trainSopModelFromSamples({
            samplesDir: result.outDir,
            manifestEntries: result.extracted,
            dbPath: args.dbPath || null,
        });
        console.log(
            `CLIP training complete: added ${trainResult.trainedCount} sample(s), ` +
                `skipped ${trainResult.skippedExisting} existing + ${trainResult.skippedShared} shared duplicate(s). ` +
                `Total DB samples: ${trainResult.totalSamples} across ${trainResult.trainedCategories} category(ies).`
        );
        console.log('Counts by category:', JSON.stringify(trainResult.countsByCategory, null, 2));
    }
}

if (require.main === module) {
    main().catch((err) => {
        console.error('extract-pdf-samples failed:', err);
        process.exit(1);
    });
}

module.exports = {
    PDF_SOP_SLOT_SPECS,
    parsePdfObjects,
    parsePdfPageImages,
    extractSopSamplesFromPdf,
    trainSopModelFromSamples,
};
