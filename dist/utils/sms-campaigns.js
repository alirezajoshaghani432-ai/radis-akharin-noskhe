/**
 * =====================================================================
 *  SMS Campaigns (2026-12-20) — ماژول پیامک گروهی و کمپین‌های پیامکی
 * =====================================================================
 *  روی زیرساخت موجود بنا شده است — دیتابیس موازی وجود ندارد:
 *    • مخاطبان از جدول واقعی `users` + سفارش‌های واقعی `orders` می‌آیند.
 *    • ارسال از همان سرویس‌دهندهٔ پنل پیامک (utils/sms.js → کاوه‌نگار یا generic) انجام
 *      می‌شود و هر تلاش در `sms_logs` هم ثبت می‌گردد.
 *    • کمپین‌ها، مخاطبان هر کمپین، قالب‌ها و دفترچهٔ مخاطبان در جداول
 *      sms_campaigns / sms_campaign_recipients / sms_templates / sms_contacts ذخیره
 *      می‌شوند — بعد از Refresh یا حتی ری‌استارت سرور از بین نمی‌روند.
 *    • ارسال با Worker داخلی مرحله‌ای (batch + rate-limit) انجام می‌شود؛ کمپین
 *      نیمه‌کاره بعد از ری‌استارت از همان‌جا ادامه می‌یابد.
 *
 *  قوانین ارسال:
 *    • کمپین «تبلیغاتی» فقط برای شماره‌هایی با رضایت پیامک تبلیغاتی (sms_contacts
 *      .marketing_optin=1 یا پیش‌فرض رضایت در تنظیمات) ارسال می‌شود.
 *    • کمپین «خدماتی/تراکنشی» (مثل اطلاع‌رسانی وضعیت سفارش) مستقل از رضایت تبلیغاتی
 *      ارسال می‌شود ولی شمارهٔ نامعتبر و درخواست‌لغوِ کل را رد می‌کند.
 *    • شماره‌های تکراری و نامعتبر (غیر از 09xxxxxxxxx) همیشه حذف می‌شوند و آمارشان
 *      در گزارش کمپین ثبت می‌شود.
 * =====================================================================
 */
import db from '../db/index.js';
import { getSetting, setSetting, logActivity } from './helpers.js';
import { sendText, smsEnabled, accountInfo } from './sms.js';

const PHONE_RE = /^09\d{9}$/;

// ---------------------------------------------------------------------
// Phone helpers
// ---------------------------------------------------------------------

/** نرمال‌سازی شماره: +98/98/0098/9 → 09xxxxxxxxx (فقط رقم). */
export function normalizePhone(raw) {
    let p = String(raw || '').replace(/[^0-9]/g, '');
    if (p.startsWith('0098')) p = '0' + p.slice(4);
    else if (p.startsWith('98') && p.length >= 11) p = '0' + p.slice(2);
    else if (p.startsWith('9') && p.length === 10) p = '0' + p;
    return p;
}
export const isValidPhone = (p) => PHONE_RE.test(String(p || ''));

/** لیست شماره از متن آزاد (کاما/خط جدید/سمی‌کالن/فاصله). */
export function parsePhones(text) {
    return [...new Set(String(text || '').split(/[\s,;\n\r]+/)
        .map(normalizePhone).filter(isValidPhone))];
}

// ---------------------------------------------------------------------
// تعداد صفحه و هزینهٔ پیامک (استاندارد GSM/UCS-2 — متن فارسی = UCS-2)
// ---------------------------------------------------------------------
const GSM7 = "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑܧ¿abcdefghijklmnopqrstuvwxyzäöñüà";
const GSM7_EXT = "^{}\\[~]|€";

/** {parts, chars, encoding} — طول کاراکترهای extension (مثل € و ^) دو شمرده می‌شود. */
export function smsParts(text) {
    const t = String(text || '');
    if (!t) return { parts: 0, chars: 0, encoding: 'GSM7' };
    let len = 0, gsm = true;
    for (const ch of t) {
        if (GSM7.includes(ch)) len += 1;
        else if (GSM7_EXT.includes(ch)) { len += 2; }
        else { gsm = false; break; }
    }
    if (!gsm) len = [...t].length; // UCS-2: هر کاراکتر = ۱ واحد
    const parts = gsm
        ? (len <= 160 ? 1 : Math.ceil(len / 153))
        : (len <= 70 ? 1 : Math.ceil(len / 67));
    return { parts, chars: len, encoding: gsm ? 'GSM7' : 'UCS-2 (فارسی)' };
}

// ---------------------------------------------------------------------
// تنظیمات کمپین (از جدول settings — همان دیتابیس)
// ---------------------------------------------------------------------
const intOr = (v, d) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : d; };
const clampN = (n, min, max) => Math.min(Math.max(n, min), max);

export function campaignSettings() {
    return {
        price_per_part: Math.max(0, intOr(getSetting('sms_campaign_price_per_part', '2500'), 2500)), // ریال، تخمینی — قابل ویرایش
        rate_ms: clampN(intOr(getSetting('sms_campaign_rate_ms', '150'), 150), 20, 60000),
        batch_size: clampN(intOr(getSetting('sms_campaign_batch', '25'), 25), 1, 200),
        default_optin: getSetting('sms_campaign_default_optin', 'غیرفعال') === 'فعال',
        new_days: Math.max(1, intOr(getSetting('sms_campaign_new_days', '30'), 30)),
        inactive_days: Math.max(1, intOr(getSetting('sms_campaign_inactive_days', '90'), 90))
    };
}

export function saveCampaignSettings(patch = {}) {
    const map = {
        sms_campaign_price_per_part: 'price_per_part', sms_campaign_rate_ms: 'rate_ms',
        sms_campaign_batch: 'batch_size', sms_campaign_default_optin: 'default_optin',
        sms_campaign_new_days: 'new_days', sms_campaign_inactive_days: 'inactive_days'
    };
    const cur = campaignSettings();
    for (const [key, ck] of Object.entries(map)) {
        if (patch[ck] === undefined) continue;
        if (ck === 'default_optin') {
            const v = patch[ck] === 'فعال' || patch[ck] === 1 || patch[ck] === '1' || patch[ck] === true;
            setSetting(key, v ? 'فعال' : 'غیرفعال');
        } else {
            const n = parseInt(patch[ck], 10);
            if (Number.isFinite(n)) setSetting(key, String(n));
        }
    }
    return campaignSettings();
}

// ---------------------------------------------------------------------
// گروه‌های مخاطبان — همه بر اساس سفارش‌های واقعی جدول orders
// ---------------------------------------------------------------------
export const AUDIENCE_GROUPS = {
    all_registered: { label: 'تمام کاربران ثبت‌نام‌شده', icon: 'fa-users' },
    buyers: { label: 'کاربرانی که تاکنون خرید کرده‌اند', icon: 'fa-cart-shopping' },
    multi_buyers: { label: 'مشتریان با بیش از یک خرید', icon: 'fa-cart-plus' },
    non_buyers: { label: 'مشتریانی که تاکنون خرید نکرده‌اند', icon: 'fa-user-plus' },
    new_customers: { label: 'مشتریان جدید', icon: 'fa-seedling' },
    old_customers: { label: 'مشتریان قدیمی', icon: 'fa-hourglass-half' },
    inactive: { label: 'مشتریان غیرفعال', icon: 'fa-user-slash' },
    completed_order: { label: 'دارای سفارش تکمیل‌شده', icon: 'fa-box-circle-check' },
    pending_payment: { label: 'دارای سفارش در انتظار پرداخت', icon: 'fa-hourglass-start' }
};

