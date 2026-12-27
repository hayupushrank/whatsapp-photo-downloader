/**
 * Zero-dependency multi-resolution Windows .ico generator (16, 32, 48, 256 PNG-in-ICO).
 * Renders a crisp emerald/teal rounded badge with a stylized camera + download glyph.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// Standard CRC32 table for PNG chunks
const CRC_TABLE = (() => {
    const tbl = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
        let c = n;
        for (let k = 0; k < 8; k += 1) {
            c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        }
        tbl[n] = c >>> 0;
    }
    return tbl;
})();

function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i += 1) {
        c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
    const typeBuf = Buffer.from(type, 'ascii');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([typeBuf, data]);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(body), 0);
    return Buffer.concat([lenBuf, body, crcBuf]);
}

function encodeRgbaToPng(width, height, rgba) {
    const stride = width * 4;
    const raw = Buffer.alloc((stride + 1) * height);
    for (let y = 0; y < height; y += 1) {
        raw[y * (stride + 1)] = 0; // filter type 0 (None)
        rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
    }

    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 6; // color type RGBA
    ihdr[10] = 0;
    ihdr[11] = 0;
    ihdr[12] = 0;

    const idat = zlib.deflateSync(raw, { level: 9 });
    const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    return Buffer.concat([
        sig,
        pngChunk('IHDR', ihdr),
        pngChunk('IDAT', idat),
        pngChunk('IEND', Buffer.alloc(0)),
    ]);
}

function clamp(v, min, max) {
    return v < min ? min : v > max ? max : v;
}

function blendPixel(rgba, size, x, y, r, g, b, a) {
    if (x < 0 || y < 0 || x >= size || y >= size || a <= 0) return;
    const idx = (y * size + x) * 4;
    const srcA = clamp(a, 0, 1);
    const dstA = rgba[idx + 3] / 255;
    const outA = srcA + dstA * (1 - srcA);
    if (outA <= 0) return;
    rgba[idx] = Math.round((r * srcA + rgba[idx] * dstA * (1 - srcA)) / outA);
    rgba[idx + 1] = Math.round((g * srcA + rgba[idx + 1] * dstA * (1 - srcA)) / outA);
    rgba[idx + 2] = Math.round((b * srcA + rgba[idx + 2] * dstA * (1 - srcA)) / outA);
    rgba[idx + 3] = Math.round(outA * 255);
}

/**
 * Signed distance for a rounded rectangle centered at (cx, cy) with half-sizes (hx, hy) and radius r.
 */
