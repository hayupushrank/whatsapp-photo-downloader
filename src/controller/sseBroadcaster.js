const { getDevConfig } = require('../config/devConfig');

/**
 * Throttled SSE broadcaster decoupling stream client management from WatcherController.
 */
class SseBroadcaster {
    constructor(getSnapshotFn) {
        this._getSnapshotFn = getSnapshotFn;
        this._clients = new Set();
        this._timer = null;
        this._lastAt = 0;
    }

    get clientCount() {
        return this._clients.size;
    }

    add(res) {
        this._clients.add(res);
    }

    remove(res) {
        this._clients.delete(res);
    }

    closeAll() {
        if (this._timer) {
            clearTimeout(this._timer);
            this._timer = null;
        }
        for (const client of this._clients) {
            try {
                client.end();
            } catch {
                // Ignore already-closed stream
            }
        }
        this._clients.clear();
    }

    send(res, eventName, data) {
        try {
            res.write(`event: ${eventName}\n`);
            res.write(`data: ${JSON.stringify(data)}\n\n`);
        } catch {
            this._clients.delete(res);
        }
    }

    broadcast(eventName, data) {
        for (const client of this._clients) {
            this.send(client, eventName, data);
        }
    }

    broadcastSnapshot({ immediate = false } = {}) {
        if (this._clients.size === 0) return;
        const throttleMs = Math.max(50, Number(getDevConfig().sseThrottleMs) || 150);
        const now = Date.now();
        const flushNow = () => {
            if (this._timer) {
                clearTimeout(this._timer);
                this._timer = null;
            }
            this._lastAt = Date.now();
            if (this._clients.size > 0) {
                this.broadcast('snapshot', this._getSnapshotFn());
            }
        };

        if (immediate || now - this._lastAt >= throttleMs) {
            flushNow();
            return;
        }
        if (!this._timer) {
            const waitMs = Math.max(10, throttleMs - (now - this._lastAt));
            this._timer = setTimeout(flushNow, waitMs);
            if (typeof this._timer.unref === 'function') {
                this._timer.unref();
            }
        }
    }
}

module.exports = { SseBroadcaster };
