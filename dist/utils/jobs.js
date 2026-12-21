// =====================================================================
//  V4 (2026-12-12): lightweight persistent job queue.
//  Heavy operations (bulk order status with per-order SMS, bulk stock
//  import, exports of huge lists) are enqueued in the `jobs` table and
//  processed one-by-one in the background by this worker, so the HTTP
//  request never blocks and a restart cannot lose the work (pending
//  jobs are picked up again on boot; stuck 'running' jobs are reset).
//  Single-process design on purpose — this app runs as one Node server.
// =====================================================================
import db from '../db/index.js';
import { logActivity } from './helpers.js';

const handlers = {};
let ticking = false;
let timer = null;

/** Register a handler for a job kind. handler(payload) -> any (result stored). */
export function registerJob(kind, fn) {
    handlers[kind] = fn;
}

export function enqueueJob(kind, payload) {
    const r = db.prepare(`INSERT INTO jobs (kind, payload, status, attempts) VALUES (?, ?, 'pending', 0)`)
        .run(kind, JSON.stringify(payload));
    tick(); // kick the worker immediately
    return Number(r.lastInsertRowid || 0);
}

export function jobStats() {
    const rows = db.prepare(`SELECT status, COUNT(*) AS n FROM jobs GROUP BY status`).all();
    const o = {};
    rows.forEach(r => o[r.status] = Number(r.n));
    return o;
}

/** Recover jobs left 'running' by a crash/restart, then process what's due. */
export async function tick() {
    if (ticking) return;
    ticking = true;
    try {
        // Reset stuck runners (crashed mid-job) — SQLite and MySQL syntax differ.
        try { db.exec(`UPDATE jobs SET status = 'pending', started_at = NULL WHERE status = 'running' AND started_at < datetime('now', '-2 minutes')`); }
        catch { try { db.exec(`UPDATE jobs SET status = 'pending', started_at = NULL WHERE status = 'running' AND started_at < DATE_SUB(NOW(), INTERVAL 2 MINUTE)`); } catch { } }
        for (let i = 0; i < 25; i++) {
            const job = db.prepare(`SELECT * FROM jobs WHERE status = 'pending' ORDER BY id LIMIT 1`).get();
            if (!job) break;
            db.prepare(`UPDATE jobs SET status = 'running', started_at = CURRENT_TIMESTAMP WHERE id = ?`).run(job.id);
            let payload = {};
            try { payload = JSON.parse(job.payload || '{}'); } catch { payload = {}; }
            try {
                const fn = handlers[job.kind];
                if (!fn) throw new Error(`no handler for kind ${job.kind}`);
                const result = await fn(payload);
                db.prepare(`UPDATE jobs SET status = 'done', result = ?, finished_at = CURRENT_TIMESTAMP WHERE id = ?`)
                    .run(typeof result === 'string' ? result : JSON.stringify(result || { ok: true }), job.id);
            }
            catch (e) {
                const attempts = Number(job.attempts || 0) + 1;
                if (attempts < 3) {
                    db.prepare(`UPDATE jobs SET status = 'pending', attempts = ?, result = ?, started_at = NULL WHERE id = ?`)
                        .run(attempts, String(e?.message || e).slice(0, 500), job.id);
                }
                else {
                    db.prepare(`UPDATE jobs SET status = 'failed', attempts = ?, result = ?, finished_at = CURRENT_TIMESTAMP WHERE id = ?`)
                        .run(attempts, String(e?.message || e).slice(0, 500), job.id);
                    logActivity({ user_id: null, user_name: 'system', action: 'job_failed', entity_type: 'job', entity_id: job.id, details: { kind: job.kind, error: String(e?.message || e).slice(0, 300) } });
                }
            }
        }
    }
    catch (e) { console.error('[jobs] tick error:', e?.message || e); }
    finally { ticking = false; }
}

/** Start the background worker (call once at server boot). */
export function startJobWorker() {
    if (timer) return;
    timer = setInterval(() => { tick().catch(() => { }); }, 2000);
    // Unref so the timer never blocks graceful shutdown.
    if (timer.unref) timer.unref();
    tick().catch(() => { });
}
