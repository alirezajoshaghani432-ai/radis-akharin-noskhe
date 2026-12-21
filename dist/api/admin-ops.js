// =====================================================================
//  V4 admin operations API (2026-12-12) — بخش اول درخواست مالک
//  سفارش‌های پرتعداد | انبار | CRM | مالی | وظایف و اعلان‌ها | نقش‌ها | ترب
//  Everything reads/writes the real database. All lists are server-side
//  paginated; heavy operations go through the persistent jobs queue.
// =====================================================================
import { Hono } from 'hono';
import { z } from 'zod';
import db from '../db/index.js';
import { adminRoleRequired } from '../middleware/auth.js';
import { getSetting, logActivity, friendlyDbError } from '../utils/helpers.js';
import { notifyOrderStatus, notifyOrderPayment } from '../utils/sms.js';
import { searchClause } from '../utils/search.js';
import { enqueueJob, jobStats } from '../utils/jobs.js';

const ops = new Hono();

// ---------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------
const ORDER_STATUSES = ['pending', 'confirmed', 'shipping', 'delivered', 'cancelled'];
export const STATUS_FA = {
    pending: 'در انتظار پرداخت', confirmed: 'تایید شده / در حال پردازش',
    shipping: 'ارسال شده', delivered: 'تکمیل شده', cancelled: 'لغو شده'
};
const STOCK_HOLDING = new Set(['pending', 'confirmed', 'shipping']);
const pageParams = (c) => {
    let page = parseInt(c.req.query('page') || '1', 10);
    let limit = parseInt(c.req.query('limit') || '20', 10);
    if (!Number.isFinite(page) || page < 1) page = 1;
    if (!Number.isFinite(limit) || limit < 1) limit = 20;
    if (limit > 100) limit = 100;
    return { page, limit, offset: (page - 1) * limit };
};
const bad = (c, msg, code = 400) => c.json({ success: false, message: msg, code }, code);

/** Persistent admin notification (اعلان‌ها و هشدارها — بخش ۱-۷). */
export function pushNotification(kind, title, body, entityType = null, entityId = null) {
    try {
        db.prepare(`INSERT INTO notifications (kind, title, body, entity_type, entity_id) VALUES (?, ?, ?, ?, ?)`)
            .run(kind, String(title).slice(0, 250), String(body || '').slice(0, 900), entityType, entityId);
    }
    catch (e) { console.error('[notify] insert error:', e?.message); }
}

/**
 * The single source of truth for order status transitions. Used by the
 * single endpoint, bulk endpoint and the job queue handler.
 * - stock restore when entering 'cancelled' (once)
 * - stock re-deduct (clamped) when leaving 'cancelled'
 * - order_status_history row for every change
 * - real SMS event (order_status / order_cancelled / order_shipped)
 */
