/**
 * Canonical KDKMP / WILOG / AUCMA 2-Document SOP Criteria Specification.
 *
 * Learned directly from:
 * - Document 1 (4 pages): WILOG Delivery Note, Surat Jalan AUCMA, and BAPB (PT Agrinas Pangan Nusantara)
 *   document filling, signature, wet-stamp, date, and 3-ply copy compliance rules.
 * - Document 2 (12 pages): 14 required field delivery & installation photo categories (with AUCMA GPS/timestamp watermark).
 */

const NON_SOP_CATEGORY_ID = 'non_sop';

const DEFAULT_SOP_CATEGORIES = [
    {
        id: '01_lokasi_kopdes',
        code: '01',
        label: '01. Lokasi Kopdes & Papan Nama',
        shortLabel: '#01 Kopdes Front',
        filenamePrefix: '01_Lokasi_Kopdes',
        minExpectedCount: 1,
        conditional: false,
        description: 'Foto depan lokasi kopdes, papan nama (KOPERASI MERAH PUTIH) dan bangunannya (1 foto).',
        ocrKeywords: ['KOPERASI MERAH PUTIH', 'KOPDES', 'KOP DES KEL'],
        clipPrompts: [
            'close-up or exterior photo of red and white Koperasi Merah Putih Kopdeskel logo signboard mounted on a painted wall or building facade',
            'front exterior photo of Indonesian Koperasi Merah Putih village cooperative building with large signboard outdoors',
            'outdoor facade of Indonesian village cooperative office building with Koperasi Merah Putih wall signage',
        ],
    },
    {
        id: '02_kendaraan_tiba',
        code: '02',
        label: '02. Kendaraan Saat Tiba (Nopol)',
        shortLabel: '#02 Delivery Truck',
        filenamePrefix: '02_Kendaraan_Tiba',
        minExpectedCount: 1,
        conditional: false,
        description: 'Foto kendaraan pengiriman saat tiba: nomor polisi dan lokasi penerimaan terlihat (1 foto).',
        ocrKeywords: [],
        clipPrompts: [
            'delivery pickup truck or commercial cargo van parked at building entrance showing front license plate',
            'small black or white delivery truck with blue tarp parked outside warehouse or shop',
        ],
    },
    {
        id: '03_barang_di_kendaraan',
        code: '03',
        label: '03. Barang di Kendaraan Sebelum Bongkar',
        shortLabel: '#03 Cargo in Truck',
        filenamePrefix: '03_Barang_Di_Kendaraan',
        minExpectedCount: 1,
        conditional: false,
        description: 'Foto barang sebelum dibongkar: kondisi kemasan kardus dan susunan barang di kendaraan (1 foto).',
        ocrKeywords: [],
        clipPrompts: [
            'tall brown AUCMA cardboard appliance boxes stacked inside the cargo bed of a delivery pickup truck',
            'large brown refrigerator and freezer cartons loaded on the back of a delivery truck before unloading',
        ],
    },
    {
        id: '04_barang_diturunkan',
        code: '04',
        label: '04. Seluruh Barang Setelah Diturunkan',
        shortLabel: '#04 Unloaded Boxes',
        filenamePrefix: '04_Barang_Diturunkan',
        minExpectedCount: 1,
        conditional: false,
        description: 'Foto seluruh barang setelah diturunkan: 2 freezer dan 2 showcase dalam kardus (1 foto).',
        ocrKeywords: ['CHEST SHOWCASE', 'SHOWCASE COOLER'],
        clipPrompts: [
            'multiple large brown AUCMA cardboard appliance cartons (2 chest freezers and 2 upright showcases) standing together indoors on floor',
            'unloaded brown cardboard boxes for commercial freezers and chillers lined up inside a room',
        ],
    },
    {
        id: '05_label_freezer_sd616aic',
        code: '05',
        label: '05. Label Seri & QR Freezer (SD-616AIC)',
        shortLabel: '#05 Freezer Label/QR',
        filenamePrefix: '05_Label_Freezer_SD616AIC',
        minExpectedCount: 4,
        conditional: false,
        description: 'Foto label seri freezer SD-616AIC dan QR carton box terbaca jelas (4 foto: 2 nomor seri + 2 QR carton box).',
        ocrKeywords: ['SD-616AIC', 'SD616AIC', '78184-10', '78184'],
        clipPrompts: [
            'close-up photo of white barcode serial number sticker SD-616AIC attached to a brown cardboard carton box',
            'close-up photo of square black QR code sticker printed on a brown cardboard freezer carton box',
        ],
    },
    {
        id: '06_label_showcase_sc469ai',
        code: '06',
        label: '06. Label Seri & QR Showcase (SC-469AI)',
        shortLabel: '#06 Showcase Label/QR',
        filenamePrefix: '06_Label_Showcase_SC469AI',
        minExpectedCount: 4,
        conditional: false,
        description: 'Foto label seri showcase SC-469AI dan QR carton box terbaca jelas (4 foto: 2 nomor seri + 2 QR carton box).',
        ocrKeywords: ['SC-469AI', 'SC469AI', '78185-10', '78185'],
        clipPrompts: [
            'close-up photo of white barcode serial number sticker SC-469AI attached to a brown cardboard carton box',
            'close-up photo of square black QR code sticker labeled SC-469AI on a brown cardboard carton box',
        ],
    },
    {
        id: '07_serah_terima_barang',
        code: '07',
        label: '07. Serah Terima Barang',
        shortLabel: '#07 Goods Handover',
        filenamePrefix: '07_Serah_Terima_Barang',
        minExpectedCount: 1,
        conditional: false,
        description: 'Serah terima bersama penerima barang, petugas pengirim, dan perwakilan kopdes/Babinsa (1 foto).',
        ocrKeywords: [],
        clipPrompts: [
            'group photo of people including Indonesian army soldier and civilian representatives holding delivery document indoors during handover',
            'delivery handover photo of courier and cooperative officers standing together holding paper form',
        ],
    },
    {
        id: '08_dokumen_bapb_surat_jalan',
        code: '08',
        label: '08. Dokumen BAPB, Surat Jalan & DN',
        shortLabel: '#08 BAPB / Surat Jalan',
        filenamePrefix: '08_Dokumen_BAPB_Surat_Jalan',
        minExpectedCount: 4,
        conditional: false,
        description: 'BAPB (Hal 1 & 2), Surat Jalan AUCMA, dan Delivery Note WILOG lengkap tanda tangan, tanggal & stempel (4 foto).',
        ocrKeywords: [
            'BERITA ACARA PENERIMAAN BARANG',
            'SURAT JALAN AUCMA',
            'AUCMA DELIVERY NOTE',
            'DELIVERY NOTE',
            'WIBOWO LINTAS LOGISTIK',
            'AGRINAS PANGAN NUSANTARA',
            'AUCMA INDONESIA ELECTRICAL',
        ],
        clipPrompts: [
            'photo of printed Indonesian official paper document Berita Acara Penerimaan Barang or Delivery Note with handwritten signatures and round ink stamps',
            'close-up photo of filled paper shipping form with table, handwritten names, signatures, and round blue or purple rubber stamp',
        ],
    },
    {
        id: '09_babinsa_tanda_tangan',
        code: '09',
        label: '09. Babinsa Tanda Tangan (Seragam TNI)',
        shortLabel: '#09 Babinsa Signing',
        filenamePrefix: '09_Babinsa_Tanda_Tangan',
        minExpectedCount: 1,
        conditional: false,
        description: 'Foto Babinsa sedang tanda tangan dengan seragam lengkap TNI apabila tidak membawa stempel Babinsa (1 foto).',
        ocrKeywords: [],
        clipPrompts: [
            'Indonesian army soldier in green camouflage military uniform signing a paper document with a pen',
            'uniformed TNI military officer writing signature on official paperwork on a table',
        ],
    },
    {
        id: '10_unit_terpasang',
        code: '10',
        label: '10. Seluruh Unit Terpasang Rapih',
        shortLabel: '#10 Installed Units',
        filenamePrefix: '10_Unit_Terpasang',
        minExpectedCount: 1,
        conditional: false,
        description: 'Seluruh unit setelah instalasi (2 freezer merah dan 2 showcase kaca) berada di posisi akhir, rapih & siap digunakan (1 foto).',
        ocrKeywords: [],
        clipPrompts: [
            'red AUCMA commercial chest freezers and tall white glass-door display chillers neatly installed side by side indoors',
            'four installed commercial refrigeration units (two red chest freezers and two upright glass showcases) in final room position',
        ],
    },
    {
        id: '11_unit_menyala_indikator_suhu',
        code: '11',
        label: '11. Unit Menyala & Indikator Suhu',
        shortLabel: '#11 Power & Temp Display',
        filenamePrefix: '11_Unit_Menyala_Suhu',
        minExpectedCount: 8,
        conditional: false,
        description: 'Setiap unit menyala + lampu indikator/display suhu terlihat jelas (8 foto: 2 freezer + 2 display suhu freezer + 2 showcase + 2 display suhu showcase).',
        ocrKeywords: ['SISTEM SAKELAR'],
        clipPrompts: [
            'close-up of glowing red digital LED temperature display numbers and illuminated red power rocker switch on a commercial freezer or chiller',
            'powered-on red chest freezer or tall glass-door beverage showcase refrigerator with bright white interior LED lights and temperature gauge illuminated',
        ],
    },
    {
        id: '12_interior_kelengkapan',
        code: '12',
        label: '12. Bagian Dalam Unit (Rak/Keranjang)',
        shortLabel: '#12 Unit Interior',
        filenamePrefix: '12_Interior_Unit',
        minExpectedCount: 4,
        conditional: false,
        description: 'Bagian dalam setiap unit: kondisi interior, rak/keranjang kawat, dan kelengkapan unit (4 foto: 2 freezer + 2 showcase).',
        ocrKeywords: [],
        clipPrompts: [
            'open upright glass-door commercial beverage showcase refrigerator interior showing empty white wire shelves, vertical LED side lights, and circular ceiling fan',
            'inside view of upright glass chiller fridge with empty white metal wire racks and white interior walls',
            'open commercial chest freezer interior showing white wire storage baskets inside clean metal compartment',
        ],
    },
    {
        id: '13_instalasi_listrik',
        code: '13',
        label: '13. Sambungan Listrik, Stopkontak & Duct',
        shortLabel: '#13 Electrical Setup',
        filenamePrefix: '13_Instalasi_Listrik',
        minExpectedCount: 2,
        conditional: false,
        description: 'Sambungan listrik dan material instalasi: stopkontak, kabel, dan duct terpasang rapih di dinding (2 foto).',
        ocrKeywords: [],
        clipPrompts: [
            'white wall electrical power outlet socket and vertical white plastic PVC cable trunking duct mounted neatly on white wall',
            'clean electrical wall socket and cable trunking installed on wall between commercial refrigerators',
        ],
    },
    {
        id: '14_serah_terima_instalasi',
        code: '14',
        label: '14. Serah Terima Instalasi Teknisi & Kopdes',
        shortLabel: '#14 Install Handover',
        filenamePrefix: '14_Serah_Terima_Instalasi',
        minExpectedCount: 1,
        conditional: false,
        description: 'Serah terima instalasi antara teknisi dan penerima/perwakilan kopdes bersama unit yang telah terpasang (1 foto).',
        ocrKeywords: [],
        clipPrompts: [
            'group photo of technician and cooperative officers in uniform standing in front of installed red chest freezers and white glass showcases holding signed document',
            'installation handover photo of staff holding paperwork beside installed AUCMA freezers and chillers',
        ],
    },
    {
        id: '15_rangkap_dokumen_3_ply',
        code: '15',
        label: '15. Rangkap Dokumen 3-Ply (Merah/Hijau/Biru)',
        shortLabel: '#15 3-Ply Copy (Opt)',
        filenamePrefix: '15_Rangkap_3Ply_Dokumen',
        minExpectedCount: 0,
        conditional: true,
        description: 'Verifikasi 3 rangkap BAPB & Surat Jalan AUCMA: List Merah untuk KDMP; List Hijau & Biru kembali ke WILOG (opsional).',
        ocrKeywords: [
            'LEMBAR INI UNTUK KDMP',
            'LEMBAR INI UNTUK AUCMA',
            'LEMBAR INI UNTUK WILOG',
            'RANGKAP 1 DARI 3',
            'RANGKAP 2 DARI 3',
            'RANGKAP 3 DARI 3',
        ],
        clipPrompts: [
            'close-up photo of bottom edge of Indonesian official carbonless 3-ply paper document showing red, green, or blue horizontal color stripe labeled Rangkap 1 dari 3 or Lembar ini untuk KDMP',
            'paper delivery form footer strip with red green or blue line showing copy distribution for KDMP Aucma Wilog',
        ],
    },
];

