export type WatcherState =
    | 'Idle'
    | 'Starting'
    | 'Waiting for QR'
    | 'Selecting Groups'
    | 'Confirming Download'
    | 'Running'
    | 'Pausing'
    | 'Paused'
    | 'Stopping'
    | 'Error';

export type ProgressPhase = 'idle' | 'scanning' | 'confirming' | 'downloading' | 'monitoring';

export type BatchStatus = 'Queued' | 'Saving' | 'Done' | 'Partial/Error';

export type BatchMode = 'caption-fallback' | 'hybrid' | 'time-window' | 'anchor';

export type DuplicateMode = 'tag' | 'skip';

export type LogLevel = 'debug' | 'info' | 'success' | 'warn' | 'error';

export type ConfiguredLogLevel = 'debug' | 'info' | 'warn' | 'error';

export type SheetLinkMode = 'both' | 'drive' | 'local';
export type DriveSyncMode = 'local_app' | 'apps_script';

export interface GoogleSheetsSettings {
    webAppUrl: string;
    sheetName: string;
    driveParentFolderId: string;
    driveSyncMode?: DriveSyncMode;
    linkMode: SheetLinkMode;
    driveSourceUrl?: string;
    kdmpSheetName?: string;
    kdmpLogSheetName?: string;
    kdmpMasterSheetName?: string;
    autoSyncKdmpOnValidate?: boolean;
    autoDeleteAfterDriveSync?: boolean;
}

export interface ValidationSettings {
    validatedFolder: string;
    rejectedFolderName?: string;
    folderTemplate: string;
    requireTimestampWatermark?: boolean;
    villageSnapRadiusMeters?: number;
    autoValidateOnDownload: boolean;
    googleMapsApiKey: string;
    geminiApiKey: string;
}

export interface SopFilterSettings {
    enabled: boolean;
    useLocalModel: boolean;
    useGeminiFallback: boolean;
    auditDocumentCompliance: boolean;
    autoDistillFromGemini: boolean;
    confidenceThreshold: number;
    customInstruction: string;
}

export interface DocAuditResult {
    docType: string;
    hasSignatures: boolean;
    stampCount: number | null;
    stampOverlapsSignature: boolean;
    dateFilled: boolean;
    hasScribbles: boolean;
    compliant: boolean;
    issues: string[];
}

export interface SopChecklistCategory {
    id: string;
    code: string;
    shortLabel: string;
    label: string;
    count: number;
    minExpectedCount: number;
    conditional: boolean;
    met: boolean;
    partial: boolean;
}

export interface SopChecklistSummary {
    totalRequiredCategories: number;
    completedRequired: number;
    presentRequired: number;
    completenessPct: number;
    totalRequiredPhotos?: number;
    completedRequiredPhotos?: number;
    photoCompletenessPct?: number;
    classifiedCount: number;
    unclassifiedCount: number;
    rejectedCount: number;
    categories: SopChecklistCategory[];
    missingCategories: Array<{
        id: string;
        code: string;
        shortLabel: string;
        count: number;
        minExpectedCount: number;
    }>;
    docAuditWarnings: Array<{
        filename: string;
        docType: string;
        issues: string[];
    }>;
}

export interface SopModelStatus {
    modelId: string;
    modelsDir?: string;
    ready: boolean;
    loading: boolean;
    zeroShotReady: boolean;
    lastError: string | null;
    totalTrainedSamples: number;
    trainedCountsByCategory: Record<string, number>;
}

export interface SopCategorySpec {
    id: string;
    code: string;
    label: string;
    shortLabel: string;
    minExpectedCount: number;
    conditional: boolean;
    description: string;
}

export interface ValidationProgress {
    running: boolean;
    total: number;
    completed: number;
    validatedCount: number;
    needsReviewCount: number;
    rejectedCount?: number;
    failedCount: number;
    percent: number;
    currentLabel: string;
}

export interface ValidatedFolderSummary {
    folderName: string;
    status: 'validated' | 'needs_review' | 'rejected';
    district: string;
    village: string;
    regency: string;
    province: string;
    photoCount: number;
    lat: number | null;
    lng: number | null;
    coordinates: string;
    groups: string[];
    senders: string[];
    lastValidatedAt: string;
    sopCompletedRequired?: number;
    sopTotalRequired?: number;
    sopCompletedPhotos?: number;
    sopTotalRequiredPhotos?: number;
    sopDocWarningsCount?: number;
}

