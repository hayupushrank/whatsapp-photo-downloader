import type {
    BatchDetail,
    DashboardRange,
    DashboardStats,
    GoogleSheetsSettings,
    Settings,
    SheetLinkMode,
    ValidatedPhotoEntry,
    WatcherSnapshot,
    WhatsAppCategory,
} from './types';

async function apiRequest<T>(url: string, options: RequestInit = {}): Promise<T> {
    const res = await fetch(url, {
        headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
        ...options,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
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

export function getBatchPhotoUrl(batchId: string, filename: string): string {
    return `/api/batches/${encodeURIComponent(batchId)}/photos/${encodeURIComponent(filename)}`;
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

export async function fetchValidatedFolderDetail(folderName: string): Promise<ValidatedPhotoEntry[]> {
    const res = await apiRequest<{ ok: boolean; folderName: string; photos: ValidatedPhotoEntry[] }>(
        `/api/validation/folders/${encodeURIComponent(folderName)}`
    );
    return res.photos || [];
}

export function getValidatedPhotoUrl(folderName: string, filename: string): string {
    return `/api/validation/folders/${encodeURIComponent(folderName)}/photos/${encodeURIComponent(filename)}`;
}

export function manualValidatePhoto(payload: {
    batchId: string;
    filename: string;
    district?: string;
    village?: string;
    lat?: number | string | null;
    lng?: number | string | null;
}): Promise<{
    ok: boolean;
    validatedFolder: string;
    district: string;
    village: string;
    message: string;
}> {
    return apiRequest('/api/validation/manual', {
        method: 'POST',
        body: JSON.stringify(payload),
    });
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