const fmtStamp = (d) => d.toISOString().slice(0, 19).replace('T', ' ');
export const nowStamp = () => fmtStamp(new Date());
const daysAgoStamp = (days) => fmtStamp(new Date(Date.now() - days * 86400000));
/** مهر زمانی آینده به ثانیه — قابل‌حمل بین SQLite و MySQL (به‌جای datetime('now','+N seconds')). */
const futureStamp = (sec) => fmtStamp(new Date(Date.now() + sec * 1000));
const dayStart = (s) => `${s} 00:00:00`;
const dayEnd = (s) => `${s} 23:59:59`;

/** «خرید واقعی» = سفارش تأیید/ارسال/تحویل یا پرداخت‌شده (لغو و در انتظار بررسی، خرید نیست). */
const REAL_BUY = `status IN ('confirmed','shipping','delivered') OR payment_status = 'paid'`;

/** متنِ پایهٔ کوئری مخاطبان — سازگار با SQLite و MySQL (بدون توابع خاص هر موتور). */
function audienceQuery(f) {
    const where = [];
    const params = [];
    if (f.reg_from) { where.push('u.created_at >= ?'); params.push(dayStart(String(f.reg_from).slice(0, 10))); }
    if (f.reg_to) { where.push('u.created_at <= ?'); params.push(dayEnd(String(f.reg_to).slice(0, 10))); }
    if (f.last_purchase_from) { where.push('o.last_order_at >= ?'); params.push(dayStart(String(f.last_purchase_from).slice(0, 10))); }
    if (f.last_purchase_to) { where.push('o.last_order_at <= ?'); params.push(dayEnd(String(f.last_purchase_to).slice(0, 10))); }
    if (f.order_status) { where.push(`EXISTS (SELECT 1 FROM orders oo WHERE oo.user_id = u.id AND oo.status = ?)`); params.push(String(f.order_status)); }
    if (f.city) { where.push('u.city LIKE ?'); params.push(`%${String(f.city).trim()}%`); }
    if (f.tag) { where.push('sc.tag LIKE ?'); params.push(`%${String(f.tag).trim()}%`); }
    return {
        sql: `SELECT u.id AS user_id, u.full_name AS name, u.phone, u.city, u.created_at AS reg_date,
            COALESCE(o.total_orders,0) AS total_orders, COALESCE(o.real_orders,0) AS real_orders,
            COALESCE(o.completed_orders,0) AS completed_orders, COALESCE(o.pending_orders,0) AS pending_orders,
            COALESCE(o.total_spent,0) AS total_spent, o.last_order_at,
            sc.marketing_optin, sc.tag AS contact_tag, sc.optout_at
        FROM users u
        LEFT JOIN ( SELECT user_id,
                COUNT(*) AS total_orders,
                SUM(CASE WHEN ${REAL_BUY} THEN 1 ELSE 0 END) AS real_orders,
                SUM(CASE WHEN status = 'delivered' THEN 1 ELSE 0 END) AS completed_orders,
                SUM(CASE WHEN status = 'pending' AND payment_status IN ('unpaid','failed') THEN 1 ELSE 0 END) AS pending_orders,
                SUM(CASE WHEN ${REAL_BUY} THEN total ELSE 0 END) AS total_spent,
                MAX(created_at) AS last_order_at
            FROM orders GROUP BY user_id ) o ON o.user_id = u.id
        LEFT JOIN ( SELECT phone, MAX(marketing_optin) AS marketing_optin, MIN(optout_at) AS optout_at, MAX(tag) AS tag
            FROM sms_contacts GROUP BY phone ) sc ON sc.phone = u.phone
        WHERE u.role = 'customer' AND u.status = 'active'
          AND u.phone IS NOT NULL AND TRIM(u.phone) <> ''
          ${where.length ? 'AND ' + where.join(' AND ') : ''}
        ORDER BY u.id`,
        params
    };
}

/** فیلترهای عددی اعمال‌شده در JS (تعداد خرید / مبلغ کل) — بعد از کوئری. */
function passesNumericFilters(r, f) {
    if (f.orders_min !== undefined && f.orders_min !== null && f.orders_min !== '' && r.real_orders < Number(f.orders_min)) return false;
    if (f.orders_max !== undefined && f.orders_max !== null && f.orders_max !== '' && r.real_orders > Number(f.orders_max)) return false;
    if (f.spent_min !== undefined && f.spent_min !== null && f.spent_min !== '' && r.total_spent < Number(f.spent_min)) return false;
    if (f.spent_max !== undefined && f.spent_max !== null && f.spent_max !== '' && r.total_spent > Number(f.spent_max)) return false;
    return true;
}

/** آیا رکورد با «حداقل یکی از» گروه‌های انتخابی می‌خواند؟ */
function inAnyGroup(r, groups, cfg) {
    const reg = String(r.reg_date || '');
    const newCut = daysAgoStamp(cfg.new_days);
    const inactCut = daysAgoStamp(cfg.inactive_days);
    return groups.some((g) => {
        switch (g) {
            case 'all_registered': return true;
            case 'buyers': return r.real_orders >= 1;
            case 'multi_buyers': return r.real_orders >= 2;
            case 'non_buyers': return r.real_orders === 0;
            case 'new_customers': return reg >= newCut;
            case 'old_customers': return reg < newCut;
            case 'inactive': return String(r.last_order_at || r.reg_date || '') < inactCut;
            case 'completed_order': return r.completed_orders >= 1;
            case 'pending_payment': return r.pending_orders >= 1;
            default: return false;
        }
    });
}

/** رضایت پیامک تبلیغاتی: رکورد دفترچه ملاک است؛ بدون رکورد → پیش‌فرض تنظیمات. */
function hasMarketingConsent(row, cfg) {
    if (row.optout_at) return false; // درخواست لغو دریافت = همیشه ممنوع
    if (row.marketing_optin === 1) return true;
    if (row.marketing_optin === 0) return false;
    return cfg.default_optin; // بدون رکورد در دفترچه → پیش‌فرض مدیر
}

/**
 * حل مخاطبان کمپین از دیتابیس واقعی.
 * خروجی: {recipients[], breakdown{}, excluded{}, total}
 *   recipients: {user_id, phone, name, city, contact_tag}
 *   breakdown:  شمارش هر گروه (قبل از فیلتر رضایت/تکراری — برای نمایش)
 *   excluded:   {invalid, duplicate, no_consent}
 */