export interface ValidatedPhotoEntry {
    batchId: string;
    folderName: string;
    groupName: string;
    filename: string;
    validatedFilename: string;
    filePath: string;
    sender: string;
    senderName: string;
    senderNumber: string;
    timestamp: string;
    downloadedAt: string;
    caption: string;
    sha256: string;
    isDuplicate: boolean;
    driveUrl: string;
    validationStatus: 'pending' | 'validated' | 'needs_review' | 'rejected' | 'error';
    validatedAt: string;
    validatedFolder: string;
    validatedFilePath: string;
    photoLat: number | null;
    photoLng: number | null;
    photoAccuracyM: number | null;
    photoCapturedAt: string | null;
    district: string;
    village: string;
    regency: string;
    province: string;
    validationSource: string;
    validationError: string;
    sopCategory?: string;
    sopConfidence?: number | null;
    sopSource?: string;
    sopReason?: string;
    docAudit?: DocAuditResult | null;
    ocrText?: string;
    reviewedAt?: string | null;
    reviewNote?: string;
}

export interface ProgressState {
    phase: ProgressPhase;
    currentGroup?: string | null;
    groupIndex?: number;
    totalGroups?: number;
    scannedTotal: number;
    alreadyDownloaded: number;
    matchedCount?: number;
    totalToDownload: number;
    completed: number;
    savedCount: number;
    duplicateCount: number;
    failedCount: number;
    percent: number;
    scrollSteps: number;
    currentLabel: string;
}

export interface GroupConfig {
    id: string;
    name: string;
    enabled: boolean;
    outputFolder: string;
    dateFrom?: string;
    dateTo?: string;
}

export interface MediaFilters {
    excludeLinkPreviews: boolean;
    excludeStickers: boolean;
    excludeEmojis: boolean;
    excludeGifs: boolean;
    excludeDocumentsAndAvatars: boolean;
    requireMediaViewer: boolean;
    minFileSizeKb: number;
    minImageDimensionPx: number;
}

export interface WhatsAppCategory {
    id: string;
    label: string;
    kind: 'groups' | 'list' | 'all' | 'unread' | 'favorites';
    isDefaultGroups?: boolean;
    active?: boolean;
}

export interface DiscoveredChatsState {
    scanning: boolean;
    categories: WhatsAppCategory[];
    selectedCategory: string;
    groups: string[];
    scannedSteps?: number;
    scannedAt: string | null;
    error: string | null;
}

export interface PendingScanReviewItem {
    key: string;
    kind: 'photo' | 'album';
    sender: string;
    timestamp: string;
    caption: string;
    photoCount: number;
}

export interface PendingScanReview {
    id: string;
    mode: 'history' | 'caption';
    groupName: string;
    query: string;
    scannedTotal: number;
    alreadyDownloaded: number;
    skippedOutOfRange: number;
    estimatedPhotos: number;
    items: PendingScanReviewItem[];
}

export interface RuntimeStatus {
    state: WatcherState;
    statusDetail: string;
    currentBatch: string | null;
    pendingScanReview?: PendingScanReview | null;
    progress: ProgressState;
    validation?: ValidationProgress;
    discoveredChats?: DiscoveredChatsState;
    isRetrying: boolean;
    qrDataUrl?: string | null;
    qrUpdatedAt?: string | null;
    inDocker?: boolean;
    headless?: boolean;
    authEnabled?: boolean;
    host: string;
    port: number;
    platform: string;
    startedAt?: string;
    apiCapabilities?: string[];
}

export type BrowserChannel = 'auto' | 'chromium' | 'chrome' | 'msedge';

