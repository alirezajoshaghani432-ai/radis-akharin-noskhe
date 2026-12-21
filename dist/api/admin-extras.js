/**
 * =====================================================================
 *  admin-extras (MP-ADMIN 2026-12-12) — APIهای جدید پیشخوان چندمنظوره
 * =====================================================================
 *  موunted روی /api در server.js. همه نقاط:
 *    GET  /admin/insights              آمار پیشرفته داشبورد (نمودار ماهانه، پرفروش‌ها، موجودی)
 *    CRUD /admin/discounts             کدهای تخفیف و کمپین‌ها
 *    CRUD /admin/banners               مدیریت بنرهای حرفه‌ای (دسکتاپ/موبایل، زمان‌بندی، جایگاه)
 *    GET  /banners?position=...        بنرهای فعال (عمومی — برای رندر سایت)
 *    POST /admin/sms/bulk              ارسال گروهی پیامک
 *    CRUD /admin/stock-alerts          اطلاع‌رسانی موجودشدن کالا
 *    /admin/gsc/*                      اتصال و گزارش‌های واقعی Google Search Console
 *    /admin/tools/*                    سلامت سیستم، کش، پاک‌سازی، خروجی CSV
 *
 *  کنترل دسترسی: adminRoleRequired — نقش‌ها از middleware/auth.js
 *  اعتبارسنجی همه ورودی‌ها با zod (سمت سرور) و فعالیت‌ها در activity_logs.
 * =====================================================================
 */
import { Hono } from 'hono';
import { z } from 'zod';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __PROJ_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
import db from '../db/index.js';
import { adminRoleRequired, ADMIN_ROLES, sectionsOfRole, ADMIN_SHARED_SECTIONS, adminRoleOf } from '../middleware/auth.js';
import { logActivity, getSetting } from '../utils/helpers.js';
import { validateDiscountCode } from '../utils/discounts.js';
import { sendBulk, smsEnabled } from '../utils/sms.js';
import { cacheStats, cacheClearAll } from '../utils/ssr-cache.js';
import {
    gscStatus, gscAuthorizeUrl, gscExchangeCode, gscProperties, gscSelectProperty,
    gscQuery, gscSitemaps, gscInspectUrl, gscDisconnect, saveGscConfig
} from '../utils/gsc.js';
import { isValidRasterImageUrl } from '../utils/torob.js';

const extras = new Hono();

/* نقش کاربر جاری — برای مخفی‌سازی لینک‌های سایدبار در فرانت‌اند */
extras.get('/admin/me-role', adminRoleRequired(), (c) => {
    const user = c.get('user');
    const role = c.get('admin_role') || adminRoleOf(user);
    return c.json({
        success: true,
        data: {
            role,
            label: ADMIN_ROLES[role] || role,
            sections: sectionsOfRole(role),
            shared: ADMIN_SHARED_SECTIONS
        },
        code: 200
    });
});

/* =====================================================================
 *  1) INSIGHTS — آمار پیشرفته داشبورد
 * ===================================================================== */