export function resolveAudience(spec = {}, kind = 'marketing') {
    const cfg = campaignSettings();
    const groups = (Array.isArray(spec.groups) ? spec.groups : []).filter((g) => AUDIENCE_GROUPS[g]);
    const manualOnly = !groups.length && String(spec.manual_phones || '').trim() !== '';
    const effGroups = groups.length ? groups : (manualOnly ? [] : ['all_registered']); // انتخابِ فقطِ دستی → بدون گروه پایه
    const f = (spec && typeof spec.filters === 'object' && spec.filters) || {};
    const { sql, params } = audienceQuery(f);
    const rows = db.prepare(sql).all(...params);

    const breakdown = {};
    Object.keys(AUDIENCE_GROUPS).forEach((g) => { breakdown[g] = 0; });
    for (const r of rows) {
        if (!inAnyGroup(r, effGroups, cfg)) continue;
        if (!passesNumericFilters(r, f)) continue;
        for (const g of effGroups) { if (inAnyGroup(r, [g], cfg)) breakdown[g]++; }
    }

    const seen = new Set();
    const recipients = [];
    const excluded = { invalid: 0, duplicate: 0, no_consent: 0 };
    for (const r of rows) {
        if (!inAnyGroup(r, effGroups, cfg)) continue;
        if (!passesNumericFilters(r, f)) continue;
        const phone = normalizePhone(r.phone);
        if (!PHONE_RE.test(phone)) { excluded.invalid++; continue; }
        if (seen.has(phone)) { excluded.duplicate++; continue; }
        if (kind === 'marketing' && !hasMarketingConsent(r, cfg)) { excluded.no_consent++; continue; }
        seen.add(phone);
        recipients.push({ user_id: r.user_id, phone, name: String(r.name || '').trim(), city: String(r.city || '').trim(), contact_tag: String(r.contact_tag || '').trim() });
    }

    // مخاطبان منتخب دستی (شماره‌های تایپ‌شده در فرم) — همان قوانین اعتبار/تکراری/رضایت
    const rawManual = [...new Set(String(spec.manual_phones || '').split(/[\s,;\n\r]+/).map(normalizePhone).filter(Boolean))];
    for (const phone of rawManual) {
        if (!PHONE_RE.test(phone)) { excluded.invalid++; continue; }
        if (seen.has(phone)) { excluded.duplicate++; continue; }
        if (kind === 'marketing') {
            const c = db.prepare(`SELECT marketing_optin, optout_at FROM sms_contacts WHERE phone = ?`).get(phone);
            const row = c ? { marketing_optin: c.marketing_optin, optout_at: c.optout_at } : { marketing_optin: null, optout_at: null };
            if (!hasMarketingConsent(row, cfg)) { excluded.no_consent++; continue; }
        }
        seen.add(phone);
        const c = db.prepare(`SELECT name, tag FROM sms_contacts WHERE phone = ?`).get(phone);
        recipients.push({ user_id: null, phone, name: c ? String(c.name || '').trim() : '', city: '', contact_tag: c ? String(c.tag || '').trim() : '' });
    }

    return { recipients, breakdown, excluded, total: recipients.length };
}

// ---------------------------------------------------------------------
// متغیرهای هوشمند پیامک — برای «هر» مخاطب با اطلاعات واقعی همان شخص پر می‌شوند
// ---------------------------------------------------------------------
export const CAMPAIGN_VARS = [
    { key: 'customer_name', label: 'نام مشتری', sample: 'علی رضایی' },
    { key: 'discount_code', label: 'کد تخفیف', sample: 'SPRING26' },
    { key: 'discount_percent', label: 'درصد تخفیف', sample: '20' },
    { key: 'product_name', label: 'نام محصول', sample: 'روتر سیسکو مدل CBS350' },
    { key: 'product_price', label: 'قیمت محصول', sample: '۱۲٬۵۰۰٬۰۰۰' },
    { key: 'store_name', label: 'نام فروشگاه', sample: 'رادیس' },
    { key: 'order_number', label: 'شماره سفارش', sample: 'NCP-123456789' }
];

/** جایگذاری متغیرها؛ متغیرِ خالی/نامعلوم حذف می‌شود تا «{token}» خام به مشتری نرود. */
export function fillCampaignVars(text, vars) {
    return String(text || '').replace(/\{(\w+)\}/g, (m, k) =>
        (vars && vars[k] !== undefined && vars[k] !== null && String(vars[k]) !== '') ? String(vars[k]) : '');
}

const faMoney = (n) => { try { return Number(n || 0).toLocaleString('fa-IR'); } catch { return String(n || 0); } };

/** داده‌های موردنیاز متغیرها — یک بار برای هر کمپین (آخرین خرید و آخرین سفارش هر کاربر). */
function buildVarContext(campaign, recipients) {
    const ctx = { products: new Map(), lastItem: new Map(), lastOrder: new Map() };
    if (campaign.product_id) {
        const p = db.prepare(`SELECT id, name, COALESCE(discount_price, price) AS price FROM products WHERE id = ?`).get(campaign.product_id);
        if (p) ctx.products.set(p.id, p);
    }
    const ids = [...new Set(recipients.map((r) => r.user_id).filter(Boolean))];
    for (let i = 0; i < ids.length; i += 500) {
        const chunk = ids.slice(i, i + 500);
        const ph = chunk.map(() => '?').join(',');
        const items = db.prepare(`SELECT o.user_id, oi.product_name, oi.unit_price
            FROM order_items oi JOIN orders o ON o.id = oi.order_id
            WHERE o.user_id IN (${ph}) AND o.status <> 'cancelled'
            ORDER BY o.id DESC, oi.id ASC`).all(...chunk);
        for (const it of items) if (!ctx.lastItem.has(it.user_id)) ctx.lastItem.set(it.user_id, it);
        const ords = db.prepare(`SELECT user_id, order_number FROM orders WHERE user_id IN (${ph}) AND status <> 'cancelled' ORDER BY id DESC`).all(...chunk);
        for (const o of ords) if (!ctx.lastOrder.has(o.user_id)) ctx.lastOrder.set(o.user_id, o.order_number);
    }
    return ctx;
}

/** متغیرهای یک مخاطب — همه از دیتابیس واقعی. */
export function recipientVars(r, campaign, ctx) {
    const vars = {
        store_name: getSetting('site_name', 'فروشگاه'),
        customer_name: (r.name || '').trim() || 'مشتری گرامی',
        discount_code: '', discount_percent: '', product_name: '', product_price: '', order_number: ''
    };
    if (campaign.discount_code) {
        vars.discount_code = String(campaign.discount_code);
        const dc = db.prepare(`SELECT type, value FROM discount_codes WHERE UPPER(code) = UPPER(?) AND is_active = 1`).get(campaign.discount_code);
        if (dc && dc.type === 'percent') vars.discount_percent = String(Math.round(Number(dc.value) || 0));
    }
    let p = null;
    if (campaign.product_id && ctx.products.has(campaign.product_id)) p = ctx.products.get(campaign.product_id);
    else if (r.user_id && ctx.lastItem.has(r.user_id)) {
        const it = ctx.lastItem.get(r.user_id);
        p = { name: it.product_name, price: it.unit_price };
    }
    if (p) {
        vars.product_name = String(p.name || '');
        vars.product_price = p.price ? faMoney(p.price) + ' ریال' : '';
    }
    if (r.user_id && ctx.lastOrder.has(r.user_id)) vars.order_number = ctx.lastOrder.get(r.user_id);
    return vars;
}

