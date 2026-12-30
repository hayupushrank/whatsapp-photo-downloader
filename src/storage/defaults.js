const crypto = require('crypto');
const { getDefaultPaths } = require('../utils/appPaths');
const { DEFAULT_FOLDER_TEMPLATE, DEFAULT_FALLBACK_FOLDER_TEMPLATE } = require('../services/batcher');
const {
    DEFAULT_VALIDATED_TEMPLATE,
    DEFAULT_VILLAGE_SNAP_RADIUS_METERS,
} = require('../services/photoValidator');
const { DEFAULT_SOP_INSTRUCTION } = require('../services/sopCriteria');
const { normalizeDateOnlyString } = require('../whatsapp/parsers');

const DEFAULT_MEDIA_FILTERS = {
    excludeLinkPreviews: true,
    excludeStickers: true,
    excludeEmojis: true,
    excludeGifs: true,
    excludeDocumentsAndAvatars: true,
    requireMediaViewer: true,
    minFileSizeKb: 15,
    minImageDimensionPx: 200,
};

const DEFAULT_GOOGLE_SHEETS_SETTINGS = {
    webAppUrl: '',
    sheetName: 'WA Photos',
    driveParentFolderId: '',
    driveSyncMode: 'local_app', // 'local_app' | 'apps_script'
    linkMode: 'both', // 'both' | 'drive' | 'local'
    driveSourceUrl: '',
    kdmpSheetName: 'KDMP Verification',
    kdmpLogSheetName: 'Validation Log',
    kdmpMasterSheetName: '',
    autoSyncKdmpOnValidate: false,
    autoDeleteAfterDriveSync: false,
};

const DEFAULT_VALIDATION_SETTINGS = {
    validatedFolder: '', // blank -> defaults to path.join(driveSyncFolder, 'validated')
    rejectedFolderName: 'rejected', // subfolder inside driveSyncFolder (or absolute path)
    folderTemplate: DEFAULT_VALIDATED_TEMPLATE,
    requireTimestampWatermark: true,
    villageSnapRadiusMeters: DEFAULT_VILLAGE_SNAP_RADIUS_METERS,
    autoValidateOnDownload: false,
    googleMapsApiKey: '',
    geminiApiKey: '',
};

const DEFAULT_SOP_FILTER_SETTINGS = {
    enabled: true,
    useLocalModel: true,
    useGeminiFallback: true,
    auditDocumentCompliance: true,
    autoDistillFromGemini: true,
    confidenceThreshold: 0.58,
    customInstruction: DEFAULT_SOP_INSTRUCTION,
};

const DEFAULT_SETTINGS = {
    groupName: '',
    groups: [],
    driveSyncFolder: getDefaultPaths().outputDir,
    batchMode: 'caption-fallback', // 'caption-fallback' | 'hybrid' | 'time-window' | 'anchor'
    duplicateMode: 'tag', // 'tag' (save with dup_ prefix) | 'skip' (skip duplicates silently)
    timeWindowMinutes: 10,
    captionRegex: '\\bKDKMP_[A-Za-z0-9_-]+\\b',
    folderTemplate: DEFAULT_FOLDER_TEMPLATE,
    fallbackFolderTemplate: DEFAULT_FALLBACK_FOLDER_TEMPLATE,
    mediaFilters: { ...DEFAULT_MEDIA_FILTERS },
    googleSheets: { ...DEFAULT_GOOGLE_SHEETS_SETTINGS },
    validation: { ...DEFAULT_VALIDATION_SETTINGS },
    sopFilter: { ...DEFAULT_SOP_FILTER_SETTINGS },
    scrollDelayMinMs: 2000,
    scrollDelayMaxMs: 4500,
    saveDelayMinMs: 1200,
    saveDelayMaxMs: 2500,
    maxScrollStepsPerPass: 8,
    scanFullHistory: true,
    downloadDateFrom: '',
    downloadDateTo: '',
    pollIntervalMs: 15000,
    browserChannel: 'auto', // 'auto' | 'chromium' | 'chrome' | 'msedge'
    autoStartOnBoot: false,
    logLevel: 'info', // 'debug' | 'info' | 'warn' | 'error'
    logRetentionDays: 14,
    maxRetryAttempts: 5,
};

const MAX_LOG_ENTRIES = 500;

