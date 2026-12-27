/**
 * Exports ONLY the trained SOP vision prototype vectors (`sop_training_samples`)
 * from a local SQLite database into a privacy-safe JSON seed file (no photos,
 * filenames, phone numbers, WhatsApp data, or settings).
 */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

function exportSopTrainingSeed(dbPath, outputSeedPath) {
    const resolvedDb = path.resolve(dbPath);
    const resolvedOut = path.resolve(outputSeedPath);
    if (!fs.existsSync(resolvedDb)) {
        return { exported: 0, seedPath: null };
    }

    let db = null;
    try {
        db = new DatabaseSync(resolvedDb, { readOnly: true });
        const tableExists = db
            .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='sop_training_samples'")
            .get();
        if (!tableExists) {
            return { exported: 0, seedPath: null };
        }

        const rows = db
            .prepare('SELECT id, category_id, embedding_json, source, created_at FROM sop_training_samples ORDER BY created_at ASC')
            .all();

        const samples = [];
        for (const r of rows) {
            try {
                const embedding = JSON.parse(r.embedding_json);
                if (!r.category_id || !Array.isArray(embedding) || embedding.length === 0) continue;
                samples.push({
                    id: r.id,
                    categoryId: r.category_id,
                    embedding,
                    source: r.source || 'seeded',
                    createdAt: r.created_at || new Date().toISOString(),
                });
            } catch {
                // Skip malformed row
            }
        }

        if (samples.length === 0) {
            return { exported: 0, seedPath: null };
        }

        fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
        fs.writeFileSync(
            resolvedOut,
            JSON.stringify(
                {
                    version: 1,
                    exportedAt: new Date().toISOString(),
                    sampleCount: samples.length,
                    samples,
                },
                null,
                2
            ),
            'utf8'
        );
        return { exported: samples.length, seedPath: resolvedOut };
    } catch {
        return { exported: 0, seedPath: null };
    } finally {
        if (db) {
            try { db.close(); } catch { }
        }
    }
}

module.exports = { exportSopTrainingSeed };