const NON_SOP_CLIP_PROMPTS = [
    'mobile phone screenshot of WhatsApp chat messages, social media feed, or app interface',
    'screenshot of Google Maps navigation, bank transfer receipt, or computer screen',
    'random personal selfie, food dish, restaurant meal, meme, sticker, cartoon graphic, or unrelated scenery',
    'blurry accidental pocket photo, completely dark blank image, or unrelated non-delivery picture',
];

const DEFAULT_DOCUMENT_1_RULES = [
    'WILOG Delivery Note: Driver signature + Nama Sopir, Receiver signature + Nama Penerima (Ketua KDMP; add jabatan note if represented), Receive Date filled, wet stamp (STEMPEL) must NOT cover signature or name.',
    'Surat Jalan AUCMA: Info Kendaraan (No. Truk, Pengemudi, Telepon, Tanda Tangan) filled; Receiver signature + Nama Penerima (Ketua KDMP) + Tanggal Terima + wet stamp (must NOT cover signature or name).',
    'BAPB Page 1 (PT Agrinas Pangan Nusantara): Day/Date/Month/Year filled, Nama Ketua KDMP, Nama Babinsa + Kodim, cross out "Tidak Baik" leaving "Baik", tick "Sesuai", Kepala Desa/Lurah witness (cross out unused title, note Mewakili/Jabatan if represented).',
    'BAPB Page 2: All 3 signatures + names + titles (Kepala KDMP, Kepala Desa/Lurah, Babinsa). Minimum 2 wet stamps required (Desa stamp mandatory; if KDMP lacks stamp, Desa + Kodim stamps required). Stamps must NOT cover signatures/names. No scribbles/corrections (tidak boleh dicorat-coret).',
];

