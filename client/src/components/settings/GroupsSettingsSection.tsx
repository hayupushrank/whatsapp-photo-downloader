import { useState } from 'react';
import {
    Alert,
    Box,
    Button,
    Chip,
    CircularProgress,
    Divider,
    IconButton,
    Paper,
    Stack,
    Switch,
    TextField,
    Tooltip,
    Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import FolderOpenIcon from '@mui/icons-material/FolderOpen';
import GroupsIcon from '@mui/icons-material/Groups';
import { useI18n } from '../../i18n/I18nContext';
import { MONO_FONT } from '../../theme';
import type { GroupConfig } from '../../types';
import {
    DateRangePresetBar,
    formatDisplayDateRange,
    isDateRangeInvalid,
} from '../DateRangePresetBar';

interface GroupsSettingsSectionProps {
    driveSyncFolder: string;
    downloadDateFrom: string;
    downloadDateTo: string;
    groups: GroupConfig[];
    browsingTarget: string | null;
    onChangeDriveSyncFolder: (val: string) => void;
    onChangeDownloadDateRange: (next: { dateFrom: string; dateTo: string }) => void;
    onChangeGroups: (groups: GroupConfig[]) => void;
    onBrowseFolder: (
        targetKey: string,
        initialPath: string,
        title: string,
        applyPath: (selected: string) => void
    ) => void;
    onOpenGroupPicker: () => void;
    onNotify: (message: string, severity?: 'success' | 'error' | 'info') => void;
}

export function GroupsSettingsSection({
    driveSyncFolder,
    downloadDateFrom,
    downloadDateTo,
    groups,
    browsingTarget,
    onChangeDriveSyncFolder,
    onChangeDownloadDateRange,
    onChangeGroups,
    onBrowseFolder,
    onOpenGroupPicker,
    onNotify,
}: GroupsSettingsSectionProps) {
    const { t } = useI18n();
    const [newGroupName, setNewGroupName] = useState('');
    const globalRangeLabel = formatDisplayDateRange(
        downloadDateFrom,
        downloadDateTo,
        t('dateRange.allDatesLabel')
    );

    const handleAddGroup = () => {
        const trimmed = newGroupName.trim();
        if (!trimmed) return;
        const alreadyExists = groups.some((g) => g.name.toLowerCase() === trimmed.toLowerCase());
        if (alreadyExists) {
            onNotify(`Group "${trimmed}" is already in the list.`, 'info');
            return;
        }
        onChangeGroups([
            ...groups,
            { id: crypto.randomUUID(), name: trimmed, enabled: true, outputFolder: '', dateFrom: '', dateTo: '' },
        ]);
        setNewGroupName('');
    };

    const handleUpdateGroup = (id: string, patch: Partial<GroupConfig>) => {
        onChangeGroups(groups.map((g) => (g.id === id ? { ...g, ...patch } : g)));
    };

    const handleRemoveGroup = (id: string) => {
        onChangeGroups(groups.filter((g) => g.id !== id));
    };

    return (
        <>
            <Box>
                <Stack direction="row" spacing={1} alignItems="flex-start">
                    <TextField
                        label="Default Google Drive Sync Folder Path"
                        size="small"
                        fullWidth
                        required
                        value={driveSyncFolder}
                        onChange={(e) => onChangeDriveSyncFolder(e.target.value)}
                        helperText="Base root folder. Groups without a custom path save into a subfolder here."
                    />
                    <Button
                        variant="outlined"
                        size="medium"
                        startIcon={
                            browsingTarget === 'root' ? (
                                <CircularProgress size={16} />
                            ) : (
                                <FolderOpenIcon />
                            )
                        }
                        disabled={browsingTarget !== null}
                        onClick={() =>
                            onBrowseFolder(
                                'root',
                                driveSyncFolder,
                                'Select Default Output Folder',
                                onChangeDriveSyncFolder
                            )
                        }
                        sx={{ height: 40, whiteSpace: 'nowrap', flexShrink: 0 }}
                    >
                        Browse
                    </Button>
                </Stack>
            </Box>

            <Divider sx={{ my: 2 }} />

            <Paper variant="outlined" sx={{ p: 1.75, borderRadius: 2, bgcolor: 'background.default' }}>
                <DateRangePresetBar
                    dateFrom={downloadDateFrom}
                    dateTo={downloadDateTo}
                    onChange={onChangeDownloadDateRange}
                    helperText={t('dateRange.subtitle')}
                />
            </Paper>

            <Divider sx={{ my: 2 }} />

            <Stack spacing={1.25}>
                <Stack direction="row" justifyContent="space-between" alignItems="center">
                    <Typography variant="subtitle2" fontWeight={700}>
                        Target WhatsApp Groups ({groups.filter((g) => g.enabled).length} enabled)
                    </Typography>
                    <Button
                        size="small"
                        variant="text"
                        startIcon={<GroupsIcon fontSize="small" />}
                        onClick={onOpenGroupPicker}
                    >
                        Pick from WhatsApp
                    </Button>
                </Stack>

                <Stack direction="row" spacing={1}>
                    <TextField
                        size="small"
                        fullWidth
                        placeholder="Exact WhatsApp group title…"
                        value={newGroupName}
                        onChange={(e) => setNewGroupName(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                                e.preventDefault();
                                handleAddGroup();
                            }
                        }}
                    />
                    <Button
                        variant="contained"
                        size="small"
                        startIcon={<AddIcon />}
                        disabled={!newGroupName.trim()}
                        onClick={handleAddGroup}
                        sx={{ whiteSpace: 'nowrap' }}
                    >
                        Add
                    </Button>
                </Stack>

                {groups.length === 0 ? (
                    <Alert severity="info">
                        No groups configured yet — click <strong>Pick from WhatsApp</strong> above, or
                        simply click <strong>Start &amp; Scan Groups</strong> to scan your WhatsApp
                        groups and choose them interactively.
                    </Alert>
                ) : (
                    <Stack spacing={1.25}>
                        {groups.map((grp) => (
                            <Paper
                                key={grp.id}
                                variant="outlined"
                                sx={{
                                    p: 1.5,
                                    opacity: grp.enabled ? 1 : 0.65,
                                    bgcolor: 'background.default',
                                }}
                            >
                                <Stack spacing={1}>
                                    <Stack direction="row" spacing={1} alignItems="center">
                                        <TextField
                                            size="small"
                                            fullWidth
                                            label="Group Name"
                                            value={grp.name}
                                            onChange={(e) =>
                                                handleUpdateGroup(grp.id, { name: e.target.value })
                                            }
                                        />
                                        <Tooltip title={grp.enabled ? 'Enabled' : 'Disabled'}>
                                            <Switch
                                                size="small"
                                                checked={grp.enabled}
                                                onChange={(e) =>
                                                    handleUpdateGroup(grp.id, {
                                                        enabled: e.target.checked,
                                                    })
                                                }
                                            />
                                        </Tooltip>
                                        <Tooltip title="Remove group">
                                            <IconButton
                                                size="small"
                                                color="error"
                                                onClick={() => handleRemoveGroup(grp.id)}
                                            >
                                                <DeleteOutlineIcon fontSize="small" />
                                            </IconButton>
                                        </Tooltip>
                                    </Stack>

                                    <Stack direction="row" spacing={1} alignItems="center">
                                        <TextField
                                            size="small"
                                            fullWidth
                                            label="Custom Output Folder (Optional)"
                                            placeholder={`Default: <root>\\${grp.name}`}
                                            value={grp.outputFolder}
                                            onChange={(e) =>
                                                handleUpdateGroup(grp.id, {
                                                    outputFolder: e.target.value,
                                                })
                                            }
                                            slotProps={{
                                                input: {
                                                    sx: { fontFamily: MONO_FONT, fontSize: '0.76rem' },
                                                },
                                            }}
                                        />
                                        <Button
                                            variant="outlined"
                                            size="small"
                                            startIcon={
                                                browsingTarget === grp.id ? (
                                                    <CircularProgress size={14} />
                                                ) : (
                                                    <FolderOpenIcon fontSize="small" />
                                                )
                                            }
                                            disabled={browsingTarget !== null}
                                            onClick={() =>
                                                onBrowseFolder(
                                                    grp.id,
                                                    grp.outputFolder || driveSyncFolder,
                                                    `Select Output Folder for "${grp.name}"`,
                                                    (selected) =>
                                                        handleUpdateGroup(grp.id, {
                                                            outputFolder: selected,
                                                        })
                                                )
                                            }
                                            sx={{ whiteSpace: 'nowrap', height: 40 }}
                                        >
                                            Browse
                                        </Button>
                                    </Stack>

                                    {/* Optional Per-Group Date Range Override */}
                                    {(() => {
                                        const hasOverride = Boolean(grp.dateFrom || grp.dateTo);
                                        const invalidOverride = isDateRangeInvalid(grp.dateFrom, grp.dateTo);
                                        return (
                                            <Stack
                                                direction={{ xs: 'column', sm: 'row' }}
                                                spacing={1}
                                                alignItems={{ xs: 'stretch', sm: 'center' }}
                                                sx={{ pt: 0.25 }}
                                            >
                                                <TextField
                                                    type="date"
                                                    size="small"
                                                    label={`${t('dateRange.from')} (${t('common.optional')})`}
                                                    value={grp.dateFrom || ''}
                                                    error={invalidOverride}
                                                    onChange={(e) =>
                                                        handleUpdateGroup(grp.id, {
                                                            dateFrom: e.target.value,
                                                        })
                                                    }
                                                    slotProps={{ inputLabel: { shrink: true } }}
                                                    sx={{ flex: '0 1 175px' }}
                                                />
                                                <TextField
                                                    type="date"
                                                    size="small"
                                                    label={`${t('dateRange.to')} (${t('common.optional')})`}
                                                    value={grp.dateTo || ''}
                                                    error={invalidOverride}
                                                    onChange={(e) =>
                                                        handleUpdateGroup(grp.id, {
                                                            dateTo: e.target.value,
                                                        })
                                                    }
                                                    slotProps={{ inputLabel: { shrink: true } }}
                                                    sx={{ flex: '0 1 175px' }}
                                                />
                                                <Stack
                                                    direction="row"
                                                    spacing={0.75}
                                                    alignItems="center"
                                                    sx={{ minWidth: 0, flex: 1 }}
                                                >
                                                    {invalidOverride ? (
                                                        <Typography variant="caption" color="error.main" fontWeight={600}>
                                                            {t('dateRange.invalidOrder')}
                                                        </Typography>
                                                    ) : hasOverride ? (
                                                        <>
                                                            <Chip
                                                                size="small"
                                                                color="primary"
                                                                variant="outlined"
                                                                label={t('dateRange.overrideActive')}
                                                                sx={{ height: 22, fontSize: '0.68rem', fontWeight: 700 }}
                                                            />
                                                            <Button
                                                                size="small"
                                                                color="inherit"
                                                                onClick={() =>
                                                                    handleUpdateGroup(grp.id, {
                                                                        dateFrom: '',
                                                                        dateTo: '',
                                                                    })
                                                                }
                                                                sx={{ fontSize: '0.7rem', py: 0.1, minWidth: 'auto' }}
                                                            >
                                                                {t('dateRange.resetOverride')}
                                                            </Button>
                                                        </>
                                                    ) : (
                                                        <Typography variant="caption" color="text.secondary" noWrap>
                                                            {t('dateRange.inheritingGlobal', { range: globalRangeLabel })}
                                                        </Typography>
                                                    )}
                                                </Stack>
                                            </Stack>
                                        );
                                    })()}
                                </Stack>
                            </Paper>
                        ))}
                    </Stack>
                )}
            </Stack>
        </>
    );
}
