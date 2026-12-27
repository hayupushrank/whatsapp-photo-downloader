import { useEffect, useState } from 'react';
import {
    Alert,
    Box,
    Button,
    Chip,
    CircularProgress,
    Divider,
    FormControlLabel,
    Paper,
    Slider,
    Stack,
    Switch,
    TextField,
    Typography,
} from '@mui/material';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import DeleteSweepIcon from '@mui/icons-material/DeleteSweep';
import FolderOpenIcon from '@mui/icons-material/FolderOpen';
import RestoreIcon from '@mui/icons-material/Restore';
import {
    clearSopTrainingSamples,
    fetchSopSpec,
    trainSopFromFolder,
    warmupSopModel,
} from '../../api';
import { getSopCategoryShortLabel } from '../../constants/defaults';
import type { SopFilterSettings, SopModelStatus } from '../../types';

interface SopFilterSectionProps {
    driveSyncFolder: string;
    sopFilter: SopFilterSettings;
    browsingTarget: string | null;
    onChangeSopFilter: <K extends keyof SopFilterSettings>(
        key: K,
        value: SopFilterSettings[K]
    ) => void;
    onBrowseFolder: (
        targetKey: string,
        initialPath: string,
        title: string,
        applyPath: (selected: string) => void
    ) => void;
    onNotify: (message: string, severity?: 'success' | 'error' | 'info') => void;
}