// V4 fix: cutoffs computed in JS (dialect-safe) — the old
// `datetime('now', '-12 months')` is SQLite-only and would 500 on MySQL prod.
const iso = (d) => d.toISOString().slice(0, 19).replace('T', ' ');
const cutoff12m = iso(new Date(Date.now() - 365 * 86400e3));
const cutoff7d = iso(new Date(Date.now() - 7 * 86400e3));
extras.get('/admin/insights', adminRoleRequired('orders', 'products'), (c) => {
    // نمودار ماهانه ۱۲ ماه گذشته (سفارش + درآمد)
    const monthly = db.prepare(`
        SELECT substr(created_at, 1, 7) AS month,
               COUNT(*) AS orders,
               COALESCE(SUM(total), 0) AS income
        FROM orders
        WHERE created_at >= ?
        GROUP BY month ORDER BY month ASC`).all(cutoff12m);
    // نمودار هفتگی (۷ روز)
    const daily = db.prepare(`
        SELECT date(created_at) AS day,
               COUNT(*) AS orders,
               COALESCE(SUM(total), 0) AS income
        FROM orders
        WHERE created_at >= ?
        GROUP BY day ORDER BY day ASC`).all(cutoff7d);
    // پرفروش‌ترین محصولات (بر اساس تعداد فروش)
    const topProducts = db.prepare(`
        SELECT p.id, p.name, p.image, COALESCE(SUM(oi.quantity), 0) AS qty,
               COALESCE(SUM(oi.total), 0) AS revenue
        FROM order_items oi JOIN products p ON p.id = oi.product_id
        GROUP BY oi.product_id ORDER BY qty DESC LIMIT 10`).all();
    // کم‌فروش‌ها / بدون فروش (محصول فعال بدون هیچ فروش)
    const worstProducts = db.prepare(`
        SELECT p.id, p.name, p.image, p.views
        FROM products p
        WHERE p.status = 'active'
          AND p.id NOT IN (SELECT DISTINCT product_id FROM order_items WHERE product_id IS NOT NULL)
        ORDER BY p.views DESC LIMIT 10`).all();
    // ناموجود و رو به اتمام
    const outOfStock = db.prepare(`SELECT id, name, image, stock FROM products WHERE status = 'active' AND stock = 0 ORDER BY updated_at DESC LIMIT 20`).all();
    const lowStock = db.prepare(`SELECT id, name, image, stock FROM products WHERE status = 'active' AND stock > 0 AND stock <= 5 ORDER BY stock ASC LIMIT 20`).all();
    // اعلان‌های مهم و هشدارهای سیستمی
    const notifications = [];
    const pendingOrders = db.prepare(`SELECT COUNT(*) n FROM orders WHERE status = 'pending'`).get().n;
    if (pendingOrders) notifications.push({ level: 'warn', icon: 'fa-cart-shopping', text: `${pendingOrders} سفارش در انتظار بررسی`, href: '/admin/orders' });
    const openTickets = db.prepare(`SELECT COUNT(*) n FROM tickets WHERE status IN ('open','answered')`).get().n;
    if (openTickets) notifications.push({ level: 'info', icon: 'fa-headset', text: `${openTickets} تیکت باز`, href: '/admin/tickets' });
    const unreadMsg = db.prepare(`SELECT COUNT(*) n FROM messages WHERE status = 'unread'`).get().n;
    if (unreadMsg) notifications.push({ level: 'info', icon: 'fa-envelope', text: `${unreadMsg} پیام خوانده‌نشده`, href: '/admin/messages' });
    if (outOfStock.length) notifications.push({ level: 'danger', icon: 'fa-box-open', text: `${outOfStock.length} محصول ناموجود`, href: '/admin/products' });
    if (lowStock.length) notifications.push({ level: 'warn', icon: 'fa-triangle-exclamation', text: `${lowStock.length} محصول رو به اتمام (≤۵)`, href: '/admin/products' });
    const pendingComments = db.prepare(`SELECT COUNT(*) n FROM comments WHERE status = 'pending'`).get().n;
    if (pendingComments) notifications.push({ level: 'info', icon: 'fa-comments', text: `${pendingComments} دیدگاه در انتظار تایید`, href: '/admin/comments' });
    const smsFails = db.prepare(`SELECT COUNT(*) n FROM sms_logs WHERE status = 'failed' AND created_at >= ?`).get(cutoff7d).n;
    if (smsFails) notifications.push({ level: 'warn', icon: 'fa-tower-cell', text: `${smsFails} پیامک ناموفق در ۷ روز اخیر`, href: '/admin/sms' });
    if (!smsEnabled()) notifications.push({ level: 'info', icon: 'fa-tower-cell', text: 'سرویس پیامک غیرفعال است', href: '/admin/sms' });
    return c.json({
        success: true,
        data: {
            monthly, daily, topProducts,
            worstProducts, outOfStock, lowStock,
            notifications
        },
        code: 200
    });
});

/* =====================================================================
 *  2) DISCOUNTS — کدهای تخفیف و کمپین‌ها
 * ===================================================================== */