export interface Settings {
    groupName: string;
    groups: GroupConfig[];
    driveSyncFolder: string;
    batchMode: BatchMode;
    duplicateMode?: DuplicateMode;
    timeWindowMinutes: number;
    captionRegex: string;
    folderTemplate: string;
    fallbackFolderTemplate: string;
    mediaFilters?: MediaFilters;
    googleSheets?: GoogleSheetsSettings;
    validation?: ValidationSettings;
    sopFilter?: SopFilterSettings;
    scrollDelayMinMs: number;
    scrollDelayMaxMs: number;
    saveDelayMinMs: number;
    saveDelayMaxMs: number;
    maxScrollStepsPerPass: number;
    scanFullHistory: boolean;
    downloadDateFrom?: string;
    downloadDateTo?: string;
    pollIntervalMs: number;
    browserChannel?: BrowserChannel;
    autoStartOnBoot?: boolean;
    logLevel?: ConfiguredLogLevel;
    logRetentionDays?: number;
    maxRetryAttempts?: number;
}

export interface BatchSummary {
    batchId: string;
    folderName: string;
    groupName?: string;
    outputRoot?: string | null;
    sender: string;
    anchorKey: string;
    photoCount: number;
    exportedCount?: number;
    driveUrlCount?: number;
    validatedCount?: number;
    needsReviewCount?: number;
    rejectedCount?: number;
    sopCompletedRequired?: number;
    sopTotalRequired?: number;
    sopCompletedPhotos?: number;
    sopTotalRequiredPhotos?: number;
    sopDocWarningsCount?: number;
    firstTimestamp: string;
    lastTimestamp: string;
    status: BatchStatus;
}

export interface PhotoEntry {
    batch: string;
    sender: string;
    timestamp: string;
    caption: string;
    sha256: string;
    filename: string;
    filePath?: string;
    messageId?: string;
    isDuplicate?: boolean;
    duplicateOf?: string;
    driveUrl?: string | null;
    driveFileId?: string | null;
    sheetExportedAt?: string | null;
    sheetRowKey?: string;
    validationStatus?: 'pending' | 'validated' | 'needs_review' | 'rejected' | 'error';
    sopCategory?: string;
    sopConfidence?: number | null;
    sopSource?: string;
    sopReason?: string;
    docAudit?: DocAuditResult | null;
    reviewedAt?: string | null;
    reviewNote?: string;
}

export interface BatchDetail extends BatchSummary {
    photos: PhotoEntry[];
    sopChecklist?: SopChecklistSummary;
}

export interface RetryItem {
    id: string;
    kind?: 'album' | 'photo';
    messageId: string | null;
    albumId?: string | null;
    groupName?: string;
    sender: string;
    senderNumber?: string | null;
    timestamp: string;
    caption: string;
    estimatedCount?: number;
    plusOverlayCount?: number;
    attempts: number;
    lastError: string;
    errorCategory?: string;
    retryable?: boolean;
    nextRetryAt?: string | null;
    addedAt: string;
    lastAttemptAt: string;
    status: string;
}

export interface LogEntry {
    id: string;
    timestamp: string;
    level: LogLevel;
    module?: string;
    code?: string;
    requestId?: string;
    message: string;
    meta?: unknown;
}

export interface Stats {
    totalSaved: number;
    duplicatesTagged?: number;
    duplicatesSkipped?: number;
    filteredSkipped?: number;
    failedCount: number;
    knownHashes?: number;
    knownProcessedMessages?: number;
}

export interface WatcherSnapshot {
    runtime: RuntimeStatus;
    settings: Settings;
    batches: BatchSummary[];
    validatedFolders?: ValidatedFolderSummary[];
    retryQueue: RetryItem[];
    logs: LogEntry[];
    stats: Stats;
    updatedAt: string;
}

export type DashboardRange = '7d' | '30d' | 'all';

export interface DashboardSummary {
    totalPhotos: number;
    totalBatches: number;
    validatedCount: number;
    pendingCount: number;
    needsReviewCount: number;
    rejectedCount?: number;
    errorCount: number;
    validatedRatePct: number;
    districtsCount: number;
    villagesCount: number;
    uniqueSenders: number;
    exportedCount: number;
    driveUrlCount: number;
    sheetsRatePct: number;
    duplicatesCount: number;
    filteredSkipped: number;
}

export interface DailyActivityPoint {
    date: string;
    uploaded: number;
    downloaded: number;
    validated: number;
}

export interface DistrictStat {
    district: string;
    photoCount: number;
    villageCount: number;
    validatedCount: number;
}