const DEFAULT_SOP_INSTRUCTION = `KDKMP / WILOG / AUCMA Official Delivery & Installation Photo SOP Criteria:

GENERAL REQUIREMENT:
- Every valid field photo must carry a camera timestamp + GPS watermark (e.g. AUCMA camera or Timemark watermark) AND depict one of the 14 official delivery/installation stages below.
- Reject non-SOP images (chat screenshots, memes, casual selfies, maps, receipts, unrelated photos, or photos missing a camera timestamp watermark).

ACCEPTED 15 PHOTO CATEGORIES (Document 2 — 34 Required Photos Total):
01. Front of Kopdes location, KOPERASI MERAH PUTIH signboard, and building exterior (1 photo).
02. Delivery truck/vehicle on arrival showing license plate and receiving site (1 photo).
03. Goods (AUCMA cartons) inside vehicle before unloading showing packaging condition (1 photo).
04. All unloaded units together: 2 freezers SD-616AIC + 2 showcases SC-469AI (1 photo).
05. Freezer SD-616AIC serial number barcode labels (2) & QR CartonBox labels (2) (4 photos).
06. Showcase SC-469AI serial number barcode labels (2) & QR CartonBox labels (2) (4 photos).
07. Goods handover with receiver, delivery driver, and Kopdes/Babinsa representative (1 photo).
08. Completed, signed & stamped BAPB (Pages 1 & 2), Surat Jalan AUCMA, and WILOG Delivery Note (4 photos).
09. Babinsa in full TNI uniform signing document (1 photo).
10. All 4 units (2 freezers + 2 showcases) installed in final neat position ready for use (1 photo).
11. Each unit powered on + glowing digital temperature display visible: 2 freezer + 2 freezer temp + 2 showcase + 2 showcase temp (8 photos).
12. Interior condition of each unit showing wire shelves/baskets and completeness (4 photos).
13. Electrical connection, wall outlet (stopkontak), cable, and trunking duct mounted neatly (2 photos).
14. Installation handover photo of technician and Kopdes representative beside installed units (1 photo).
15. 3-ply BAPB & Surat Jalan AUCMA copy distribution strips: List Merah for KDMP, List Hijau & Biru back to WILOG (optional reference).

DOCUMENT 1 COMPLIANCE AUDIT RULES (for Category 08 photos):
- WILOG Delivery Note: Driver & Ketua KDMP signatures, date filled, stamp not overlapping signature/name.
- Surat Jalan AUCMA: Truck No., Driver, Phone, Driver signature, Receiver signature, date & stamp present.
- BAPB (2 pages): Date filled, Ketua KDMP / Babinsa+Kodim / Kepala Desa-Lurah filled, "Tidak Baik" crossed out, "Sesuai" ticked, minimum 2 wet stamps (Desa stamp mandatory; Desa+Kodim if KDMP has no stamp), stamp not covering signature/name, no scribbles.`;

