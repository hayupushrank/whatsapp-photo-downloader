import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
    Box,
    Button,
    Chip,
    CircularProgress,
    Divider,
    Paper,
    Slide,
    Stack,
    Switch,
    Tab,
    Tabs,
    Typography,
} from '@mui/material';
import AutoAwesomeOutlinedIcon from '@mui/icons-material/AutoAwesomeOutlined';
import FilterAltOutlinedIcon from '@mui/icons-material/FilterAltOutlined';
import GroupsOutlinedIcon from '@mui/icons-material/GroupsOutlined';
import SaveIcon from '@mui/icons-material/Save';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import TuneOutlinedIcon from '@mui/icons-material/TuneOutlined';
import UndoIcon from '@mui/icons-material/Undo';
import VerifiedOutlinedIcon from '@mui/icons-material/VerifiedOutlined';
import { browseFolderNative } from '../../api';
import { useUiMode } from '../../context/UiModeContext';
import { useI18n } from '../../i18n/I18nContext';
import {
    DEFAULT_GOOGLE_SHEETS,
    DEFAULT_MEDIA_FILTERS,
    DEFAULT_SOP_FILTER,
    DEFAULT_VALIDATION,
    previewTemplate,
} from '../../constants/defaults';
import type {
    GoogleSheetsSettings,
    GroupConfig,
    MediaFilters,
    Settings,
    SopFilterSettings,
    UpdateCheckInfo,
    ValidationSettings,
} from '../../types';
import { FolderBrowserDialog } from '../FolderBrowserDialog';
import { isDateRangeInvalid } from '../DateRangePresetBar';
import { AboutUpdatesCard } from './AboutUpdatesCard';
import { DangerZoneSection } from './DangerZoneSection';
import { GoogleSheetsSection } from './GoogleSheetsSection';
import { GroupsSettingsSection } from './GroupsSettingsSection';
import { MediaFiltersSection } from './MediaFiltersSection';
import { NamingRulesSection, type FolderPreviewState } from './NamingRulesSection';
import { SimpleSettingsView } from './SimpleSettingsView';
import { SopFilterSection } from './SopFilterSection';
import { SystemAndPacingSection } from './SystemAndPacingSection';
import { ValidationSettingsSection } from './ValidationSettingsSection';

export type SettingsTabId = 'groups' | 'naming' | 'sop' | 'validation' | 'system';

interface SettingsPageProps {
    settings: Settings | null;
    initialTab?: SettingsTabId;
    tabNonce?: number;
    onTabChange?: (tab: SettingsTabId) => void;
    onSave: (patch: Partial<Settings>) => Promise<void>;
    onOpenGroupPicker: () => void;
    onOpenCloudSetup?: () => void;
    onNotify: (message: string, severity?: 'success' | 'error' | 'info') => void;
    updateInfo?: UpdateCheckInfo | null;
    installingUpdate?: boolean;
    onInstallUpdate?: () => void;
    onUpdateInfo?: (info: UpdateCheckInfo) => void;
}

function hydrateSettingsForm(settings: Settings): Settings {
    const groups: GroupConfig[] =
        Array.isArray(settings.groups) && settings.groups.length > 0
            ? settings.groups.map((g) => ({ ...g }))
            : settings.groupName?.trim()
              ? [
                    {
                        id: 'primary',
                        name: settings.groupName.trim(),
                        enabled: true,
                        outputFolder: '',
                    },
                ]
              : [];

    return {
        ...settings,
        downloadDateFrom: settings.downloadDateFrom || '',
        downloadDateTo: settings.downloadDateTo || '',
        groups,
        mediaFilters: { ...DEFAULT_MEDIA_FILTERS, ...(settings.mediaFilters || {}) },
        googleSheets: { ...DEFAULT_GOOGLE_SHEETS, ...(settings.googleSheets || {}) },
        validation: { ...DEFAULT_VALIDATION, ...(settings.validation || {}) },
        sopFilter: { ...DEFAULT_SOP_FILTER, ...(settings.sopFilter || {}) },
    };
}

