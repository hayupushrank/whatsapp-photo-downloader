import { createTheme, type PaletteMode } from '@mui/material/styles';

export const MONO_FONT = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

/**
 * Default MUI Material Blue theme with Light & Dark mode support.
 */
export function buildAppTheme(mode: PaletteMode) {
    return createTheme({
        palette: {
            mode,
            // Preserve MUI's signature Material Blue primary palette
            ...(mode === 'light'
                ? {
                      background: {
                          default: '#f5f7fa',
                          paper: '#ffffff',
                      },
                  }
                : {
                      background: {
                          default: '#0f1419',
                          paper: '#161d24',
                      },
                  }),
        },
        shape: {
            borderRadius: 10,
        },
        typography: {
            fontFamily: '"Roboto", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
        },
        components: {
            MuiPaper: {
                defaultProps: {
                    elevation: 0,
                },
                styleOverrides: {
                    root: ({ theme }) => ({
                        border: `1px solid ${theme.palette.divider}`,
                    }),
                },
            },
            MuiButton: {
                styleOverrides: {
                    root: {
                        textTransform: 'none',
                        fontWeight: 600,
                    },
                },
            },
            MuiTableCell: {
                styleOverrides: {
                    head: ({ theme }) => ({
                        fontWeight: 700,
                        fontSize: '0.75rem',
                        textTransform: 'uppercase',
                        letterSpacing: '0.04em',
                        color: theme.palette.text.secondary,
                        backgroundColor:
                            theme.palette.mode === 'light'
                                ? theme.palette.grey[50]
                                : theme.palette.grey[900],
                    }),
                },
            },
        },
    });
}