// ---------------------------------------------------------------------
// قالب‌های آمادهٔ کمپین (۱۰ قالب الزامی) — یک بار seed، بعد از دیتابیس
// ---------------------------------------------------------------------
const SEED_TEMPLATES = [
    { title: 'اطلاع‌رسانی تخفیف ویژه', kind: 'marketing', body: '{store_name}\n{customer_name} عزیز، تا {discount_percent}٪ تخفیف ویژه فقط تا پایان هفته!\nبا کد {discount_code} در {store_name} خرید کنید.' },
    { title: 'معرفی محصولات جدید', kind: 'marketing', body: '{store_name}\n{customer_name} عزیز، محصولات جدید به فروشگاه اضافه شد؛\n{product_name} با قیمت {product_price} اکنون موجود است.' },
    { title: 'اطلاع‌رسانی موجود شدن محصول', kind: 'marketing', body: '{store_name}\nخبر خوب {customer_name} عزیز!\n«{product_name}» که منتظرش بودید دوباره موجود شد.' },
    { title: 'تبریک مناسبت‌ها و اعیاد', kind: 'marketing', body: '{store_name}\n{customer_name} عزیز، فرا رسیدن عید نوروز و بهار طبیعت را از صمیم قلب تبریک می‌گوییم.\nبا کد {discount_code} هدیهٔ ما را دریافت کنید.' },
    { title: 'اطلاع‌رسانی جشنواره فروش', kind: 'marketing', body: '{store_name}\nجشنواره فروش ویژه آغاز شد!\n{customer_name} عزیز، تا {discount_percent}٪ تخفیف با کد {discount_code} — فقط تا پایان جشنواره.' },
    { title: 'اطلاع‌رسانی وضعیت فروشگاه و خدمات', kind: 'marketing', body: '{store_name}\n{customer_name} عزیز، فروشگاه با امکانات و خدمات جدید در خدمت شماست.\nهمراه همیشگی ما باشید.' },
    { title: 'اطلاع‌رسانی ثبت سفارش و وضعیت سفارش', kind: 'service', body: '{store_name}\n{customer_name} عزیز، سفارش {order_number} شما در {store_name} ثبت و در حال پردازش است.\nبا تشکر از اعتماد شما.' },
    { title: 'ارسال کد تخفیف اختصاصی', kind: 'marketing', body: '{store_name}\n{customer_name} عزیز، کد تخفیف اختصاصی شما: {discount_code}\nمعادل {discount_percent}٪ تخفیف — منتظر شما هستیم.' },
    { title: 'اطلاع‌رسانی پیشنهادهای ویژه', kind: 'marketing', body: '{store_name}\nپیشنهاد ویژهٔ امروز برای {customer_name} عزیز:\n{product_name} با قیمت استثنایی {product_price}.' },
    { title: 'متن دلخواه مدیر (نمونه)', kind: 'marketing', body: '{store_name}\n{customer_name} عزیز، متن دلخواه خود را اینجا بنویسید.' }
];

export function seedCampaignTemplates(force = false) {
    try {
        const n = db.prepare(`SELECT COUNT(*) AS n FROM sms_templates`).get().n;
        if (n > 0 && !force) return;
        if (n === 0) {
            const ins = db.prepare(`INSERT INTO sms_templates (title, kind, body, is_seed) VALUES (?, ?, ?, 1)`);
            for (const t of SEED_TEMPLATES) ins.run(t.title, t.kind, t.body);
        }
    } catch (e) { console.error('[sms-campaigns] seed templates error:', e.message); }
}
seedCampaignTemplates();

export function listTemplates() {
    return db.prepare(`SELECT id, title, kind, body, is_seed, created_at FROM sms_templates ORDER BY is_seed DESC, id ASC`).all();
}

export function saveTemplate({ title, kind, body }) {
    const t = String(title || '').trim();
    const b = String(body || '').trim();
    if (!t || !b) return { ok: false, message: 'عنوان و متن قالب الزامی است' };
    const k = kind === 'service' ? 'service' : 'marketing';
    const r = db.prepare(`INSERT INTO sms_templates (title, kind, body, is_seed) VALUES (?, ?, ?, 0)`).run(t.slice(0, 190), k, b.slice(0, 1200));
    return { ok: true, id: Number(r.lastInsertRowid || 0) };
}

export function deleteTemplate(id) {
    const row = db.prepare(`SELECT is_seed FROM sms_templates WHERE id = ?`).get(id);
    if (!row) return { ok: false, message: 'قالب پیدا نشد' };
    if (row.is_seed) return { ok: false, message: 'قالب‌های پیش‌فرض سیستم حذف نمی‌شوند' };
    db.prepare(`DELETE FROM sms_templates WHERE id = ?`).run(id);
    return { ok: true };
}

// ---------------------------------------------------------------------
// CRUD کمپین
// ---------------------------------------------------------------------
const KINDS = ['marketing', 'service'];
export const KIND_FA = { marketing: 'تبلیغاتی', service: 'خدماتی / تراکنشی' };
export const STATUS_FA = {
    draft: 'پیش‌نویس', scheduled: 'زمان‌بندی‌شده', sending: 'در حال ارسال', paused: 'متوقف شده',
    completed: 'تکمیل‌شده', cancelled: 'لغو شده', failed: 'ناموفق'
};

const audienceSpecOf = (camp) => {
    try { return JSON.parse(camp.audience || '{}') || {}; } catch { return {}; }
};
const groupsLabelOf = (spec) => {
    const groups = (Array.isArray(spec.groups) ? spec.groups : []).filter((g) => AUDIENCE_GROUPS[g]);
    const hasManual = String(spec.manual_phones || '').trim() !== '';
    const labels = groups.map((g) => AUDIENCE_GROUPS[g].label);
    if (hasManual) labels.push('انتخاب دستی');
    if (!labels.length) labels.push('تمام کاربران ثبت‌نام‌شده');
    return labels.join(' + ');
};

export function createCampaign(data = {}, user = null) {
    const name = String(data.name || '').trim();
    const body = String(data.body || '').trim();
    if (!name) return { ok: false, message: 'نام کمپین الزامی است' };
    if (!body) return { ok: false, message: 'متن پیامک الزامی است' };
    if (!KINDS.includes(data.kind)) return { ok: false, message: 'نوع کمپین نامعتبر است' };
    if (body.length > 1200) return { ok: false, message: 'متن پیامک حداکثر ۱۲۰۰ کاراکتر است' };
    const spec = {
        groups: Array.isArray(data.groups) ? data.groups : [],
        filters: (data.filters && typeof data.filters === 'object') ? data.filters : {},
        manual_phones: String(data.manual_phones || '')
    };
    const r = db.prepare(`INSERT INTO sms_campaigns
        (name, kind, body, audience, product_id, discount_code, status, send_mode, scheduled_at, sender, created_by, created_by_name)
        VALUES (?, ?, ?, ?, ?, ?, 'draft', 'now', NULL, ?, ?, ?)`)
        .run(name.slice(0, 190), data.kind, body, JSON.stringify(spec),
            data.product_id ? Number(data.product_id) : null,
            data.discount_code ? String(data.discount_code).slice(0, 64) : null,
            data.sender ? String(data.sender).slice(0, 32) : null,
            user ? user.id : null, user ? (user.full_name || '') : '');
    const id = Number(r.lastInsertRowid || 0);
    logActivity({ user_id: user ? user.id : null, user_name: user ? user.full_name : '', action: 'create', entity_type: 'sms_campaign', entity_id: id, details: { name } });
    return { ok: true, id };
}