function createEmptyState() {
    return {
        version: 3,
        settings: {
            ...DEFAULT_SETTINGS,
            mediaFilters: { ...DEFAULT_MEDIA_FILTERS },
            googleSheets: { ...DEFAULT_GOOGLE_SHEETS_SETTINGS },
            validation: { ...DEFAULT_VALIDATION_SETTINGS },
            sopFilter: { ...DEFAULT_SOP_FILTER_SETTINGS },
        },
        hashes: {},
        processedMessageIds: {},
        albums: {},
        batches: [],
        retryQueue: [],
        logs: [],
        stats: {
            totalSaved: 0,
            duplicatesTagged: 0,
            duplicatesSkipped: 0,
            filteredSkipped: 0,
            failedCount: 0,
        },
        updatedAt: new Date().toISOString(),
    };
}

function normalizeGroupsList(rawGroups, fallbackGroupName = '') {
    const seen = new Set();
    const result = [];

    if (Array.isArray(rawGroups)) {
        for (const item of rawGroups) {
            const name = String(typeof item === 'string' ? item : item?.name || '').trim();
            if (!name) continue;
            const key = name.toLowerCase();
            if (seen.has(key)) continue;
            seen.add(key);
            result.push({
                id: (item && typeof item === 'object' && item.id) || crypto.randomUUID(),
                name,
                enabled: item && typeof item === 'object' && item.enabled !== undefined ? Boolean(item.enabled) : true,
                outputFolder:
                    item && typeof item === 'object' ? String(item.outputFolder || '').trim() : '',
                dateFrom:
                    item && typeof item === 'object' ? normalizeDateOnlyString(item.dateFrom) : '',
                dateTo:
                    item && typeof item === 'object' ? normalizeDateOnlyString(item.dateTo) : '',
            });
        }
    }

    const legacyName = String(fallbackGroupName || '').trim();
    if (result.length === 0 && legacyName) {
        result.push({
            id: crypto.randomUUID(),
            name: legacyName,
            enabled: true,
            outputFolder: '',
            dateFrom: '',
            dateTo: '',
        });
    }

    return result;
}

function normalizeGoogleSheetsSettings(raw = {}, base = DEFAULT_GOOGLE_SHEETS_SETTINGS) {
    const merged = {
        ...DEFAULT_GOOGLE_SHEETS_SETTINGS,
        ...(base && typeof base === 'object' ? base : {}),
        ...(raw && typeof raw === 'object' ? raw : {}),
    };
    const linkMode = ['both', 'drive', 'local'].includes(merged.linkMode) ? merged.linkMode : 'both';
    const driveSyncMode = ['local_app', 'apps_script'].includes(merged.driveSyncMode)
        ? merged.driveSyncMode
        : 'local_app';
    return {
        webAppUrl: String(merged.webAppUrl || '').trim(),
        sheetName: String(merged.sheetName || '').trim() || DEFAULT_GOOGLE_SHEETS_SETTINGS.sheetName,
        driveParentFolderId: String(merged.driveParentFolderId || '').trim(),
        driveSyncMode,
        linkMode,
        driveSourceUrl: String(merged.driveSourceUrl || '').trim(),
        kdmpSheetName: String(merged.kdmpSheetName || '').trim() || DEFAULT_GOOGLE_SHEETS_SETTINGS.kdmpSheetName,
        kdmpLogSheetName: String(merged.kdmpLogSheetName || '').trim() || DEFAULT_GOOGLE_SHEETS_SETTINGS.kdmpLogSheetName,
        kdmpMasterSheetName: String(merged.kdmpMasterSheetName || '').trim(),
        autoSyncKdmpOnValidate: Boolean(merged.autoSyncKdmpOnValidate),
        autoDeleteAfterDriveSync: Boolean(merged.autoDeleteAfterDriveSync),
    };
}

