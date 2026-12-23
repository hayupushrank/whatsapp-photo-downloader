export type WatcherState =
    | 'Idle'
    | 'Starting'
    | 'Waiting for QR'
    | 'Selecting Groups'
    | 'Running'
    | 'Pausing'
    | 'Paused'
    | 'Stopping'
    | 'Error';

export type ProgressPhase = 'idle' | 'scanning' | 'downloading' | 'monitoring';

export type BatchStatus = 'Queued' | 'Saving' | 'Done' | 'Partial/Error';

export type BatchMode = 'caption-fallback' | 'hybrid' | 'time-window' | 'anchor';

export type LogLevel = 'info' | 'success' | 'warn' | 'error';

export type SheetLinkMode = 'both' | 'drive' | 'local';

export interface GoogleSheetsSettings {
    webAppUrl: string;
    sheetName: string;
    driveParentFolderId: string;
    linkMode: SheetLinkMode;
}

export interface ValidationSettings {
    validatedFolder: string;
    folderTemplate: string;
    autoValidateOnDownload: boolean;
    googleMapsApiKey: string;
    geminiApiKey: string;
}

export interface ValidationProgress {
    running: boolean;
    total: number;
    completed: number;
    validatedCount: number;
    needsReviewCount: number;
    failedCount: number;
    percent: number;
    currentLabel: string;
}

export interface ValidatedFolderSummary {
    folderName: string;
    status: 'validated' | 'needs_review';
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
    validationStatus: 'pending' | 'validated' | 'needs_review' | 'error';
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
}

export interface ProgressState {
    phase: ProgressPhase;
    currentGroup?: string | null;
    groupIndex?: number;
    totalGroups?: number;
    scannedTotal: number;
    alreadyDownloaded: number;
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

export interface RuntimeStatus {
    state: WatcherState;
    statusDetail: string;
    currentBatch: string | null;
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
}

export interface Settings {
    groupName: string;
    groups: GroupConfig[];
    driveSyncFolder: string;
    batchMode: BatchMode;
    timeWindowMinutes: number;
    captionRegex: string;
    folderTemplate: string;
    fallbackFolderTemplate: string;
    mediaFilters?: MediaFilters;
    googleSheets?: GoogleSheetsSettings;
    validation?: ValidationSettings;
    scrollDelayMinMs: number;
    scrollDelayMaxMs: number;
    saveDelayMinMs: number;
    saveDelayMaxMs: number;
    maxScrollStepsPerPass: number;
    scanFullHistory: boolean;
    pollIntervalMs: number;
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
}

export interface BatchDetail extends BatchSummary {
    photos: PhotoEntry[];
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
    addedAt: string;
    lastAttemptAt: string;
    status: string;
}

export interface LogEntry {
    id: string;
    timestamp: string;
    level: LogLevel;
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