export function updateCampaign(id, data = {}, user = null) {
    const camp = db.prepare(`SELECT * FROM sms_campaigns WHERE id = ?`).get(id);
    if (!camp) return { ok: false, message: 'کمپین پیدا نشد' };
    if (!['draft', 'scheduled'].includes(camp.status))
        return { ok: false, message: `کمپین در وضعیت «${STATUS_FA[camp.status]}» قابل ویرایش نیست` };
    const name = data.name !== undefined ? String(data.name || '').trim() : camp.name;
    const body = data.body !== undefined ? String(data.body || '').trim() : camp.body;
    const kind = data.kind !== undefined ? (KINDS.includes(data.kind) ? data.kind : camp.kind) : camp.kind;
    if (!name || !body) return { ok: false, message: 'نام و متن پیامک الزامی است' };
    const spec = {
        groups: Array.isArray(data.groups) ? data.groups : audienceSpecOf(camp).groups || [],
        filters: (data.filters && typeof data.filters === 'object') ? data.filters : audienceSpecOf(camp).filters || {},
        manual_phones: data.manual_phones !== undefined ? String(data.manual_phones || '') : audienceSpecOf(camp).manual_phones || ''
    };
    db.prepare(`UPDATE sms_campaigns SET name = ?, kind = ?, body = ?, audience = ?, product_id = ?, discount_code = ?, sender = ?, updated_at = datetime('now') WHERE id = ?`)
        .run(name.slice(0, 190), kind, body, JSON.stringify(spec),
            data.product_id ? Number(data.product_id) : (data.product_id === null ? null : camp.product_id),
            data.discount_code !== undefined ? (data.discount_code ? String(data.discount_code).slice(0, 64) : null) : camp.discount_code,
            data.sender !== undefined ? (data.sender ? String(data.sender).slice(0, 32) : null) : camp.sender,
            id);
    return { ok: true };
}

export function getCampaign(id) {
    return db.prepare(`SELECT * FROM sms_campaigns WHERE id = ?`).get(id) || null;
}

export function listCampaigns(page = 1, limit = 20, status = '') {
    page = Math.max(1, page); limit = Math.min(Math.max(1, limit), 100);
    const where = status ? `WHERE status = ?` : '';
    const params = status ? [status] : [];
    const total = db.prepare(`SELECT COUNT(*) AS n FROM sms_campaigns ${where}`).get(...params).n;
    const rows = db.prepare(`SELECT * FROM sms_campaigns ${where} ORDER BY id DESC LIMIT ? OFFSET ?`).all(...params, limit, (page - 1) * limit);
    return { total, page, limit, rows: rows.map(decorateCampaign) };
}

function decorateCampaign(c) {
    const spec = audienceSpecOf(c);
    return { ...c, kind_fa: KIND_FA[c.kind] || c.kind, status_fa: STATUS_FA[c.status] || c.status, groups_label: c.groups_label || groupsLabelOf(spec) };
}

export function deleteCampaign(id, user = null) {
    const camp = getCampaign(id);
    if (!camp) return { ok: false, message: 'کمپین پیدا نشد' };
    if (!['draft', 'cancelled', 'completed'].includes(camp.status))
        return { ok: false, message: 'فقط کمپین پیش‌نویس/لغوشده/تکمیل‌شده قابل حذف است' };
    db.prepare(`DELETE FROM sms_campaign_recipients WHERE campaign_id = ?`).run(id);
    db.prepare(`DELETE FROM sms_campaigns WHERE id = ?`).run(id);
    logActivity({ user_id: user ? user.id : null, user_name: user ? user.full_name : '', action: 'delete', entity_type: 'sms_campaign', entity_id: id, details: { name: camp.name } });
    return { ok: true };
}

// ---------------------------------------------------------------------
// پیش‌نمایش مخاطبان + تأیید و ارسال (کنترلِ مدیر قبل از ارسال واقعی)
// ---------------------------------------------------------------------
export function previewCampaign(id) {
    const camp = getCampaign(id);
    if (!camp) return { ok: false, message: 'کمپین پیدا نشد' };
    const res = resolveAudience(audienceSpecOf(camp), camp.kind);
    const cfg = campaignSettings();
    // تخمین تعداد صفحه: متن با نمونهٔ متغیرها (تخمینی؛ متن نهایی هر مخاطب متفاوت است)
    const sampleVars = {};
    CAMPAIGN_VARS.forEach((v) => { sampleVars[v.key] = v.sample; });
    const sampleText = fillCampaignVars(camp.body, sampleVars);
    const parts = Math.max(1, smsParts(sampleText).parts);
    const est_cost = res.total * parts * cfg.price_per_part;
    return {
        ok: true,
        data: {
            total: res.total, breakdown: res.breakdown, excluded: res.excluded,
            groups_label: groupsLabelOf(audienceSpecOf(camp)),
            parts_per_sms: parts, sample_text: sampleText,
            price_per_part: cfg.price_per_part, est_cost,
            credit: null, credit_checked: false
        }
    };
}

/** اعتبار پنل پیامک (فقط کاوه‌نگار عدد می‌دهد؛ generic فقط اتصال را چک می‌کند). */
export async function campaignCredit() {
    try {
        const r = await accountInfo();
        if (!r.ok) return { ok: false, message: r.detail || r.message || 'دریافت اعتبار ناموفق بود' };
        return { ok: true, credit: r.credit !== undefined && r.credit !== null ? Number(r.credit) : null, provider: r.provider || '' };
    } catch (e) {
        return { ok: false, message: e.message || 'خطای اعتبار' };
    }
}

