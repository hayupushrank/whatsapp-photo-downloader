import type {
    BatchDetail,
    DashboardRange,
    DashboardStats,
    DocAuditResult,
    FactoryResetPreview,
    FactoryResetResult,
    GoogleSheetsSettings,
    InspectorPhotoItem,
    InspectorPhotosResponse,
    InspectorStatusFilter,
    InspectorStatusKey,
    LocalPhotoTestResult,
    Settings,
    SheetLinkMode,
    SopCategorySpec,
    SopChecklistSummary,
    SopModelStatus,
    SopSamplesResponse,
    ValidatedPhotoEntry,
    WatcherSnapshot,
    WhatsAppCategory,
} from './types';

const DEFAULT_API_TIMEOUT_MS = 30_000;
const LONG_API_TIMEOUT_MS = 300_000;

async function apiRequest<T>(
    url: string,
    options: RequestInit & { timeoutMs?: number } = {}
): Promise<T> {
    const { timeoutMs, signal: externalSignal, ...fetchOpts } = options;
    const isLongRoute =
        /\/api\/(validation\/run|inspector\/photos\/(bulk|reanalyze)|inspector\/test-local|sop\/(model\/warmup|train-folder)|sheets\/export|system\/factory-reset)/.test(
            url
        );
    const effectiveTimeout = timeoutMs ?? (isLongRoute ? LONG_API_TIMEOUT_MS : DEFAULT_API_TIMEOUT_MS);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), effectiveTimeout);

    if (externalSignal) {
        if (externalSignal.aborted) controller.abort();
        else externalSignal.addEventListener('abort', () => controller.abort(), { once: true });
    }

    let res: Response;
    try {
        res = await fetch(url, {
            headers: { 'Content-Type': 'application/json', ...(fetchOpts.headers || {}) },
            ...fetchOpts,
            signal: controller.signal,
        });
    } catch (err: unknown) {
        if (err instanceof DOMException && err.name === 'AbortError') {
            throw new Error(`Request timed out after ${Math.round(effectiveTimeout / 1000)}s (${url}).`);
        }
        throw err;
    } finally {
        window.clearTimeout(timer);
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        if (res.status === 401 && url !== '/api/auth/login' && url !== '/api/auth/status') {
            window.dispatchEvent(new CustomEvent('wa:auth-expired'));
        }
        const errPayload = data as { error?: string; code?: string; requestId?: string };
        const rawErr = errPayload.error || `Request failed (${res.status})`;
        if (res.status === 404 && /API endpoint not found:/i.test(rawErr)) {
            throw new Error(
                `${rawErr} (Backend server may be outdated — restart "npm start" or run "npm run dev:server".)`
            );
        }
        const suffix = errPayload.requestId ? ` [req:${errPayload.requestId}]` : '';
        throw new Error(`${rawErr}${suffix}`);
    }
    return data as T;
}

export function fetchStatus(): Promise<WatcherSnapshot> {
    return apiRequest<WatcherSnapshot>('/api/status');
}

export function fetchAuthStatus(): Promise<{
    ok: boolean;
    authRequired: boolean;
    authenticated: boolean;
}> {
    return apiRequest('/api/auth/status');
}

export function loginWithPassword(password: string): Promise<{
    ok: boolean;
    authRequired: boolean;
    authenticated: boolean;
}> {
    return apiRequest('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ password }),
    });
}

export function logoutSession(): Promise<{ ok: boolean }> {
    return apiRequest('/api/auth/logout', { method: 'POST' });
}

export function updateSettings(patch: Partial<Settings>): Promise<{ ok: boolean; settings: Settings }> {
    return apiRequest('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(patch),
    });
}

export function startWatcher(): Promise<{
    ok: boolean;
    started: boolean;
    selectingGroups?: boolean;
    message: string;
}> {
    return apiRequest('/api/watcher/start', { method: 'POST' });
}

export function pauseWatcher(): Promise<{ ok: boolean; paused: boolean; message: string }> {
    return apiRequest('/api/watcher/pause', { method: 'POST' });
}

export function stopWatcher(force = false): Promise<{ ok: boolean; stopped: boolean; forced?: boolean; message: string }> {
    return apiRequest('/api/watcher/stop', {
        method: 'POST',
        body: JSON.stringify(force ? { force: true } : {}),
    });
}

export function resetWhatsAppProfile(): Promise<{ ok: boolean; removed: string[]; message: string }> {
    return apiRequest('/api/whatsapp/profile/reset', { method: 'POST' });
}

