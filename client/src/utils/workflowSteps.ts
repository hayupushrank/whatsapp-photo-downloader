/**
 * Single source of truth for the canonical 5-step chronological automation workflow:
 * 1. Download / Search  -> WhatsApp capture (Watcher / By Caption) & Google Drive sync
 * 2. Inspect            -> Browse raw downloads & run 1-click automated check on pending photos
 * 3. Validate           -> Auto OCR / GPS / 34-SOP validation + human Needs Review exceptions
 * 4. Review             -> KDMP List & Modal (per-photo/batch Approve/Reject, 34-SOP tracking)
 * 5. Report             -> Export verified KDMP rows & collages (Sheets, Excel, CSV, PDF)
 */
export interface WorkflowMetrics {
    isRunning: boolean;
    hasGroups: boolean;
    totalPhotos: number;
    pendingValidationCount: number;
    needsReviewCount: number;
    validatedCount: number;
    exportedCount: number;
}

export type WorkflowStepNumber = 1 | 2 | 3 | 4 | 5;

/**
 * Determine the single next recommended step (1 -> 2 -> 3 -> 4 -> 5)
 * so the UI highlights exactly one clear action forward.
 */
export function computeRecommendedWorkflowStep(m: WorkflowMetrics): WorkflowStepNumber {
    if (m.isRunning || !m.hasGroups || m.totalPhotos === 0) return 1;
    if (m.pendingValidationCount > 0) return 2;
    if (m.needsReviewCount > 0) return 3;
    if (m.validatedCount > 0 && m.exportedCount >= m.validatedCount) return 5;
    return 4;
}