const SOP_CATEGORY_MAP = new Map(DEFAULT_SOP_CATEGORIES.map((c) => [c.id, c]));

function getSopCategoryById(categoryId) {
    if (!categoryId) return null;
    return SOP_CATEGORY_MAP.get(String(categoryId).trim()) || null;
}

function isValidSopCategoryId(categoryId, { allowNonSop = true } = {}) {
    const id = String(categoryId || '').trim();
    if (allowNonSop && id === NON_SOP_CATEGORY_ID) return true;
    return SOP_CATEGORY_MAP.has(id);
}

/**
 * Fast offline OCR shortcut detector for unambiguous text-bearing SOP categories
 * (Freezer SD-616AIC labels, Showcase SC-469AI labels, and BAPB / Surat Jalan / Delivery Note docs).
 */
function matchOcrSopShortcut(ocrText) {
    const upper = String(ocrText || '').toUpperCase();
    if (!upper.trim()) return null;

    // Document 1 headers & form footers first (BAPB, Surat Jalan AUCMA, WILOG Delivery Note)
    // Checked BEFORE #01 Kopdes sign so official forms mentioning "Koperasi Merah Putih" stay #08!
    const docMatches = [
        'BERITA ACARA PENERIMAAN BARANG',
        'SURAT JALAN AUCMA',
        'AUCMA DELIVERY NOTE',
        'WIBOWO LINTAS LOGISTIK',
        'AGRINAS PANGAN NUSANTARA',
        'AUCMA INDONESIA ELECTRICAL',
        'DIBUAT OLEH / SHEET MADE BY',
        'SHEET MADE BY',
        'DISETUJUI OLEH / APPROVED BY',
        'EKSPEDISI / LOGISTICS',
    ];
    for (const kw of docMatches) {
        if (upper.includes(kw)) {
            return {
                categoryId: '08_dokumen_bapb_surat_jalan',
                confidence: 0.94,
                matchedKeyword: kw,
                reason: `OCR matched official document text "${kw}"`,
            };
        }
    }
    if (upper.includes('DELIVERY NOTE') && (upper.includes('WILOG') || upper.includes('AUCMA') || upper.includes('KDKMP'))) {
        return {
            categoryId: '08_dokumen_bapb_surat_jalan',
            confidence: 0.92,
            matchedKeyword: 'DELIVERY NOTE',
            reason: 'OCR matched Delivery Note document',
        };
    }

    // Serial / QR CartonBox labels (distinguish #05 Freezer vs #06 Showcase; avoid matching BAPB table that lists both!)
    const hasFreezerModel = /\bSD[-\s]?616\s?AIC\b|\b78184[-\s]?10\b/i.test(upper);
    const hasShowcaseModel = /\bSC[-\s]?469\s?AI\b|\b78185[-\s]?10\b/i.test(upper);
    const isCartonOrSerial = /CARTON\s*BOX|78184|78185|\d{4}\s+\d{4}\s+\d{4}/i.test(upper);

    if (hasFreezerModel && !hasShowcaseModel && (isCartonOrSerial || upper.length < 320)) {
        return {
            categoryId: '05_label_freezer_sd616aic',
            confidence: 0.93,
            matchedKeyword: 'SD-616AIC',
            reason: 'OCR matched Freezer SD-616AIC serial/QR label',
        };
    }
    if (hasShowcaseModel && !hasFreezerModel && (isCartonOrSerial || upper.length < 320)) {
        return {
            categoryId: '06_label_showcase_sc469ai',
            confidence: 0.93,
            matchedKeyword: 'SC-469AI',
            reason: 'OCR matched Showcase SC-469AI serial/QR label',
        };
    }

    if (upper.includes('SISTEM SAKELAR')) {
        return {
            categoryId: '11_unit_menyala_indikator_suhu',
            confidence: 0.9,
            matchedKeyword: 'SISTEM SAKELAR',
            reason: 'OCR matched power switch / temperature display panel ("SISTEM SAKELAR")',
        };
    }

    const plyKeywords = [
        'LEMBAR INI UNTUK KDMP',
        'LEMBAR INI UNTUK AUCMA',
        'LEMBAR INI UNTUK WILOG',
        'RANGKAP 1 DARI 3',
        'RANGKAP 2 DARI 3',
        'RANGKAP 3 DARI 3',
    ];
    for (const kw of plyKeywords) {
        if (upper.includes(kw) && upper.length < 260) {
            return {
                categoryId: '15_rangkap_dokumen_3_ply',
                confidence: 0.9,
                matchedKeyword: kw,
                reason: `OCR matched 3-ply document copy strip ("${kw}")`,
            };
        }
    }

    // #01 Kopdes Front wall/building signage ("KOPERASI MERAH PUTIH", "KOP DES KEL")
    // Guarded against paper document keywords so BAPB/Surat Jalan forms never match #01
    const hasKopdesSign =
        /\bKOPERASI(?:\s+(?:DESA|KELURAHAN))?\s+MERAH\s+PUTIH\b/i.test(upper) ||
        /\bKOP\s*DES\s*KEL\b/i.test(upper) ||
        /\bKOPDES(?:KEL)?\s+MERAH\s+PUTIH\b/i.test(upper);
    const looksLikePaperForm =
        /\b(?:TANDA\s+TANGAN|SIGNATURE|APPROVED\s+BY|MADE\s+BY|BERITA\s+ACARA|SURAT\s+JALAN|DELIVERY\s+NOTE|PENERIMA|PENGIRIM|JUMLAH|QTY|TOTAL\s+UNIT)\b/i.test(
            upper
        );
    if (hasKopdesSign && !looksLikePaperForm) {
        return {
            categoryId: '01_lokasi_kopdes',
            confidence: 0.93,
            matchedKeyword: 'KOPERASI MERAH PUTIH',
            reason: 'OCR matched Kopdes Merah Putih building/wall signage',
        };
    }

    return null;
}