export async function confirmCampaign(id, { confirm_count = null, mode = 'now', scheduled_at = null } = {}, user = null) {
    const camp = getCampaign(id);
    if (!camp) return { ok: false, message: 'کمپین پیدا نشد', code: 404 };
    if (!['draft', 'scheduled'].includes(camp.status))
        return { ok: false, message: `این کمپین قبلاً تأیید شده و در وضعیت «${STATUS_FA[camp.status]}» است — ارسال تکراری مجاز نیست`, code: 409 };
    if (!smsEnabled())
        return { ok: false, message: 'سرویس پیامک غیرفعال است یا کلید API ذخیره نشده — ابتدا از «پنل پیامک» اتصال را فعال کنید', code: 400 };

    const res = resolveAudience(audienceSpecOf(camp), camp.kind);
    if (!res.total) return { ok: false, message: 'هیچ مخاطب واجد شرایطی پیدا نشد (پس از حذف تکراری‌ها و بدون رضایت)', code: 400 };

    // جلوگیری از ارسال ناخواسته: تعدادِ هنگام تأییدِ مدیر باید با تعداد فعلی یکی باشد
    if (confirm_count !== null && Number(confirm_count) !== res.total)
        return { ok: false, message: `تعداد مخاطبان از زمان پیش‌نمایش تغییر کرده است (${confirm_count} → ${res.total}). دوباره پیش‌نمایش بگیرید و تأیید کنید`, code: 409 };

    // کنترل موجودی اعتبار پنل پیامکی
    const cfg = campaignSettings();
    const sampleVars = {};
    CAMPAIGN_VARS.forEach((v) => { sampleVars[v.key] = v.sample; });
    const parts = Math.max(1, smsParts(fillCampaignVars(camp.body, sampleVars)).parts);
    const est_cost = res.total * parts * cfg.price_per_part;
    if (mode !== 'scheduled') {
        const cr = await campaignCredit();
        if (cr.ok && cr.credit !== null && cr.credit > 0 && cr.credit < est_cost)
            return { ok: false, message: `اعتبار پنل پیامک (${cr.credit}) از هزینهٔ تخمینی ارسال (${est_cost} ریال) کمتر است — ابتدا شارژ کنید`, code: 400 };
    }

    // ثبت مخاطبان نهایی + متن اختصاصی هر مخاطب
    const ctx = buildVarContext(camp, res.recipients);
    const ins = db.prepare(`INSERT INTO sms_campaign_recipients
        (campaign_id, user_id, phone, name, city, filled_text, sms_parts, est_cost, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending')`);
    let inserted = 0;
    for (const r of res.recipients) {
        const vars = recipientVars(r, camp, ctx);
        const text = fillCampaignVars(camp.body, vars);
        const p = Math.max(1, smsParts(text).parts);
        ins.run(camp.id, r.user_id, r.phone, (r.name || '').slice(0, 190), (r.city || '').slice(0, 100),
            text.slice(0, 1500), p, p * cfg.price_per_part);
        inserted++;
    }

    const when = mode === 'scheduled' && scheduled_at ? String(scheduled_at).slice(0, 19).replace('T', ' ') : null;
    if (mode === 'scheduled' && !when) return { ok: false, message: 'تاریخ و ساعت ارسال زمان‌بندی‌شده نامعتبر است', code: 400 };
    db.prepare(`UPDATE sms_campaigns SET status = ?, send_mode = ?, scheduled_at = ?, total_recipients = ?,
        sent_count = 0, failed_count = 0, skipped_count = 0, sms_parts_total = 0, final_cost = 0,
        est_cost = ?, groups_label = ?, excluded_info = ?, confirm_count = ?, confirmed_at = datetime('now'),
        started_at = ?, finished_at = NULL, last_error = NULL, retries = 0, pause_until = NULL, updated_at = datetime('now') WHERE id = ?`)
        .run(mode === 'scheduled' ? 'scheduled' : 'sending', mode === 'scheduled' ? 'scheduled' : 'now', when,
            inserted, est_cost, groupsLabelOf(audienceSpecOf(camp)), JSON.stringify(res.excluded), res.total,
            mode === 'scheduled' ? null : datetimeNowExpr(), camp.id);
    logActivity({ user_id: user ? user.id : null, user_name: user ? user.full_name : '', action: 'update', entity_type: 'sms_campaign_confirm', entity_id: camp.id, details: { recipients: inserted, mode, est_cost } });
    return { ok: true, data: { recipients: inserted, est_cost, parts, mode } };
}

function datetimeNowExpr() {
    // مقدار CURRENT_TIMESTAMP قابل استفاده در پارامتر — هم‌زمان با پیش‌فرض ستون‌ها
    return nowStamp();
}

export function pauseCampaign(id, user = null) {
    const camp = getCampaign(id);
    if (!camp) return { ok: false, message: 'کمپین پیدا نشد' };
    if (camp.status !== 'sending') return { ok: false, message: 'فقط کمپین در حال ارسال قابل توقف است' };
    db.prepare(`UPDATE sms_campaigns SET status = 'paused', updated_at = datetime('now') WHERE id = ?`).run(id);
    logActivity({ user_id: user ? user.id : null, user_name: user ? user.full_name : '', action: 'update', entity_type: 'sms_campaign_pause', entity_id: id });
    return { ok: true };
}

export function resumeCampaign(id, user = null) {
    const camp = getCampaign(id);
    if (!camp) return { ok: false, message: 'کمپین پیدا نشد' };
    if (camp.status !== 'paused') return { ok: false, message: 'فقط کمپین متوقف‌شده قابل ادامه است' };
    const remaining = db.prepare(`SELECT COUNT(*) AS n FROM sms_campaign_recipients WHERE campaign_id = ? AND status = 'pending'`).get(id).n;
    if (!remaining) return { ok: false, message: 'مخاطب در انتظار ارسال باقی نمانده است' };
    db.prepare(`UPDATE sms_campaigns SET status = 'sending', pause_until = NULL, updated_at = datetime('now') WHERE id = ?`).run(id);
    return { ok: true };
}

export function cancelCampaign(id, user = null) {
    const camp = getCampaign(id);
    if (!camp) return { ok: false, message: 'کمپین پیدا نشد' };
    if (!['draft', 'scheduled', 'sending', 'paused'].includes(camp.status))
        return { ok: false, message: `کمپین در وضعیت «${STATUS_FA[camp.status]}» قابل لغو نیست` };
    // مخاطبان ارسال‌نشده رد می‌شوند؛ ارسال‌شده‌ها دست‌نخورده می‌مانند (گزارش واقعی)
    db.prepare(`UPDATE sms_campaign_recipients SET status = 'skipped', detail = 'کمپین توسط مدیر لغو شد' WHERE campaign_id = ? AND status = 'pending'`).run(id);
    const agg = countersOf(id);
    db.prepare(`UPDATE sms_campaigns SET status = 'cancelled', skipped_count = ?, total_recipients = ?,
        finished_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`).run(agg.skipped, agg.total, id);
    logActivity({ user_id: user ? user.id : null, user_name: user ? user.full_name : '', action: 'update', entity_type: 'sms_campaign_cancel', entity_id: id });
    return { ok: true };
}

function countersOf(id) {
    const a = db.prepare(`SELECT COUNT(*) AS total,
        SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END) AS sent,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
        SUM(CASE WHEN status IN ('skipped','invalid','opted_out') THEN 1 ELSE 0 END) AS skipped,
        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
        COALESCE(SUM(CASE WHEN status = 'sent' THEN sms_parts ELSE 0 END),0) AS parts,
        COALESCE(SUM(CASE WHEN status = 'sent' THEN est_cost ELSE 0 END),0) AS cost
        FROM sms_campaign_recipients WHERE campaign_id = ?`).get(id);
    return { total: a.total || 0, sent: a.sent || 0, failed: a.failed || 0, skipped: a.skipped || 0, pending: a.pending || 0, parts: a.parts || 0, cost: a.cost || 0 };
}

export function campaignReport(id) {
    const camp = getCampaign(id);
    if (!camp) return null;
    const agg = countersOf(id);
    return {
        ...decorateCampaign(camp),
        agg,
        excluded: (() => { try { return JSON.parse(camp.excluded_info || '{}'); } catch { return {}; } })()
    };
}

export function listRecipients(id, { page = 1, limit = 50, status = '', q = '' } = {}) {
    page = Math.max(1, page); limit = Math.min(Math.max(1, limit), 200);
    const where = ['campaign_id = ?'];
    const params = [id];
    if (status) { where.push('status = ?'); params.push(status); }
    if (q) { where.push('(phone LIKE ? OR name LIKE ?)'); params.push(`%${q}%`, `%${q}%`); }
    const w = where.join(' AND ');
    const total = db.prepare(`SELECT COUNT(*) AS n FROM sms_campaign_recipients WHERE ${w}`).get(...params).n;
    const rows = db.prepare(`SELECT id, phone, name, city, status, detail, sms_parts, est_cost, sent_at, filled_text
        FROM sms_campaign_recipients WHERE ${w} ORDER BY id LIMIT ? OFFSET ?`).all(...params, limit, (page - 1) * limit);
    const counts = db.prepare(`SELECT status, COUNT(*) AS n FROM sms_campaign_recipients WHERE campaign_id = ? GROUP BY status`).all(id);
    return { total, page, limit, rows, counts };
}

