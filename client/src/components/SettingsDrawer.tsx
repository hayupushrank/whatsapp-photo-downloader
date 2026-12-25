import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
    Box,
    Button,
    Chip,
    Divider,
    Drawer,
    IconButton,
    Stack,
    Typography,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import SaveIcon from '@mui/icons-material/Save';
import { browseFolderNative } from '../api';
import {
    DEFAULT_GOOGLE_SHEETS,
    DEFAULT_MEDIA_FILTERS,
    DEFAULT_VALIDATION,
    previewTemplate,
} from '../constants/defaults';
import type {
    GoogleSheetsSettings,
    GroupConfig,
    MediaFilters,
    Settings,
    ValidationSettings,
} from '../types';
import { FolderBrowserDialog } from './FolderBrowserDialog';
import { GoogleSheetsSection } from './settings/GoogleSheetsSection';
import { GroupsSettingsSection } from './settings/GroupsSettingsSection';
import { MediaFiltersSection } from './settings/MediaFiltersSection';
import { NamingRulesSection, type FolderPreviewState } from './settings/NamingRulesSection';
import { ValidationAndPacingSection } from './settings/ValidationAndPacingSection';

interface SettingsDrawerProps {
    open: boolean;
    settings: Settings | null;
    onClose: () => void;
    onSave: (patch: Partial<Settings>) => Promise<void>;
    onOpenGroupPicker: () => void;
    onNotify: (message: string, severity?: 'success' | 'error' | 'info') => void;
}