export interface VillageStat {
    folderName: string;
    district: string;
    village: string;
    regency: string;
    province: string;
    photoCount: number;
    lat: number | null;
    lng: number | null;
    groups: string[];
    senders: string[];
    lastValidatedAt: string;
    sopCompletedRequired?: number;
    sopTotalRequired?: number;
    sopDocWarningsCount?: number;
}

export interface GroupStat {
    groupName: string;
    photoCount: number;
    batchCount: number;
    validatedCount: number;
}

export interface SenderStat {
    sender: string;
    senderName: string;
    senderNumber: string;
    photoCount: number;
    validatedCount: number;
}

export interface MapClusterPhoto {
    batchId: string;
    filename: string;
    validatedFilename: string;
    validatedFolder: string;
    timestamp: string;
    sender: string;
}

export interface MapCluster {
    clusterKey: string;
    folderName: string;
    status: string;
    district: string;
    village: string;
    regency: string;
    province: string;
    photoCount: number;
    lat: number;
    lng: number;
    groups: string[];
    lastValidatedAt: string;
    samplePhotos: MapClusterPhoto[];
}

export interface DashboardStats {
    ok?: boolean;
    filters: {
        range: DashboardRange;
        group: string;
    };
    availableGroups: string[];
    summary: DashboardSummary;
    dailyActivity: DailyActivityPoint[];
    validationBreakdown: {
        validated: number;
        pending: number;
        needsReview: number;
        rejected?: number;
        error: number;
    };
    sheetsBreakdown: {
        withDriveUrl: number;
        exportedLocalOnly: number;
        notExported: number;
    };
    byDistrict: DistrictStat[];
    byVillage: VillageStat[];
    byGroup: GroupStat[];
    topSenders: SenderStat[];
    mapClusters: MapCluster[];
}

export type InspectorStatusKey =
    | 'needs_review'
    | 'rejected'
    | 'pending'
    | 'doc_warnings'
    | 'validated'
    | 'unreviewed';

export type InspectorStatusFilter = 'all' | InspectorStatusKey;

export interface InspectorPhotoItem extends ValidatedPhotoEntry {
    imageUrl: string;
    thumbUrl?: string;
    ocrText: string;
    reviewedAt: string | null;
    reviewNote: string;
}

export interface InspectorPhotosCounts {
    all: number;
    pending: number;
    needs_review: number;
    rejected: number;
    validated: number;
    doc_warnings: number;
    unreviewed: number;
}

export interface InspectorPhotosResponse {
    ok: boolean;
    total: number;
    counts: InspectorPhotosCounts;
    photos: InspectorPhotoItem[];
}

export interface InspectorTarget {
    batchId?: string;
    filename?: string;
    statusFilter?: InspectorStatusFilter;
    nonce: number;
}

export interface LocalPhotoTestResult {
    ok: boolean;
    dryRun: boolean;
    filename: string;
    sizeBytes: number;
    overallVerdict: 'validated' | 'needs_review' | 'rejected';
    verdictReason: string;
    hasTimestampWatermark: boolean;
    captureTimestamp: string | null;
    ocrSource: string;
    ocrText: string;
    location: {
        lat: number | null;
        lng: number | null;
        accuracyMeters: number | null;
        district: string;
        village: string;
        regency: string;
        province: string;
        geocodeProvider: string | null;
        predictedFolder: string;
        matchedBy: string;
        distanceMeters: number | null;
    };
    sop: {
        decision: string;
        categoryId: string | null;
        categoryLabel: string | null;
        shortLabel: string | null;
        confidence: number;
        source: string;
        reason: string;
        docAudit: DocAuditResult | null;
    } | null;
}

export interface FactoryResetFolderPreview {
    path: string;
    safe: boolean;
    reason: string | null;
    exists: boolean;
}

export interface FactoryResetPreview {
    ok?: boolean;
    willDelete: {
        batchesCount: number;
        photosCount: number;
        validatedCount: number;
        needsReviewCount: number;
        rejectedCount: number;
        retryCount: number;
        hashesCount: number;
        processedMessagesCount: number;
        geocodeCacheCount: number;
        folders: FactoryResetFolderPreview[];
        profileDir: string;
        profileExists: boolean;
        logFilePath: string;
        logsDir: string | null;
        authCookie: boolean;
        browserLocalStorage: boolean;
    };
    willPreserve: {
        trainedSamplesCount: number;
        trainedCategoriesCount: number;
        modelsDir: string;
        tessdataDir: string;
    };
}