// ---------------------------------------------------------------------
// Worker ارسال مرحله‌ای — batch + rate-limit + ازسرگیری بعد از ری‌استارت
// ---------------------------------------------------------------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let working = false;
let workerTimer = null;

export async function tickCampaigns() {
    if (working) return;
    working = true;
    try {
        const nowStr = nowStamp();
        // ۱) کمپین‌های زمان‌بندی‌شده که ساعتشان رسیده → در حال ارسال
        db.prepare(`UPDATE sms_campaigns SET status = 'sending', started_at = datetime('now'), updated_at = datetime('now')
            WHERE status = 'scheduled' AND scheduled_at IS NOT NULL AND scheduled_at <= ?`).run(nowStr);
        // ۲) یک کمپین در حال ارسال که در حالت back-off (خطای نرخ/شبکه) نیست
        const camp = db.prepare(`SELECT * FROM sms_campaigns WHERE status = 'sending' AND (pause_until IS NULL OR pause_until <= ?) ORDER BY id LIMIT 1`).get(nowStr);
        if (!camp) return;
        const cfg = campaignSettings();
        const batch = db.prepare(`SELECT * FROM sms_campaign_recipients WHERE campaign_id = ? AND status = 'pending' ORDER BY id LIMIT ?`).all(camp.id, cfg.batch_size);
        if (!batch.length) {
            finishCampaign(camp.id);
            return;
        }
        const upd = db.prepare(`UPDATE sms_campaign_recipients SET status = ?, detail = ?, sent_at = datetime('now') WHERE id = ?`);
        for (const r of batch) {
            // متن از پیش برای همین مخاطب ساخته شده (متغیرهای واقعی همان شخص)
            const text = String(r.filled_text || camp.body || '');
            const res = await sendText(r.phone, text, 'campaign');
            if (res.ok) {
                upd.run('sent', String(res.detail || res.message || 'ارسال شد').slice(0, 500), r.id);
            } else if (res.skipped) {
                // سرویس پیامک غیرفعال است — مخاطب pending می‌ماند و کمپین موقتاً متوقف می‌شود
                db.prepare(`UPDATE sms_campaigns SET pause_until = ?, retries = retries + 1,
                    last_error = 'سرویس پیامک غیرفعال است — ارسال خودکار بعد از فعال‌سازی ادامه می‌یابد', updated_at = datetime('now') WHERE id = ?`)
                    .run(futureStamp(300), camp.id);
                return;
            } else if (Number(res.status) === 429 || Number(res.status) === 0) {
                // خطای نرخ ارسال یا شبکه — بعد از back-off روی همین مخاطب ادامه می‌دهیم
                db.prepare(`UPDATE sms_campaigns SET pause_until = ?, retries = retries + 1,
                    last_error = ?, updated_at = datetime('now') WHERE id = ?`)
                    .run(futureStamp(60), String(res.detail || res.message || 'خطای سرویس‌دهنده').slice(0, 500), camp.id);
                return;
            } else {
                upd.run('failed', String(res.detail || res.message || 'خطای نامشخص').slice(0, 500), r.id);
            }
            await sleep(cfg.rate_ms);
        }
        recalcCounters(camp.id);
        const agg = countersOf(camp.id);
        if (!agg.pending) finishCampaign(camp.id);
    } finally {
        working = false;
    }
}

function recalcCounters(id) {
    const agg = countersOf(id);
    db.prepare(`UPDATE sms_campaigns SET total_recipients = ?, sent_count = ?, failed_count = ?, skipped_count = ?, updated_at = datetime('now') WHERE id = ?`)
        .run(agg.total, agg.sent, agg.failed, agg.skipped, id);
}

function finishCampaign(id) {
    const agg = countersOf(id);
    db.prepare(`UPDATE sms_campaigns SET status = 'completed', sent_count = ?, failed_count = ?, skipped_count = ?,
        sms_parts_total = ?, final_cost = ?, finished_at = datetime('now'), updated_at = datetime('now'), pause_until = NULL WHERE id = ?`)
        .run(agg.sent, agg.failed, agg.skipped, agg.parts, agg.cost, id);
    console.log(`[sms-campaigns] campaign #${id} finished — sent ${agg.sent}/${agg.total}, failed ${agg.failed}, cost ${agg.cost}`);
}

/** شروع Worker — در server.js بعد از بالا آمدن سرور صدا زده می‌شود. */
export function startCampaignWorker() {
    if (workerTimer) return;
    workerTimer = setInterval(() => {
        tickCampaigns().catch((e) => console.error('[sms-campaigns] tick error:', e && e.message));
    }, 4000);
    // کمپین‌های نیمه‌کاره (status='sending') بعد از ری‌استارت به‌طور خودکار ادامه می‌یابند.
    console.log('[sms-campaigns] worker started (interval 4s, resume-safe)');
}

export function stopCampaignWorker() {
    if (workerTimer) { clearInterval(workerTimer); workerTimer = null; }
}

// ---------------------------------------------------------------------
// دفترچه مخاطبان — از همان دیتابیس (کمکِ دستی/ورود خروجی CSV + رضایت)
// ---------------------------------------------------------------------
export function listContacts({ q = '', tag = '', page = 1, limit = 20 } = {}) {
    page = Math.max(1, page); limit = Math.min(Math.max(1, limit), 200);
    const where = [];
    const params = [];
    if (q) { where.push('(phone LIKE ? OR name LIKE ?)'); params.push(`%${q}%`, `%${q}%`); }
    if (tag) { where.push('tag LIKE ?'); params.push(`%${tag}%`); }
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = db.prepare(`SELECT COUNT(*) AS n FROM sms_contacts ${w}`).get(...params).n;
    const rows = db.prepare(`SELECT * FROM sms_contacts ${w} ORDER BY id DESC LIMIT ? OFFSET ?`).all(...params, limit, (page - 1) * limit);
    const tags = db.prepare(`SELECT tag, COUNT(*) AS n FROM sms_contacts WHERE tag IS NOT NULL AND tag <> '' GROUP BY tag ORDER BY n DESC LIMIT 50`).all();
    const stats = {
        total: db.prepare(`SELECT COUNT(*) AS n FROM sms_contacts`).get().n,
        optin: db.prepare(`SELECT COUNT(*) AS n FROM sms_contacts WHERE marketing_optin = 1 AND optout_at IS NULL`).get().n,
        optout: db.prepare(`SELECT COUNT(*) AS n FROM sms_contacts WHERE optout_at IS NOT NULL`).get().n
    };
    return { total, page, limit, rows, tags, stats };
}

