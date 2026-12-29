import { useEffect, useState } from 'react';
import { Autocomplete, TextField } from '@mui/material';
import { fetchLocationSuggestions } from '../../api';

export interface LocationSuggestions {
    villages: string[];
    districts: string[];
    villageToDistrict: Record<string, string>;
}

const EMPTY_SUGGESTIONS: LocationSuggestions = {
    villages: [],
    districts: [],
    villageToDistrict: {},
};

let cachedSuggestions: LocationSuggestions | null = null;
let cachedAt = 0;
const CACHE_TTL_MS = 30_000;

export function useLocationSuggestions(active: boolean): LocationSuggestions {
    const [data, setData] = useState<LocationSuggestions>(cachedSuggestions || EMPTY_SUGGESTIONS);

    useEffect(() => {
        if (!active) return;
        const now = Date.now();
        if (cachedSuggestions && now - cachedAt < CACHE_TTL_MS) {
            setData(cachedSuggestions);
            return;
        }
        let cancelled = false;
        fetchLocationSuggestions()
            .then((res) => {
                const next: LocationSuggestions = {
                    villages: Array.isArray(res.villages) ? res.villages : [],
                    districts: Array.isArray(res.districts) ? res.districts : [],
                    villageToDistrict:
                        res.villageToDistrict && typeof res.villageToDistrict === 'object'
                            ? res.villageToDistrict
                            : {},
                };
                cachedSuggestions = next;
                cachedAt = Date.now();
                if (!cancelled) setData(next);
            })
            .catch(() => {
                // Non-fatal: inputs still work as free-text
            });
        return () => {
            cancelled = true;
        };
    }, [active]);

    return data;
}

interface LocationAutocompleteProps {
    label: string;
    value: string;
    options: string[];
    onChange: (nextValue: string) => void;
    fullWidth?: boolean;
}

export function LocationAutocomplete({
    label,
    value,
    options,
    onChange,
    fullWidth = true,
}: LocationAutocompleteProps) {
    return (
        <Autocomplete
            freeSolo
            autoHighlight
            size="small"
            fullWidth={fullWidth}
            options={options}
            value={value}
            inputValue={value}
            onInputChange={(_e, nextInput, reason) => {
                if (reason === 'input' || reason === 'clear') {
                    onChange(nextInput);
                }
            }}
            onChange={(_e, nextVal) => {
                onChange(typeof nextVal === 'string' ? nextVal : '');
            }}
            renderInput={(params) => <TextField {...params} label={label} size="small" fullWidth={fullWidth} />}
            slotProps={{
                listbox: {
                    sx: { maxHeight: 220, fontSize: '0.82rem' },
                },
            }}
        />
    );
}