/**
 * Compute per-folder 14-item SOP completeness checklist and Document 1 compliance warnings.
 */
function computeFolderSopChecklist(photos = []) {
    const list = Array.isArray(photos) ? photos : [];
    const countsByCat = new Map();
    const docAuditWarnings = [];
    let classifiedCount = 0;
    let unclassifiedCount = 0;
    let rejectedCount = 0;

    for (const p of list) {
        if (!p) continue;
        if (p.validationStatus === 'rejected' || p.sopCategory === NON_SOP_CATEGORY_ID) {
            rejectedCount += 1;
            continue;
        }
        const catId = p.sopCategory ? String(p.sopCategory).trim() : '';
        if (catId && SOP_CATEGORY_MAP.has(catId)) {
            classifiedCount += 1;
            countsByCat.set(catId, (countsByCat.get(catId) || 0) + 1);
        } else {
            unclassifiedCount += 1;
        }

        const audit = p.docAudit && typeof p.docAudit === 'object' ? p.docAudit : null;
        if (audit && Array.isArray(audit.issues) && audit.issues.length > 0) {
            docAuditWarnings.push({
                filename: p.validatedFilename || p.filename,
                docType: audit.docType || 'Document',
                issues: audit.issues,
            });
        }
    }

    const categories = DEFAULT_SOP_CATEGORIES.map((cat) => {
        const count = countsByCat.get(cat.id) || 0;
        const met = cat.conditional ? count > 0 : count >= cat.minExpectedCount;
        const partial = !met && count > 0;
        return {
            id: cat.id,
            code: cat.code,
            shortLabel: cat.shortLabel,
            label: cat.label,
            count,
            minExpectedCount: cat.minExpectedCount,
            conditional: cat.conditional,
            met,
            partial,
        };
    });

    const requiredCategories = categories.filter((c) => !c.conditional);
    const completedRequired = requiredCategories.filter((c) => c.met).length;
    const presentRequired = requiredCategories.filter((c) => c.count > 0).length;
    const totalRequiredPhotos = requiredCategories.reduce(
        (sum, c) => sum + (Number(c.minExpectedCount) || 0),
        0
    );
    const completedRequiredPhotos = requiredCategories.reduce(
        (sum, c) => sum + Math.min(c.count, Number(c.minExpectedCount) || 0),
        0
    );
    const missingCategories = requiredCategories
        .filter((c) => !c.met)
        .map((c) => ({
            id: c.id,
            code: c.code,
            shortLabel: c.shortLabel,
            count: c.count,
            minExpectedCount: c.minExpectedCount,
        }));

    return {
        totalRequiredCategories: requiredCategories.length,
        completedRequired,
        presentRequired,
        completenessPct:
            requiredCategories.length > 0
                ? Math.round((completedRequired / requiredCategories.length) * 100)
                : 0,
        totalRequiredPhotos,
        completedRequiredPhotos,
        photoCompletenessPct:
            totalRequiredPhotos > 0
                ? Math.round((completedRequiredPhotos / totalRequiredPhotos) * 100)
                : 0,
        classifiedCount,
        unclassifiedCount,
        rejectedCount,
        categories,
        missingCategories,
        docAuditWarnings,
    };
}