export function changeOrderStatusTx(orderId, newStatus, note, userName) {
    const o = db.prepare(`SELECT id, status, order_number FROM orders WHERE id = ?`).get(orderId);
    if (!o) throw new Error('سفارش یافت نشد');
    if (!ORDER_STATUSES.includes(newStatus)) throw new Error('وضعیت نامعتبر');
    if (o.status === newStatus) return { changed: false, order: o };
    const tx = db.transaction(() => {
        if (newStatus === 'cancelled') {
            const its = db.prepare(`SELECT product_id, quantity FROM order_items WHERE order_id = ?`).all(orderId);
            for (const it of its) {
                if (!it.product_id) continue;
                db.prepare(`UPDATE products SET stock = stock + ? WHERE id = ?`).run(it.quantity, it.product_id);
                const after = db.prepare(`SELECT stock FROM products WHERE id = ?`).get(it.product_id);
                db.prepare(`INSERT INTO stock_movements (product_id, delta, stock_after, reason, ref_type, ref_id, user_name, note) VALUES (?, ?, ?, 'order_cancel', 'order', ?, ?, ?)`)
                    .run(it.product_id, Number(it.quantity), Number(after?.stock ?? 0), orderId, userName || null, 'آزادسازی موجودی به دلیل تغییر وضعیت سفارش');
            }
        }
        if (o.status === 'cancelled' && newStatus !== 'cancelled') {
            const its = db.prepare(`SELECT product_id, quantity FROM order_items WHERE order_id = ?`).all(orderId);
            for (const it of its) {
                if (!it.product_id) continue;
                // CASE keeps this portable (SQLite max() != MySQL MAX())
                db.prepare(`UPDATE products SET stock = CASE WHEN stock - ? < 0 THEN 0 ELSE stock - ? END WHERE id = ?`).run(it.quantity, it.quantity, it.product_id);
                const after = db.prepare(`SELECT stock FROM products WHERE id = ?`).get(it.product_id);
                db.prepare(`INSERT INTO stock_movements (product_id, delta, stock_after, reason, ref_type, ref_id, user_name, note) VALUES (?, ?, ?, 'order_reactivate', 'order', ?, ?, ?)`)
                    .run(it.product_id, -Number(it.quantity), Number(after?.stock ?? 0), orderId, userName || null, 'کسری مجدد موجودی با فعال‌سازی سفارش');
            }
        }
        db.prepare(`UPDATE orders SET status = ?, cancel_reason = CASE WHEN ? = 'cancelled' THEN COALESCE(?, cancel_reason) ELSE cancel_reason END, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
            .run(newStatus, newStatus, note || null, orderId);
        db.prepare(`INSERT INTO order_status_history (order_id, from_status, to_status, note, user_name) VALUES (?, ?, ?, ?, ?)`)
            .run(orderId, o.status, newStatus, note || null, userName || null);
    });
    tx();
    if (newStatus === 'cancelled') pushNotification('order_update', `سفارش ${o.order_number} لغو شد`, (note || 'بدون دلیل') + ' — توسط ' + (userName || '—'), 'order', orderId);
    notifyOrderStatus(orderId, newStatus);
    return { changed: true, order: { ...o, status: newStatus } };
}

// ---------------------------------------------------------------------
// ۱) سفارش‌ها — لیست حرفه‌ای برای حجم بالا (فیلتر/جستجو/مرتب‌سازی/صفحه‌بندی)
// ---------------------------------------------------------------------
ops.get('/orders2', adminRoleRequired(), (c) => {
    const { page, limit, offset } = pageParams(c);
    const q = String(c.req.query('q') || '').trim().slice(0, 100);
    const status = String(c.req.query('status') || '').trim();
    const payStatus = String(c.req.query('payment_status') || '').trim();
    const payMethod = String(c.req.query('payment_method') || '').trim();
    const dateFrom = String(c.req.query('date_from') || '').trim();
    const dateTo = String(c.req.query('date_to') || '').trim();
    const minTotal = parseFloat(c.req.query('min_total') || '');
    const maxTotal = parseFloat(c.req.query('max_total') || '');
    const sortKeys = { created_at: 'o.created_at', total: 'o.total', id: 'o.id', updated_at: 'o.updated_at' };
    const sort = sortKeys[String(c.req.query('sort') || 'created_at')] || 'o.created_at';
    const dir = String(c.req.query('dir') || 'desc').toLowerCase() === 'asc' ? 'ASC' : 'DESC';

    const where = [`1=1`];
    const params = [];
    if (status && ORDER_STATUSES.includes(status)) { where.push(`o.status = ?`); params.push(status); }
    if (payStatus && ['pending', 'awaiting_review', 'paid', 'failed', 'refunded'].includes(payStatus)) { where.push(`o.payment_status = ?`); params.push(payStatus); }
    if (payMethod && ['card', 'gateway', 'cod'].includes(payMethod)) { where.push(`o.payment_method = ?`); params.push(payMethod); }
    if (dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) { where.push(`date(o.created_at) >= date(?)`); params.push(dateFrom); }
    if (dateTo && /^\d{4}-\d{2}-\d{2}$/.test(dateTo)) { where.push(`date(o.created_at) <= date(?)`); params.push(dateTo); }
    if (Number.isFinite(minTotal)) { where.push(`o.total >= ?`); params.push(minTotal); }
    if (Number.isFinite(maxTotal)) { where.push(`o.total <= ?`); params.push(maxTotal); }
    // Fast search across order number / customer / phone / email / PRODUCT NAME
    if (q) {
        const sc = searchClause(q, ['o.order_number', 'o.customer_name', 'o.customer_phone', 'o.customer_email']);
        const psc = searchClause(q, ['oi.product_name', 'oi.product_sku']);
        let qSql = '';
        if (sc.sql) {
            qSql += '(' + sc.sql.replace(/^ AND /, '') + ')';
            params.push(...sc.params);
        }
        if (psc.sql) {
            qSql += (qSql ? ' OR ' : '') + `(EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = o.id${psc.sql}))`;
            params.push(...psc.params);
        }
        if (qSql) where.push(`(${qSql})`);
    }
    const whereSql = where.join(' AND ');
    let items, total;
    try {
        items = db.prepare(`SELECT o.* FROM orders o WHERE ${whereSql} ORDER BY ${sort} ${dir}, o.id DESC LIMIT ? OFFSET ?`).all(...params, limit, offset);
        total = db.prepare(`SELECT COUNT(*) AS t FROM orders o WHERE ${whereSql}`).get(...params).t;
    }
    catch (e) { return bad(c, friendlyDbError(e, 'خطا در دریافت سفارش‌ها')); }
    // Item summaries for the current page only (1 extra query, no N+1)
    const ids = items.map(x => x.id);
    const itemMap = {};
    if (ids.length) {
        const rows = db.prepare(`SELECT order_id, product_name, quantity FROM order_items WHERE order_id IN (${ids.map(() => '?').join(',')})`).all(...ids);
        for (const r of rows) {
            if (!itemMap[r.order_id]) itemMap[r.order_id] = [];
            itemMap[r.order_id].push(r);
        }
    }
    const counts = {};
    for (const r of db.prepare(`SELECT status, COUNT(*) AS n FROM orders GROUP BY status`).all()) counts[r.status] = Number(r.n);
    return c.json({
        success: true, code: 200,
        data: {
            items: items.map(o => ({ ...o, items: itemMap[o.id] || [] })),
            total, page, limit, pages: Math.max(1, Math.ceil(total / limit)), counts
        }
    });
});

// ---------------------------------------------------------------------
// سفارش — جزئیات کامل (اقلام + تاریخچه وضعیت + یادداشت‌ها + مرجوعی‌ها)
// ---------------------------------------------------------------------
ops.get('/orders2/:id', adminRoleRequired(), (c) => {
    const id = parseInt(c.req.param('id') || '0');
    const o = db.prepare(`SELECT * FROM orders WHERE id = ?`).get(id);
    if (!o) return bad(c, 'سفارش یافت نشد', 404);
    const items = db.prepare(`SELECT oi.*, p.stock AS current_stock, p.cost_price FROM order_items oi LEFT JOIN products p ON p.id = oi.product_id WHERE oi.order_id = ?`).all(id);
    const history = db.prepare(`SELECT * FROM order_status_history WHERE order_id = ? ORDER BY id DESC`).all(id);
    const adminNotes = db.prepare(`SELECT * FROM order_notes WHERE order_id = ? ORDER BY id DESC`).all(id);
    const refunds = db.prepare(`SELECT * FROM refunds WHERE order_id = ? ORDER BY id DESC`).all(id);
    return c.json({ success: true, code: 200, data: { ...o, items, history, admin_notes: adminNotes, refunds } });
});

// Single order status change with note (used by the order detail modal)
ops.put('/orders2/:id/status-v2', adminRoleRequired(), async (c) => {
    const user = c.get('user');
    const id = parseInt(c.req.param('id') || '0');
    const body = await c.req.json().catch(() => ({}));
    const schema = z.object({
        status: z.enum(['pending', 'confirmed', 'shipping', 'delivered', 'cancelled']),
        note: z.string().trim().max(500).optional().or(z.literal(''))
    });
    const parsed = schema.safeParse(body);
    if (!parsed.success) return bad(c, parsed.error.issues[0].message);
    const o = db.prepare(`SELECT id, status FROM orders WHERE id = ?`).get(id);
    if (!o) return bad(c, 'سفارش یافت نشد', 404);
    const r = changeOrderStatusTx(id, parsed.data.status, parsed.data.note || '', user.full_name || user.email);
    logActivity({ user_id: user.id, user_name: user.full_name, action: 'update_status', entity_type: 'order', entity_id: id, details: { from: o.status, to: parsed.data.status, note: parsed.data.note || '' } });
    return c.json({ success: true, message: r.changed ? 'وضعیت به‌روزرسانی شد' : 'وضعیت بدون تغییر بود', code: 200, data: r });
});

// ---------------------------------------------------------------------
// تغییر گروهی وضعیت (عملیات سنگین → صف کار) + تغییر تکی با تاریخچه
// ---------------------------------------------------------------------
const bulkStatusSchema = z.object({
    ids: z.array(z.number().int().positive()).min(1).max(2000),
    status: z.enum(['pending', 'confirmed', 'shipping', 'delivered', 'cancelled']),
    note: z.string().trim().max(500).optional().or(z.literal(''))
});
async function processBulkStatus(payload, userName) {
    const d = bulkStatusSchema.parse(payload);
    let done = 0, failed = 0, errors = [];
    for (const id of d.ids) {
        try { changeOrderStatusTx(id, d.status, d.note || '', userName); done++; }
        catch (e) { failed++; errors.push({ id, error: String(e?.message || e).slice(0, 120) }); }
    }
    logActivity({ user_id: null, user_name: userName, action: 'bulk_status', entity_type: 'order', entity_id: 0, details: { count: d.ids.length, to: d.status, done, failed } });
    pushNotification('order_update', `تغییر گروهی وضعیت انجام شد`, `${done} سفارش به وضعیت «${STATUS_FA[d.status]}» رفت${failed ? ` — ${failed} ناموفق` : ''} (توسط ${userName})`, null, null);
    return { done, failed, errors: errors.slice(0, 20) };
}
export { processBulkStatus };
ops.post('/orders2/bulk-status', adminRoleRequired(), async (c) => {
    const user = c.get('user');
    const role = c.get('admin_role');
    const body = await c.req.json().catch(() => ({}));
    const parsed = bulkStatusSchema.safeParse(body);
    if (!parsed.success) return bad(c, parsed.error.issues[0]?.message || 'ورودی نامعتبر');
    const d = parsed.data;
    const userName = user.full_name || user.email || 'admin';
    // Small batches run inline (fast feedback); large batches go to the queue
    if (d.ids.length <= 15) {
        const r = await processBulkStatus(d, userName);
        return c.json({ success: true, code: 200, data: r, message: `${r.done} سفارش به‌روزرسانی شد` + (r.failed ? ` — ${r.failed} ناموفق` : '') });
    }
    const jobId = enqueueJob('bulk_order_status', { ...d, __user: userName });
    logActivity({ user_id: user.id, user_name: userName, action: 'bulk_status_queued', entity_type: 'job', entity_id: jobId, details: { count: d.ids.length, to: d.status } });
    return c.json({ success: true, code: 202, data: { queued: true, job_id: jobId }, message: `پردازش ${d.ids.length} سفارش در صف کار قرار گرفت` });
});

// ---------------------------------------------------------------------
// یادداشت داخلی / کد رهگیری / لغو با دلیل
// ---------------------------------------------------------------------
ops.post('/orders2/:id/notes', adminRoleRequired(), async (c) => {
    const user = c.get('user');
    const id = parseInt(c.req.param('id') || '0');
    const body = await c.req.json().catch(() => ({}));
    const schema = z.object({ note: z.string().trim().min(1, 'متن یادداشت خالی است').max(1000) });
    const parsed = schema.safeParse(body);
    if (!parsed.success) return bad(c, parsed.error.issues[0].message);
    if (!db.prepare(`SELECT id FROM orders WHERE id = ?`).get(id)) return bad(c, 'سفارش یافت نشد', 404);
    db.prepare(`INSERT INTO order_notes (order_id, note, user_name) VALUES (?, ?, ?)`).run(id, parsed.data.note, user.full_name || user.email);
    return c.json({ success: true, message: 'یادداشت ثبت شد', code: 200 });
});

ops.put('/orders2/:id/tracking', adminRoleRequired(), async (c) => {
    const user = c.get('user');
    const id = parseInt(c.req.param('id') || '0');
    const body = await c.req.json().catch(() => ({}));
    const schema = z.object({
        tracking_code: z.string().trim().max(190).optional().or(z.literal('')),
        mark_shipped: z.boolean().optional()
    });
    const parsed = schema.safeParse(body);
    if (!parsed.success) return bad(c, parsed.error.issues[0].message);
    const o = db.prepare(`SELECT id, status FROM orders WHERE id = ?`).get(id);
    if (!o) return bad(c, 'سفارش یافت نشد', 404);
    db.prepare(`UPDATE orders SET tracking_code = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(parsed.data.tracking_code || null, id);
    logActivity({ user_id: user.id, user_name: user.full_name, action: 'set_tracking', entity_type: 'order', entity_id: id, details: { tracking_code: parsed.data.tracking_code } });
    if (parsed.data.mark_shipped && o.status !== 'shipping' && o.status !== 'delivered') {
        changeOrderStatusTx(id, 'shipping', `کد رهگیری: ${parsed.data.tracking_code || '—'}`, user.full_name);
    }
    return c.json({ success: true, message: 'کد رهگیری ذخیره شد', code: 200 });
});

ops.put('/orders2/:id/cancel', adminRoleRequired(), async (c) => {
    const user = c.get('user');
    const id = parseInt(c.req.param('id') || '0');
    const body = await c.req.json().catch(() => ({}));
    const schema = z.object({ reason: z.string().trim().max(500, 'دلیل لغو بیش از حد طولانی است').optional().or(z.literal('')) });
    const parsed = schema.safeParse(body);
    if (!parsed.success) return bad(c, parsed.error.issues[0].message);
    const o = db.prepare(`SELECT id, status FROM orders WHERE id = ?`).get(id);
    if (!o) return bad(c, 'سفارش یافت نشد', 404);
    if (o.status === 'cancelled') return bad(c, 'این سفارش قبلاً لغو شده است');
    const r = changeOrderStatusTx(id, 'cancelled', parsed.data.reason || 'لغو توسط مدیر', user.full_name);
    logActivity({ user_id: user.id, user_name: user.full_name, action: 'cancel_order', entity_type: 'order', entity_id: id, details: { reason: parsed.data.reason || '' } });
    return c.json({ success: true, message: 'سفارش لغو شد و موجودی آزاد گردید', code: 200, data: r });
});

// ---------------------------------------------------------------------
// تشخیص سفارش‌های تکراری یا مشکوک (بخش ۱-۲)
// ---------------------------------------------------------------------
ops.get('/orders2-duplicates', adminRoleRequired(), (c) => {
    const since24h = new Date(Date.now() - 86400e3).toISOString().slice(0, 19).replace('T', ' ');
    const since7d = new Date(Date.now() - 7 * 86400e3).toISOString().slice(0, 19).replace('T', ' ');
    // A) same phone + same total within 24h
    const sameTotal = db.prepare(`
        SELECT customer_phone, total, COUNT(*) AS n, GROUP_CONCAT(id) AS ids,
               MIN(order_number) AS sample_order, MAX(created_at) AS last_at
        FROM orders
        WHERE created_at >= ?
        GROUP BY customer_phone, total HAVING n >= 2
        ORDER BY n DESC LIMIT 20`).all(since24h);
    // B) same phone with many pending (unpaid) orders — classic double-submit
    const pendingFlood = db.prepare(`
        SELECT customer_phone, COUNT(*) AS n, GROUP_CONCAT(order_number) AS order_numbers,
               MIN(created_at) AS first_at, MAX(created_at) AS last_at
        FROM orders
        WHERE status = 'pending' AND created_at >= ?
        GROUP BY customer_phone HAVING n >= 3
        ORDER BY n DESC LIMIT 20`).all(since7d);
    return c.json({ success: true, code: 200, data: { same_total: sameTotal, pending_flood: pendingFlood } });
});

// ---------------------------------------------------------------------
// مرجوعی و استرداد وجه (بخش ۱-۲)
// ---------------------------------------------------------------------
const refundSchema = z.object({
    amount: z.number().min(0),
    reason: z.string().trim().max(500).optional().or(z.literal('')),
    status: z.enum(['requested', 'approved', 'rejected', 'paid']).optional()
});
ops.post('/orders2/:id/refunds', adminRoleRequired(), async (c) => {
    const user = c.get('user');
    const id = parseInt(c.req.param('id') || '0');
    const o = db.prepare(`SELECT id, order_number, total, payment_status FROM orders WHERE id = ?`).get(id);
    if (!o) return bad(c, 'سفارش یافت نشد', 404);
    const body = await c.req.json().catch(() => ({}));
    const parsed = refundSchema.safeParse(body);
    if (!parsed.success) return bad(c, parsed.error.issues[0].message);
    const d = parsed.data;
    if (d.amount > o.total) return bad(c, 'مبلغ استرداد نمی‌تواند از مبلغ سفارش بیشتر باشد');
    db.prepare(`INSERT INTO refunds (order_id, amount, reason, status, requested_by) VALUES (?, ?, ?, ?, ?)`)
        .run(id, d.amount, d.reason || '', d.status || 'requested', user.full_name || user.email);
    if ((d.status || 'requested') === 'paid') {
        db.prepare(`UPDATE orders SET payment_status = 'refunded', updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(id);
        notifyOrderPayment(id, 'refunded');
    }
    pushNotification('refund_request', `درخواست مرجوعی سفارش ${o.order_number}`, `مبلغ ${d.amount} — ${d.reason || 'بدون دلیل'}`, 'order', id);
    logActivity({ user_id: user.id, user_name: user.full_name, action: 'refund_create', entity_type: 'order', entity_id: id, details: { amount: d.amount, status: d.status || 'requested' } });
    return c.json({ success: true, message: 'درخواست مرجوعی ثبت شد', code: 200 });
});
ops.get('/refunds', adminRoleRequired(), (c) => {
    const { page, limit, offset } = pageParams(c);
    const status = String(c.req.query('status') || '').trim();
    const where = status && ['requested', 'approved', 'rejected', 'paid'].includes(status) ? `WHERE r.status = ?` : '';
    const params = status && status !== 'all' ? [status] : [];
    const items = db.prepare(`SELECT r.*, o.order_number, o.customer_name, o.customer_phone, o.total AS order_total FROM refunds r LEFT JOIN orders o ON o.id = r.order_id ${where} ORDER BY r.id DESC LIMIT ? OFFSET ?`).all(...params, limit, offset);
    const total = db.prepare(`SELECT COUNT(*) AS t FROM refunds r ${where}`).get(...params).t;
    return c.json({ success: true, code: 200, data: { items, total, page, limit, pages: Math.max(1, Math.ceil(total / limit)) } });
});
ops.put('/refunds/:id', adminRoleRequired(), async (c) => {
    const user = c.get('user');
    const id = parseInt(c.req.param('id') || '0');
    const r = db.prepare(`SELECT * FROM refunds WHERE id = ?`).get(id);
    if (!r) return bad(c, 'درخواست مرجوعی یافت نشد', 404);
    const body = await c.req.json().catch(() => ({}));
    const parsed = refundSchema.partial().extend({ status: z.enum(['requested', 'approved', 'rejected', 'paid']) }).safeParse(body);
    if (!parsed.success) return bad(c, parsed.error.issues[0].message);
    const d = parsed.data;
    db.prepare(`UPDATE refunds SET status = ?, amount = COALESCE(?, amount), reason = COALESCE(?, reason), note = COALESCE(?, note), handled_by = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
        .run(d.status, d.amount ?? null, d.reason ?? null, d.note ?? null, user.full_name || user.email, id);
    if (d.status === 'paid') {
        db.prepare(`UPDATE orders SET payment_status = 'refunded', updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(r.order_id);
        notifyOrderPayment(r.order_id, 'refunded');
    }
    logActivity({ user_id: user.id, user_name: user.full_name, action: 'refund_update', entity_type: 'refund', entity_id: id, details: { status: d.status } });
    return c.json({ success: true, message: 'وضعیت مرجوعی به‌روزرسانی شد', code: 200 });
});

// ---------------------------------------------------------------------
// ۲) انبار — دفتر گردش کالا، تعدیل، ورود اولیه گروهی، مغایرت (بخش ۱-۳)
// ---------------------------------------------------------------------
const LOW_STOCK_DEFAULT = 5;
const lowStockAt = () => {
    const v = parseInt(getSetting('stock_warn_at', String(LOW_STOCK_DEFAULT)), 10);
    return Number.isFinite(v) && v >= 0 ? v : LOW_STOCK_DEFAULT;
};
/** Single atomic stock change with ledger row + threshold alert. */
export function adjustStockTx(productId, newStock, reason, userName, note, refType, refId) {
    const p = db.prepare(`SELECT id, name, stock FROM products WHERE id = ?`).get(productId);
    if (!p) throw new Error('محصول یافت نشد');
    const safe = Math.max(0, parseInt(newStock, 10) || 0);
    const delta = safe - Number(p.stock);
    if (delta === 0) return { changed: false, product: p, delta: 0 };
    const tx = db.transaction(() => {
        db.prepare(`UPDATE products SET stock = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(safe, productId);
        db.prepare(`INSERT INTO stock_movements (product_id, delta, stock_after, reason, ref_type, ref_id, user_name, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(productId, delta, safe, reason, refType || null, refId || null, userName || null, note || null);
    });
    tx();
    const warn = lowStockAt();
    if (Number(p.stock) > warn && safe <= warn && safe > 0)
        pushNotification('low_stock', `هشدار کمبود موجودی: ${p.name}`, `موجودی به ${safe} رسید (حد هشدار: ${warn})`, 'product', productId);
    if (safe === 0 && Number(p.stock) > 0)
        pushNotification('low_stock', `اتمام موجودی: ${p.name}`, 'موجودی این محصول به صفر رسید', 'product', productId);
    return { changed: true, product: { ...p, stock: safe }, delta };
}
ops.get('/inventory', adminRoleRequired('warehouse', 'products', 'superadmin'), (c) => {
    const { page, limit, offset } = pageParams(c);
    const q = String(c.req.query('q') || '').trim().slice(0, 80);
    const state = String(c.req.query('state') || 'all');
    const warn = lowStockAt();
    const where = [`1=1`];
    const params = [];
    if (state === 'low') { where.push(`stock > 0 AND stock <= ?`); params.push(warn); }
    if (state === 'out') { where.push(`stock <= 0`); }
    if (q) {
        const sc = searchClause(q, ['name', 'sku']);
        if (sc.sql) { where.push(`(1${sc.sql})`); params.push(...sc.params); }
    }
    const whereSql = where.join(' AND ');
    const items = db.prepare(`SELECT id, name, sku, stock, price, discount_price, cost_price, status FROM products WHERE ${whereSql} ORDER BY stock ASC, id DESC LIMIT ? OFFSET ?`).all(...params, limit, offset);
    const total = db.prepare(`SELECT COUNT(*) AS t FROM products WHERE ${whereSql}`).get(...params).t;
    const stats = {
        low: Number(db.prepare(`SELECT COUNT(*) AS t FROM products WHERE stock > 0 AND stock <= ?`).get(warn).t),
        out: Number(db.prepare(`SELECT COUNT(*) AS t FROM products WHERE stock <= 0`).get().t),
        warn_at: warn
    };
    return c.json({ success: true, code: 200, data: { items, total, page, limit, pages: Math.max(1, Math.ceil(total / limit)), stats } });
});
ops.post('/inventory/adjust', adminRoleRequired('warehouse', 'products', 'superadmin'), async (c) => {
    const user = c.get('user');
    const body = await c.req.json().catch(() => ({}));
    const schema = z.object({
        product_id: z.number().int().positive(),
        mode: z.enum(['in', 'out', 'set']),
        quantity: z.number().int().min(0).max(1_000_000),
        note: z.string().trim().max(500).optional().or(z.literal(''))
    });
    const parsed = schema.safeParse(body);
    if (!parsed.success) return bad(c, parsed.error.issues[0].message);
    const d = parsed.data;
    const p = db.prepare(`SELECT stock FROM products WHERE id = ?`).get(d.product_id);
    if (!p) return bad(c, 'محصول یافت نشد', 404);
    let newStock;
    if (d.mode === 'in') newStock = Number(p.stock) + d.quantity;
    else if (d.mode === 'out') {
        if (d.quantity > Number(p.stock)) return bad(c, `موجودی فعلی فقط ${p.stock} است — خروج بیشتر ممکن نیست`);
        newStock = Number(p.stock) - d.quantity;
    }
    else newStock = d.quantity;
    const reason = d.mode === 'in' ? 'manual_in' : d.mode === 'out' ? 'manual_out' : 'correction';
    try {
        const r = adjustStockTx(d.product_id, newStock, reason, user.full_name || user.email, d.note || (d.mode === 'in' ? 'ورود دستی کالا' : d.mode === 'out' ? 'خروج دستی کالا' : 'اصلاح موجودی'));
        logActivity({ user_id: user.id, user_name: user.full_name, action: 'stock_adjust', entity_type: 'product', entity_id: d.product_id, details: { mode: d.mode, delta: r.delta, new_stock: newStock } });
        return c.json({ success: true, data: r, message: r.changed ? `موجودی به ${newStock} رسید (${r.delta > 0 ? '+' : ''}${r.delta})` : 'موجودی بدون تغییر بود', code: 200 });
    }
    catch (e) { return bad(c, friendlyDbError(e, 'خطا در تغییر موجودی')); }
});
ops.post('/inventory/bulk-initial', adminRoleRequired('warehouse', 'products', 'superadmin'), async (c) => {
    const user = c.get('user');
    const body = await c.req.json().catch(() => ({}));
    const schema = z.object({ items: z.array(z.object({ product_id: z.number().int().positive(), stock: z.number().int().min(0).max(1_000_000) })).min(1).max(500) });
    const parsed = schema.safeParse(body);
    if (!parsed.success) return bad(c, 'فهرست نامعتبر (حداکثر ۵۰۰ ردیف)');
    const userName = user.full_name || user.email;
    let changed = 0, unchanged = 0, missing = 0;
    for (const it of parsed.data.items) {
        try {
            const r = adjustStockTx(it.product_id, it.stock, 'initial', userName, 'ثبت گروهی موجودی اولیه');
            if (r.changed) changed++; else unchanged++;
        }
        catch { missing++; }
    }
    logActivity({ user_id: user.id, user_name: userName, action: 'stock_bulk_initial', entity_type: 'product', entity_id: 0, details: { total: parsed.data.items.length, changed, unchanged, missing } });
    return c.json({ success: true, code: 200, data: { total: parsed.data.items.length, changed, unchanged, missing }, message: `${changed} محصول به‌روزرسانی شد` });
});
ops.get('/inventory/movements', adminRoleRequired('warehouse', 'products', 'orders', 'superadmin'), (c) => {
    const { page, limit, offset } = pageParams(c);
    const productId = parseInt(c.req.query('product_id') || '0', 10);
    const reason = String(c.req.query('reason') || '').trim();
    const from = String(c.req.query('from') || '');
    const to = String(c.req.query('to') || '');
    const where = [`1=1`];
    const params = [];
    if (productId > 0) { where.push(`m.product_id = ?`); params.push(productId); }
    if (reason && ['order', 'order_cancel', 'order_reactivate', 'manual_in', 'manual_out', 'correction', 'initial', 'import', 'return'].includes(reason)) { where.push(`m.reason = ?`); params.push(reason); }
    if (/^\d{4}-\d{2}-\d{2}$/.test(from)) { where.push(`date(m.created_at) >= date(?)`); params.push(from); }
    if (/^\d{4}-\d{2}-\d{2}$/.test(to)) { where.push(`date(m.created_at) <= date(?)`); params.push(to); }
    const whereSql = where.join(' AND ');
    const items = db.prepare(`SELECT m.*, p.name AS product_name, p.sku FROM stock_movements m LEFT JOIN products p ON p.id = m.product_id WHERE ${whereSql} ORDER BY m.id DESC LIMIT ? OFFSET ?`).all(...params, limit, offset);
    const total = db.prepare(`SELECT COUNT(*) AS t FROM stock_movements m WHERE ${whereSql}`).get(...params).t;
    return c.json({ success: true, code: 200, data: { items, total, page, limit, pages: Math.max(1, Math.ceil(total / limit)) } });
});
// گزارش مغایرت: موجودی فعلی در برابر مجموع گردش ثبت‌شده + رزرو سفارش‌های فعال
ops.get('/inventory/discrepancy', adminRoleRequired('warehouse', 'products', 'superadmin'), (c) => {
    const rows = db.prepare(`
        SELECT p.id, p.name, p.sku, p.stock,
               (SELECT COALESCE(SUM(m.delta), 0) FROM stock_movements m WHERE m.product_id = p.id) AS movement_sum,
               (SELECT COALESCE(SUM(oi.quantity), 0) FROM order_items oi
                  JOIN orders o ON o.id = oi.order_id
                  WHERE oi.product_id = p.id AND o.status IN ('pending','confirmed','shipping')) AS reserved_qty
        FROM products p
        ORDER BY p.id LIMIT 2000`).all();
    const items = rows.map(r => ({
        ...r,
        stock: Number(r.stock || 0),
        movement_sum: Number(r.movement_sum || 0),
        reserved_qty: Number(r.reserved_qty || 0),
        mismatch: Math.abs(Number(r.stock || 0) - Number(r.movement_sum || 0))
    })).filter(r => r.movement_sum !== 0 || r.mismatch > 0);
    return c.json({ success: true, code: 200, data: { items: items.slice(0, 500), total: items.length } });
});

// ---------------------------------------------------------------------
// ۳) CRM — پرونده مشتری، دسته‌بندی، آمار خرید (بخش ۱-۴)
// ---------------------------------------------------------------------
const CRM_VALUABLE_TOTAL = 20_000_000; // تومان — مشتری ارزشمند
ops.get('/crm/customers', adminRoleRequired('orders', 'superadmin'), (c) => {
    const { page, limit, offset } = pageParams(c);
    const segment = String(c.req.query('segment') || 'all');
    const q = String(c.req.query('q') || '').trim().slice(0, 80);
    // One aggregate over orders grouped by phone (guests + users share the phone key)
    const agg = db.prepare(`
        SELECT o.customer_phone AS phone,
               MAX(o.customer_name) AS name,
               COUNT(*) AS orders_count,
               SUM(CASE WHEN o.payment_status = 'paid' AND o.status <> 'cancelled' THEN 1 ELSE 0 END) AS paid_count,
               SUM(CASE WHEN o.status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled_count,
               SUM(CASE WHEN o.payment_status = 'paid' AND o.status <> 'cancelled' THEN o.total ELSE 0 END) AS total_spent,
               AVG(CASE WHEN o.status <> 'cancelled' THEN o.total END) AS avg_order,
               MIN(o.created_at) AS first_order_at,
               MAX(o.created_at) AS last_order_at
        FROM orders o
        GROUP BY o.customer_phone`).all();
    const qNorm = q ? faNormLocal(q) : '';
    const now = Date.now();
    let rows = agg.map(r => {
        const first = Date.parse(String(r.first_order_at).replace(' ', 'T'));
        const last = Date.parse(String(r.last_order_at).replace(' ', 'T'));
        const daysSince = Number.isFinite(last) ? Math.floor((now - last) / 86400e3) : 9999;
        const isNew = Number.isFinite(first) && (now - first) <= 30 * 86400e3;
        const isValuable = Number(r.total_spent) >= CRM_VALUABLE_TOTAL;
        const isLoyal = Number(r.orders_count) >= 3;
        const isInactive = Number(r.orders_count) > 0 && daysSince > 90;
        const seg = isValuable ? 'valuable' : isLoyal ? 'loyal' : isNew ? 'new' : isInactive ? 'inactive' : 'active';
        return {
            phone: r.phone, name: r.name || '—',
            orders_count: Number(r.orders_count), paid_count: Number(r.paid_count || 0),
            cancelled_count: Number(r.cancelled_count || 0),
            total_spent: Number(r.total_spent || 0),
            avg_order: Math.round(Number(r.avg_order || 0)),
            first_order_at: r.first_order_at, last_order_at: r.last_order_at,
            days_since_last: daysSince, segment: seg
        };
    });
    if (segment !== 'all') rows = rows.filter(r => r.segment === segment);
    if (qNorm) rows = rows.filter(r => faNormLocal(r.name).includes(qNorm) || String(r.phone).includes(qNorm.replace(/\D/g, '') || '@'));
    rows.sort((a, b) => b.total_spent - a.total_spent || b.orders_count - a.orders_count);
    const total = rows.length;
    const items = rows.slice(offset, offset + limit);
    const counts = { all: agg.length };
    for (const r of rows) counts[r.segment] = (counts[r.segment] || 0) + 1;
    return c.json({ success: true, code: 200, data: { items, total, page, limit, pages: Math.max(1, Math.ceil(total / limit)), counts } });
});
function faNormLocal(s) {
    let t = String(s ?? '');
    for (const [a, b] of [['ي', 'ی'], ['ك', 'ک'], ['آ', 'ا'], ['۰', '0'], ['۱', '1'], ['۲', '2'], ['۳', '3'], ['۴', '4'], ['۵', '5'], ['۶', '6'], ['۷', '7'], ['۸', '8'], ['۹', '9'], ['٠', '0'], ['١', '1'], ['٢', '2'], ['٣', '3'], ['٤', '4'], ['٥', '5'], ['٦', '6'], ['٧', '7'], ['٨', '8'], ['٩', '9']])
        t = t.split(a).join(b);
    return t.toLowerCase();
}
ops.get('/crm/customer/:phone', adminRoleRequired('orders', 'superadmin'), (c) => {
    const raw = String(c.req.param('phone') || '');
    const digits = faNormLocal(raw).replace(/\D/g, '');
    if (digits.length < 4) return bad(c, 'شماره موبایل معتبر نیست');
    const like = `%${digits.slice(-9)}%`; // match 09xxxxxxxxx / 9xxxxxxxxx
    const orders = db.prepare(`SELECT * FROM orders WHERE customer_phone LIKE ? ORDER BY created_at DESC LIMIT 50`).all(like);
    const agg = db.prepare(`
        SELECT COUNT(*) AS orders_count,
               SUM(CASE WHEN payment_status = 'paid' AND status <> 'cancelled' THEN 1 ELSE 0 END) AS paid_count,
               SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled_count,
               SUM(CASE WHEN payment_status = 'paid' AND status <> 'cancelled' THEN total ELSE 0 END) AS total_spent,
               AVG(CASE WHEN status <> 'cancelled' THEN total END) AS avg_order,
               MAX(created_at) AS last_order_at
        FROM orders WHERE customer_phone LIKE ?`).get(like);
    const user = db.prepare(`SELECT id, email, full_name, phone, company, status, created_at FROM users WHERE phone LIKE ? ORDER BY id LIMIT 1`).get(like);
    const notes = db.prepare(`SELECT * FROM customer_notes WHERE phone LIKE ? ORDER BY id DESC LIMIT 50`).all(like);
    const sms = db.prepare(`SELECT * FROM sms_logs WHERE phone LIKE ? ORDER BY id DESC LIMIT 30`).all(like);
    const tickets = user
        ? db.prepare(`SELECT id, ticket_number, subject, status, created_at FROM tickets WHERE user_id = ? ORDER BY id DESC LIMIT 20`).all(user.id)
        : [];
    const last = agg?.last_order_at ? Date.parse(String(agg.last_order_at).replace(' ', 'T')) : 0;
    const daysSince = last ? Math.floor((Date.now() - last) / 86400e3) : null;
    return c.json({
        success: true, code: 200,
        data: {
            phone: digits, user, orders,
            stats: {
                orders_count: Number(agg?.orders_count || 0), paid_count: Number(agg?.paid_count || 0),
                cancelled_count: Number(agg?.cancelled_count || 0),
                total_spent: Number(agg?.total_spent || 0),
                avg_order: Math.round(Number(agg?.avg_order || 0)),
                last_order_at: agg?.last_order_at || null, days_since_last: daysSince,
                segment: Number(agg?.total_spent || 0) >= CRM_VALUABLE_TOTAL ? 'valuable'
                    : Number(agg?.orders_count || 0) >= 3 ? 'loyal'
                        : daysSince !== null && daysSince > 90 ? 'inactive' : 'active'
            },
            notes, sms, tickets
        }
    });
});
ops.post('/crm/customer/notes', adminRoleRequired('orders', 'superadmin'), async (c) => {
    const user = c.get('user');
    const body = await c.req.json().catch(() => ({}));
    const schema = z.object({
        phone: z.string().trim().min(4).max(32),
        user_id: z.number().int().positive().optional(),
        note: z.string().trim().min(1, 'متن یادداشت خالی است').max(1000)
    });
    const parsed = schema.safeParse(body);
    if (!parsed.success) return bad(c, parsed.error.issues[0].message);
    db.prepare(`INSERT INTO customer_notes (user_id, phone, note, user_name) VALUES (?, ?, ?, ?)`)
        .run(parsed.data.user_id || null, faNormLocal(parsed.data.phone).replace(/\D/g, ''), parsed.data.note, user.full_name || user.email);
    return c.json({ success: true, message: 'یادداشت مشتری ثبت شد', code: 200 });
});

// ---------------------------------------------------------------------
// ۴) مالی — درآمد، پرداخت‌ها، مرجوعی، تخفیف، هزینه‌ها، سود (بخش ۱-۵)
//    سود فقط وقتی هزینه خرید ثبت شده باشد گزارش می‌شود — هیچ عدد ساختگی.
// ---------------------------------------------------------------------
function financeRange(c) {
    const from = String(c.req.query('from') || '').trim();
    const to = String(c.req.query('to') || '').trim();
    const dateClause = (col) => {
        const cl = []; const ps = [];
        if (/^\d{4}-\d{2}-\d{2}$/.test(from)) { cl.push(`date(${col}) >= date(?)`); ps.push(from); }
        if (/^\d{4}-\d{2}-\d{2}$/.test(to)) { cl.push(`date(${col}) <= date(?)`); ps.push(to); }
        return { sql: cl.join(' AND '), params: ps };
    };
    const o = dateClause('o.created_at');
    const where = ['1=1', ...(o.sql ? [o.sql] : [])].join(' AND ');
    return { from, to, where, params: o.params, dateClause };
}
ops.get('/finance/summary', adminRoleRequired('finance', 'orders', 'superadmin'), (c) => {
    const { where, params, dateClause } = financeRange(c);
    const notCancelled = `(o.status <> 'cancelled')`;
    const row = db.prepare(`
        SELECT
          SUM(CASE WHEN o.payment_status = 'paid' AND ${notCancelled} THEN o.total ELSE 0 END) AS paid_revenue,
          SUM(CASE WHEN o.payment_status IN ('pending','awaiting_review') AND ${notCancelled} THEN o.total ELSE 0 END) AS pending_amount,
          SUM(CASE WHEN ${notCancelled} THEN o.discount_amount ELSE 0 END) AS discounts,
          SUM(CASE WHEN o.payment_status = 'paid' AND ${notCancelled} THEN o.shipping_cost ELSE 0 END) AS shipping_collected,
          SUM(CASE WHEN o.payment_status = 'paid' AND ${notCancelled} THEN o.tax ELSE 0 END) AS tax_collected,
          COUNT(CASE WHEN o.payment_status = 'paid' AND ${notCancelled} THEN 1 END) AS paid_orders,
          COUNT(CASE WHEN o.payment_status = 'failed' THEN 1 END) AS failed_payments
        FROM orders o WHERE ${where}`).get(...params);
    const rd = dateClause('o.created_at');
    const refunds = db.prepare(`SELECT COALESCE(SUM(r.amount), 0) AS t FROM refunds r JOIN orders o ON o.id = r.order_id WHERE r.status = 'paid'${rd.sql ? ' AND ' + rd.sql : ''}`).get(...rd.params);
    const ed = dateClause('e.spent_at');
    const expenses = {};
    for (const r of db.prepare(`SELECT kind, SUM(amount) AS t FROM expenses e WHERE 1=1${ed.sql ? ' AND ' + ed.sql : ''} GROUP BY kind`).all(...ed.params)) {
        expenses[r.kind] = Number(r.t || 0);
    }
    const expensesTotal = Object.values(expenses).reduce((a, b) => a + b, 0);
    // Product cost of sold items — only where cost_price is recorded
    const costRow = db.prepare(`
        SELECT SUM(oi.quantity * p.cost_price) AS cost, SUM(CASE WHEN p.cost_price IS NULL THEN 1 ELSE 0 END) AS unknown_cost_items
        FROM order_items oi
        JOIN orders o ON o.id = oi.order_id
        LEFT JOIN products p ON p.id = oi.product_id
        WHERE o.payment_status = 'paid' AND o.status <> 'cancelled' AND ${where}`).get(...params);
    const hasCostData = costRow && Number(costRow.unknown_cost_items) > 0
        ? 'partial'
        : (costRow && costRow.cost !== null && Number(costRow.cost) > 0) ? 'full' : 'none';
    const grossProfit = hasCostData !== 'none'
        ? Number(row?.paid_revenue || 0) - Number(costRow?.cost || 0) - Number(refunds?.t || 0)
        : null; // no cost data -> NO fake profit number
    return c.json({
        success: true, code: 200,
        data: {
            paid_revenue: Number(row?.paid_revenue || 0),
            pending_amount: Number(row?.pending_amount || 0),
            discounts: Number(row?.discounts || 0),
            shipping_collected: Number(row?.shipping_collected || 0),
            tax_collected: Number(row?.tax_collected || 0),
            paid_orders: Number(row?.paid_orders || 0),
            failed_payments: Number(row?.failed_payments || 0),
            refunds_paid: Number(refunds?.t || 0),
            expenses, expenses_total: expensesTotal,
            product_cost: Number(costRow?.cost || 0),
            has_cost_data: hasCostData,
            gross_profit: grossProfit
        }
    });
});
ops.get('/finance/products', adminRoleRequired('finance', 'orders', 'superadmin'), (c) => {
    const { where, params } = financeRange(c);
    const { limit } = pageParams(c);
    const items = db.prepare(`
        SELECT oi.product_id, oi.product_name,
               SUM(oi.quantity) AS qty,
               SUM(oi.total) AS revenue,
               SUM(CASE WHEN p.cost_price IS NOT NULL THEN oi.quantity * p.cost_price END) AS cost,
               MIN(p.cost_price) AS cost_price_sample
        FROM order_items oi
        JOIN orders o ON o.id = oi.order_id
        LEFT JOIN products p ON p.id = oi.product_id
        WHERE o.payment_status = 'paid' AND o.status <> 'cancelled' AND ${where}
        GROUP BY oi.product_id, oi.product_name
        ORDER BY revenue DESC LIMIT ?`).all(...params, Math.min(limit, 200));
    const anyUnknown = items.some(i => i.cost === null);
    return c.json({ success: true, code: 200, data: { items, profit_available: !anyUnknown || items.some(i => i.cost !== null), any_unknown_cost: anyUnknown } });
});
ops.get('/finance/settlement', adminRoleRequired('finance', 'orders', 'superadmin'), (c) => {
    const { where, params } = financeRange(c);
    const rows = db.prepare(`
        SELECT o.payment_method, date(o.paid_at) AS day, COUNT(*) AS n, SUM(o.total) AS amount
        FROM orders o
        WHERE o.payment_status = 'paid' AND o.paid_at IS NOT NULL AND ${where}
        GROUP BY o.payment_method, date(o.paid_at)
        ORDER BY day DESC LIMIT 200`).all(...params);
    return c.json({ success: true, code: 200, data: { items: rows } });
});
const expenseSchema = z.object({
    kind: z.enum(['operational', 'procurement', 'shipping', 'marketing', 'other']),
    title: z.string().trim().min(1).max(255),
    amount: z.number().min(0).max(1e12),
    note: z.string().trim().max(500).optional().or(z.literal('')),
    spent_at: z.string().trim().max(20).optional().or(z.literal(''))
});
ops.get('/finance/expenses', adminRoleRequired('finance', 'orders', 'superadmin'), (c) => {
    const { page, limit, offset } = pageParams(c);
    const kind = String(c.req.query('kind') || '');
    const where = kind && ['operational', 'procurement', 'shipping', 'marketing', 'other'].includes(kind) ? `WHERE kind = ?` : '';
    const items = db.prepare(`SELECT * FROM expenses ${where} ORDER BY spent_at DESC, id DESC LIMIT ? OFFSET ?`).all(...(kind ? [kind] : []), limit, offset);
    const total = db.prepare(`SELECT COUNT(*) AS t FROM expenses ${where}`).get(...(kind ? [kind] : [])).t;
    return c.json({ success: true, code: 200, data: { items, total, page, limit, pages: Math.max(1, Math.ceil(total / limit)) } });
});
ops.post('/finance/expenses', adminRoleRequired('finance', 'superadmin'), async (c) => {
    const user = c.get('user');
    const body = await c.req.json().catch(() => ({}));
    const parsed = expenseSchema.safeParse(body);
    if (!parsed.success) return bad(c, parsed.error.issues[0].message);
    const d = parsed.data;
    db.prepare(`INSERT INTO expenses (kind, title, amount, note, spent_at) VALUES (?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP))`)
        .run(d.kind, d.title, d.amount, d.note || null, d.spent_at || null);
    logActivity({ user_id: user.id, user_name: user.full_name, action: 'expense_create', entity_type: 'expense', entity_id: 0, details: { kind: d.kind, amount: d.amount, title: d.title } });
    return c.json({ success: true, message: 'هزینه ثبت شد', code: 200 });
});
ops.put('/finance/expenses/:id', adminRoleRequired('finance', 'superadmin'), async (c) => {
    const id = parseInt(c.req.param('id') || '0');
    const body = await c.req.json().catch(() => ({}));
    const parsed = expenseSchema.partial().safeParse(body);
    if (!parsed.success) return bad(c, parsed.error.issues[0].message);
    const d = parsed.data;
    db.prepare(`UPDATE expenses SET kind = COALESCE(?, kind), title = COALESCE(?, title), amount = COALESCE(?, amount), note = COALESCE(?, note), spent_at = COALESCE(?, spent_at) WHERE id = ?`)
        .run(d.kind || null, d.title || null, d.amount ?? null, d.note ?? null, d.spent_at || null, id);
    return c.json({ success: true, message: 'هزینه به‌روزرسانی شد', code: 200 });
});
ops.delete('/finance/expenses/:id', adminRoleRequired('finance', 'superadmin'), (c) => {
    const id = parseInt(c.req.param('id') || '0');
    db.prepare(`DELETE FROM expenses WHERE id = ?`).run(id);
    return c.json({ success: true, message: 'حذف شد', code: 200 });
});
// خروجی مالی CSV (با BOM فارسی) — keys mapped explicitly, no Persian-key lookups
ops.get('/finance/export.csv', adminRoleRequired('finance', 'orders', 'superadmin'), (c) => {
    const type = String(c.req.query('type') || 'orders');
    let headers, cols, rows;
    if (type === 'expenses') {
        headers = ['نوع', 'عنوان', 'مبلغ', 'توضیح', 'تاریخ'];
        cols = ['kind', 'title', 'amount', 'note', 'spent_at'];
        rows = db.prepare(`SELECT kind, title, amount, note, spent_at FROM expenses ORDER BY spent_at DESC LIMIT 5000`).all();
    }
    else if (type === 'profitability') {
        headers = ['محصول', 'تعداد فروش', 'درآمد', 'هزینه خرید', 'سود'];
        rows = db.prepare(`
            SELECT oi.product_name, SUM(oi.quantity) AS qty, SUM(oi.total) AS revenue,
                   SUM(CASE WHEN p.cost_price IS NOT NULL THEN oi.quantity * p.cost_price END) AS cost
            FROM order_items oi JOIN orders o ON o.id = oi.order_id
            LEFT JOIN products p ON p.id = oi.product_id
            WHERE o.payment_status = 'paid' AND o.status <> 'cancelled'
            GROUP BY oi.product_id, oi.product_name ORDER BY revenue DESC LIMIT 5000`).all();
        cols = ['product_name', 'qty', 'revenue', 'cost', '__profit'];
        rows = rows.map(r => ({ ...r, __profit: r.cost === null ? '' : Number(r.revenue) - Number(r.cost) }));
    }
    else {
        headers = ['شماره سفارش', 'مشتری', 'موبایل', 'جمع', 'تخفیف', 'ارسال', 'مالیات', 'مبلغ نهایی', 'وضعیت پرداخت', 'روش پرداخت', 'تاریخ'];
        cols = ['order_number', 'customer_name', 'customer_phone', 'subtotal', 'discount_amount', 'shipping_cost', 'tax', 'total', 'payment_status', 'payment_method', 'created_at'];
        rows = db.prepare(`SELECT order_number, customer_name, customer_phone, subtotal, discount_amount, shipping_cost, tax, total, payment_status, payment_method, created_at FROM orders ORDER BY created_at DESC LIMIT 5000`).all();
    }
    const esc = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
    const csv = [headers.map(esc).join(','), ...rows.map(r => cols.map(col => esc(r[col])).join(','))].join('\r\n');
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', `attachment; filename="finance-${type}-${Date.now()}.csv"`);
    return c.body('\ufeff' + csv);
});

// ---------------------------------------------------------------------
// داشبورد مدیریتی پیشرفته (بخش ۱-۱): فروش امروز/هفته/ماه + مقایسه دوره قبل
// + وضعیت سفارش‌ها + مشتری جدید/تکراری + میانگین سبد + هشدارها
// ---------------------------------------------------------------------
ops.get('/dashboard4', adminRoleRequired(), (c) => {
    const iso = (d) => d.toISOString().slice(0, 19).replace('T', ' ');
    const now = new Date();
    const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startWeek = new Date(startToday.getTime() - 6 * 86400e3);
    const startMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const prevWeek = new Date(startWeek.getTime() - 7 * 86400e3);
    const prevMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const prevMonthEnd = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59);
    const rangeWhere = (a, b) => {
        const w = ['1=1'];
        const p = [];
        if (a) { w.push('created_at >= ?'); p.push(iso(a)); }
        if (b) { w.push('created_at <= ?'); p.push(iso(b)); }
        return { w: w.join(' AND '), p };
    };
    const kpi = (from, to) => {
        const { w, p } = rangeWhere(from, to);
        const r = db.prepare(`
            SELECT COUNT(*) AS orders,
                   COALESCE(SUM(CASE WHEN status <> 'cancelled' THEN total ELSE 0 END), 0) AS revenue,
                   COALESCE(SUM(CASE WHEN payment_status = 'paid' AND status <> 'cancelled' THEN total ELSE 0 END), 0) AS paid_revenue,
                   COUNT(DISTINCT CASE WHEN status <> 'cancelled' THEN customer_phone END) AS customers
            FROM orders WHERE ${w}`).get(...p);
        // repeat = phone ordered inside the period AND had an order BEFORE it
        const f = from || new Date(0); // all-time range: no "before" exists
        const repeat = db.prepare(`
            SELECT COUNT(DISTINCT o1.customer_phone) AS t
            FROM orders o1
            WHERE o1.status <> 'cancelled' AND o1.created_at >= ? ${to ? 'AND o1.created_at <= ?' : ''}
              AND EXISTS (SELECT 1 FROM orders o2 WHERE o2.customer_phone = o1.customer_phone AND o2.status <> 'cancelled' AND o2.created_at < ?)`)
            .get(...(to ? [iso(f), iso(to), iso(f)] : [iso(f), iso(f)]));
        const orders = Number(r?.orders || 0);
        return {
            orders,
            revenue: Number(r?.revenue || 0),
            paid_revenue: Number(r?.paid_revenue || 0),
            customers: Number(r?.customers || 0),
            new_customers: Math.max(0, Number(r?.customers || 0) - Number(repeat?.t || 0)),
            repeat_customers: Number(repeat?.t || 0),
            aov: orders > 0 ? Math.round(Number(r?.revenue || 0) / orders) : 0
        };
    };
    // status breakdown (all-time) + payment statuses
    const statusCounts = {};
    for (const r of db.prepare(`SELECT status, COUNT(*) AS n FROM orders GROUP BY status`).all()) statusCounts[r.status] = Number(r.n);
    const payCounts = {};
    for (const r of db.prepare(`SELECT payment_status, COUNT(*) AS n FROM orders GROUP BY payment_status`).all()) payCounts[r.payment_status] = Number(r.n);
    // configurable charts: last N days of daily revenue/orders + previous N days for comparison
    let days = parseInt(c.req.query('days') || '30', 10);
    if (!Number.isFinite(days) || days < 7) days = 7;
    if (days > 180) days = 180;
    const chartStart = new Date(startToday.getTime() - (days - 1) * 86400e3);
    const chartPrevStart = new Date(chartStart.getTime() - days * 86400e3);
    const chartPrevEnd = new Date(chartStart.getTime() - 1);
    const cur = db.prepare(`SELECT date(created_at) AS day, COUNT(*) AS orders, COALESCE(SUM(CASE WHEN status <> 'cancelled' THEN total ELSE 0 END),0) AS revenue FROM orders WHERE created_at >= ? GROUP BY day ORDER BY day`).all(iso(chartStart));
    const prev = db.prepare(`SELECT date(created_at) AS day, COUNT(*) AS orders, COALESCE(SUM(CASE WHEN status <> 'cancelled' THEN total ELSE 0 END),0) AS revenue FROM orders WHERE created_at >= ? AND created_at <= ? GROUP BY day ORDER BY day`).all(iso(chartPrevStart), iso(chartPrevEnd));
    // alerts
    const lowStock = Number(db.prepare(`SELECT COUNT(*) AS t FROM products WHERE status = 'active' AND stock > 0 AND stock <= ?`).get(lowStockAt()).t);
    const outStock = Number(db.prepare(`SELECT COUNT(*) AS t FROM products WHERE status = 'active' AND stock <= 0`).get().t);
    const awaiting = Number(db.prepare(`SELECT COUNT(*) AS t FROM orders WHERE payment_status = 'awaiting_review'`).get().t);
    const failedPay = Number(db.prepare(`SELECT COUNT(*) AS t FROM orders WHERE payment_status = 'failed'`).get().t);
    const openTasks = Number(db.prepare(`SELECT COUNT(*) AS t FROM tasks WHERE status = 'open'`).get().t);
    const overdueTasks = Number(db.prepare(`SELECT COUNT(*) AS t FROM tasks WHERE status = 'open' AND due_at IS NOT NULL AND due_at < CURRENT_TIMESTAMP`).get().t);
    const unreadNotifs = Number(db.prepare(`SELECT COUNT(*) AS t FROM notifications WHERE is_read = 0`).get().t);
    const recentOrders = db.prepare(`SELECT id, order_number, customer_name, customer_phone, total, status, payment_status, created_at FROM orders ORDER BY id DESC LIMIT 8`).all();
    return c.json({
        success: true, code: 200,
        data: {
            today: kpi(startToday, null),
            week: kpi(startWeek, null),
            prev_week: kpi(prevWeek, new Date(startWeek.getTime() - 1)),
            month: kpi(startMonth, null),
            prev_month: kpi(prevMonthStart, prevMonthEnd),
            total: kpi(null, null),
            status_counts: statusCounts,
            payment_counts: payCounts,
            chart_days: days,
            chart: cur,
            chart_prev: prev,
            alerts: { low_stock: lowStock, out_stock: outStock, awaiting_review: awaiting, failed_payments: failedPay, open_tasks: openTasks, overdue_tasks: overdueTasks, unread_notifications: unreadNotifs },
            recent_orders: recentOrders
        }
    });
});

// ---------------------------------------------------------------------
// ۵) وظایف کارکنان (ارجاع کار، یادآوری، کارهای انجام‌نشده — بخش ۱-۷)
// ---------------------------------------------------------------------
const taskSchema = z.object({
    title: z.string().trim().min(2, 'عنوان وظیفه کوتاه است').max(255),
    description: z.string().trim().max(1000).optional().or(z.literal('')),
    assigned_to: z.string().trim().max(190).optional().or(z.literal('')),
    priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
    due_at: z.string().trim().max(20).optional().or(z.literal(''))
});
ops.get('/tasks', adminRoleRequired(), (c) => {
    const { page, limit, offset } = pageParams(c);
    const status = String(c.req.query('status') || '');
    const assigned = String(c.req.query('assigned_to') || '').trim();
    const where = [`1=1`];
    const params = [];
    if (status && ['open', 'done', 'cancelled'].includes(status)) { where.push(`status = ?`); params.push(status); }
    if (assigned) { where.push(`assigned_to LIKE ?`); params.push(`%${assigned}%`); }
    const whereSql = where.join(' AND ');
    const items = db.prepare(`SELECT * FROM tasks WHERE ${whereSql} ORDER BY (status = 'open') DESC, due_at IS NULL, due_at DESC, id DESC LIMIT ? OFFSET ?`).all(...params, limit, offset);
    const total = db.prepare(`SELECT COUNT(*) AS t FROM tasks WHERE ${whereSql}`).get(...params).t;
    const counts = { open: Number(db.prepare(`SELECT COUNT(*) AS t FROM tasks WHERE status = 'open'`).get().t), done: Number(db.prepare(`SELECT COUNT(*) AS t FROM tasks WHERE status = 'done'`).get().t), overdue: Number(db.prepare(`SELECT COUNT(*) AS t FROM tasks WHERE status = 'open' AND due_at IS NOT NULL AND due_at < CURRENT_TIMESTAMP`).get().t) };
    return c.json({ success: true, code: 200, data: { items, total, page, limit, pages: Math.max(1, Math.ceil(total / limit)), counts } });
});
ops.post('/tasks', adminRoleRequired(), async (c) => {
    const user = c.get('user');
    const body = await c.req.json().catch(() => ({}));
    const parsed = taskSchema.safeParse(body);
    if (!parsed.success) return bad(c, parsed.error.issues[0].message);
    const d = parsed.data;
    const r = db.prepare(`INSERT INTO tasks (title, description, assigned_to, assigned_by, priority, due_at) VALUES (?, ?, ?, ?, ?, ?)`)
        .run(d.title, d.description || null, d.assigned_to || null, user.full_name || user.email, d.priority || 'normal', d.due_at || null);
    if (d.assigned_to && d.assigned_to !== user.full_name) {
        pushNotification('task', `وظیفه جدید به شما ارجاع شد: ${d.title}`, `اولویت: ${d.priority || 'normal'}${d.due_at ? ' — مهلت: ' + d.due_at : ''}`, 'task', Number(r.lastInsertRowid || 0));
    }
    logActivity({ user_id: user.id, user_name: user.full_name, action: 'task_create', entity_type: 'task', entity_id: Number(r.lastInsertRowid || 0), details: { assigned_to: d.assigned_to || '' } });
    return c.json({ success: true, message: 'وظیفه ثبت شد', code: 200 });
});
ops.put('/tasks/:id', adminRoleRequired(), async (c) => {
    const user = c.get('user');
    const id = parseInt(c.req.param('id') || '0');
    const body = await c.req.json().catch(() => ({}));
    const parsed = taskSchema.partial().extend({ status: z.enum(['open', 'done', 'cancelled']).optional() }).safeParse(body);
    if (!parsed.success) return bad(c, parsed.error.issues[0].message);
    const d = parsed.data;
    const t = db.prepare(`SELECT id FROM tasks WHERE id = ?`).get(id);
    if (!t) return bad(c, 'وظیفه یافت نشد', 404);
    db.prepare(`UPDATE tasks SET title = COALESCE(?, title), description = COALESCE(?, description), assigned_to = COALESCE(?, assigned_to), priority = COALESCE(?, priority), status = COALESCE(?, status), due_at = COALESCE(?, due_at), done_at = CASE WHEN ? = 'done' THEN CURRENT_TIMESTAMP WHEN ? = 'open' THEN NULL ELSE done_at END WHERE id = ?`)
        .run(d.title || null, d.description ?? null, d.assigned_to ?? null, d.priority || null, d.status || null, d.due_at || null, d.status || '', d.status || '', id);
    logActivity({ user_id: user.id, user_name: user.full_name, action: 'task_update', entity_type: 'task', entity_id: id, details: { status: d.status || '' } });
    return c.json({ success: true, message: 'وظیفه به‌روزرسانی شد', code: 200 });
});
ops.delete('/tasks/:id', adminRoleRequired(), (c) => {
    const id = parseInt(c.req.param('id') || '0');
    db.prepare(`DELETE FROM tasks WHERE id = ?`).run(id);
    return c.json({ success: true, message: 'حذف شد', code: 200 });
});
// نام کارکنان برای ارجاع وظیفه (users.role = admin)
ops.get('/staff-list', adminRoleRequired(), (c) => {
    const rows = db.prepare(`SELECT id, full_name, email, admin_role FROM users WHERE role = 'admin' AND status <> 'blocked' ORDER BY full_name`).all();
    return c.json({ success: true, code: 200, data: { items: rows } });
});

// ---------------------------------------------------------------------
// ۶) اعلان‌های ماندگار (هشدار سفارش پرداخت‌نشده / کمبود موجودی / ... )
// ---------------------------------------------------------------------
ops.get('/notifications', adminRoleRequired(), (c) => {
    const { page, limit, offset } = pageParams(c);
    const unreadOnly = c.req.query('unread') === '1';
    const where = unreadOnly ? `WHERE is_read = 0` : '';
    const items = db.prepare(`SELECT * FROM notifications ${where} ORDER BY id DESC LIMIT ? OFFSET ?`).all(limit, offset);
    const total = db.prepare(`SELECT COUNT(*) AS t FROM notifications ${where}`).get().t;
    const unread = Number(db.prepare(`SELECT COUNT(*) AS t FROM notifications WHERE is_read = 0`).get().t);
    return c.json({ success: true, code: 200, data: { items, total, page, limit, pages: Math.max(1, Math.ceil(total / limit)), unread } });
});
ops.post('/notifications/:id/read', adminRoleRequired(), (c) => {
    db.prepare(`UPDATE notifications SET is_read = 1 WHERE id = ?`).run(parseInt(c.req.param('id') || '0'));
    return c.json({ success: true, code: 200 });
});
ops.post('/notifications/read-all', adminRoleRequired(), (c) => {
    db.prepare(`UPDATE notifications SET is_read = 1`).run();
    return c.json({ success: true, code: 200 });
});
// هشدارهای محاسبه‌شدهٔ زنده (پیامک ناموفق، سفارش پرداخت‌نشده قدیمی، خطای درگاه)
ops.get('/alerts', adminRoleRequired(), (c) => {
    const since24h = new Date(Date.now() - 86400e3).toISOString().slice(0, 19).replace('T', ' ');
    const failedSms = Number(db.prepare(`SELECT COUNT(*) AS t FROM sms_logs WHERE status NOT IN ('success','sent','ok') AND created_at >= ?`).get(since24h).t);
    // Older unpaid orders — SQLite datetime() first, MySQL DATE_SUB() fallback
    let oldUnpaid = 0;
    try { oldUnpaid = Number(db.prepare(`SELECT COUNT(*) AS t FROM orders WHERE status = 'pending' AND created_at < datetime('now', '-24 hours')`).get().t); }
    catch { try { oldUnpaid = Number(db.prepare(`SELECT COUNT(*) AS t FROM orders WHERE status = 'pending' AND created_at < DATE_SUB(NOW(), INTERVAL 24 HOUR)`).get().t); } catch { oldUnpaid = 0; } }
    const failedPayments = Number(db.prepare(`SELECT COUNT(*) AS t FROM orders WHERE payment_status = 'failed'`).get().t);
    const awaiting = Number(db.prepare(`SELECT COUNT(*) AS t FROM orders WHERE payment_status = 'awaiting_review'`).get().t);
    return c.json({ success: true, code: 200, data: { failed_sms_24h: failedSms, unpaid_older_24h: oldUnpaid, failed_payments: failedPayments, awaiting_review: awaiting } });
});

// ---------------------------------------------------------------------
// ۷) کارکنان و نقش‌ها — ماتریس دسترسی (بخش ۱-۶)
// ---------------------------------------------------------------------
ops.get('/staff/roles', adminRoleRequired('superadmin'), (c) => {
    const roles = db.prepare(`SELECT * FROM admin_roles ORDER BY is_system DESC, role_key`).all();
    const usage = db.prepare(`SELECT admin_role, COUNT(*) AS n FROM users WHERE role = 'admin' GROUP BY admin_role`).all();
    const useMap = {};
    usage.forEach(u => useMap[u.admin_role] = Number(u.n));
    const staff = db.prepare(`SELECT id, full_name, email, phone, admin_role, status, created_at FROM users WHERE role = 'admin' ORDER BY created_at DESC`).all();
    return c.json({ success: true, code: 200, data: { roles, usage: useMap, staff } });
});
ops.post('/staff/roles', adminRoleRequired('superadmin'), async (c) => {
    const user = c.get('user');
    const body = await c.req.json().catch(() => ({}));
    const schema = z.object({
        role_key: z.string().trim().regex(/^[a-z_]{2,32}$/, 'کلید نقش باید حروف لاتین کوچک یا _ باشد').max(32),
        title: z.string().trim().min(2).max(190),
        sections: z.string().trim().max(2000)
    });
    const parsed = schema.safeParse(body);
    if (!parsed.success) return bad(c, parsed.error.issues[0].message);
    const exists = db.prepare(`SELECT role_key FROM admin_roles WHERE role_key = ?`).get(parsed.data.role_key);
    if (exists) return bad(c, 'این کلید نقش از قبل وجود دارد');
    db.prepare(`INSERT INTO admin_roles (role_key, title, sections, is_system) VALUES (?, ?, ?, 0)`)
        .run(parsed.data.role_key, parsed.data.title, parsed.data.sections || '/admin');
    logActivity({ user_id: user.id, user_name: user.full_name, action: 'role_create', entity_type: 'role', entity_id: 0, details: { role: parsed.data.role_key } });
    return c.json({ success: true, message: 'نقش اختصاصی ساخته شد', code: 200 });
});
ops.put('/staff/roles/:key', adminRoleRequired('superadmin'), async (c) => {
    const user = c.get('user');
    const key = String(c.req.param('key') || '');
    const role = db.prepare(`SELECT * FROM admin_roles WHERE role_key = ?`).get(key);
    if (!role) return bad(c, 'نقش یافت نشد', 404);
    const body = await c.req.json().catch(() => ({}));
    const schema = z.object({ title: z.string().trim().min(2).max(190).optional(), sections: z.string().trim().max(2000).optional() });
    const parsed = schema.safeParse(body);
    if (!parsed.success) return bad(c, parsed.error.issues[0].message);
    if (role.is_system) {
        // system roles: sections are fixed by design (protect least-privilege defaults)
        if (parsed.data.sections !== undefined) return bad(c, 'بخش‌های نقش‌های سیستمی قابل تغییر نیست — نقش اختصاصی بسازید');
        db.prepare(`UPDATE admin_roles SET title = ? WHERE role_key = ?`).run(parsed.data.title || role.title, key);
    }
    else {
        db.prepare(`UPDATE admin_roles SET title = COALESCE(?, title), sections = COALESCE(?, sections) WHERE role_key = ?`)
            .run(parsed.data.title || null, parsed.data.sections ?? null, key);
    }
    logActivity({ user_id: user.id, user_name: user.full_name, action: 'role_update', entity_type: 'role', entity_id: 0, details: { role: key, title: parsed.data.title || '' } });
    return c.json({ success: true, message: 'نقش به‌روزرسانی شد (فوراً اعمال می‌شود)', code: 200 });
});
ops.delete('/staff/roles/:key', adminRoleRequired('superadmin'), (c) => {
    const key = String(c.req.param('key') || '');
    const role = db.prepare(`SELECT * FROM admin_roles WHERE role_key = ?`).get(key);
    if (!role) return bad(c, 'نقش یافت نشد', 404);
    if (role.is_system) return bad(c, 'نقش سیستمی حذف نمی‌شود');
    const used = Number(db.prepare(`SELECT COUNT(*) AS t FROM users WHERE role = 'admin' AND admin_role = ?`).get(key).t);
    if (used > 0) return bad(c, `${used} کارمند با این نقش وجود دارد — ابتدا نقش آن‌ها را تغییر دهید`);
    db.prepare(`DELETE FROM admin_roles WHERE role_key = ?`).run(key);
    logActivity({ user_id: c.get('user').id, user_name: c.get('user').full_name, action: 'role_delete', entity_type: 'role', entity_id: 0, details: { role: key } });
    return c.json({ success: true, message: 'نقش حذف شد', code: 200 });
});
ops.put('/users/:id/role', adminRoleRequired('superadmin'), async (c) => {
    const user = c.get('user');
    const id = parseInt(c.req.param('id') || '0');
    const body = await c.req.json().catch(() => ({}));
    const schema = z.object({ admin_role: z.string().trim().max(32) });
    const parsed = schema.safeParse(body);
    if (!parsed.success) return bad(c, 'ورودی نامعتبر');
    const target = db.prepare(`SELECT id, role FROM users WHERE id = ?`).get(id);
    if (!target || target.role !== 'admin') return bad(c, 'کارمند یافت نشد', 404);
    const valid = db.prepare(`SELECT role_key FROM admin_roles WHERE role_key = ?`).get(parsed.data.admin_role);
    if (!valid) return bad(c, 'نقش نامعتبر است');
    db.prepare(`UPDATE users SET admin_role = ? WHERE id = ?`).run(parsed.data.admin_role, id);
    logActivity({ user_id: user.id, user_name: user.full_name, action: 'user_role_change', entity_type: 'user', entity_id: id, details: { new_role: parsed.data.admin_role } });
    return c.json({ success: true, message: 'نقش کارمند تغییر کرد و فوراً اعمال می‌شود', code: 200 });
});

// ---------------------------------------------------------------------
// ۸) ترب — لاگ پایدار خزش (بخش دوم)
// ---------------------------------------------------------------------
ops.get('/torob/logs', adminRoleRequired('superadmin', 'seo_content'), (c) => {
    const { page, limit, offset } = pageParams(c);
    const mode = String(c.req.query('mode') || '').trim();
    const where = mode ? `WHERE mode = ?` : '';
    const params = mode ? [mode] : [];
    const items = db.prepare(`SELECT * FROM torob_logs ${where} ORDER BY id DESC LIMIT ? OFFSET ?`).all(...params, limit, offset);
    const total = db.prepare(`SELECT COUNT(*) AS t FROM torob_logs ${where}`).get(...params).t;
    const since7d = new Date(Date.now() - 7 * 86400e3).toISOString().slice(0, 19).replace('T', ' ');
    let modesSafe = [];
    try { modesSafe = db.prepare(`SELECT mode, COUNT(*) AS n FROM torob_logs WHERE created_at >= ? GROUP BY mode ORDER BY n DESC`).all(since7d); }
    catch { modesSafe = []; }
    return c.json({ success: true, code: 200, data: { items, total, page, limit, pages: Math.max(1, Math.ceil(total / limit)), modes_7d: modesSafe } });
});

export default ops;
