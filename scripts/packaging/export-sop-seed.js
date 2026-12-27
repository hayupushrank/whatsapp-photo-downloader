#!/usr/bin/env node
'use strict';

/**
 * Exports ONLY the trained SOP vision prototype vectors (`sop_training_samples`)
 * from a local SQLite database into a privacy-safe JSON seed file (no photos,
 * filenames, phone numbers, WhatsApp data, or settings).
 *
 * CLI usage:
 *   node scripts/packaging/export-sop-seed.js [--db data/wa_foto.db] [--out seed/sop_training_samples.json]
 */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');

function exportSopTrainingSeed(dbPath, outputSeedPath) {
    const resolvedDb = path.resolve(dbPath);
    const resolvedOut = path.resolve(outputSeedPath);
    if (!fs.existsSync(resolvedDb)) {
        return { exported: 0, seedPath: null, categories: 0 };
    }

    let db = null;
    try {
        db = new DatabaseSync(resolvedDb, { readOnly: true });
        const tableExists = db
            .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='sop_training_samples'")
            .get();
        if (!tableExists) {
            return { exported: 0, seedPath: null, categories: 0 };
        }

        const rows = db
            .prepare(
                'SELECT id, category_id, embedding_json, source, created_at FROM sop_training_samples ORDER BY category_id ASC, created_at ASC'
            )
            .all();

        const samples = [];
        const catCounts = {};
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
                catCounts[r.category_id] = (catCounts[r.category_id] || 0) + 1;
            } catch {
                // Skip malformed row
            }
        }

        if (samples.length === 0) {
            return { exported: 0, seedPath: null, categories: 0 };
        }

        fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
        fs.writeFileSync(
            resolvedOut,
            JSON.stringify(
                {
                    version: 1,
                    exportedAt: new Date().toISOString(),
                    sampleCount: samples.length,
                    categoryCount: Object.keys(catCounts).length,
                    countsByCategory: catCounts,
                    samples,
                },
                null,
                2
            ) + '\n',
            'utf8'
        );
        return {
            exported: samples.length,
            categories: Object.keys(catCounts).length,
            countsByCategory: catCounts,
            seedPath: resolvedOut,
        };
    } catch (err) {
        console.warn(`[export-sop-seed] Failed to export SOP seed from ${resolvedDb}: ${err?.message || err}`);
        return { exported: 0, seedPath: null, categories: 0, error: err?.message || String(err) };
    } finally {
        if (db) {
            try {
                db.close();
            } catch {
                // Ignore close error
            }
        }
    }
}

if (require.main === module) {
    const argv = process.argv.slice(2);
    let dbArg = path.join(PROJECT_ROOT, 'data', 'wa_foto.db');
    let outArg = path.join(PROJECT_ROOT, 'seed', 'sop_training_samples.json');
    for (let i = 0; i < argv.length; i += 1) {
        if (argv[i] === '--db' && argv[i + 1]) dbArg = argv[++i];
        else if (argv[i] === '--out' && argv[i + 1]) outArg = argv[++i];
    }
    const res = exportSopTrainingSeed(dbArg, outArg);
    if (res.exported === 0) {
        console.error(`No SOP training samples exported from ${dbArg}${res.error ? ` (${res.error})` : ''}.`);
        process.exit(1);
    }
    console.log(
        `Exported ${res.exported} privacy-safe SOP training prototype(s) across ${res.categories} category(ies) -> ${res.seedPath}`
    );
}

module.exports = { exportSopTrainingSeed };