/**
 * Build the structured Gemini Vision prompt combining the editable SOP instruction and
 * optional Document 1 compliance audit schema.
 */
function buildGeminiSopPrompt(customInstruction = DEFAULT_SOP_INSTRUCTION, { auditDocument = true } = {}) {
    const instructionBody = String(customInstruction || '').trim() || DEFAULT_SOP_INSTRUCTION;
    const validIds = [...DEFAULT_SOP_CATEGORIES.map((c) => c.id), NON_SOP_CATEGORY_ID].join(' | ');

    return [
        'You are a strict KDKMP / WILOG / AUCMA field delivery photo quality inspector.',
        'Evaluate the attached image against the SOP criteria below:',
        '',
        instructionBody,
        '',
        'Return STRICT JSON ONLY (no markdown fences) matching this exact schema:',
        '{',
        '  "matchesSop": boolean,',
        `  "categoryId": "${validIds}",`,
        '  "confidence": number (0.0 to 1.0),',
        '  "reason": string (concise 1-sentence justification),',
        '  "hasTimestampWatermark": boolean (true if a printed camera date/time watermark is visible on the photo),',
        '  "captureTimestamp": string|null (exact date/time printed in the watermark, or null),',
        auditDocument
            ? '  "docAudit": null | { "docType": "BAPB_P1"|"BAPB_P2"|"SURAT_JALAN_AUCMA"|"DELIVERY_NOTE_WILOG"|"OTHER", "hasSignatures": boolean, "stampCount": number, "stampOverlapsSignature": boolean, "dateFilled": boolean, "hasScribbles": boolean, "compliant": boolean, "issues": string[] }'
            : '  "docAudit": null',
        '}',
        '',
        'Rules:',
        '- If categoryId is "non_sop", set matchesSop to false.',
        '- Only populate docAudit when categoryId is "08_dokumen_bapb_surat_jalan".',
        '- For BAPB Page 2, flag an issue if stampCount < 2 or Desa stamp is missing or any stamp overlaps signature/name.',
    ].join('\n');
}