export function SettingsPage({
    settings,
    initialTab = 'groups',
    tabNonce = 0,
    onTabChange,
    onSave,
    onOpenGroupPicker,
    onOpenCloudSetup,
    onNotify,
    updateInfo = null,
    installingUpdate = false,
    onInstallUpdate,
    onUpdateInfo,
}: SettingsPageProps) {
    const { t } = useI18n();
    const { isSimple, isAdvanced, setUiMode } = useUiMode();
    const [activeTab, setActiveTab] = useState<SettingsTabId>(initialTab);

    useEffect(() => {
        onTabChange?.(activeTab);
    }, [activeTab, onTabChange]);
    const [form, setForm] = useState<Settings | null>(() => (settings ? hydrateSettingsForm(settings) : null));
    const [dirty, setDirty] = useState(false);
    const [saving, setSaving] = useState(false);
    const [browsingTarget, setBrowsingTarget] = useState<string | null>(null);
    const [fallbackBrowser, setFallbackBrowser] = useState<{
        open: boolean;
        initialPath: string;
        title: string;
        onSelect: (selectedPath: string) => void;
    }>({ open: false, initialPath: '', title: 'Select Folder', onSelect: () => {} });

    useEffect(() => {
        if (tabNonce > 0 && initialTab) {
            setActiveTab(initialTab);
        }
    }, [tabNonce, initialTab]);

    // Sync incoming SSE settings only when user does not have unsaved edits
    useEffect(() => {
        if (settings && !dirty) {
            setForm(hydrateSettingsForm(settings));
        }
    }, [settings, dirty]);

    const folderPreview = useMemo<FolderPreviewState>(() => {
        if (!form) return { valid: true, matched: '', fallback: '', error: '' };
        try {
            const re = new RegExp(form.captionRegex, 'i');
            const sample = '22/12/2026\nNIK Koperasi : KDKMP_Gintungkidul_Ciwaringin';
            const m = sample.match(re);
            const matchToken = m && m[0] ? m[0].toUpperCase() : 'KDKMP_GINTUNGKIDUL_CIWARINGIN';
            const matched = previewTemplate(form.folderTemplate, {
                date: '2026-12-22',
                sender: '628131003719',
                match: matchToken,
                time: '1547',
            });
            const fallback = previewTemplate(form.fallbackFolderTemplate, {
                date: '2026-12-22',
                sender: '628131003719',
                match: '',
                time: '1547',
            });
            return { valid: true, matched, fallback, error: '' };
        } catch (err: unknown) {
            return {
                valid: false,
                matched: '',
                fallback: '',
                error: err instanceof Error ? err.message : 'Invalid regex',
            };
        }
    }, [form?.captionRegex, form?.folderTemplate, form?.fallbackFolderTemplate]);

    const updateField = <K extends keyof Settings>(key: K, value: Settings[K]) => {
        setForm((prev) => (prev ? { ...prev, [key]: value } : prev));
        setDirty(true);
    };

    // Single generic nested-section updater (replaces 4 duplicated updaters)
    const updateNested = useCallback(
        <
            SectionKey extends 'mediaFilters' | 'googleSheets' | 'validation' | 'sopFilter',
            SubObj extends NonNullable<Settings[SectionKey]>,
            FieldKey extends keyof SubObj,
        >(
            section: SectionKey,
            defaults: SubObj,
            field: FieldKey,
            value: SubObj[FieldKey]
        ) => {
            setForm((prev) => {
                if (!prev) return prev;
                const current = { ...defaults, ...((prev[section] as SubObj | undefined) || {}) };
                return {
                    ...prev,
                    [section]: { ...current, [field]: value },
                };
            });
            setDirty(true);
        },
        []
    );

    const handleBrowseFolder = async (
        targetKey: string,
        initialPath: string,
        title: string,
        applyPath: (selected: string) => void
    ) => {
        setBrowsingTarget(targetKey);
        try {
            const res = await browseFolderNative(initialPath);
            if (res.path) {
                applyPath(res.path);
                return;
            }
            if (res.cancelled) return;
            setFallbackBrowser({ open: true, initialPath, title, onSelect: applyPath });
        } catch {
            setFallbackBrowser({ open: true, initialPath, title, onSelect: applyPath });
        } finally {
            setBrowsingTarget(null);
        }
    };

    const handleDiscard = () => {
        if (settings) {
            setForm(hydrateSettingsForm(settings));
        }
        setDirty(false);
    };

    const handleSubmit = async (ev: FormEvent) => {
        ev.preventDefault();
        if (!form || saving || !folderPreview.valid) return;
        if (isDateRangeInvalid(form.downloadDateFrom, form.downloadDateTo)) {
            onNotify(t('dateRange.invalidOrder'), 'error');
            return;
        }
        for (const grp of form.groups) {
            if (isDateRangeInvalid(grp.dateFrom, grp.dateTo)) {
                onNotify(`${grp.name}: ${t('dateRange.invalidOrder')}`, 'error');
                return;
            }
        }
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
                sopFilter: {
                    ...DEFAULT_SOP_FILTER,
                    ...(form.sopFilter || {}),
                    enabled: form.sopFilter?.enabled !== false,
                    useLocalModel: form.sopFilter?.useLocalModel !== false,
                    useGeminiFallback: form.sopFilter?.useGeminiFallback !== false,
                    auditDocumentCompliance: form.sopFilter?.auditDocumentCompliance !== false,
                    autoDistillFromGemini: form.sopFilter?.autoDistillFromGemini !== false,
                    confidenceThreshold: Number(
                        form.sopFilter?.confidenceThreshold ?? DEFAULT_SOP_FILTER.confidenceThreshold
                    ),
                    customInstruction: String(form.sopFilter?.customInstruction || '').trim(),
                },
                scrollDelayMinMs: Number(form.scrollDelayMinMs),
                scrollDelayMaxMs: Number(form.scrollDelayMaxMs),
                saveDelayMinMs: Number(form.saveDelayMinMs),
                saveDelayMaxMs: Number(form.saveDelayMaxMs),
                scanFullHistory: Boolean(form.scanFullHistory),
                downloadDateFrom: String(form.downloadDateFrom || '').trim(),
                downloadDateTo: String(form.downloadDateTo || '').trim(),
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

    if (!form) {
        return (
            <Paper variant="outlined" sx={{ p: 6, textAlign: 'center' }}>
                <CircularProgress size={26} />
                <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
                    Loading settings…
                </Typography>
            </Paper>
        );
    }

    if (isSimple) {
        return (
            <Box component="form" onSubmit={handleSubmit} sx={{ pb: 4 }}>
                <SimpleSettingsView
                    form={form}
                    dirty={dirty}
                    saving={saving}
                    browsingTarget={browsingTarget}
                    onOpenCloudSetup={onOpenCloudSetup}
                    onNotify={onNotify}
                    updateInfo={updateInfo}
                    installingUpdate={installingUpdate}
                    onInstallUpdate={onInstallUpdate}
                    onUpdateInfo={onUpdateInfo}
                    onChangeDriveSyncFolder={(val) => updateField('driveSyncFolder', val)}
                    onChangeDateRange={({ dateFrom, dateTo }) => {
                        setForm((prev) =>
                            prev
                                ? { ...prev, downloadDateFrom: dateFrom, downloadDateTo: dateTo }
                                : prev
                        );
                        setDirty(true);
                    }}
                    onChangeGroups={(next) => updateField('groups', next)}
                    onChangeSheets={(patch) => {
                        setForm((prev) =>
                            prev
                                ? {
                                      ...prev,
                                      googleSheets: {
                                          ...DEFAULT_GOOGLE_SHEETS,
                                          ...(prev.googleSheets || {}),
                                          ...patch,
                                      },
                                  }
                                : prev
                        );
                        setDirty(true);
                    }}
                    onBrowseFolder={(targetKey, initialPath, title, applyPath) =>
                        void handleBrowseFolder(targetKey, initialPath, title, applyPath)
                    }
                    onOpenGroupPicker={onOpenGroupPicker}
                    onDiscard={handleDiscard}
                />

                <FolderBrowserDialog
                    open={fallbackBrowser.open}
                    initialPath={fallbackBrowser.initialPath}
                    title={fallbackBrowser.title}
                    onClose={() => setFallbackBrowser((prev) => ({ ...prev, open: false }))}
                    onSelect={(selectedPath) => {
                        fallbackBrowser.onSelect(selectedPath);
                        setFallbackBrowser((prev) => ({ ...prev, open: false }));
                    }}
                />
            </Box>
        );
    }

    return (
        <Box component="form" onSubmit={handleSubmit} sx={{ pb: dirty ? 10 : 2 }}>
            <Stack spacing={2}>
                {/* Header & Tabs */}
                <Paper variant="outlined" sx={{ borderRadius: 2, overflow: 'hidden' }}>
                    <Stack
                        direction={{ xs: 'column', sm: 'row' }}
                        alignItems={{ xs: 'flex-start', sm: 'center' }}
                        justifyContent="space-between"
                        spacing={1}
                        sx={{ px: 2.5, pt: 2, pb: 1.25 }}
                    >
                        <Stack direction="row" spacing={1.25} alignItems="center">
                            <SettingsOutlinedIcon color="primary" />
                            <Box>
                                <Stack direction="row" spacing={1} alignItems="center">
                                    <Typography variant="h6" fontWeight={700} lineHeight={1.2}>
                                        {t('settings.title')}
                                    </Typography>
                                    {dirty && <Chip label={t('settings.unsavedNotice')} size="small" color="warning" />}
                                </Stack>
                                <Typography variant="caption" color="text.secondary">
                                    {t('settings.subtitle')}
                                </Typography>
                            </Box>
                        </Stack>

                        <Stack direction="row" spacing={1} alignItems="center">
                            <Typography variant="caption" fontWeight={700} color="text.secondary">
                                {t('uiMode.advancedTitle')}
                            </Typography>
                            <Switch
                                size="small"
                                checked={isAdvanced}
                                onChange={(e) => setUiMode(e.target.checked ? 'advanced' : 'simple')}
                                inputProps={{ 'aria-label': t('uiMode.advancedTitle') }}
                            />
                        </Stack>
                    </Stack>

                    <Tabs
                        value={activeTab}
                        onChange={(_e, val) => setActiveTab(val as SettingsTabId)}
                        variant="scrollable"
                        scrollButtons="auto"
                        sx={{ px: 1.5, borderTop: 1, borderColor: 'divider' }}
                    >
                        <Tab
                            value="groups"
                            icon={<GroupsOutlinedIcon fontSize="small" />}
                            iconPosition="start"
                            label={t('settings.tab.groups')}
                            sx={{ minHeight: 46, textTransform: 'none', fontWeight: 600 }}
                        />
                        <Tab
                            value="naming"
                            icon={<FilterAltOutlinedIcon fontSize="small" />}
                            iconPosition="start"
                            label={t('settings.tab.naming')}
                            sx={{ minHeight: 46, textTransform: 'none', fontWeight: 600 }}
                        />
                        <Tab
                            value="sop"
                            icon={<AutoAwesomeOutlinedIcon fontSize="small" />}
                            iconPosition="start"
                            label={t('settings.tab.sop')}
                            sx={{ minHeight: 46, textTransform: 'none', fontWeight: 600 }}
                        />
                        <Tab
                            value="validation"
                            icon={<VerifiedOutlinedIcon fontSize="small" />}
                            iconPosition="start"
                            label={t('settings.tab.validation')}
                            sx={{ minHeight: 46, textTransform: 'none', fontWeight: 600 }}
                        />
                        <Tab
                            value="system"
                            icon={<TuneOutlinedIcon fontSize="small" />}
                            iconPosition="start"
                            label={t('settings.tab.system')}
                            sx={{ minHeight: 46, textTransform: 'none', fontWeight: 600 }}
                        />
                    </Tabs>
                </Paper>

                {/* Tab Body */}
                <Paper variant="outlined" sx={{ p: { xs: 2, sm: 3 }, borderRadius: 2 }}>
                    <Box sx={{ maxWidth: 920 }}>
                        {activeTab === 'groups' && (
                            <GroupsSettingsSection
                                driveSyncFolder={form.driveSyncFolder}
                                downloadDateFrom={form.downloadDateFrom || ''}
                                downloadDateTo={form.downloadDateTo || ''}
                                groups={form.groups}
                                browsingTarget={browsingTarget}
                                onChangeDriveSyncFolder={(val) => updateField('driveSyncFolder', val)}
                                onChangeDownloadDateRange={({ dateFrom, dateTo }) => {
                                    setForm((prev) =>
                                        prev
                                            ? {
                                                  ...prev,
                                                  downloadDateFrom: dateFrom,
                                                  downloadDateTo: dateTo,
                                              }
                                            : prev
                                    );
                                    setDirty(true);
                                }}
                                onChangeGroups={(next) => updateField('groups', next)}
                                onBrowseFolder={(targetKey, initialPath, title, applyPath) =>
                                    void handleBrowseFolder(targetKey, initialPath, title, applyPath)
                                }
                                onOpenGroupPicker={onOpenGroupPicker}
                                onNotify={onNotify}
                            />
                        )}

                        {activeTab === 'naming' && (
                            <Stack spacing={3}>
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
                                    onChangeFilter={<K extends keyof MediaFilters>(k: K, v: MediaFilters[K]) =>
                                        updateNested('mediaFilters', DEFAULT_MEDIA_FILTERS, k, v)
                                    }
                                />
                            </Stack>
                        )}

                        {activeTab === 'sop' && (
                            <SopFilterSection
                                driveSyncFolder={form.driveSyncFolder}
                                sopFilter={{
                                    ...DEFAULT_SOP_FILTER,
                                    ...(form.sopFilter || {}),
                                }}
                                browsingTarget={browsingTarget}
                                onChangeSopFilter={<K extends keyof SopFilterSettings>(k: K, v: SopFilterSettings[K]) =>
                                    updateNested('sopFilter', DEFAULT_SOP_FILTER, k, v)
                                }
                                onBrowseFolder={(targetKey, initialPath, title, applyPath) =>
                                    void handleBrowseFolder(targetKey, initialPath, title, applyPath)
                                }
                                onNotify={onNotify}
                            />
                        )}

                        {activeTab === 'validation' && (
                            <ValidationSettingsSection
                                driveSyncFolder={form.driveSyncFolder}
                                validation={{
                                    ...DEFAULT_VALIDATION,
                                    ...(form.validation || {}),
                                }}
                                browsingTarget={browsingTarget}
                                onChangeValidation={<K extends keyof ValidationSettings>(k: K, v: ValidationSettings[K]) =>
                                    updateNested('validation', DEFAULT_VALIDATION, k, v)
                                }
                                onBrowseFolder={(targetKey, initialPath, title, applyPath) =>
                                    void handleBrowseFolder(targetKey, initialPath, title, applyPath)
                                }
                            />
                        )}

                        {activeTab === 'system' && (
                            <Stack spacing={3}>
                                <GoogleSheetsSection
                                    googleSheets={{
                                        ...DEFAULT_GOOGLE_SHEETS,
                                        ...(form.googleSheets || {}),
                                    }}
                                    onOpenCloudSetup={onOpenCloudSetup}
                                    onChangeField={<K extends keyof GoogleSheetsSettings>(k: K, v: GoogleSheetsSettings[K]) =>
                                        updateNested('googleSheets', DEFAULT_GOOGLE_SHEETS, k, v)
                                    }
                                    onNotify={onNotify}
                                />
                                <Divider />
                                <SystemAndPacingSection
                                    duplicateMode={form.duplicateMode || 'tag'}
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
                                    onChangeScrollDelayMin={(val) => updateField('scrollDelayMinMs', val)}
                                    onChangeScrollDelayMax={(val) => updateField('scrollDelayMaxMs', val)}
                                    onChangeSaveDelayMin={(val) => updateField('saveDelayMinMs', val)}
                                    onChangeSaveDelayMax={(val) => updateField('saveDelayMaxMs', val)}
                                    onChangeScanFullHistory={(val) => updateField('scanFullHistory', val)}
                                    onChangeBrowserChannel={(val) => updateField('browserChannel', val)}
                                    onChangeAutoStartOnBoot={(val) => updateField('autoStartOnBoot', val)}
                                    onChangeLogLevel={(val) => updateField('logLevel', val)}
                                    onChangeLogRetentionDays={(val) => updateField('logRetentionDays', val)}
                                    onChangeMaxRetryAttempts={(val) => updateField('maxRetryAttempts', val)}
                                    onNotify={onNotify}
                                />
                                <Divider />
                                <AboutUpdatesCard
                                    updateInfo={updateInfo}
                                    installingUpdate={installingUpdate}
                                    onInstallUpdate={onInstallUpdate}
                                    onUpdateInfo={onUpdateInfo}
                                />
                                <Divider />
                                <DangerZoneSection onNotify={onNotify} />
                            </Stack>
                        )}
                    </Box>
                </Paper>
            </Stack>

            {/* Sticky Bottom Unsaved Changes Bar */}
            <Slide direction="up" in={dirty} mountOnEnter unmountOnExit>
                <Paper
                    elevation={8}
                    sx={{
                        position: 'fixed',
                        bottom: 16,
                        left: '50%',
                        transform: 'translateX(-50%)',
                        zIndex: 1200,
                        px: 2.5,
                        py: 1.25,
                        borderRadius: 999,
                        border: 1,
                        borderColor: 'warning.main',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 2,
                        bgcolor: 'background.paper',
                    }}
                >
                    <Typography variant="body2" fontWeight={600}>
                        You have unsaved settings changes
                    </Typography>
                    <Stack direction="row" spacing={1}>
                        <Button
                            size="small"
                            color="inherit"
                            startIcon={<UndoIcon fontSize="small" />}
                            disabled={saving}
                            onClick={handleDiscard}
                        >
                            Discard
                        </Button>
                        <Button
                            type="submit"
                            size="small"
                            variant="contained"
                            startIcon={saving ? <CircularProgress size={14} color="inherit" /> : <SaveIcon />}
                            disabled={saving || !folderPreview.valid}
                        >
                            {saving ? 'Saving…' : 'Save Changes'}
                        </Button>
                    </Stack>
                </Paper>
            </Slide>

            <FolderBrowserDialog
                open={fallbackBrowser.open}
                initialPath={fallbackBrowser.initialPath}
                title={fallbackBrowser.title}
                onClose={() => setFallbackBrowser((prev) => ({ ...prev, open: false }))}
                onSelect={(selected) => fallbackBrowser.onSelect(selected)}
            />
        </Box>
    );
}

export default SettingsPage;