const discountSchema = z.object({
    code: z.string().trim().regex(/^[A-Za-z0-9_-]{3,64}$/, 'کد فقط حروف/عدد/خط (۳ تا ۶۴ کاراکتر)'),
    type: z.enum(['percent', 'fixed']),
    value: z.number().min(0).max(1000000000),
    min_subtotal: z.number().min(0).max(10000000000).optional(),
    max_uses: z.number().int().min(0).max(1000000).optional(),
    starts_at: z.string().regex(/^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2})?)?$/, 'تاریخ شروع نامعتبر (YYYY-MM-DD)').optional().or(z.literal('')),
    ends_at: z.string().regex(/^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2})?)?$/, 'تاریخ پایان نامعتبر').optional().or(z.literal('')),
    is_active: z.union([z.literal(0), z.literal(1)]).optional(),
    description: z.string().trim().max(255).optional()
});
function normDate(d) {
    if (!d) return null;
    const s = String(d).replace('T', ' ').slice(0, 19);
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s + ' 00:00:00' : s;
}
extras.get('/admin/discounts', adminRoleRequired('orders'), (c) => {
    const rows = db.prepare(`SELECT * FROM discount_codes ORDER BY id DESC`).all();
    return c.json({ success: true, data: rows, code: 200 });
});
extras.post('/admin/discounts', adminRoleRequired('orders'), async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = discountSchema.safeParse(body);
    if (!parsed.success) return c.json({ success: false, message: parsed.error.issues[0].message, code: 400 }, 400);
    const d = parsed.data;
    if (d.type === 'percent' && d.value > 100) return c.json({ success: false, message: 'درصد تخفیف حداکثر ۱۰۰ است', code: 400 }, 400);
    try {
        db.prepare(`INSERT INTO discount_codes (code, type, value, min_subtotal, max_uses, starts_at, ends_at, is_active, description)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(d.code.toUpperCase(), d.type, d.value, d.min_subtotal || 0, d.max_uses || 0, normDate(d.starts_at), normDate(d.ends_at), d.is_active === 0 ? 0 : 1, d.description || '');
    } catch (e) {
        if (/UNIQUE/i.test(e.message)) return c.json({ success: false, message: 'این کد قبلاً ثبت شده است', code: 409 }, 409);
        return c.json({ success: false, message: 'ثبت ناموفق: ' + friendly(e), code: 500 }, 500);
    }
    const user = c.get('user');
    logActivity({ user_id: user.id, user_name: user.full_name, action: 'create', entity_type: 'discount', entity_id: d.code.toUpperCase(), details: { type: d.type, value: d.value } });
    return c.json({ success: true, message: 'کد تخفیف ساخته شد', code: 200 });
});
extras.put('/admin/discounts/:id', adminRoleRequired('orders'), async (c) => {
    const id = parseInt(c.req.param('id'));
    const row = db.prepare(`SELECT * FROM discount_codes WHERE id = ?`).get(id);
    if (!row) return c.json({ success: false, message: 'کد پیدا نشد', code: 404 }, 404);
    const body = await c.req.json().catch(() => ({}));
    const parsed = discountSchema.safeParse({ ...row, ...body, code: body.code !== undefined ? body.code : row.code });
    if (!parsed.success) return c.json({ success: false, message: parsed.error.issues[0].message, code: 400 }, 400);
    const d = parsed.data;
    db.prepare(`UPDATE discount_codes SET code = ?, type = ?, value = ?, min_subtotal = ?, max_uses = ?, starts_at = ?, ends_at = ?, is_active = ?, description = ? WHERE id = ?`)
        .run(d.code.toUpperCase(), d.type, d.value, d.min_subtotal || 0, d.max_uses || 0, normDate(d.starts_at), normDate(d.ends_at), d.is_active === 0 ? 0 : 1, d.description || '', id);
    const user = c.get('user');
    logActivity({ user_id: user.id, user_name: user.full_name, action: 'update', entity_type: 'discount', entity_id: id });
    return c.json({ success: true, message: 'کد تخفیف به‌روزرسانی شد', code: 200 });
});
extras.delete('/admin/discounts/:id', adminRoleRequired('orders'), (c) => {
    const id = parseInt(c.req.param('id'));
    const row = db.prepare(`SELECT code FROM discount_codes WHERE id = ?`).get(id);
    if (!row) return c.json({ success: false, message: 'کد پیدا نشد', code: 404 }, 404);
    db.prepare(`DELETE FROM discount_codes WHERE id = ?`).run(id);
    const user = c.get('user');
    logActivity({ user_id: user.id, user_name: user.full_name, action: 'delete', entity_type: 'discount', entity_id: id, details: { code: row.code } });
    return c.json({ success: true, message: 'کد تخفیف حذف شد', code: 200 });
});
// Public check for the checkout page — server-side truth, client only displays
extras.post('/discount/check', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const v = validateDiscountCode(body.code, body.subtotal);
    return c.json({ success: v.ok, data: v.ok ? { code: v.code, amount: v.amount, type: v.type, value: v.value, description: v.description } : null, message: v.message, code: v.ok ? 200 : 400 }, v.ok ? 200 : 400);
});

/* =====================================================================
 *  3) BANNERS — مدیریت بنرهای حرفه‌ای
 * ===================================================================== */
const BANNER_POSITIONS = ['home_top', 'home_mid', 'home_bottom', 'sidebar'];
const bannerSchema = z.object({
    title: z.string().trim().min(2, 'عنوان بنر الزامی است').max(190),
    href: z.string().trim().max(500).optional().or(z.literal('')),
    image_desktop: z.string().trim().max(500).optional().or(z.literal('')),
    image_mobile: z.string().trim().max(500).optional().or(z.literal('')),
    alt: z.string().trim().max(190).optional().or(z.literal('')),
    position: z.enum(BANNER_POSITIONS),
    priority: z.number().int().min(-999).max(999).optional(),
    starts_at: z.string().regex(/^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2})?)?$/, 'تاریخ شروع نامعتبر').optional().or(z.literal('')),
    ends_at: z.string().regex(/^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2})?)?$/, 'تاریخ پایان نامعتبر').optional().or(z.literal('')),
    is_active: z.union([z.literal(0), z.literal(1)]).optional(),
    new_tab: z.union([z.literal(0), z.literal(1)]).optional()
});
function validBannerImage(u) {
    if (!u) return true; // خالی = بنر متنی/بدون تصویر
    return isValidRasterImageUrl(u) || /^\/static\//i.test(u);
}
extras.get('/admin/banners', adminRoleRequired('products'), (c) => {
    const rows = db.prepare(`SELECT * FROM banners ORDER BY position, priority DESC, id DESC`).all();
    return c.json({ success: true, data: { rows, positions: BANNER_POSITIONS }, code: 200 });
});
extras.post('/admin/banners', adminRoleRequired('products'), async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = bannerSchema.safeParse(body);
    if (!parsed.success) return c.json({ success: false, message: parsed.error.issues[0].message, code: 400 }, 400);
    const d = parsed.data;
    if (!validBannerImage(d.image_desktop) || !validBannerImage(d.image_mobile))
        return c.json({ success: false, message: 'آدرس تصویر بنر معتبر نیست', code: 400 }, 400);
    if ((d.position === 'home_top') && !d.image_desktop)
        return c.json({ success: false, message: 'برای جایگاه بالای صفحه اصلی، تصویر دسکتاپ الزامی است', code: 400 }, 400);
    db.prepare(`INSERT INTO banners (title, href, image_desktop, image_mobile, alt, position, priority, starts_at, ends_at, is_active, new_tab)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(d.title, d.href || '', d.image_desktop || '', d.image_mobile || '', d.alt || d.title, d.position, d.priority || 0, normDate(d.starts_at), normDate(d.ends_at), d.is_active === 0 ? 0 : 1, d.new_tab ? 1 : 0);
    const user = c.get('user');
    logActivity({ user_id: user.id, user_name: user.full_name, action: 'create', entity_type: 'banner', entity_id: d.title });
    return c.json({ success: true, message: 'بنر ساخته شد', code: 200 });
});
extras.put('/admin/banners/:id', adminRoleRequired('products'), async (c) => {
    const id = parseInt(c.req.param('id'));
    const row = db.prepare(`SELECT * FROM banners WHERE id = ?`).get(id);
    if (!row) return c.json({ success: false, message: 'بنر پیدا نشد', code: 404 }, 404);
    const body = await c.req.json().catch(() => ({}));
    const merged = { ...row, ...body, starts_at: body.starts_at !== undefined ? body.starts_at : (row.starts_at || ''), ends_at: body.ends_at !== undefined ? body.ends_at : (row.ends_at || '') };
    const parsed = bannerSchema.safeParse(merged);
    if (!parsed.success) return c.json({ success: false, message: parsed.error.issues[0].message, code: 400 }, 400);
    const d = parsed.data;
    if (!validBannerImage(d.image_desktop) || !validBannerImage(d.image_mobile))
        return c.json({ success: false, message: 'آدرس تصویر بنر معتبر نیست', code: 400 }, 400);
    db.prepare(`UPDATE banners SET title = ?, href = ?, image_desktop = ?, image_mobile = ?, alt = ?, position = ?, priority = ?, starts_at = ?, ends_at = ?, is_active = ?, new_tab = ?, updated_at = datetime('now') WHERE id = ?`)
        .run(d.title, d.href || '', d.image_desktop || '', d.image_mobile || '', d.alt || d.title, d.position, d.priority || 0, normDate(d.starts_at), normDate(d.ends_at), d.is_active === 0 ? 0 : 1, d.new_tab ? 1 : 0, id);
    const user = c.get('user');
    logActivity({ user_id: user.id, user_name: user.full_name, action: 'update', entity_type: 'banner', entity_id: id });
    return c.json({ success: true, message: 'بنر به‌روزرسانی شد', code: 200 });
});
extras.delete('/admin/banners/:id', adminRoleRequired('products'), (c) => {
    const id = parseInt(c.req.param('id'));
    const row = db.prepare(`SELECT title FROM banners WHERE id = ?`).get(id);
    if (!row) return c.json({ success: false, message: 'بنر پیدا نشد', code: 404 }, 404);
    db.prepare(`DELETE FROM banners WHERE id = ?`).run(id);
    const user = c.get('user');
    logActivity({ user_id: user.id, user_name: user.full_name, action: 'delete', entity_type: 'banner', entity_id: id, details: { title: row.title } });
    return c.json({ success: true, message: 'بنر حذف شد', code: 200 });
});
// Public: active banners of a position (schedule-aware, priority-ordered)
extras.get('/banners', (c) => {
    const position = String(c.req.query('position') || 'home_top');
    if (!BANNER_POSITIONS.includes(position)) return c.json({ success: false, message: 'جایگاه نامعتبر', code: 400 }, 400);
    const rows = db.prepare(`SELECT * FROM banners WHERE position = ? AND is_active = 1
        AND (starts_at IS NULL OR starts_at = '' OR starts_at <= datetime('now'))
        AND (ends_at IS NULL OR ends_at = '' OR ends_at >= datetime('now'))
        ORDER BY priority DESC, id DESC LIMIT 6`).all(position);
    return c.json({ success: true, data: rows.map(b => ({
        ...b,
        // MP rule: اگر تصویر موبایل تعریف نشده باشد، تصویر اصلی (دسکتاپ) استفاده می‌شود
        effective_mobile_image: b.image_mobile || b.image_desktop || ''
    })), code: 200 });
});

/* =====================================================================
 *  4) SMS — ارسال گروهی + اطلاع‌رسانی موجودشدن کالا
 * ===================================================================== */
extras.post('/admin/sms/bulk', adminRoleRequired('support'), async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const schema = z.object({
        phones: z.array(z.string().trim().regex(/^09\d{9}$/, 'شماره موبایل معتبر نیست')).min(1).max(100, 'حداکثر ۱۰۰ شماره در هر درخواست'),
        message: z.string().trim().min(2, 'متن پیامک الزامی است').max(500, 'متن پیامک حداکثر ۵۰۰ کاراکتر')
    });
    const parsed = schema.safeParse(body);
    if (!parsed.success) return c.json({ success: false, message: parsed.error.issues[0].message, code: 400 }, 400);
    const user = c.get('user');
    logActivity({ user_id: user.id, user_name: user.full_name, action: 'create', entity_type: 'sms_bulk', details: { count: parsed.data.phones.length } });
    const r = await sendBulk(parsed.data.phones, parsed.data.message);
    return c.json({ success: r.ok, data: r, message: r.ok ? `ارسال انجام شد: ${r.sent} موفق / ${r.failed} ناموفق` : (r.message || 'ارسال ناموفق'), code: r.ok ? 200 : 400 }, r.ok ? 200 : 400);
});
// مشترکین اطلاع موجودی یک محصول + ارسال واقعی اطلاع‌رسانی
extras.get('/admin/stock-alerts/:productId', adminRoleRequired('products'), (c) => {
    const pid = parseInt(c.req.param('productId'));
    const rows = db.prepare(`SELECT sa.id, sa.phone, sa.notified, sa.created_at FROM stock_alerts sa WHERE sa.product_id = ? ORDER BY sa.id DESC`).all(pid);
    const p = db.prepare(`SELECT id, name, stock FROM products WHERE id = ?`).get(pid) || null;
    return c.json({ success: true, data: { product: p, subscribers: rows }, code: 200 });
});
extras.post('/admin/stock-alerts/:productId', adminRoleRequired('products'), async (c) => {
    const pid = parseInt(c.req.param('productId'));
    const body = await c.req.json().catch(() => ({}));
    const phone = String(body.phone || '').trim();
    if (!/^09\d{9}$/.test(phone)) return c.json({ success: false, message: 'شماره موبایل معتبر نیست (09xxxxxxxxx)', code: 400 }, 400);
    const p = db.prepare(`SELECT id FROM products WHERE id = ?`).get(pid);
    if (!p) return c.json({ success: false, message: 'محصول پیدا نشد', code: 404 }, 404);
    try {
        db.prepare(`INSERT INTO stock_alerts (product_id, phone) VALUES (?, ?)`).run(pid, phone);
    } catch (e) {
        if (/UNIQUE/i.test(e.message)) return c.json({ success: false, message: 'این شماره قبلاً برای این محصول ثبت شده است', code: 409 }, 409);
        throw e;
    }
    return c.json({ success: true, message: 'مشترک ثبت شد', code: 200 });
});
extras.post('/admin/stock-alerts/:productId/notify', adminRoleRequired('products'), async (c) => {
    const pid = parseInt(c.req.param('productId'));
    const p = db.prepare(`SELECT id, name, stock FROM products WHERE id = ?`).get(pid);
    if (!p) return c.json({ success: false, message: 'محصول پیدا نشد', code: 404 }, 404);
    if (!(p.stock > 0)) return c.json({ success: false, message: 'این محصول هنوز موجود نشده است (موجودی = ۰) — اول موجودی را ثبت کنید', code: 400 }, 400);
    const subs = db.prepare(`SELECT id, phone FROM stock_alerts WHERE product_id = ? AND notified = 0`).all(pid);
    if (!subs.length) return c.json({ success: false, message: 'مشترکِ اطلاع‌نشده‌ای برای این محصول وجود ندارد', code: 400 }, 400);
    const shop = getSetting('site_name', 'فروشگاه');
    const r = await sendBulk(subs.map(s => s.phone), `${shop}\nکالای «${p.name}» موجود شد.\nمشاهده: ${getSetting('site_url', '')}/product/${p.id}`);
    if (r.ok) db.prepare(`UPDATE stock_alerts SET notified = 1 WHERE product_id = ?`).run(pid);
    const user = c.get('user');
    logActivity({ user_id: user.id, user_name: user.full_name, action: 'notify', entity_type: 'stock_alert', entity_id: pid, details: { sent: r.sent || 0 } });
    return c.json({ success: r.ok, data: r, message: r.ok ? `اطلاع‌رسانی انجام شد (${r.sent} پیامک)` : (r.message || 'ارسال ناموفق'), code: r.ok ? 200 : 400 }, r.ok ? 200 : 400);
});