function sdfRoundedRect(x, y, cx, cy, hx, hy, r) {
    const qx = Math.abs(x - cx) - hx + r;
    const qy = Math.abs(y - cy) - hy + r;
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function renderAppIconRgba(size) {
    const rgba = Buffer.alloc(size * size * 4);
    const aa = 1.15 / size; // smooth anti-aliasing edge

    for (let py = 0; py < size; py += 1) {
        for (let px = 0; px < size; px += 1) {
            // Normalized coordinates [0, 1]
            const u = (px + 0.5) / size;
            const v = (py + 0.5) / size;

            // 1. Rounded square background badge (WhatsApp Emerald -> Deep Teal gradient)
            const bgDist = sdfRoundedRect(u, v, 0.5, 0.5, 0.45, 0.45, 0.2);
            if (bgDist < aa) {
                const bgAlpha = clamp(0.5 - bgDist / (2 * aa), 0, 1);
                const t = clamp(u * 0.45 + v * 0.55, 0, 1);
                const r = Math.round(16 + (7 - 16) * t);
                const g = Math.round(185 + (94 - 185) * t);
                const b = Math.round(129 + (84 - 129) * t);
                blendPixel(rgba, size, px, py, r, g, b, bgAlpha);

                // Subtle top highlight sheen
                const sheenDist = sdfRoundedRect(u, v, 0.5, 0.3, 0.39, 0.18, 0.14);
                if (sheenDist < aa) {
                    const sAlpha = clamp(0.5 - sheenDist / (2 * aa), 0, 1) * 0.12 * bgAlpha;
                    blendPixel(rgba, size, px, py, 255, 255, 255, sAlpha);
                }
            }

            // 2. Crisp white camera body + top viewfinder tab
            const bodyDist = sdfRoundedRect(u, v, 0.5, 0.54, 0.28, 0.19, 0.065);
            const topDist = sdfRoundedRect(u, v, 0.5, 0.33, 0.11, 0.065, 0.035);
            const camDist = Math.min(bodyDist, topDist);
            if (camDist < aa) {
                const camAlpha = clamp(0.5 - camDist / (2 * aa), 0, 1);
                blendPixel(rgba, size, px, py, 248, 252, 251, camAlpha);
            }

            // 3. Camera lens outer ring (deep teal cutout)
            const lensDist = Math.hypot(u - 0.5, v - 0.545) - 0.115;
            if (lensDist < aa) {
                const lensAlpha = clamp(0.5 - lensDist / (2 * aa), 0, 1);
                blendPixel(rgba, size, px, py, 10, 118, 98, lensAlpha);
            }

            // 4. Camera lens inner glass highlight (bright mint/white ring)
            const innerDist = Math.hypot(u - 0.5, v - 0.545) - 0.068;
            if (innerDist < aa) {
                const innerAlpha = clamp(0.5 - innerDist / (2 * aa), 0, 1);
                blendPixel(rgba, size, px, py, 52, 211, 153, innerAlpha);
            }

            // 5. Lens specular reflection dot
            const specDist = Math.hypot(u - 0.47, v - 0.515) - 0.022;
            if (specDist < aa) {
                const specAlpha = clamp(0.5 - specDist / (2 * aa), 0, 1) * 0.9;
                blendPixel(rgba, size, px, py, 255, 255, 255, specAlpha);
            }

            // 6. Small flash indicator dot on top-right of camera body
            const flashDist = Math.hypot(u - 0.69, v - 0.43) - 0.024;
            if (flashDist < aa) {
                const flashAlpha = clamp(0.5 - flashDist / (2 * aa), 0, 1);
                blendPixel(rgba, size, px, py, 16, 185, 129, flashAlpha);
            }
        }
    }

    return rgba;
}

function buildMultiResIco(sizes = [16, 32, 48, 256]) {
    const pngs = sizes.map((s) => ({
        size: s,
        data: encodeRgbaToPng(s, s, renderAppIconRgba(s)),
    }));

    const header = Buffer.alloc(6);
    header.writeUInt16LE(0, 0); // reserved
    header.writeUInt16LE(1, 2); // type 1 = ICO
    header.writeUInt16LE(pngs.length, 4);

    const dirEntries = [];
    let offset = 6 + pngs.length * 16;

    for (const item of pngs) {
        const entry = Buffer.alloc(16);
        entry[0] = item.size >= 256 ? 0 : item.size;
        entry[1] = item.size >= 256 ? 0 : item.size;
        entry[2] = 0; // palette count
        entry[3] = 0; // reserved
        entry.writeUInt16LE(1, 4); // planes
        entry.writeUInt16LE(32, 6); // bpp
        entry.writeUInt32LE(item.data.length, 8);
        entry.writeUInt32LE(offset, 12);
        dirEntries.push(entry);
        offset += item.data.length;
    }

    return Buffer.concat([header, ...dirEntries, ...pngs.map((p) => p.data)]);
}

function generateAppIcon(outputPath) {
    const target = path.resolve(outputPath);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const ico = buildMultiResIco([16, 32, 48, 256]);
    fs.writeFileSync(target, ico);
    return target;
}

if (require.main === module) {
    const out = process.argv[2] || path.resolve(__dirname, '..', '..', 'build-assets', 'app.ico');
    const written = generateAppIcon(out);
    console.log(`Generated multi-res icon: ${written} (${fs.statSync(written).size} bytes)`);
}

module.exports = { generateAppIcon, buildMultiResIco };