export interface FactoryResetResult {
    ok: boolean;
    wiped: {
        folders: string[];
        removedFolderEntries: number;
        profileCleared: boolean;
        removedLogFiles: number;
        sqliteReset: boolean;
        authCookieCleared: boolean;
    };
    preserved: {
        trainedSamplesCount: number;
        trainedCategoriesCount: number;
        modelsDir: string;
        tessdataDir: string;
    };
    warnings: string[];
    message: string;
}

export interface SopSampleItem {
    filename: string;
    categoryId: string;
    required: boolean;
    page: number | null;
    width: number | null;
    height: number | null;
    slotLabel: string;
    url: string;
    thumbUrl: string;
}

export interface SopSamplesResponse {
    ok: boolean;
    available: boolean;
    totalFiles: number;
    samples: SopSampleItem[];
    byCategory: Record<string, SopSampleItem[]>;
}

export type KdmpStatus = 'Waiting' | 'Pending' | 'Done';

export type KdmpSortKey = 'default' | 'manual' | 'nik' | 'nama' | 'photos' | 'status' | 'reason' | 'updated';

export interface KdmpQueryFilters {
    search?: string;
    status?: 'all' | KdmpStatus;
    source?: 'all' | 'with_photos' | 'drive' | 'whatsapp';
    nik?: string;
    nama?: string;
    reason?: string;
    hasPhotos?: 'all' | 'yes' | 'no' | 'drive' | 'whatsapp';
    sortBy?: KdmpSortKey;
    sortDir?: 'asc' | 'desc';
}

export interface KdmpSite {
    nikKdmp: string;
    namaKdmp: string;
    desa: string;
    kecamatan: string;
    kabupaten: string;
    provinsi: string;
    driveFolderId: string;
    driveFolderUrl: string;
    status: KdmpStatus;
    reason: string;
    photoCount: number;
    waPhotoCount: number;
    drivePhotoCount: number;
    collageLocalPath: string;
    collageDriveUrl: string;
    collageDriveId: string;
    collageUpdatedAt: string | null;
    hasCollage: boolean;
    collageUrl: string;
    lastValidatedAt: string | null;
    lastExportedAt: string | null;
    updatedAt: string;
}

export interface KdmpPhotoItem {
    id: number;
    nikKdmp: string;
    source: 'drive' | 'whatsapp';
    sourceKey: string;
    filename: string;
    localPath: string;
    driveFileId: string;
    driveUrl: string;
    mimeType: string;
    sortOrder: number;
    createdAt: string;
    reviewStatus?: string;
    validationStatus?: 'pending' | 'validated' | 'needs_review' | 'rejected' | 'error';
    sopCategory?: string;
    batchId?: string;
    waFilename?: string;
    reviewNote?: string;
    imageUrl: string;
    thumbUrl: string;
}

export interface KdmpValidationLog {
    id: number;
    nikKdmp: string;
    namaKdmp: string;
    photoCount: number;
    status: KdmpStatus;
    reason: string;
    collageDriveUrl: string;
    validatedAt: string;
    exportedAt: string | null;
}

export interface KdmpListCounts {
    all: number;
    Waiting: number;
    Pending: number;
    Done: number;
    withPhotos: number;
}

export interface KdmpListResponse {
    ok: boolean;
    total: number;
    counts: KdmpListCounts;
    sites: KdmpSite[];
}

export interface KdmpDetailResponse {
    ok: boolean;
    site: KdmpSite;
    photos: KdmpPhotoItem[];
    validationLogs: KdmpValidationLog[];
}

export interface UpdateCheckInfo {
    ok: boolean;
    currentVersion: string;
    latestVersion: string;
    updateAvailable: boolean;
    isPrerelease: boolean;
    releaseName: string;
    releaseUrl: string;
    releaseNotes: string;
    publishedAt: string | null;
    assetName: string;
    assetSize: number;
    assetUrl: string;
    canAutoInstall: boolean;
    installedMode: boolean;
    checkedAt: string;
    fromCache?: boolean;
}