/* =====================================================================
 *  5) GOOGLE SEARCH CONSOLE — اتصال و گزارش‌های واقعی
 * ===================================================================== */
extras.get('/admin/gsc/status', adminRoleRequired(), (c) => {
    const origin = new URL(c.req.url).origin;
    return c.json({ success: true, data: gscStatus(origin), code: 200 });
});
extras.post('/admin/gsc/config', adminRoleRequired('superadmin'), async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const schema = z.object({
        clientId: z.string().trim().max(200).optional(),
        clientSecret: z.string().trim().max(200).optional()
    });
    const parsed = schema.safeParse(body);
    if (!parsed.success) return c.json({ success: false, message: parsed.error.issues[0].message, code: 400 }, 400);
    const saved = saveGscConfig(parsed.data);
    const user = c.get('user');
    logActivity({ user_id: user.id, user_name: user.full_name, action: 'update', entity_type: 'gsc_config', details: { saved } });
    const origin = new URL(c.req.url).origin;
    return c.json({ success: true, data: gscStatus(origin), message: saved ? 'تنظیمات ذخیره شد (Secret رمزنگاری شد)' : 'چیزی برای ذخیره ارسال نشد', code: 200 });
});
extras.get('/admin/gsc/authorize', adminRoleRequired('superadmin'), (c) => {
    const origin = new URL(c.req.url).origin;
    const url = gscAuthorizeUrl(origin);
    if (!url) return c.json({ success: false, message: 'ابتدا Client ID را ذخیره کنید', code: 400 }, 400);
    return c.json({ success: true, data: { url }, code: 200 });
});
extras.get('/admin/gsc/oauth/callback', async (c) => {
    const code = c.req.query('code') || '';
    const err = c.req.query('error') || '';
    const origin = new URL(c.req.url).origin;
    if (err) return c.redirect('/admin/search-console?gsc_err=' + encodeURIComponent(err));
    if (!code) return c.redirect('/admin/search-console?gsc_err=no_code');
    const r = await gscExchangeCode(code, origin);
    if (!r.ok) return c.redirect('/admin/search-console?gsc_err=' + encodeURIComponent(r.detail || 'oauth_failed'));
    return c.redirect('/admin/search-console?gsc_ok=1');
});
extras.get('/admin/gsc/properties', adminRoleRequired('superadmin'), async (c) => {
    const r = await gscProperties();
    return c.json({ success: r.ok, data: r.ok ? r.data : null, message: r.ok ? '' : r.detail, code: r.ok ? 200 : 400 }, r.ok ? 200 : 400);
});
extras.post('/admin/gsc/property', adminRoleRequired('superadmin'), async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const r = await gscSelectProperty(body.siteUrl);
    const user = c.get('user');
    if (r.ok) logActivity({ user_id: user.id, user_name: user.full_name, action: 'update', entity_type: 'gsc_property', entity_id: String(body.siteUrl || '') });
    return c.json({ success: r.ok, message: r.ok ? 'Property انتخاب شد' : r.detail, code: r.ok ? 200 : 400 }, r.ok ? 200 : 400);
});
extras.post('/admin/gsc/query', adminRoleRequired(), async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const schema = z.object({
        startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        dimension: z.enum(['total', 'page', 'query']).optional(),
        rowLimit: z.number().int().min(1).max(5000).optional()
    });
    const parsed = schema.safeParse(body);
    if (!parsed.success) return c.json({ success: false, message: parsed.error.issues[0].message, code: 400 }, 400);
    const d = parsed.data;
    const dims = d.dimension === 'page' ? ['page'] : d.dimension === 'query' ? ['query'] : [];
    const r = await gscQuery({ startDate: d.startDate, endDate: d.endDate, dims, rowLimit: d.rowLimit });
    return c.json({ success: r.ok, data: r.ok ? { totals: r.totals, rows: r.rows, startDate: r.startDate, endDate: r.endDate, property: getSetting('gsc_property', '') } : null, message: r.ok ? '' : r.detail, code: r.ok ? 200 : 400 }, r.ok ? 200 : 400);
});
extras.get('/admin/gsc/sitemaps', adminRoleRequired(), async (c) => {
    const r = await gscSitemaps();
    return c.json({ success: r.ok, data: r.ok ? r.data : null, message: r.ok ? '' : r.detail, code: r.ok ? 200 : 400 }, r.ok ? 200 : 400);
});
extras.post('/admin/gsc/inspect', adminRoleRequired(), async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const r = await gscInspectUrl(String(body.url || ''));
    return c.json({ success: r.ok, data: r.ok ? r.data : null, message: r.ok ? '' : r.detail, code: r.ok ? 200 : 400 }, r.ok ? 200 : 400);
});
extras.post('/admin/gsc/disconnect', adminRoleRequired('superadmin'), (c) => {
    const r = gscDisconnect();
    const user = c.get('user');
    logActivity({ user_id: user.id, user_name: user.full_name, action: 'delete', entity_type: 'gsc_connection' });
    return c.json({ success: r.ok, message: 'اتصال قطع شد', code: 200 });
});

