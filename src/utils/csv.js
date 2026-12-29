/**
 * Shared RFC-4180 CSV cell escaper used by dashboard & KDMP exports.
 */
function escapeCsvCell(value) {
    const s = String(value ?? '');
    if (/[",\r\n]/.test(s)) {
        return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
}

module.exports = {
    escapeCsvCell,
};
