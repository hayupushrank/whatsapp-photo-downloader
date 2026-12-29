const os = require('os');
const path = require('path');
const fsp = require('fs/promises');
const http = require('http');

async function makeTempDir(prefix) {
    return fsp.mkdtemp(path.join(os.tmpdir(), prefix));
}

async function startTestServer(app) {
    const server = await new Promise((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address();
    return {
        server,
        port,
        close: () => new Promise((resolve) => server.close(resolve)),
    };
}

function httpGetBuffer(port, urlPath) {
    return new Promise((resolve, reject) => {
        http.get(`http://127.0.0.1:${port}${urlPath}`, (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, buf: Buffer.concat(chunks) }));
        }).on('error', reject);
    });
}

function httpGetText(port, urlPath) {
    return new Promise((resolve, reject) => {
        http.get(`http://127.0.0.1:${port}${urlPath}`, (res) => {
            let body = '';
            res.on('data', (c) => (body += c));
            res.on('end', () => resolve({ status: res.statusCode, body }));
        }).on('error', reject);
    });
}

function httpGetJson(port, urlPath) {
    return httpGetText(port, urlPath).then(({ status, body }) => ({
        status,
        json: JSON.parse(body),
    }));
}

function httpRequestJson(port, method, urlPath, payload = null) {
    return new Promise((resolve, reject) => {
        const raw = payload !== null ? JSON.stringify(payload) : null;
        const headers = raw !== null
            ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(raw) }
            : {};
        const req = http.request(
            { hostname: '127.0.0.1', port, path: urlPath, method, headers },
            (res) => {
                let body = '';
                res.on('data', (c) => (body += c));
                res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(body || '{}') }));
            }
        );
        req.on('error', reject);
        if (raw !== null) req.write(raw);
        req.end();
    });
}

function httpPostJson(port, urlPath, payload = {}) {
    return httpRequestJson(port, 'POST', urlPath, payload);
}

function httpDeleteJson(port, urlPath) {
    return httpRequestJson(port, 'DELETE', urlPath, null);
}

function makeFakePng(width, height, totalBytes) {
    const buf = Buffer.alloc(Math.max(32, totalBytes));
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
    buf.writeUInt32BE(width, 16);
    buf.writeUInt32BE(height, 20);
    return buf;
}

function makeFakeGif(width, height) {
    const buf = Buffer.alloc(20 * 1024);
    buf.write('GIF89a', 0, 'ascii');
    buf.writeUInt16LE(width, 6);
    buf.writeUInt16LE(height, 8);
    return buf;
}

module.exports = {
    makeTempDir,
    startTestServer,
    httpGetBuffer,
    httpGetText,
    httpGetJson,
    httpRequestJson,
    httpPostJson,
    httpDeleteJson,
    makeFakePng,
    makeFakeGif,
};