/* =====================================================================
 *  6) TOOLS — سلامت سیستم، کش، پاک‌سازی، خروجی CSV
 * ===================================================================== */
extras.get('/admin/tools/health', adminRoleRequired('superadmin'), (c) => {
    const mem = process.memoryUsage();
    const dbPath = path.join(__PROJ_ROOT, 'data', 'netcorepro.db');
    let dbSize = 0, walSize = 0;
    try { dbSize = fs.existsSync(dbPath) ? fs.statSync(dbPath).size : 0; } catch { /* */ }
    try { walSize = fs.existsSync(dbPath + '-wal') ? fs.statSync(dbPath + '-wal').size : 0; } catch { /* */ }
    const uploadsDir = path.join(__PROJ_ROOT, 'public', 'static', 'uploads');
    let uploadsCount = 0, uploadsSize = 0;
    try {
        for (const f of fs.readdirSync(uploadsDir)) {
            const st = fs.statSync(path.join(uploadsDir, f));
            if (st.isFile()) { uploadsCount++; uploadsSize += st.size; }
        }
    } catch { /* */ }
    let dbIntegrity = 'unknown';
    try {
        const r = db.prepare(`PRAGMA quick_check`).get();
        dbIntegrity = r && Object.values(r)[0];
    } catch { /* */ }
    return c.json({
        success: true,
        data: {
            uptime_seconds: Math.round(process.uptime()),
            node_version: process.version,
            memory_rss_mb: +(mem.rss / 1048576).toFixed(1),
            memory_heap_mb: +(mem.heapUsed / 1048576).toFixed(1),
            db_size_mb: +(dbSize / 1048576).toFixed(2),
            db_wal_mb: +(walSize / 1048576).toFixed(2),
            db_integrity: dbIntegrity,
            uploads_files: uploadsCount,
            uploads_size_mb: +(uploadsSize / 1048576).toFixed(2),
            uploaded_files_rows: db.prepare(`SELECT COUNT(*) n FROM uploaded_files`).get().n,
            counts: {
                products: db.prepare(`SELECT COUNT(*) n FROM products`).get().n,
                orders: db.prepare(`SELECT COUNT(*) n FROM orders`).get().n,
                users: db.prepare(`SELECT COUNT(*) n FROM users`).get().n,
                activity_logs: db.prepare(`SELECT COUNT(*) n FROM activity_logs`).get().n,
                sms_logs: db.prepare(`SELECT COUNT(*) n FROM sms_logs`).get().n
            },
            ssr_cache: cacheStats()
        },
        code: 200
    });
});
extras.post('/admin/tools/cache-clear', adminRoleRequired('superadmin'), (c) => {
    const report = cacheClearAll();
    const user = c.get('user');
    logActivity({ user_id: user.id, user_name: user.full_name, action: 'clear', entity_type: 'ssr_cache', details: report });
    return c.json({ success: true, data: report, message: 'کش صفحات سایت پاک شد — تغییرات فوراً نمایش داده می‌شود', code: 200 });
});
extras.post('/admin/tools/temp-clean', adminRoleRequired('superadmin'), (c) => {
    // فقط فایل‌های موقتِ امن: فایل‌های قدیمی‌تر از ۳۰ روز در public/static/reports
    // + checkpoint کردن WAL دیتابیس. هیچ فایل محصول/محتوایی حذف نمی‌شود.
    const removed = [];
    const reportsDir = path.join(__PROJ_ROOT, 'public', 'static', 'reports');
    try {
        if (fs.existsSync(reportsDir)) {
            const cutoff = Date.now() - 30 * 864e5;
            for (const f of fs.readdirSync(reportsDir)) {
                const fp = path.join(reportsDir, f);
                const st = fs.statSync(fp);
                if (st.isFile() && st.mtimeMs < cutoff) { fs.unlinkSync(fp); removed.push(f); }
            }
        }
    } catch { /* */ }
    let walOk = false;
    try { db.pragma('wal_checkpoint(TRUNCATE)'); walOk = true; } catch { /* */ }
    const user = c.get('user');
    logActivity({ user_id: user.id, user_name: user.full_name, action: 'cleanup', entity_type: 'temp_files', details: { removed: removed.length, wal: walOk } });
    return c.json({ success: true, data: { removed, wal_checkpoint: walOk }, message: `پاک‌سازی انجام شد (${removed.length} فایل موقت قدیمی)`, code: 200 });
});
// CSV export با BOM (در Excel فارسی درست باز می‌شود)
extras.get('/admin/tools/export/:entity.csv', adminRoleRequired('orders', 'products', 'superadmin'), (c) => {
    const entity = c.req.param('entity');
    const csvEsc = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    let header = [], rows = [], name = entity;
    if (entity === 'products') {
        header = ['id', 'name', 'slug', 'sku', 'category_id', 'brand_id', 'price', 'discount_price', 'stock', 'status', 'featured', 'views'];
        rows = db.prepare(`SELECT id, name, slug, sku, category_id, brand_id, price, discount_price, stock, status, featured, views FROM products ORDER BY id`).all();
    } else if (entity === 'orders') {
        header = ['id', 'order_number', 'customer_name', 'customer_phone', 'total', 'discount_amount', 'discount_code', 'status', 'payment_status', 'payment_method', 'created_at'];
        rows = db.prepare(`SELECT id, order_number, customer_name, customer_phone, total, discount_amount, discount_code, status, payment_status, payment_method, created_at FROM orders ORDER BY id DESC`).all();
    } else if (entity === 'customers') {
        header = ['id', 'full_name', 'email', 'phone', 'city', 'status', 'created_at'];
        rows = db.prepare(`SELECT id, full_name, email, phone, city, status, created_at FROM users WHERE role = 'customer' ORDER BY id`).all();
    } else if (entity === 'discounts') {
        header = ['id', 'code', 'type', 'value', 'min_subtotal', 'max_uses', 'used_count', 'starts_at', 'ends_at', 'is_active'];
        rows = db.prepare(`SELECT id, code, type, value, min_subtotal, max_uses, used_count, starts_at, ends_at, is_active FROM discount_codes ORDER BY id`).all();
    } else {
        return c.json({ success: false, message: 'نوع خروجی معتبر نیست (products | orders | customers | discounts)', code: 400 }, 400);
    }
    const lines = [header.map(csvEsc).join(',')];
    for (const r of rows) lines.push(header.map(h => csvEsc(r[h])).join(','));
    const csv = '\uFEFF' + lines.join('\r\n');
    const user = c.get('user');
    logActivity({ user_id: user.id, user_name: user.full_name, action: 'export', entity_type: entity, details: { rows: rows.length } });
    return new Response(csv, {
        headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="${name}-${new Date().toISOString().slice(0, 10)}.csv"`,
            'Cache-Control': 'no-store'
        }
    });
});

function friendly(e) {
    return (e && e.message) ? String(e.message).slice(0, 160) : 'خطای داخلی';
}

export default extras;
