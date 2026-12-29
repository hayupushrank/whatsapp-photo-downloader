import type { DocAuditResult, InspectorPhotoItem } from '../../types';

export const DOC_CATEGORY_ID = '08_dokumen_bapb_surat_jalan';

export interface InspectorDraftValues {
    district: string;
    village: string;
    lat: string;
    lng: string;
    sopCategory: string;
    reviewNote: string;
    docAudit: {
        docType: string;
        hasSignatures: boolean;
        dateFilled: boolean;
        stampCount: string;
        stampOverlapsSignature: boolean;
        hasScribbles: boolean;
    };
}

export function buildInitialDraft(photo: InspectorPhotoItem | null): InspectorDraftValues {
    const audit = photo?.docAudit;
    const normalizedDocType =
        audit?.docType === 'SURAT_JALAN'
            ? 'SURAT_JALAN_AUCMA'
            : audit?.docType === 'DELIVERY_NOTE'
              ? 'DELIVERY_NOTE_WILOG'
              : audit?.docType || 'BAPB_P2';
    return {
        district: photo?.district || '',
        village: photo?.village || '',
        lat: photo && photo.photoLat !== null && photo.photoLat !== undefined ? String(photo.photoLat) : '',
        lng: photo && photo.photoLng !== null && photo.photoLng !== undefined ? String(photo.photoLng) : '',
        sopCategory: photo?.sopCategory || '',
        reviewNote: photo?.reviewNote || '',
        docAudit: {
            docType: normalizedDocType,
            hasSignatures: audit ? audit.hasSignatures !== false : true,
            dateFilled: audit ? audit.dateFilled !== false : true,
            stampCount:
                audit && audit.stampCount !== null && audit.stampCount !== undefined
                    ? String(audit.stampCount)
                    : '2',
            stampOverlapsSignature: Boolean(audit?.stampOverlapsSignature),
            hasScribbles: Boolean(audit?.hasScribbles),
        },
    };
}

export function buildDocAuditPayload(draft: InspectorDraftValues): Partial<DocAuditResult> | undefined {
    if (draft.sopCategory !== DOC_CATEGORY_ID) return undefined;
    const parsedStamp = draft.docAudit.stampCount.trim() === '' ? null : Number(draft.docAudit.stampCount);
    return {
        docType: draft.docAudit.docType,
        hasSignatures: draft.docAudit.hasSignatures,
        dateFilled: draft.docAudit.dateFilled,
        stampCount: parsedStamp !== null && Number.isFinite(parsedStamp) ? parsedStamp : null,
        stampOverlapsSignature: draft.docAudit.stampOverlapsSignature,
        hasScribbles: draft.docAudit.hasScribbles,
    };
}