export function SopFilterSection({
    driveSyncFolder,
    sopFilter,
    browsingTarget,
    onChangeSopFilter,
    onBrowseFolder,
    onNotify,
}: SopFilterSectionProps) {
    const [modelStatus, setModelStatus] = useState<SopModelStatus | null>(null);
    const [defaultInstruction, setDefaultInstruction] = useState('');
    const [warmingUp, setWarmingUp] = useState(false);
    const [trainingFolder, setTrainingFolder] = useState(false);
    const [clearingSamples, setClearingSamples] = useState(false);

    useEffect(() => {
        let cancelled = false;
        fetchSopSpec()
            .then((spec) => {
                if (cancelled) return;
                setModelStatus(spec.modelStatus);
                setDefaultInstruction(spec.defaultInstruction || '');
            })
            .catch(() => {});
        return () => {
            cancelled = true;
        };
    }, []);

    const handleWarmup = async () => {
        if (warmingUp) return;
        setWarmingUp(true);
        try {
            const res = await warmupSopModel();
            setModelStatus(res.modelStatus);
            onNotify(res.message || 'Local SOP vision model ready.', 'success');
        } catch (err: unknown) {
            onNotify(err instanceof Error ? err.message : 'Failed to warm up local model', 'error');
        } finally {
            setWarmingUp(false);
        }
    };

    const handleImportTrainingFolder = (selectedDir: string) => {
        if (!selectedDir || trainingFolder) return;
        setTrainingFolder(true);
        trainSopFromFolder(selectedDir)
            .then((res) => {
                if (res.modelStatus) setModelStatus(res.modelStatus);
                onNotify(res.message || `Imported ${res.importedCount} sample(s).`, 'success');
            })
            .catch((err: unknown) => {
                onNotify(err instanceof Error ? err.message : 'Training import failed', 'error');
            })
            .finally(() => setTrainingFolder(false));
    };

    const handleClearSamples = async () => {
        if (clearingSamples) return;
        setClearingSamples(true);
        try {
            const res = await clearSopTrainingSamples();
            if (res.modelStatus) setModelStatus(res.modelStatus);
            onNotify(res.message || 'Cleared custom training samples.', 'info');
        } catch (err: unknown) {
            onNotify(err instanceof Error ? err.message : 'Failed to clear samples', 'error');
        } finally {
            setClearingSamples(false);
        }
    };

    const trainedEntries = Object.entries(modelStatus?.trainedCountsByCategory || {}).filter(
        ([, count]) => count > 0
    );

    return (
        <Stack spacing={1.25}>
            <Typography variant="subtitle2" color="text.secondary">
                SOP Photo Criteria &amp; Trainable Local Vision Model (KDKMP / WILOG / AUCMA)
            </Typography>
            <Paper variant="outlined" sx={{ p: 1.5, bgcolor: 'background.default' }}>
                <Stack spacing={1.5}>
                    <FormControlLabel
                        control={
                            <Switch
                                size="small"
                                checked={sopFilter.enabled !== false}
                                onChange={(e) => onChangeSopFilter('enabled', e.target.checked)}
                            />
                        }
                        label={
                            <Box>
                                <Typography variant="body2" fontWeight={600}>
                                    Enable Pre-Save SOP Photo Filter
                                </Typography>
                                <Typography variant="caption" color="text.secondary">
                                    Only save photos matching the 14 SOP categories into output_batches/; quarantine non-SOP photos to rejected/.
                                </Typography>
                            </Box>
                        }
                    />

                    <FormControlLabel
                        control={
                            <Switch
                                size="small"
                                checked={sopFilter.useLocalModel !== false}
                                disabled={!sopFilter.enabled}
                                onChange={(e) => onChangeSopFilter('useLocalModel', e.target.checked)}
                            />
                        }
                        label={
                            <Typography variant="body2">
                                Use local trainable CLIP vision model (offline, zero API cost)
                            </Typography>
                        }
                    />

                    <FormControlLabel
                        control={
                            <Switch
                                size="small"
                                checked={sopFilter.useGeminiFallback !== false}
                                disabled={!sopFilter.enabled}
                                onChange={(e) => onChangeSopFilter('useGeminiFallback', e.target.checked)}
                            />
                        }
                        label={
                            <Typography variant="body2">
                                Escalate borderline visuals &amp; #08 documents to Gemini Vision (requires Gemini API key)
                            </Typography>
                        }
                    />

                    <FormControlLabel
                        control={
                            <Switch
                                size="small"
                                checked={sopFilter.auditDocumentCompliance !== false}
                                disabled={!sopFilter.enabled}
                                onChange={(e) =>
                                    onChangeSopFilter('auditDocumentCompliance', e.target.checked)
                                }
                            />
                        }
                        label={
                            <Typography variant="body2">
                                Audit Document 1 rules on BAPB / Surat Jalan / DN (flag missing signatures, &lt;2 stamps, blank dates)
                            </Typography>
                        }
                    />

                    <FormControlLabel
                        control={
                            <Switch
                                size="small"
                                checked={sopFilter.autoDistillFromGemini !== false}
                                disabled={!sopFilter.enabled || !sopFilter.useLocalModel}
                                onChange={(e) =>
                                    onChangeSopFilter('autoDistillFromGemini', e.target.checked)
                                }
                            />
                        }
                        label={
                            <Typography variant="body2">
                                Auto-train local vision model from high-confidence Gemini classifications
                            </Typography>
                        }
                    />

                    <Box sx={{ px: 0.5 }}>
                        <Stack direction="row" justifyContent="space-between" alignItems="center">
                            <Typography variant="caption" fontWeight={600} color="text.secondary">
                                Local Match Confidence Threshold
                            </Typography>
                            <Typography variant="caption" fontWeight={700}>
                                {Math.round((sopFilter.confidenceThreshold ?? 0.58) * 100)}%
                            </Typography>
                        </Stack>
                        <Slider
                            size="small"
                            min={0.35}
                            max={0.9}
                            step={0.01}
                            disabled={!sopFilter.enabled}
                            value={sopFilter.confidenceThreshold ?? 0.58}
                            onChange={(_e, val) =>
                                onChangeSopFilter('confidenceThreshold', Number(val))
                            }
                        />
                    </Box>

                    <Divider />

                    <Stack spacing={1}>
                        <Stack direction="row" justifyContent="space-between" alignItems="center">
                            <Typography variant="caption" fontWeight={700} color="text.secondary">
                                Editable SOP Instruction (learned from both PDFs)
                            </Typography>
                            <Button
                                size="small"
                                startIcon={<RestoreIcon fontSize="small" />}
                                disabled={!defaultInstruction}
                                onClick={() => onChangeSopFilter('customInstruction', defaultInstruction)}
                                sx={{ fontSize: '0.72rem', py: 0.25 }}
                            >
                                Reset Default
                            </Button>
                        </Stack>
                        <TextField
                            multiline
                            minRows={4}
                            maxRows={10}
                            size="small"
                            fullWidth
                            value={sopFilter.customInstruction || defaultInstruction}
                            onChange={(e) => onChangeSopFilter('customInstruction', e.target.value)}
                            helperText="Used by Gemini Vision escalation and documented as the active SOP checklist criteria."
                        />
                    </Stack>

                    <Divider />

                    <Stack spacing={1}>
                        <Stack direction="row" justifyContent="space-between" alignItems="center">
                            <Typography variant="caption" fontWeight={700} color="text.secondary">
                                Local Vision Model &amp; Few-Shot Trainer
                            </Typography>
                            <Chip
                                size="small"
                                label={
                                    modelStatus?.zeroShotReady
                                        ? 'Model Ready'
                                        : modelStatus?.loading
                                          ? 'Loading…'
                                          : 'Lazy (Loads on Demand)'
                                }
                                color={modelStatus?.zeroShotReady ? 'success' : 'default'}
                                variant="outlined"
                                sx={{ height: 20, fontSize: '0.68rem' }}
                            />
                        </Stack>

                        {modelStatus?.lastError && (
                            <Alert severity="warning" sx={{ py: 0.25, fontSize: '0.74rem' }}>
                                {modelStatus.lastError}
                            </Alert>
                        )}

                        <Typography variant="caption" color="text.secondary">
                            Trained visual samples: <strong>{modelStatus?.totalTrainedSamples ?? 0}</strong>{' '}
                            (label/rescue photos in Batches or Validated Folders, or import a sample folder with subfolders{' '}
                            <code>01..14</code> and <code>non_sop</code>).
                        </Typography>

                        {trainedEntries.length > 0 && (
                            <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                                {trainedEntries.map(([catId, cnt]) => (
                                    <Chip
                                        key={catId}
                                        size="small"
                                        label={`${getSopCategoryShortLabel(catId)}: ${cnt}`}
                                        color={catId === 'non_sop' ? 'error' : 'primary'}
                                        variant="outlined"
                                        sx={{ height: 20, fontSize: '0.66rem' }}
                                    />
                                ))}
                            </Stack>
                        )}

                        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                            <Button
                                size="small"
                                variant="outlined"
                                startIcon={
                                    warmingUp ? <CircularProgress size={14} /> : <AutoAwesomeIcon fontSize="small" />
                                }
                                disabled={warmingUp}
                                onClick={() => void handleWarmup()}
                            >
                                {warmingUp ? 'Loading Model…' : 'Warm Up Model'}
                            </Button>

                            <Button
                                size="small"
                                variant="outlined"
                                startIcon={
                                    trainingFolder || browsingTarget === 'sop-train' ? (
                                        <CircularProgress size={14} />
                                    ) : (
                                        <FolderOpenIcon fontSize="small" />
                                    )
                                }
                                disabled={trainingFolder || browsingTarget !== null}
                                onClick={() =>
                                    onBrowseFolder(
                                        'sop-train',
                                        driveSyncFolder,
                                        'Select SOP Training Samples Folder (subfolders 01..14 / non_sop)',
                                        handleImportTrainingFolder
                                    )
                                }
                            >
                                {trainingFolder ? 'Training…' : 'Train from Folder'}
                            </Button>

                            {(modelStatus?.totalTrainedSamples ?? 0) > 0 && (
                                <Button
                                    size="small"
                                    variant="text"
                                    color="warning"
                                    startIcon={<DeleteSweepIcon fontSize="small" />}
                                    disabled={clearingSamples}
                                    onClick={() => void handleClearSamples()}
                                >
                                    Reset Samples
                                </Button>
                            )}
                        </Stack>
                    </Stack>
                </Stack>
            </Paper>
        </Stack>
    );
}
