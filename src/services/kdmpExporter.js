const fs = require('fs');
const ExcelJS = require('exceljs');
const PDFDocument = require('pdfkit');

function formatDateTimeShort(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso).slice(0, 16);
    return d.toISOString().slice(0, 16).replace('T', ' ');
}

function getStatusColors(status) {
    if (status === 'Done') return { bg: 'DCFCE7', text: '166534', hexBg: '#dcfce7', hexText: '#166534' };
    if (status === 'Pending') return { bg: 'FEF3C7', text: '92400E', hexBg: '#fef3c7', hexText: '#92400e' };
    return { bg: 'E2E8F0', text: '334155', hexBg: '#e2e8f0', hexText: '#334155' };
}

/**
 * Generate a styled Excel `.xlsx` workbook buffer for the filtered KDMP sites.
 */
async function buildKdmpXlsxBuffer(sites = [], { filterSummary = '' } = {}) {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'WA Drive Batcher';
    wb.created = new Date();

    const ws = wb.addWorksheet('KDMP Verification', {
        views: [{ state: 'frozen', ySplit: filterSummary ? 2 : 1 }],
    });

    const columns = [
        { header: 'NIK KDMP', key: 'nikKdmp', width: 28 },
        { header: 'Nama KDMP', key: 'namaKdmp', width: 30 },
        { header: 'Desa', key: 'desa', width: 20 },
        { header: 'Kecamatan', key: 'kecamatan', width: 20 },
        { header: 'Kabupaten', key: 'kabupaten', width: 20 },
        { header: 'Total Foto', key: 'photoCount', width: 12 },
        { header: 'Drive', key: 'drivePhotoCount', width: 10 },
        { header: 'WA', key: 'waPhotoCount', width: 10 },
        { header: 'Status', key: 'status', width: 13 },
        { header: 'Alasan / Catatan', key: 'reason', width: 34 },
        { header: 'Terakhir Validasi', key: 'lastValidatedAt', width: 19 },
        { header: 'Link Kolase / Drive', key: 'link', width: 38 },
    ];
    ws.columns = columns;

    let headerRowNum = 1;
    if (filterSummary) {
        ws.spliceRows(1, 0, [`KDMP Verification Report — ${sites.length} row(s) | ${filterSummary}`]);
        ws.mergeCells(1, 1, 1, columns.length);
        const banner = ws.getRow(1);
        banner.height = 24;
        const c1 = ws.getCell(1, 1);
        c1.font = { bold: true, size: 11, color: { argb: 'FFFFFFFF' } };
        c1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
        c1.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
        headerRowNum = 2;
    }

    const headerRow = ws.getRow(headerRowNum);
    headerRow.height = 26;
    headerRow.eachCell((cell) => {
        cell.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
        cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
        cell.border = {
            bottom: { style: 'thin', color: { argb: 'FF334155' } },
            right: { style: 'thin', color: { argb: 'FF1E293B' } },
        };
    });

    sites.forEach((s, idx) => {
        const linkUrl = s.collageDriveUrl || s.driveFolderUrl || '';
        const row = ws.addRow({
            nikKdmp: s.nikKdmp,
            namaKdmp: s.namaKdmp || s.nikKdmp,
            desa: s.desa || '',
            kecamatan: s.kecamatan || '',
            kabupaten: s.kabupaten || '',
            photoCount: Number(s.photoCount) || 0,
            drivePhotoCount: Number(s.drivePhotoCount) || 0,
            waPhotoCount: Number(s.waPhotoCount) || 0,
            status: s.status || 'Waiting',
            reason: s.reason || '',
            lastValidatedAt: s.lastValidatedAt ? formatDateTimeShort(s.lastValidatedAt) : '',
            link: linkUrl ? { text: linkUrl, hyperlink: linkUrl } : '',
        });
        row.height = 21;

        const zebra = idx % 2 === 1;
        row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
            if (zebra && colNumber !== 9) {
                cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
            }
            cell.alignment = {
                vertical: 'middle',
                horizontal: colNumber >= 6 && colNumber <= 9 ? 'center' : 'left',
                wrapText: colNumber === 10,
            };
            cell.border = {
                bottom: { style: 'hair', color: { argb: 'FFCBD5E1' } },
            };
            if (colNumber === 1) {
                cell.font = { name: 'Consolas', bold: true, size: 9.5 };
            } else if (colNumber === 9) {
                const sc = getStatusColors(s.status);
                cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${sc.bg}` } };
                cell.font = { bold: true, size: 9.5, color: { argb: `FF${sc.text}` } };
            } else if (colNumber === 12 && linkUrl) {
                cell.font = { color: { argb: 'FF2563EB' }, underline: true, size: 9 };
            } else {
                cell.font = { size: 9.5 };
            }
        });
    });

    ws.autoFilter = {
        from: { row: headerRowNum, column: 1 },
        to: { row: Math.max(headerRowNum, headerRowNum + sites.length), column: columns.length },
    };

    const arrayBuf = await wb.xlsx.writeBuffer();
    return Buffer.from(arrayBuf);
}

/**
 * Generate a landscape A4 PDF report buffer for the filtered KDMP sites,
 * embedding local JPEG collage thumbnails whenever available.
 */
async function buildKdmpPdfBuffer(sites = [], { filterSummary = '' } = {}) {
    return new Promise((resolve, reject) => {
        const doc = new PDFDocument({
            size: 'A4',
            layout: 'landscape',
            margin: 28,
            bufferPages: true,
            info: {
                Title: 'KDMP Verification Report',
                Author: 'WA Drive Batcher',
            },
        });
        const chunks = [];
        doc.on('data', (c) => chunks.push(c));
        doc.on('end', () => resolve(Buffer.concat(chunks)));
        doc.on('error', reject);

        const pageW = doc.page.width - doc.page.margins.left - doc.page.margins.right; // ~786pt
        const startX = doc.page.margins.left;
        const bottomLimit = doc.page.height - doc.page.margins.bottom - 20;

        const cols = [
            { label: 'NIK KDMP', w: 132 },
            { label: 'Nama & Lokasi', w: 158 },
            { label: 'Foto', w: 50 },
            { label: 'Status', w: 66 },
            { label: 'Alasan / Catatan', w: 150 },
            { label: 'Timestamp', w: 88 },
            { label: 'Preview Kolase', w: pageW - (132 + 158 + 50 + 66 + 150 + 88) },
        ];

        const drawHeader = () => {
            doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(14).text('KDMP Verification Report', startX, 24);
            const metaText = [
                `${sites.length} row(s)`,
                `Generated: ${formatDateTimeShort(new Date().toISOString())} UTC`,
                filterSummary ? `Filter: ${filterSummary}` : '',
            ]
                .filter(Boolean)
                .join('  •  ');
            doc.fillColor('#475569').font('Helvetica').fontSize(8.5).text(metaText, startX, 42);

            const hy = 58;
            doc.rect(startX, hy, pageW, 20).fill('#0f172a');
            let cx = startX;
            doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(8);
            for (const col of cols) {
                doc.text(col.label, cx + 5, hy + 6, { width: col.w - 10, lineBreak: false });
                cx += col.w;
            }
            return hy + 20;
        };

        let y = drawHeader();

        if (sites.length === 0) {
            doc.fillColor('#64748b').font('Helvetica').fontSize(10).text('No KDMP records match the active filter.', startX, y + 24, {
                width: pageW,
                align: 'center',
            });
        } else {
            sites.forEach((s, idx) => {
                const hasImg = Boolean(s.collageLocalPath && fs.existsSync(s.collageLocalPath));
                const rowH = hasImg ? 64 : 34;

                if (y + rowH > bottomLimit) {
                    doc.addPage();
                    y = drawHeader();
                }

                if (idx % 2 === 1) {
                    doc.rect(startX, y, pageW, rowH).fill('#f8fafc');
                }
                doc
                    .moveTo(startX, y + rowH)
                    .lineTo(startX + pageW, y + rowH)
                    .strokeColor('#cbd5e1')
                    .lineWidth(0.5)
                    .stroke();

                let cx = startX;
                const textTop = y + (hasImg ? 8 : 6);

                // NIK
                doc.fillColor('#0f172a').font('Courier-Bold').fontSize(7.5).text(s.nikKdmp, cx + 5, textTop, {
                    width: cols[0].w - 10,
                    height: rowH - 8,
                });
                cx += cols[0].w;

                // Nama & lokasi
                const loc = [s.desa, s.kecamatan, s.kabupaten].filter(Boolean).join(', ');
                doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(8).text(s.namaKdmp || s.nikKdmp, cx + 5, textTop, {
                    width: cols[1].w - 10,
                    height: 22,
                    ellipsis: true,
                });
                if (loc) {
                    doc.fillColor('#64748b').font('Helvetica').fontSize(6.8).text(loc, cx + 5, textTop + 12, {
                        width: cols[1].w - 10,
                        height: 18,
                        ellipsis: true,
                    });
                }
                cx += cols[1].w;

                // Foto count
                doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(8.5).text(String(Number(s.photoCount) || 0), cx + 4, textTop + 2, {
                    width: cols[2].w - 8,
                    align: 'center',
                });
                const srcParts = [];
                if (s.drivePhotoCount > 0) srcParts.push(`D:${s.drivePhotoCount}`);
                if (s.waPhotoCount > 0) srcParts.push(`W:${s.waPhotoCount}`);
                if (srcParts.length > 0) {
                    doc.fillColor('#64748b').font('Helvetica').fontSize(6.3).text(srcParts.join(' '), cx + 2, textTop + 14, {
                        width: cols[2].w - 4,
                        align: 'center',
                    });
                }
                cx += cols[2].w;

                // Status pill
                const sc = getStatusColors(s.status);
                const pillW = cols[3].w - 12;
                doc.roundedRect(cx + 6, textTop, pillW, 16, 8).fill(sc.hexBg);
                doc.fillColor(sc.hexText).font('Helvetica-Bold').fontSize(7.5).text(s.status || 'Waiting', cx + 6, textTop + 4, {
                    width: pillW,
                    align: 'center',
                });
                cx += cols[3].w;

                // Reason
                doc.fillColor(s.reason ? '#1e293b' : '#94a3b8').font('Helvetica').fontSize(7.3).text(s.reason || '—', cx + 5, textTop, {
                    width: cols[4].w - 10,
                    height: rowH - 10,
                    ellipsis: true,
                });
                cx += cols[4].w;

                // Timestamp
                doc.fillColor('#475569').font('Helvetica').fontSize(7.2).text(formatDateTimeShort(s.lastValidatedAt), cx + 5, textTop, {
                    width: cols[5].w - 10,
                });
                cx += cols[5].w;

                // Collage thumbnail
                if (hasImg) {
                    try {
                        doc.image(s.collageLocalPath, cx + 6, y + 4, {
                            fit: [cols[6].w - 12, rowH - 8],
                            align: 'center',
                            valign: 'center',
                        });
                    } catch {
                        doc.fillColor('#94a3b8').font('Helvetica').fontSize(7).text('—', cx + 6, textTop, {
                            width: cols[6].w - 12,
                            align: 'center',
                        });
                    }
                } else {
                    doc.fillColor('#94a3b8').font('Helvetica').fontSize(7).text('—', cx + 6, textTop, {
                        width: cols[6].w - 12,
                        align: 'center',
                    });
                }

                y += rowH;
            });
        }

        const range = doc.bufferedPageRange();
        for (let i = range.start; i < range.start + range.count; i += 1) {
            doc.switchToPage(i);
            doc
                .fillColor('#94a3b8')
                .font('Helvetica')
                .fontSize(7.5)
                .text(
                    `WA Drive Batcher  •  Page ${i + 1} of ${range.count}`,
                    startX,
                    doc.page.height - 20,
                    { width: pageW, align: 'right', lineBreak: false }
                );
        }

        doc.end();
    });
}

module.exports = {
    buildKdmpXlsxBuffer,
    buildKdmpPdfBuffer,
};
