import { useCallback, useRef, useState } from 'react';
import {
    Alert,
    Box,
    Button,
    Chip,
    CircularProgress,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    Divider,
    Stack,
    Typography,
} from '@mui/material';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import CloudUploadOutlinedIcon from '@mui/icons-material/CloudUploadOutlined';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import ScienceOutlinedIcon from '@mui/icons-material/ScienceOutlined';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import { testLocalPhoto } from '../../api';
import { MONO_FONT } from '../../theme';
import type { LocalPhotoTestResult } from '../../types';
import { MiniGpsMap } from './MiniGpsMap';

interface LocalPhotoTesterDialogProps {
    open: boolean;
    onClose: () => void;
}

const MAX_BYTES = 10 * 1024 * 1024;

export function LocalPhotoTesterDialog({ open, onClose }: LocalPhotoTesterDialogProps) {
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const [dragOver, setDragOver] = useState(false);
    const [previewUrl, setPreviewUrl] = useState<string | null>(null);
    const [testing, setTesting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [result, setResult] = useState<LocalPhotoTestResult | null>(null);

    const runFileTest = useCallback(async (file: File) => {
        setError(null);
        setResult(null);
        if (!file.type.startsWith('image/')) {
            setError('Please drop or choose an image file (JPG, PNG, or WEBP).');
            return;
        }
        if (file.size > MAX_BYTES) {
            setError(`Image exceeds 10 MB maximum (${(file.size / (1024 * 1024)).toFixed(1)} MB).`);
            return;
        }

        setTesting(true);
        try {
            const dataUrl = await new Promise<string>((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result || ''));
                reader.onerror = () => reject(new Error('Failed to read local file.'));
                reader.readAsDataURL(file);
            });
            setPreviewUrl(dataUrl);

            const res = await testLocalPhoto({
                imageBase64: dataUrl,
                mimeType: file.type,
                filename: file.name,
            });
            setResult(res);
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : 'Local photo test failed.');
        } finally {
            setTesting(false);
        }
    }, []);

    const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
        e.preventDefault();
        setDragOver(false);
        const file = e.dataTransfer.files?.[0];
        if (file) void runFileTest(file);
    };

    const verdictColor =
        result?.overallVerdict === 'validated'
            ? 'success'
            : result?.overallVerdict === 'rejected'
              ? 'error'
              : 'warning';

    return (
        <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
            <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <ScienceOutlinedIcon color="primary" />
                Test Local Photo (Dry-Run Inspector)
            </DialogTitle>
            <DialogContent dividers>
                <Stack spacing={2}>
                    <Alert severity="info" sx={{ py: 0.5 }}>
                        Runs live OCR watermark detection, reverse geocoding, village-folder preview, local CLIP +
                        Gemini SOP classification, and Document 1 compliance audit purely in memory — nothing is saved
                        to disk or SQLite.
                    </Alert>

                    {/* Dropzone */}
                    <Box
                        onDragOver={(e) => {
                            e.preventDefault();
                            setDragOver(true);
                        }}
                        onDragLeave={() => setDragOver(false)}
                        onDrop={handleDrop}
                        onClick={() => fileInputRef.current?.click()}
                        sx={{
                            p: 3,
                            borderRadius: 2,
                            border: 2,
                            borderStyle: 'dashed',
                            borderColor: dragOver ? 'primary.main' : 'divider',
                            bgcolor: dragOver ? 'action.selected' : 'action.hover',
                            textAlign: 'center',
                            cursor: 'pointer',
                            transition: 'all 120ms ease',
                        }}
                    >
                        <input
                            ref={fileInputRef}
                            type="file"
                            accept="image/*"
                            hidden
                            onChange={(e) => {
                                const file = e.target.files?.[0];
                                if (file) void runFileTest(file);
                                e.target.value = '';
                            }}
                        />
                        {testing ? (
                            <Stack alignItems="center" spacing={1}>
                                <CircularProgress size={28} />
                                <Typography variant="body2" fontWeight={600}>
                                    Running OCR, GPS Geocode &amp; SOP Vision analysis…
                                </Typography>
                            </Stack>
                        ) : (
                            <Stack alignItems="center" spacing={0.75}>
                                <CloudUploadOutlinedIcon fontSize="large" color="primary" />
                                <Typography variant="body2" fontWeight={600}>
                                    Drag &amp; drop any photo here, or click to pick a file
                                </Typography>
                                <Typography variant="caption" color="text.secondary">
                                    Supports JPG, PNG, WEBP up to 10 MB
                                </Typography>
                            </Stack>
                        )}
                    </Box>

                    {error && <Alert severity="error">{error}</Alert>}

                    {result && (
                        <Stack spacing={2}>
                            <Alert
                                severity={verdictColor}
                                icon={
                                    result.overallVerdict === 'validated' ? (
                                        <CheckCircleOutlineIcon />
                                    ) : result.overallVerdict === 'rejected' ? (
                                        <ErrorOutlineIcon />
                                    ) : (
                                        <WarningAmberIcon />
                                    )
                                }
                            >
                                <Typography variant="subtitle2" fontWeight={700}>
                                    Predicted Verdict: {result.overallVerdict.toUpperCase()}
                                </Typography>
                                <Typography variant="body2">{result.verdictReason}</Typography>
                            </Alert>

                            <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
                                {previewUrl && (
                                    <Box
                                        sx={{
                                            width: { xs: '100%', md: 280 },
                                            flexShrink: 0,
                                            borderRadius: 1.5,
                                            overflow: 'hidden',
                                            bgcolor: '#0b1017',
                                            border: 1,
                                            borderColor: 'divider',
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            p: 1,
                                        }}
                                    >
                                        <Box
                                            component="img"
                                            src={previewUrl}
                                            alt={result.filename}
                                            sx={{ maxWidth: '100%', maxHeight: 260, objectFit: 'contain' }}
                                        />
                                    </Box>
                                )}

                                <Stack spacing={1.25} sx={{ flex: 1, minWidth: 0 }}>
                                    <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
                                        <Chip
                                            size="small"
                                            color={result.hasTimestampWatermark ? 'success' : 'error'}
                                            label={
                                                result.hasTimestampWatermark
                                                    ? `Timestamp: ${result.captureTimestamp || 'Detected'}`
                                                    : 'No Timestamp Watermark'
                                            }
                                        />
                                        {result.sop?.shortLabel && (
                                            <Chip
                                                size="small"
                                                color={result.sop.categoryId === 'non_sop' ? 'error' : 'info'}
                                                label={`${result.sop.shortLabel} (${Math.round((result.sop.confidence || 0) * 100)}%)`}
                                            />
                                        )}
                                        <Chip
                                            size="small"
                                            variant="outlined"
                                            label={`Folder: ${result.location.predictedFolder}`}
                                            sx={{ fontFamily: MONO_FONT, fontSize: '0.72rem' }}
                                        />
                                    </Stack>

                                    <Typography variant="body2">
                                        <strong>District:</strong> {result.location.district || '—'} ·{' '}
                                        <strong>Village:</strong> {result.location.village || '—'}
                                        {result.location.matchedBy !== 'none'
                                            ? ` (${result.location.matchedBy})`
                                            : ''}
                                    </Typography>

                                    {result.sop && (
                                        <Typography variant="caption" color="text.secondary">
                                            <strong>SOP ({result.sop.source}):</strong> {result.sop.reason}
                                        </Typography>
                                    )}

                                    {result.sop?.docAudit && (
                                        <Alert
                                            severity={result.sop.docAudit.compliant ? 'success' : 'warning'}
                                            sx={{ py: 0.25 }}
                                        >
                                            <strong>Doc-1 Audit ({result.sop.docAudit.docType}):</strong>{' '}
                                            {result.sop.docAudit.compliant
                                                ? 'All Document 1 checks passed.'
                                                : result.sop.docAudit.issues.join(' • ')}
                                        </Alert>
                                    )}

                                    <MiniGpsMap
                                        lat={result.location.lat}
                                        lng={result.location.lng}
                                        accuracyMeters={result.location.accuracyMeters}
                                        label={result.location.predictedFolder}
                                        height={150}
                                    />
                                </Stack>
                            </Stack>

                            <Divider />

                            <Box>
                                <Typography variant="caption" fontWeight={700} color="text.secondary">
                                    Extracted OCR Text ({result.ocrSource})
                                </Typography>
                                <Box
                                    component="pre"
                                    sx={{
                                        mt: 0.5,
                                        mb: 0,
                                        p: 1,
                                        borderRadius: 1,
                                        bgcolor: 'action.hover',
                                        fontFamily: MONO_FONT,
                                        fontSize: '0.7rem',
                                        whiteSpace: 'pre-wrap',
                                        wordBreak: 'break-word',
                                        maxHeight: 130,
                                        overflowY: 'auto',
                                    }}
                                >
                                    {result.ocrText || '(No text extracted)'}
                                </Box>
                            </Box>
                        </Stack>
                    )}
                </Stack>
            </DialogContent>
            <DialogActions>
                <Button onClick={onClose}>Close</Button>
            </DialogActions>
        </Dialog>
    );
}
