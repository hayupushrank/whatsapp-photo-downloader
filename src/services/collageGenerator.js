const fsp = require('fs/promises');
const path = require('path');
const { getSharp } = require('../utils/sharpLoader');
const { getDevConfig } = require('../config/devConfig');

const MAX_COLLAGE_TILES = 60;

function escapeXml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function chooseGridLayout(count) {
    if (count <= 1) return { cols: 1, rows: 1, tileW: 720, tileH: 540 };
    if (count === 2) return { cols: 2, rows: 1, tileW: 600, tileH: 450 };
    if (count <= 4) return { cols: 2, rows: 2, tileW: 520, tileH: 390 };
    if (count <= 6) return { cols: 3, rows: 2, tileW: 440, tileH: 330 };
    if (count <= 9) return { cols: 3, rows: 3, tileW: 400, tileH: 300 };
    if (count <= 16) return { cols: 4, rows: 4, tileW: 340, tileH: 255 };
    if (count <= 25) return { cols: 5, rows: 5, tileW: 300, tileH: 225 };
    if (count <= 36) return { cols: 6, rows: 6, tileW: 270, tileH: 202 };
    const cols = 6;
    const rows = Math.ceil(Math.min(count, MAX_COLLAGE_TILES) / cols);
    return { cols, rows, tileW: 250, tileH: 188 };
}

function buildHeaderSvg({ width, headerH, nikKdmp, namaKdmp, photoCount, status, reason, timestamp }) {
    const badgeColor =
        status === 'Done' ? '#16a34a' : status === 'Pending' ? '#d97706' : '#64748b';
    const title = `${nikKdmp}${namaKdmp && namaKdmp !== nikKdmp ? `  ·  ${namaKdmp}` : ''}`;
    const subParts = [`${photoCount} foto`];
    if (timestamp) {
        const d = new Date(timestamp);
        if (!Number.isNaN(d.getTime())) subParts.push(d.toISOString().slice(0, 16).replace('T', ' '));
    }
    if (reason) subParts.push(`Note: ${reason.slice(0, 72)}${reason.length > 72 ? '…' : ''}`);
    const subtitle = subParts.join('   •   ');

    return Buffer.from(
        `<svg width="${width}" height="${headerH}" xmlns="http://www.w3.org/2000/svg">
            <rect width="100%" height="100%" fill="#0f172a"/>
            <text x="20" y="34" font-family="Arial, Helvetica, sans-serif" font-size="22" font-weight="700" fill="#f8fafc">${escapeXml(title)}</text>
            <text x="20" y="60" font-family="Arial, Helvetica, sans-serif" font-size="14" fill="#cbd5e1">${escapeXml(subtitle)}</text>
            <rect x="${width - 140}" y="18" width="120" height="36" rx="18" fill="${badgeColor}"/>
            <text x="${width - 80}" y="42" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="16" font-weight="700" fill="#ffffff">${escapeXml(status || 'Waiting')}</text>
        </svg>`
    );
}

function buildTileLabelSvg({ num, filename, source }) {
    const tag = `${String(num).padStart(2, '0')} · ${source === 'drive' ? 'DRV' : 'WA'}`;
    const shortName = String(filename || '').slice(0, 26);
    return Buffer.from(
        `<svg width="240" height="44" xmlns="http://www.w3.org/2000/svg">
            <rect x="0" y="0" width="240" height="44" rx="6" fill="rgba(15,23,42,0.78)"/>
            <text x="8" y="18" font-family="Arial, Helvetica, sans-serif" font-size="12" font-weight="700" fill="#38bdf8">${escapeXml(tag)}</text>
            <text x="8" y="35" font-family="Arial, Helvetica, sans-serif" font-size="11" fill="#e2e8f0">${escapeXml(shortName)}</text>
        </svg>`
    );
}

/**
 * Generate a single combined JPEG contact-sheet collage for one KDMP site.
 * Accepts items with either `buffer` (Buffer) or `localPath` (string).
 */
async function generateKdmpCollage({
    nikKdmp,
    namaKdmp = '',
    status = 'Waiting',
    reason = '',
    timestamp = null,
    items = [],
    outputPath,
}) {
    const sharp = getSharp();
    if (!sharp) {
        throw new Error('sharp image library is not available — cannot generate combined collage.');
    }

    const devCfg = getDevConfig();
    const maxTiles = Math.max(1, Number(devCfg.collageMaxTiles) || MAX_COLLAGE_TILES);
    const totalCount = Array.isArray(items) ? items.length : 0;
    const cappedItems = (Array.isArray(items) ? items : []).slice(0, maxTiles);
    const gap = Math.max(0, Number(devCfg.collageGapPx) || 10);
    const headerH = Math.max(48, Number(devCfg.collageHeaderHeightPx) || 78);

    const layout = chooseGridLayout(Math.max(1, cappedItems.length));
    const width = Math.max(640, layout.cols * layout.tileW + (layout.cols + 1) * gap);
    const gridH = layout.rows * layout.tileH + (layout.rows + 1) * gap;
    const height = headerH + gridH;

    const composites = [
        {
            input: buildHeaderSvg({
                width,
                headerH,
                nikKdmp,
                namaKdmp,
                photoCount: totalCount,
                status,
                reason,
                timestamp,
            }),
            top: 0,
            left: 0,
        },
    ];

    let renderedCount = 0;
    for (let i = 0; i < cappedItems.length; i += 1) {
        const item = cappedItems[i];
        const col = i % layout.cols;
        const row = Math.floor(i / layout.cols);
        const left = gap + col * (layout.tileW + gap);
        const top = headerH + gap + row * (layout.tileH + gap);

        try {
            let inputBuf = item?.buffer || null;
            if (!inputBuf && item?.localPath) {
                inputBuf = await fsp.readFile(item.localPath);
            }
            if (!inputBuf || inputBuf.length === 0) continue;

            const tileBuf = await sharp(inputBuf)
                .rotate()
                .resize(layout.tileW, layout.tileH, {
                    fit: 'cover',
                    position: 'centre',
                    withoutEnlargement: false,
                })
                .jpeg({ quality: 80 })
                .toBuffer();

            composites.push({ input: tileBuf, top, left });
            composites.push({
                input: buildTileLabelSvg({
                    num: i + 1,
                    filename: item.filename || '',
                    source: item.source || 'whatsapp',
                }),
                top: top + layout.tileH - 48,
                left: left + 6,
            });
            renderedCount += 1;
        } catch {
            // Skip unreadable image tiles cleanly without breaking the whole collage
        }
    }

    if (totalCount === 0) {
        const emptySvg = Buffer.from(
            `<svg width="${width - 40}" height="${layout.tileH}" xmlns="http://www.w3.org/2000/svg">
                <text x="50%" y="50%" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="22" fill="#94a3b8">No photos available for ${escapeXml(nikKdmp)}</text>
            </svg>`
        );
        composites.push({ input: emptySvg, top: headerH + gap, left: 20 });
    }

    const outBuf = await sharp({
        create: {
            width,
            height,
            channels: 3,
            background: { r: 226, g: 232, b: 240 },
        },
    })
        .composite(composites)
        .jpeg({ quality: 82, mozjpeg: true })
        .toBuffer();

    if (outputPath) {
        await fsp.mkdir(path.dirname(outputPath), { recursive: true });
        await fsp.writeFile(outputPath, outBuf);
    }

    return {
        buffer: outBuf,
        outputPath: outputPath || null,
        width,
        height,
        renderedCount,
        totalCount,
    };
}

module.exports = {
    MAX_COLLAGE_TILES,
    chooseGridLayout,
    generateKdmpCollage,
};