export function SettingsDrawer({
    open,
    settings,
    onClose,
    onSave,
    onOpenGroupPicker,
    onNotify,
}: SettingsDrawerProps) {
    const [form, setForm] = useState<Settings | null>(null);
    const [dirty, setDirty] = useState(false);
    const [saving, setSaving] = useState(false);
    const [browsingTarget, setBrowsingTarget] = useState<string | null>(null);
    const [fallbackBrowser, setFallbackBrowser] = useState<{
        open: boolean;
        initialPath: string;
        title: string;
        onSelect: (p: string) => void;
    }>({
        open: false,
        initialPath: '',
        title: 'Browse Folder',
        onSelect: () => {},
    });

    // Reset dirty flag whenever the drawer is closed without saving so live SSE updates
    // (such as groups added via GroupPickerDialog) are never blocked.
    useEffect(() => {
        if (!open) {
            setDirty(false);
        }
    }, [open]);

    useEffect(() => {
        if (settings && !dirty) {
            const hydratedGroups: GroupConfig[] =
                Array.isArray(settings.groups) && settings.groups.length > 0
                    ? settings.groups.map((g) => ({ ...g }))
                    : settings.groupName
                      ? [{ id: crypto.randomUUID(), name: settings.groupName, enabled: true, outputFolder: '' }]
                      : [];

            setForm({
                ...settings,
                groups: hydratedGroups,
                mediaFilters: {
                    ...DEFAULT_MEDIA_FILTERS,
                    ...(settings.mediaFilters || {}),
                },
                googleSheets: {
                    ...DEFAULT_GOOGLE_SHEETS,
                    ...(settings.googleSheets || {}),
                },
                validation: {
                    ...DEFAULT_VALIDATION,
                    ...(settings.validation || {}),
                },
                batchMode: settings.batchMode === 'anchor' ? 'caption-fallback' : settings.batchMode,
            });
        }
    }, [settings, dirty]);

    const folderPreview: FolderPreviewState = useMemo(() => {
        if (!form) return { valid: true, matched: '', fallback: '', error: '' };
        const sample = '22/12/2026\nNIK Koperasi : KDKMP_Gintungkidul_Ciwaringin';
        const tokens = { date: '2026-12-22', sender: '628131003719', time: 'T1554' };
        const fallback = previewTemplate(form.fallbackFolderTemplate || '{sender}-{date}', {
            ...tokens,
            match: '',
        });
        try {
            const rx = new RegExp(form.captionRegex, 'i');
            const m = sample.match(rx);
            if (!m) {
                return { valid: true, matched: '(no match on sample)', fallback, error: '' };
            }
            const upperMatch = m[0].trim().toUpperCase().replace(/\s+/g, '-');
            const matched = previewTemplate(form.folderTemplate || '{date}_{sender}_{match}', {
                ...tokens,
                match: upperMatch,
            });
            return { valid: true, matched, fallback, error: '' };
        } catch (err: unknown) {
            return {
                valid: false,
                matched: '',
                fallback,
                error: err instanceof Error ? err.message : 'Invalid regex',
            };
        }
    }, [form]);

    const updateField = <K extends keyof Settings>(key: K, value: Settings[K]) => {
        setForm((prev) => (prev ? { ...prev, [key]: value } : prev));
        setDirty(true);
    };

    const updateMediaFilter = <K extends keyof MediaFilters>(key: K, value: MediaFilters[K]) => {
        setForm((prev) =>
            prev
                ? {
                      ...prev,
                      mediaFilters: {
                          ...DEFAULT_MEDIA_FILTERS,
                          ...(prev.mediaFilters || {}),
                          [key]: value,
                      },
                  }
                : prev
        );
        setDirty(true);
    };

    const updateGoogleSheets = <K extends keyof GoogleSheetsSettings>(
        key: K,
        value: GoogleSheetsSettings[K]
    ) => {
        setForm((prev) =>
            prev
                ? {
                      ...prev,
                      googleSheets: {
                          ...DEFAULT_GOOGLE_SHEETS,
                          ...(prev.googleSheets || {}),
                          [key]: value,
                      },
                  }
                : prev
        );
        setDirty(true);
    };

    const updateValidation = <K extends keyof ValidationSettings>(
        key: K,
        value: ValidationSettings[K]
    ) => {
        setForm((prev) =>
            prev
                ? {
                      ...prev,
                      validation: {
                          ...DEFAULT_VALIDATION,
                          ...(prev.validation || {}),
                          [key]: value,
                      },
                  }
                : prev
        );
        setDirty(true);
    };

    const handleBrowseFolder = async (
        targetKey: string,
        initialPath: string,
        title: string,
        applyPath: (selectedPath: string) => void
    ) => {
        setBrowsingTarget(targetKey);
        try {
            const res = await browseFolderNative(initialPath);
            if (res.ok) {
                if (!res.cancelled && res.path) {
                    applyPath(res.path);
                }
                return;
            }
            setFallbackBrowser({
                open: true,
                initialPath,
                title,
                onSelect: applyPath,
            });
        } catch {
            setFallbackBrowser({
                open: true,
                initialPath,
                title,
                onSelect: applyPath,
            });
        } finally {
            setBrowsingTarget(null);
        }
    };

    const handleSubmit = async (ev: FormEvent) => {
        ev.preventDefault();
        if (!form) return;
        setSaving(true);
        try {
            const primary = form.groups.find((g) => g.enabled) || form.groups[0];
            await onSave({
                groupName: primary ? primary.name : '',
                groups: form.groups,
                driveSyncFolder: form.driveSyncFolder.trim(),
                batchMode: form.batchMode,
                duplicateMode: form.duplicateMode || 'tag',
                timeWindowMinutes: Number(form.timeWindowMinutes),
                captionRegex: form.captionRegex,
                folderTemplate: form.folderTemplate.trim(),
                fallbackFolderTemplate: form.fallbackFolderTemplate.trim(),
                mediaFilters: {
                    ...DEFAULT_MEDIA_FILTERS,
                    ...(form.mediaFilters || {}),
                    minFileSizeKb: Number(
                        form.mediaFilters?.minFileSizeKb ?? DEFAULT_MEDIA_FILTERS.minFileSizeKb
                    ),
                    minImageDimensionPx: Number(
                        form.mediaFilters?.minImageDimensionPx ??
                            DEFAULT_MEDIA_FILTERS.minImageDimensionPx
                    ),
                },
                googleSheets: {
                    ...DEFAULT_GOOGLE_SHEETS,
                    ...(form.googleSheets || {}),
                    webAppUrl: String(form.googleSheets?.webAppUrl || '').trim(),
                    sheetName:
                        String(form.googleSheets?.sheetName || '').trim() ||
                        DEFAULT_GOOGLE_SHEETS.sheetName,
                    driveParentFolderId: String(form.googleSheets?.driveParentFolderId || '').trim(),
                },
                validation: {
                    ...DEFAULT_VALIDATION,
                    ...(form.validation || {}),
                    validatedFolder: String(form.validation?.validatedFolder || '').trim(),
                    rejectedFolderName:
                        String(form.validation?.rejectedFolderName || '').trim() ||
                        DEFAULT_VALIDATION.rejectedFolderName,
                    folderTemplate:
                        String(form.validation?.folderTemplate || '').trim() ||
                        DEFAULT_VALIDATION.folderTemplate,
                    requireTimestampWatermark: form.validation?.requireTimestampWatermark !== false,
                    villageSnapRadiusMeters: Number(
                        form.validation?.villageSnapRadiusMeters ?? DEFAULT_VALIDATION.villageSnapRadiusMeters
                    ),
                    autoValidateOnDownload: Boolean(form.validation?.autoValidateOnDownload),
                    googleMapsApiKey: String(form.validation?.googleMapsApiKey || '').trim(),
                    geminiApiKey: String(form.validation?.geminiApiKey || '').trim(),
                },
                scrollDelayMinMs: Number(form.scrollDelayMinMs),
                scrollDelayMaxMs: Number(form.scrollDelayMaxMs),
                saveDelayMinMs: Number(form.saveDelayMinMs),
                saveDelayMaxMs: Number(form.saveDelayMaxMs),
                scanFullHistory: Boolean(form.scanFullHistory),
                browserChannel: form.browserChannel || 'auto',
                autoStartOnBoot: Boolean(form.autoStartOnBoot),
                logLevel: form.logLevel || 'info',
                logRetentionDays: Number(form.logRetentionDays ?? 14),
                maxRetryAttempts: Number(form.maxRetryAttempts ?? 5),
            });
            setDirty(false);
        } finally {
            setSaving(false);
        }
    };

    return (
        <>
            <Drawer
                anchor="right"
                open={open}
                onClose={onClose}
                slotProps={{
                    paper: {
                        sx: {
                            width: { xs: '100%', sm: 490 },
                            display: 'flex',
                            flexDirection: 'column',
                            borderRadius: 0,
                        },
                    },
                }}
            >
                <Stack
                    direction="row"
                    alignItems="center"
                    justifyContent="space-between"
                    sx={{ px: 2.5, py: 2, borderBottom: 1, borderColor: 'divider' }}
                >
                    <Stack direction="row" spacing={1} alignItems="center">
                        <Typography variant="h6" fontWeight={700}>
                            Settings
                        </Typography>
                        {dirty && <Chip label="Unsaved" size="small" color="warning" />}
                    </Stack>
                    <IconButton onClick={onClose} size="small" aria-label="Close settings">
                        <CloseIcon />
                    </IconButton>
                </Stack>

                {form && (
                    <Box
                        component="form"
                        onSubmit={handleSubmit}
                        sx={{ display: 'flex', flexDirection: 'column', flex: 1, overflow: 'hidden' }}
                    >
                        <Stack spacing={2.25} sx={{ p: 2.5, overflowY: 'auto', flex: 1 }}>
                            <GroupsSettingsSection
                                driveSyncFolder={form.driveSyncFolder}
                                groups={form.groups}
                                browsingTarget={browsingTarget}
                                onChangeDriveSyncFolder={(val) => updateField('driveSyncFolder', val)}
                                onChangeGroups={(next) => updateField('groups', next)}
                                onBrowseFolder={(targetKey, initialPath, title, applyPath) =>
                                    void handleBrowseFolder(targetKey, initialPath, title, applyPath)
                                }
                                onOpenGroupPicker={onOpenGroupPicker}
                                onNotify={onNotify}
                            />

                            <Divider />

                            <NamingRulesSection
                                batchMode={form.batchMode}
                                timeWindowMinutes={form.timeWindowMinutes}
                                captionRegex={form.captionRegex}
                                folderTemplate={form.folderTemplate}
                                fallbackFolderTemplate={form.fallbackFolderTemplate}
                                folderPreview={folderPreview}
                                onChangeBatchMode={(val) => updateField('batchMode', val)}
                                onChangeTimeWindowMinutes={(val) =>
                                    updateField('timeWindowMinutes', val)
                                }
                                onChangeCaptionRegex={(val) => updateField('captionRegex', val)}
                                onChangeFolderTemplate={(val) => updateField('folderTemplate', val)}
                                onChangeFallbackFolderTemplate={(val) =>
                                    updateField('fallbackFolderTemplate', val)
                                }
                            />

                            <Divider />

                            <MediaFiltersSection
                                mediaFilters={{
                                    ...DEFAULT_MEDIA_FILTERS,
                                    ...(form.mediaFilters || {}),
                                }}
                                onChangeFilter={updateMediaFilter}
                            />

                            <Divider />

                            <GoogleSheetsSection
                                googleSheets={{
                                    ...DEFAULT_GOOGLE_SHEETS,
                                    ...(form.googleSheets || {}),
                                }}
                                onChangeField={updateGoogleSheets}
                                onNotify={onNotify}
                            />

                            <Divider />

                            <ValidationAndPacingSection
                                driveSyncFolder={form.driveSyncFolder}
                                duplicateMode={form.duplicateMode || 'tag'}
                                validation={{
                                    ...DEFAULT_VALIDATION,
                                    ...(form.validation || {}),
                                }}
                                browsingTarget={browsingTarget}
                                scrollDelayMinMs={form.scrollDelayMinMs}
                                scrollDelayMaxMs={form.scrollDelayMaxMs}
                                saveDelayMinMs={form.saveDelayMinMs}
                                saveDelayMaxMs={form.saveDelayMaxMs}
                                scanFullHistory={form.scanFullHistory}
                                browserChannel={form.browserChannel || 'auto'}
                                autoStartOnBoot={Boolean(form.autoStartOnBoot)}
                                logLevel={form.logLevel || 'info'}
                                logRetentionDays={Number(form.logRetentionDays ?? 14)}
                                maxRetryAttempts={Number(form.maxRetryAttempts ?? 5)}
                                onChangeDuplicateMode={(val) => updateField('duplicateMode', val)}
                                onChangeValidation={updateValidation}
                                onBrowseFolder={(targetKey, initialPath, title, applyPath) =>
                                    void handleBrowseFolder(targetKey, initialPath, title, applyPath)
                                }
                                onChangeScrollDelayMin={(val) =>
                                    updateField('scrollDelayMinMs', val)
                                }
                                onChangeScrollDelayMax={(val) =>
                                    updateField('scrollDelayMaxMs', val)
                                }
                                onChangeSaveDelayMin={(val) => updateField('saveDelayMinMs', val)}
                                onChangeSaveDelayMax={(val) => updateField('saveDelayMaxMs', val)}
                                onChangeScanFullHistory={(val) =>
                                    updateField('scanFullHistory', val)
                                }
                                onChangeBrowserChannel={(val) => updateField('browserChannel', val)}
                                onChangeAutoStartOnBoot={(val) =>
                                    updateField('autoStartOnBoot', val)
                                }
                                onChangeLogLevel={(val) => updateField('logLevel', val)}
                                onChangeLogRetentionDays={(val) =>
                                    updateField('logRetentionDays', val)
                                }
                                onChangeMaxRetryAttempts={(val) =>
                                    updateField('maxRetryAttempts', val)
                                }
                                onNotify={onNotify}
                            />
                        </Stack>

                        <Box sx={{ p: 2, borderTop: 1, borderColor: 'divider' }}>
                            <Button
                                type="submit"
                                variant="contained"
                                fullWidth
                                startIcon={<SaveIcon />}
                                disabled={saving || !folderPreview.valid}
                            >
                                {saving ? 'Saving…' : 'Save Settings'}
                            </Button>
                        </Box>
                    </Box>
                )}
            </Drawer>

            <FolderBrowserDialog
                open={fallbackBrowser.open}
                initialPath={fallbackBrowser.initialPath}
                title={fallbackBrowser.title}
                onClose={() => setFallbackBrowser((prev) => ({ ...prev, open: false }))}
                onSelect={(selected) => fallbackBrowser.onSelect(selected)}
            />
        </>
    );
}