function normalizeValidationSettings(raw = {}, base = DEFAULT_VALIDATION_SETTINGS) {
    const merged = {
        ...DEFAULT_VALIDATION_SETTINGS,
        ...(base && typeof base === 'object' ? base : {}),
        ...(raw && typeof raw === 'object' ? raw : {}),
    };
    const folderTemplate =
        String(merged.folderTemplate || '').trim() || DEFAULT_VALIDATION_SETTINGS.folderTemplate;
    const rejectedFolderName =
        String(merged.rejectedFolderName || '').trim() || DEFAULT_VALIDATION_SETTINGS.rejectedFolderName;
    const rawSnap = Number(merged.villageSnapRadiusMeters ?? DEFAULT_VALIDATION_SETTINGS.villageSnapRadiusMeters);
    const villageSnapRadiusMeters = Number.isFinite(rawSnap)
        ? Math.max(0, Math.min(5000, Math.round(rawSnap)))
        : DEFAULT_VALIDATION_SETTINGS.villageSnapRadiusMeters;
    return {
        validatedFolder: String(merged.validatedFolder || '').trim(),
        rejectedFolderName,
        folderTemplate,
        requireTimestampWatermark:
            merged.requireTimestampWatermark !== undefined
                ? Boolean(merged.requireTimestampWatermark)
                : DEFAULT_VALIDATION_SETTINGS.requireTimestampWatermark,
        villageSnapRadiusMeters,
        autoValidateOnDownload: Boolean(merged.autoValidateOnDownload),
        googleMapsApiKey: String(merged.googleMapsApiKey || '').trim(),
        geminiApiKey: String(merged.geminiApiKey || '').trim(),
    };
}

function normalizeSopFilterSettings(raw = {}, base = DEFAULT_SOP_FILTER_SETTINGS) {
    const merged = {
        ...DEFAULT_SOP_FILTER_SETTINGS,
        ...(base && typeof base === 'object' ? base : {}),
        ...(raw && typeof raw === 'object' ? raw : {}),
    };
    const rawThresh = Number(merged.confidenceThreshold ?? DEFAULT_SOP_FILTER_SETTINGS.confidenceThreshold);
    const confidenceThreshold = Number.isFinite(rawThresh)
        ? Math.max(0.35, Math.min(0.92, Number(rawThresh.toFixed(2))))
        : DEFAULT_SOP_FILTER_SETTINGS.confidenceThreshold;
    const customInstruction =
        String(merged.customInstruction || '').trim() || DEFAULT_SOP_INSTRUCTION;
    return {
        enabled: merged.enabled !== undefined ? Boolean(merged.enabled) : DEFAULT_SOP_FILTER_SETTINGS.enabled,
        useLocalModel:
            merged.useLocalModel !== undefined
                ? Boolean(merged.useLocalModel)
                : DEFAULT_SOP_FILTER_SETTINGS.useLocalModel,
        useGeminiFallback:
            merged.useGeminiFallback !== undefined
                ? Boolean(merged.useGeminiFallback)
                : DEFAULT_SOP_FILTER_SETTINGS.useGeminiFallback,
        auditDocumentCompliance:
            merged.auditDocumentCompliance !== undefined
                ? Boolean(merged.auditDocumentCompliance)
                : DEFAULT_SOP_FILTER_SETTINGS.auditDocumentCompliance,
        autoDistillFromGemini:
            merged.autoDistillFromGemini !== undefined
                ? Boolean(merged.autoDistillFromGemini)
                : DEFAULT_SOP_FILTER_SETTINGS.autoDistillFromGemini,
        confidenceThreshold,
        customInstruction,
    };
}

/**
 * Resolve the effective download date range for a WhatsApp group.
 * If either `group.dateFrom` or `group.dateTo` is set, the group overrides the global range.
 * Otherwise it inherits `settings.downloadDateFrom` / `settings.downloadDateTo`.
 */
function resolveEffectiveDateRange(group, settings) {
    const gFrom = normalizeDateOnlyString(group?.dateFrom);
    const gTo = normalizeDateOnlyString(group?.dateTo);
    if (gFrom || gTo) {
        return { dateFrom: gFrom, dateTo: gTo, isOverride: true };
    }
    const sFrom = normalizeDateOnlyString(settings?.downloadDateFrom);
    const sTo = normalizeDateOnlyString(settings?.downloadDateTo);
    return { dateFrom: sFrom, dateTo: sTo, isOverride: false };
}

function makePhotoRowKey(batchId, filename) {
    return `${batchId}::${filename}`;
}

module.exports = {
    DEFAULT_MEDIA_FILTERS,
    DEFAULT_GOOGLE_SHEETS_SETTINGS,
    DEFAULT_VALIDATION_SETTINGS,
    DEFAULT_SOP_FILTER_SETTINGS,
    DEFAULT_SETTINGS,
    MAX_LOG_ENTRIES,
    createEmptyState,
    normalizeGroupsList,
    normalizeGoogleSheetsSettings,
    normalizeValidationSettings,
    normalizeSopFilterSettings,
    resolveEffectiveDateRange,
    makePhotoRowKey,
};
