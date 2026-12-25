import type { GoogleSheetsSettings, MediaFilters, ValidationSettings } from '../types';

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
    linkMode: 'both',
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