export function rescanHistory(): Promise<{ ok: boolean; message: string }> {
    return apiRequest('/api/watcher/rescan', { method: 'POST' });
}

export function retryFailed(id?: string): Promise<{ ok: boolean; retried?: number; succeeded?: number; message?: string }> {
    return apiRequest('/api/retry', {
        method: 'POST',
        body: JSON.stringify(id ? { id } : {}),
    });
}

export function dismissRetryItem(id: string): Promise<{ ok: boolean }> {
    return apiRequest(`/api/retry/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function clearRetryQueue(mode: 'all' | 'permanent' = 'all'): Promise<{
    ok: boolean;
    removedCount: number;
    remaining: number;
    message: string;
}> {
    return apiRequest(`/api/retry?mode=${encodeURIComponent(mode)}`, { method: 'DELETE' });
}

export function openOutputFolder(
    options?: string | { folderName?: string; batchId?: string }
): Promise<{ ok: boolean; path: string }> {
    const payload =
        typeof options === 'string'
            ? { folderName: options }
            : options && typeof options === 'object'
              ? options
              : {};
    return apiRequest('/api/open-folder', {
        method: 'POST',
        body: JSON.stringify(payload),
    });
}

export function browseFolderNative(
    initialPath?: string
): Promise<{ ok: boolean; cancelled?: boolean; path?: string | null; fallbackRecommended?: boolean; error?: string }> {
    return apiRequest('/api/browse-folder', {
        method: 'POST',
        body: JSON.stringify(initialPath ? { initialPath } : {}),
    });
}

export interface FsDirEntry {
    name: string;
    path: string;
    isDrive: boolean;
}

export function listFsDirectory(
    dirPath = ''
): Promise<{ ok: boolean; currentPath: string; parentPath: string | null; entries: FsDirEntry[] }> {
    const qs = dirPath ? `?path=${encodeURIComponent(dirPath)}` : '';
    return apiRequest(`/api/fs/list${qs}`);
}

export function createFsDirectory(
    parentPath: string,
    name: string
): Promise<{ ok: boolean; path: string }> {
    return apiRequest('/api/fs/mkdir', {
        method: 'POST',
        body: JSON.stringify({ parentPath, name }),
    });
}

export interface WhatsAppGroupsScanResponse {
    ok: boolean;
    categories: WhatsAppCategory[];
    selectedCategory: string;
    groups: string[];
    scannedSteps?: number;
    scannedAt?: string | null;
    error?: string | null;
}

export function fetchWhatsAppGroups(options?: {
    category?: string;
    launch?: boolean;
}): Promise<WhatsAppGroupsScanResponse> {
    const params = new URLSearchParams();
    if (options?.category) params.set('category', options.category);
    if (options?.launch) params.set('launch', '1');
    const qs = params.toString();
    return apiRequest(`/api/whatsapp/groups${qs ? `?${qs}` : ''}`);
}

export function confirmSelectedGroups(options: {
    groupNames: string[];
    startMonitoring?: boolean;
    dateFrom?: string;
    dateTo?: string;
}): Promise<{
    ok: boolean;
    addedCount: number;
    enabledExistingCount: number;
    settings: Settings;
    started: boolean;
    message: string;
}> {
    return apiRequest('/api/whatsapp/groups/confirm', {
        method: 'POST',
        body: JSON.stringify(options),
    });
}

export async function fetchBatchDetail(batchId: string): Promise<BatchDetail> {
    const res = await apiRequest<{ ok: boolean; batch: BatchDetail }>(
        `/api/batches/${encodeURIComponent(batchId)}`
    );
    return res.batch;
}

export function getBatchPhotoUrl(batchId: string, filename: string, opts?: { thumb?: boolean }): string {
    const base = `/api/batches/${encodeURIComponent(batchId)}/photos/${encodeURIComponent(filename)}`;
    return opts?.thumb ? `${base}?thumb=1` : base;
}

export function syncBatchesWithDisk(): Promise<{
    ok: boolean;
    changed: boolean;
    removedBatches: number;
    removedPhotos: number;
    removedRetries?: number;
    resetValidatedPhotos?: number;
    skippedUnmounted?: number;
    message: string;
}> {
    return apiRequest('/api/batches/sync', { method: 'POST' });
}

export function deleteBatch(
    batchId: string,
    deleteFiles = true
): Promise<{
    ok: boolean;
    removed: boolean;
    folderName: string;
    deletedFromDisk: boolean;
    removedRetries?: number;
    message: string;
}> {
    return apiRequest(`/api/batches/${encodeURIComponent(batchId)}?deleteFiles=${deleteFiles ? 'true' : 'false'}`, {
        method: 'DELETE',
    });
}

export function clearActivityLogs(): Promise<{
    ok: boolean;
    clearedCount: number;
    logFilePath: string;
    message: string;
}> {
    return apiRequest('/api/logs', { method: 'DELETE' });
}

export function openActivityLogFile(): Promise<{
    ok: boolean;
    path: string;
    message: string;
}> {
    return apiRequest('/api/logs/open', { method: 'POST' });
}

export function getLogDownloadUrl(format: 'txt' | 'jsonl' = 'txt'): string {
    return `/api/logs/download?format=${encodeURIComponent(format)}`;
}

export function fetchSheetsScriptTemplate(): Promise<{ ok: boolean; script: string }> {
    return apiRequest('/api/sheets/script-template');
}

export function testSheetsConnection(config?: Partial<GoogleSheetsSettings>): Promise<{
    ok: boolean;
    spreadsheetName: string;
    sheetName: string;
    sheetExists: boolean;
    driveParentFolderName: string | null;
    driveWarning: string | null;
}> {
    return apiRequest('/api/sheets/test', {
        method: 'POST',
        body: JSON.stringify(config || {}),
    });
}

export interface SheetsExportResponse {
    ok: boolean;
    inserted: number;
    updated: number;
    resolvedDriveUrls: number;
    pendingDriveSync: number;
    totalProcessed: number;
    message: string;
}

export function exportToGoogleSheets(options: {
    batchIds?: string[];
    linkMode?: SheetLinkMode;
    includeAlreadyExported?: boolean;
    onlyMissingDriveUrl?: boolean;
}): Promise<SheetsExportResponse> {
    return apiRequest('/api/sheets/export', {
        method: 'POST',
        body: JSON.stringify(options || {}),
    });
}

export function runPhotoValidation(options?: {
    batchIds?: string[];
    includeAlreadyValidated?: boolean;
    onlyNeedsReview?: boolean;
}): Promise<{
    ok: boolean;
    alreadyRunning?: boolean;
    total?: number;
    validatedCount?: number;
    needsReviewCount?: number;
    failedCount?: number;
    message: string;
}> {
    return apiRequest('/api/validation/run', {
        method: 'POST',
        body: JSON.stringify(options || {}),
    });
}

export function stopPhotoValidation(): Promise<{ ok: boolean; stopped: boolean; message: string }> {
    return apiRequest('/api/validation/stop', { method: 'POST' });
}

export async function fetchValidatedFolderDetail(folderName: string): Promise<{
    photos: ValidatedPhotoEntry[];
    sopChecklist?: SopChecklistSummary;
}> {
    const res = await apiRequest<{
        ok: boolean;
        folderName: string;
        photos: ValidatedPhotoEntry[];
        sopChecklist?: SopChecklistSummary;
    }>(`/api/validation/folders/${encodeURIComponent(folderName)}`);
    return { photos: res.photos || [], sopChecklist: res.sopChecklist };
}

export function getValidatedPhotoUrl(folderName: string, filename: string, opts?: { thumb?: boolean }): string {
    const base = `/api/validation/folders/${encodeURIComponent(folderName)}/photos/${encodeURIComponent(filename)}`;
    return opts?.thumb ? `${base}?thumb=1` : base;
}

export function openValidatedFolder(folderName?: string): Promise<{ ok: boolean; path: string }> {
    return apiRequest('/api/validation/open-folder', {
        method: 'POST',
        body: JSON.stringify(folderName ? { folderName } : {}),
    });
}

export function fetchDashboardStats(options?: {
    range?: DashboardRange;
    group?: string;
}): Promise<DashboardStats> {
    const params = new URLSearchParams();
    if (options?.range) params.set('range', options.range);
    if (options?.group) params.set('group', options.group);
    const qs = params.toString();
    return apiRequest(`/api/dashboard/stats${qs ? `?${qs}` : ''}`);
}

export function getDashboardCoverageCsvUrl(options?: {
    range?: DashboardRange;
    group?: string;
}): string {
    const params = new URLSearchParams();
    if (options?.range) params.set('range', options.range);
    if (options?.group) params.set('group', options.group);
    const qs = params.toString();
    return `/api/dashboard/coverage.csv${qs ? `?${qs}` : ''}`;
}

export function fetchSopSpec(): Promise<{
    ok: boolean;
    categories: SopCategorySpec[];
    nonSopCategoryId: string;
    document1Rules: string[];
    defaultInstruction: string;
    modelStatus: SopModelStatus | null;
}> {
    return apiRequest('/api/sop/spec');
}

export function fetchSopSamples(): Promise<SopSamplesResponse> {
    return apiRequest('/api/sop/samples');
}

export function trainSopFromFolder(folderPath: string): Promise<{
    ok: boolean;
    importedCount: number;
    trainedCategories: number;
    modelStatus?: SopModelStatus | null;
    message: string;
}> {
    return apiRequest('/api/sop/train-folder', {
        method: 'POST',
        body: JSON.stringify({ folderPath }),
    });
}

export function warmupSopModel(): Promise<{
    ok: boolean;
    modelStatus: SopModelStatus | null;
    message: string;
}> {
    return apiRequest('/api/sop/model/warmup', { method: 'POST' });
}

export function clearSopTrainingSamples(): Promise<{
    ok: boolean;
    removedCount: number;
    modelStatus?: SopModelStatus | null;
    message: string;
}> {
    return apiRequest('/api/sop/training-samples', { method: 'DELETE' });
}

export function fetchInspectorPhotos(options?: {
    status?: InspectorStatusFilter | InspectorStatusKey[];
    group?: string;
    batchId?: string;
    validatedFolder?: string;
    sopCategory?: string;
    search?: string;
    limit?: number;
    offset?: number;
}): Promise<InspectorPhotosResponse> {
    const params = new URLSearchParams();
    if (Array.isArray(options?.status)) {
        if (options.status.length > 0) params.set('status', options.status.join(','));
    } else if (options?.status && options.status !== 'all') {
        params.set('status', options.status);
    }
    if (options?.group) params.set('group', options.group);
    if (options?.batchId) params.set('batchId', options.batchId);
    if (options?.validatedFolder) params.set('validatedFolder', options.validatedFolder);
    if (options?.sopCategory) params.set('sopCategory', options.sopCategory);
    if (options?.search) params.set('search', options.search);
    if (options?.limit !== undefined) params.set('limit', String(options.limit));
    if (options?.offset !== undefined) params.set('offset', String(options.offset));
    const qs = params.toString();
    return apiRequest(`/api/inspector/photos${qs ? `?${qs}` : ''}`);
}

export function reanalyzeInspectorPhoto(payload: {
    batchId: string;
    filename: string;
}): Promise<{
    ok: boolean;
    photo: InspectorPhotoItem | null;
    suggestedFolder: string;
    hasTimestampWatermark: boolean;
    sopDecision: string | null;
    message: string;
}> {
    return apiRequest('/api/inspector/photos/reanalyze', {
        method: 'POST',
        body: JSON.stringify(payload),
    });
}

export function submitInspectorDecision(payload: {
    batchId: string;
    filename: string;
    action: 'approve' | 'reject' | 'needs_review';
    district?: string;
    village?: string;
    lat?: number | string | null;
    lng?: number | string | null;
    sopCategory?: string;
    reviewNote?: string;
    docAuditOverride?: Partial<DocAuditResult> | null;
    trainModel?: boolean;
}): Promise<{
    ok: boolean;
    action: string;
    validatedFolder: string | null;
    trained: boolean;
    photo: InspectorPhotoItem | null;
    message: string;
}> {
    return apiRequest('/api/inspector/photos/decision', {
        method: 'POST',
        body: JSON.stringify(payload),
    });
}

export function bulkInspectorAction(payload: {
    items?: Array<{ batchId: string; filename: string }>;
    action: 'approve' | 'reject' | 'needs_review' | 'revalidate' | 'reclassify';
    reclassifyPending?: boolean;
    reviewNote?: string;
    sopCategory?: string;
    district?: string;
    village?: string;
    trainModel?: boolean;
}): Promise<{
    ok: boolean;
    action: string;
    processed: number;
    succeeded: number;
    failed: number;
    errors: Array<{ batchId: string; filename: string; error: string }>;
    message: string;
}> {
    return apiRequest('/api/inspector/photos/bulk', {
        method: 'POST',
        body: JSON.stringify(payload),
    });
}

export function testLocalPhoto(payload: {
    imageBase64: string;
    mimeType?: string;
    filename?: string;
}): Promise<LocalPhotoTestResult> {
    return apiRequest('/api/inspector/test-local', {
        method: 'POST',
        body: JSON.stringify(payload),
    });
}

export function fetchFactoryResetPreview(): Promise<FactoryResetPreview> {
    return apiRequest('/api/system/factory-reset/preview');
}

export function executeFactoryReset(confirmText: string): Promise<FactoryResetResult> {
    return apiRequest('/api/system/factory-reset', {
        method: 'POST',
        body: JSON.stringify({ confirmText }),
    });
}