/**
 * Canonical Document 1 compliance evaluator shared between Gemini Vision audits
 * (`sopVisionClassifier.js`) and human inspector checklist overrides (`inspectorRunner.js`).
 */
function evaluateDocAuditCompliance(rawAudit, { preserveRawIssues = false, requireStampOnNonBapb = false } = {}) {
    if (!rawAudit || typeof rawAudit !== 'object') return null;

    const docType = String(rawAudit.docType || 'OTHER').trim() || 'OTHER';
    const hasSignatures = rawAudit.hasSignatures !== false;
    const dateFilled = rawAudit.dateFilled !== false;
    const rawStamp = rawAudit.stampCount;
    const stampCount =
        rawStamp !== null && rawStamp !== undefined && rawStamp !== '' && Number.isFinite(Number(rawStamp))
            ? Math.max(0, Math.round(Number(rawStamp)))
            : null;
    const stampOverlapsSignature = Boolean(rawAudit.stampOverlapsSignature);
    const hasScribbles = Boolean(rawAudit.hasScribbles);

    const issues = preserveRawIssues && Array.isArray(rawAudit.issues)
        ? rawAudit.issues.map((s) => String(s || '').trim()).filter(Boolean)
        : [];

    if (!hasSignatures && !issues.some((i) => /signature|tanda tangan/i.test(i))) {
        issues.push('Missing required signature(s).');
    }
    if (!dateFilled && !issues.some((i) => /date|tanggal/i.test(i))) {
        issues.push('Date field appears blank.');
    }
    if (docType === 'BAPB_P2' && stampCount !== null && stampCount < 2) {
        if (!issues.some((i) => /stamp|stempel/i.test(i))) {
            issues.push(`Only ${stampCount} wet stamp(s) on BAPB Page 2 (minimum 2 required).`);
        }
    } else if (requireStampOnNonBapb && docType !== 'BAPB_P2' && stampCount !== null && stampCount < 1) {
        if (!issues.some((i) => /stamp|stempel/i.test(i))) {
            issues.push('Missing wet stamp (stempel).');
        }
    }
    if (stampOverlapsSignature && !issues.some((i) => /overlap|menutupi/i.test(i))) {
        issues.push('Wet stamp overlaps signature or name.');
    }
    if (hasScribbles && !issues.some((i) => /scribble|corat/i.test(i))) {
        issues.push('Document contains scribbles or corrections (corat-coret).');
    }

    const compliant =
        issues.length === 0 && (preserveRawIssues ? rawAudit.compliant !== false : true);

    return {
        docType,
        hasSignatures,
        stampCount,
        stampOverlapsSignature,
        dateFilled,
        hasScribbles,
        compliant,
        issues,
    };
}

module.exports = {
    NON_SOP_CATEGORY_ID,
    DEFAULT_SOP_CATEGORIES,
    NON_SOP_CLIP_PROMPTS,
    DEFAULT_DOCUMENT_1_RULES,
    DEFAULT_SOP_INSTRUCTION,
    getSopCategoryById,
    isValidSopCategoryId,
    matchOcrSopShortcut,
    computeFolderSopChecklist,
    buildGeminiSopPrompt,
    evaluateDocAuditCompliance,
};
