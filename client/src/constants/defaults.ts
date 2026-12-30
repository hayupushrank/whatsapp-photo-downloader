import type { GoogleSheetsSettings, MediaFilters, SopFilterSettings, ValidationSettings } from '../types';

export const DEFAULT_MEDIA_FILTERS: MediaFilters = {
    excludeLinkPreviews: true,
    excludeStickers: true,
    excludeEmojis: true,
    excludeGifs: true,
    excludeDocumentsAndAvatars: true,
    requireMediaViewer: true,
    minFileSizeKb: 15,
    minImageDimensionPx: 200,
};

export const DEFAULT_GOOGLE_SHEETS: GoogleSheetsSettings = {
    webAppUrl: '',
    sheetName: 'WA Photos',
    driveParentFolderId: '',
    driveSyncMode: 'local_app',
    linkMode: 'both',
    autoDeleteAfterDriveSync: false,
};

export const DEFAULT_VALIDATION: ValidationSettings = {
    validatedFolder: '',
    rejectedFolderName: 'rejected',
    folderTemplate: 'KDKMP_{district}_{village}',
    requireTimestampWatermark: true,
    villageSnapRadiusMeters: 500,
    autoValidateOnDownload: false,
    googleMapsApiKey: '',
    geminiApiKey: '',
};

export const DEFAULT_SOP_FILTER: SopFilterSettings = {
    enabled: true,
    useLocalModel: true,
    useGeminiFallback: true,
    auditDocumentCompliance: true,
    autoDistillFromGemini: true,
    confidenceThreshold: 0.58,
    customInstruction: '',
};

export interface SopCategoryOption {
    id: string;
    code: string;
    shortLabel: string;
    filenamePrefix: string;
    minExpectedCount: number;
    conditional?: boolean;
}

export const SOP_TOTAL_REQUIRED_PHOTOS = 34;

export const SOP_CATEGORY_OPTIONS: SopCategoryOption[] = [
    { id: '01_lokasi_kopdes', code: '01', shortLabel: '#01 Kopdes Front', filenamePrefix: '01_Lokasi_Kopdes', minExpectedCount: 1 },
    { id: '02_kendaraan_tiba', code: '02', shortLabel: '#02 Delivery Truck', filenamePrefix: '02_Kendaraan_Tiba', minExpectedCount: 1 },
    { id: '03_barang_di_kendaraan', code: '03', shortLabel: '#03 Cargo in Truck', filenamePrefix: '03_Barang_Di_Kendaraan', minExpectedCount: 1 },
    { id: '04_barang_diturunkan', code: '04', shortLabel: '#04 Unloaded Boxes', filenamePrefix: '04_Barang_Diturunkan', minExpectedCount: 1 },
    { id: '05_label_freezer_sd616aic', code: '05', shortLabel: '#05 Freezer Label/QR', filenamePrefix: '05_Label_Freezer_SD616AIC', minExpectedCount: 4 },
    { id: '06_label_showcase_sc469ai', code: '06', shortLabel: '#06 Showcase Label/QR', filenamePrefix: '06_Label_Showcase_SC469AI', minExpectedCount: 4 },
    { id: '07_serah_terima_barang', code: '07', shortLabel: '#07 Goods Handover', filenamePrefix: '07_Serah_Terima_Barang', minExpectedCount: 1 },
    { id: '08_dokumen_bapb_surat_jalan', code: '08', shortLabel: '#08 BAPB / Surat Jalan', filenamePrefix: '08_Dokumen_BAPB_Surat_Jalan', minExpectedCount: 4 },
    { id: '09_babinsa_tanda_tangan', code: '09', shortLabel: '#09 Babinsa Signing', filenamePrefix: '09_Babinsa_Tanda_Tangan', minExpectedCount: 1 },
    { id: '10_unit_terpasang', code: '10', shortLabel: '#10 Installed Units', filenamePrefix: '10_Unit_Terpasang', minExpectedCount: 1 },
    { id: '11_unit_menyala_indikator_suhu', code: '11', shortLabel: '#11 Power & Temp Display', filenamePrefix: '11_Unit_Menyala_Suhu', minExpectedCount: 8 },
    { id: '12_interior_kelengkapan', code: '12', shortLabel: '#12 Unit Interior', filenamePrefix: '12_Interior_Unit', minExpectedCount: 4 },
    { id: '13_instalasi_listrik', code: '13', shortLabel: '#13 Electrical Setup', filenamePrefix: '13_Instalasi_Listrik', minExpectedCount: 2 },
    { id: '14_serah_terima_instalasi', code: '14', shortLabel: '#14 Install Handover', filenamePrefix: '14_Serah_Terima_Instalasi', minExpectedCount: 1 },
    { id: '15_rangkap_dokumen_3_ply', code: '15', shortLabel: '#15 3-Ply Copy (Opt)', filenamePrefix: '15_Rangkap_3Ply_Dokumen', minExpectedCount: 0, conditional: true },
    { id: 'non_sop', code: 'XX', shortLabel: 'Non-SOP (Reject)', filenamePrefix: '', minExpectedCount: 0, conditional: true },
];

export function getSopCategoryShortLabel(categoryId?: string | null): string {
    if (!categoryId) return '';
    const match = SOP_CATEGORY_OPTIONS.find((c) => c.id === categoryId);
    return match ? match.shortLabel : categoryId;
}

export function previewSopRenamedFilename(
    categoryId?: string | null,
    originalFilename = 'photo.jpg',
    isDuplicate = false
): string {
    const match = SOP_CATEGORY_OPTIONS.find((c) => c.id === categoryId && c.filenamePrefix);
    if (!match) return originalFilename;
    const extIdx = originalFilename.lastIndexOf('.');
    const ext = extIdx >= 0 ? originalFilename.slice(extIdx) : '.jpg';
    const dupPrefix = isDuplicate || /^dup_/i.test(originalFilename) ? 'dup_' : '';
    return `${dupPrefix}${match.filenamePrefix}_01${ext}`;
}

/**
 * Preview a folder naming template with the same NFKD / filesystem-safe sanitization
 * performed by the backend batcher.
 */
export function previewTemplate(template: string, tokens: Record<string, string>): string {
    return String(template || '')
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\{(date|sender|match|time)\}/gi, (_m, key: string) => tokens[key.toLowerCase()] || '')
        .replace(/[<>:"/\\|?*]/g, '_')
        .replace(/\s+/g, '_')
        .replace(/_{2,}/g, '_')
        .replace(/-{2,}/g, '-')
        .replace(/^[_.-]+|[_.-]+$/g, '');
}