export function upsertContact({ phone, name = '', tag = '', marketing_optin = null, note = '', source = 'manual', user_id = null, optout = false }) {
    const p = normalizePhone(phone);
    if (!PHONE_RE.test(p)) return { ok: false, message: 'شماره موبایل معتبر نیست (09xxxxxxxxx)' };
    const existing = db.prepare(`SELECT * FROM sms_contacts WHERE phone = ?`).get(p);
    const optinVal = optout ? 0 : (marketing_optin === null ? (existing ? existing.marketing_optin : 0) : (Number(marketing_optin) ? 1 : 0));
    if (existing) {
        db.prepare(`UPDATE sms_contacts SET name = ?, tag = ?, marketing_optin = ?, note = ?, optout_at = ?, updated_at = datetime('now') WHERE id = ?`)
            .run(String(name || existing.name || '').slice(0, 190), String(tag || existing.tag || '').slice(0, 100), optinVal,
                String(note !== undefined && note !== '' ? note : existing.note || '').slice(0, 500),
                optout ? datetimeNowExpr() : (optinVal === 0 && marketing_optin === 0 ? (existing.optout_at || null) : existing.optout_at), existing.id);
        return { ok: true, id: existing.id, updated: true };
    }
    const r = db.prepare(`INSERT INTO sms_contacts (phone, name, tag, marketing_optin, optout_at, source, user_id, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(p, String(name || '').slice(0, 190), String(tag || '').slice(0, 100), optinVal,
            optout ? datetimeNowExpr() : null, source, user_id, String(note || '').slice(0, 500));
    return { ok: true, id: Number(r.lastInsertRowid || 0), updated: false };
}

export function deleteContact(id) {
    const row = db.prepare(`SELECT id FROM sms_contacts WHERE id = ?`).get(id);
    if (!row) return { ok: false, message: 'مخاطب پیدا نشد' };
    db.prepare(`DELETE FROM sms_contacts WHERE id = ?`).run(id);
    return { ok: true };
}

/** درخواست لغو دریافت پیامک تبلیغاتی (شماره حتی اگر در دفترچه نبود ثبت می‌شود). */
export function optOutPhone(phone, note = 'درخواست لغو دریافت پیامک تبلیغاتی') {
    return upsertContact({ phone, marketing_optin: 0, optout: true, note, source: 'manual' });
}

/** پارسر CSV ساده با پشتیبانی از فیلدهای نقل‌قول‌شده و جداکنندهٔ , یا ; یا tab. */
function parseCsv(text) {
    const lines = String(text || '').split(/\r?\n/).filter((l) => l.trim() !== '');
    if (!lines.length) return [];
    const splitLine = (line) => {
        const delim = [';', '\t'].filter((d) => line.includes(d)).sort((a, b) => line.split(b).length - line.split(a).length)[0] || ',';
        const out = [];
        let cur = '', inQ = false;
        for (let i = 0; i < line.length; i++) {
            const ch = line[i];
            if (ch === '"') { if (inQ && line[i + 1] === '"') { cur += '"'; i++; } else inQ = !inQ; }
            else if (ch === delim && !inQ) { out.push(cur); cur = ''; }
            else cur += ch;
        }
        out.push(cur);
        return out.map((s) => s.trim());
    };
    const rows = lines.map(splitLine);
    // سطر عنوان؟ شامل «شماره/phone» باشد
    const head = rows[0].join(' ').toLowerCase();
    if (/شماره|mobile|phone|نام|name/.test(head) && !rows[0].some(isValidPhone)) rows.shift();
    return rows;
}

/** ورود گروهی مخاطبان از CSV (متن) — upsert بر اساس شماره. */
export function importContacts(csvText, source = 'import') {
    const rows = parseCsv(csvText);
    let imported = 0, updated = 0, invalid = 0;
    for (const cols of rows) {
        if (!cols.length) continue;
        const phone = normalizePhone(cols[0]);
        if (!PHONE_RE.test(phone)) { invalid++; continue; }
        const name = cols[1] || '';
        const tag = cols[2] || '';
        const optinRaw = cols[3] !== undefined ? String(cols[3]).trim() : '';
        const marketing_optin = optinRaw === '' ? null : (/^(1|فعال|yes|true|بله)$/i.test(optinRaw) ? 1 : 0);
        const existing = db.prepare(`SELECT id, marketing_optin FROM sms_contacts WHERE phone = ?`).get(phone);
        const r = upsertContact({ phone, name, tag, marketing_optin, source });
        if (!r.ok) { invalid++; continue; }
        if (existing) updated++; else imported++;
    }
    return { ok: true, imported, updated, invalid, total_rows: rows.length };
}

const csvCell = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;

export function exportContactsCsv() {
    const rows = db.prepare(`SELECT phone, name, tag, marketing_optin, optout_at, source, note, created_at FROM sms_contacts ORDER BY id`).all();
    const head = ['phone', 'name', 'tag', 'marketing_optin', 'optout_at', 'source', 'note', 'created_at'];
    const lines = [head.join(',')].concat(rows.map((r) => [r.phone, r.name, r.tag, r.marketing_optin, r.optout_at || '', r.source, r.note, r.created_at].map(csvCell).join(',')));
    return '\uFEFF' + lines.join('\r\n');
}

export function exportRecipientsCsv(id) {
    const camp = getCampaign(id);
    if (!camp) return null;
    const rows = db.prepare(`SELECT phone, name, city, status, detail, sms_parts, est_cost, sent_at, filled_text FROM sms_campaign_recipients WHERE campaign_id = ? ORDER BY id`).all(id);
    const statusFa = { pending: 'در انتظار', sent: 'موفق', failed: 'ناموفق', skipped: 'رد شده', invalid: 'شماره نامعتبر', opted_out: 'بدون رضایت' };
    const head = ['phone', 'name', 'city', 'status', 'detail', 'sms_parts', 'est_cost', 'sent_at', 'filled_text'];
    const lines = [head.join(',')].concat(rows.map((r) => [r.phone, r.name, r.city, statusFa[r.status] || r.status, r.detail, r.sms_parts, r.est_cost, r.sent_at || '', r.filled_text].map(csvCell).join(',')));
    return '\uFEFF' + lines.join('\r\n');
}

// ---------------------------------------------------------------------
// خلاصهٔ داشبورد
// ---------------------------------------------------------------------
export function campaignSummary() {
    const byStatus = {};
    db.prepare(`SELECT status, COUNT(*) AS n FROM sms_campaigns GROUP BY status`).all().forEach((r) => { byStatus[r.status] = r.n; });
    const totals = db.prepare(`SELECT COALESCE(SUM(sent_count),0) AS sent, COALESCE(SUM(failed_count),0) AS failed,
        COALESCE(SUM(sms_parts_total),0) AS parts, COALESCE(SUM(final_cost),0) AS cost FROM sms_campaigns`).get();
    const contacts = db.prepare(`SELECT COUNT(*) AS total, SUM(CASE WHEN marketing_optin = 1 AND optout_at IS NULL THEN 1 ELSE 0 END) AS optin,
        SUM(CASE WHEN optout_at IS NOT NULL THEN 1 ELSE 0 END) AS optout FROM sms_contacts`).get();
    return {
        campaigns: byStatus,
        totals,
        contacts: { total: contacts.total || 0, optin: contacts.optin || 0, optout: contacts.optout || 0 },
        users_with_phone: db.prepare(`SELECT COUNT(*) AS n FROM users WHERE role = 'customer' AND status = 'active' AND phone IS NOT NULL AND TRIM(phone) <> ''`).get().n,
        settings: campaignSettings(),
        sms_ready: smsEnabled()
    };
}
