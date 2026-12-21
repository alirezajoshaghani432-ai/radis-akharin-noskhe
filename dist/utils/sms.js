/**
 * SMS service layer (Kavenegar) — 2026-11-26: event-driven «پنل پیامک».
 *
 * GLOBAL settings (editable from /admin/sms → تنظیمات اتصال):
 *   sms_enabled            فعال | غیرفعال      master switch (off = nothing is sent)
 *   sms_api_key            Kavenegar API key
 *   sms_sender             sender line number (plain-text messages)
 *   sms_admin_phone        shop-owner mobile (target = admin)
 *
 * EVENT rows live in the `sms_events` table — one row per trigger. Each row is
 * editable from /admin/sms WITHOUT a code change or restart:
 *   enabled   این رویداد پیامک دارد؟
 *   target    customer (موبایل مشتریِ رویداد) | admin (sms_admin_phone) | custom
 *   custom_phone  for target = custom
 *   template  Kavenegar lookup/verify template name (empty → plain text below)
 *   body      plain text with {placeholders}, e.g. {name} {order_number} {total}
 *
 * A message is sent with the verify/lookup template when a template name is set
 * (tokens per event = EVENT_TOKENS), otherwise as plain text through the sender
 * line. Every attempt (sent / failed / skipped) is written to `sms_logs` and
 * visible in /admin/sms.
 */
import db from '../db/index.js';
import { getSetting, setSetting } from './helpers.js';
import { readSecretSetting, writeSecretSetting, maskSecretStatus } from './secure-store.js';

const API = (process.env.SMS_API_BASE || 'https://api.kavenegar.com/v1').replace(/\/+$/, '');
const MASK = '••••';

export const SMS_MASK = MASK;

/**
 * MP-ADMIN (2026-12-12): ساختار قابل توسعه سرویس‌دهندگان پیامکی.
 *   provider = kavenegar (پیش‌فرض) | generic (هر وب‌سرویس HTTP دلخواه)
 * کلید API همیشه با AES-256-GCM رمزنگاری شده ذخیره می‌شود (sms_api_key_enc).
 * مقدار قدیمیِ متنِ خام در اولین استفاده خودکار رمزنگاری و key خام حذف می‌شود.
 */
export function smsProvider() {
    const p = String(getSetting('sms_provider', '')).trim().toLowerCase();
    return ['kavenegar', 'generic'].includes(p) ? p : 'kavenegar';
}

/** کلید رمزنگاری‌شده را می‌خواند (و در صورت نیاز مقدار قدیمی را رمز و مهاجرت می‌کند). */
function getSmsKey() {
    const enc = String(getSetting('sms_api_key_enc', ''));
    if (enc) return decryptOrPlain(enc);
    // legacy plain key migration (one-time, transparent)
    const plain = String(getSetting('sms_api_key', '')).trim();
    if (plain) {
        if (writeSecretSetting(setSetting, 'sms_api_key_enc', normalizeApiKey(plain))) {
            try { setSetting('sms_api_key', ''); console.log('[sms] migrated: API key encrypted (plain copy removed)'); } catch { /* */ }
            return normalizeApiKey(plain);
        }
        return normalizeApiKey(plain);
    }
    return '';
}

function decryptOrPlain(stored) {
    const dec = readSecretSetting((k) => getSetting(k, ''), 'sms_api_key_enc');
    return dec || '';
}

export function smsKeyStatus() {
    // NEVER returns the key itself — only masked status for the admin UI.
    const enc = String(getSetting('sms_api_key_enc', ''));
    const legacy = String(getSetting('sms_api_key', ''));
    const status = maskSecretStatus(enc || legacy);
    status.encrypted = enc ? true : status.encrypted;
    status.legacyPlain = !!legacy && !enc;
    return status;
}

export function smsEnabled() {
    return getSetting('sms_enabled', 'غیرفعال') === 'فعال' && !!getSmsKey();
}

function toApiPhone(p) {
    // Kavenegar accepts 09xxxxxxxxx directly.
    return String(p || '').replace(/[^0-9]/g, '');
}

function cleanToken(v) {
    // Lookup tokens must not contain spaces / newlines.
    return String(v == null ? '' : v).replace(/\s+/g, '_').slice(0, 100);
}

function fill(tpl, vars) {
    return String(tpl || '').replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m));
}

function writeLog(phone, event, kind, status, response) {
    try {
        db.prepare(`INSERT INTO sms_logs (phone, event, kind, status, response) VALUES (?, ?, ?, ?, ?)`)
            .run(phone, event, kind, status, String(response || '').slice(0, 500));
    } catch (e) { /* logging must never break the request */ }
}

/**
 * 2026-12-07: Kavenegar routes /v1/{key}/{method}.json by the KEY's raw format.
 * Empirically (probed against api.kavenegar.com):
 *   pure-hex key (even a wrong one)  -> 403 «کد شناسائی معتبر نمی باشد»
 *   key with dash / space / slash / newline -> 404 «متد نامشخص است»
 * So «متد نامشخص است» never means our method path is wrong — it means the key
 * string contains a character that breaks their router (usually a pasted URL,
 * copy-paste whitespace, or dashes). normalizeApiKey() makes the stored key
 * safe: strips ALL whitespace, quotes, and extracts the key from a full URL
 * if the user pasted the whole endpoint line.
 */
export function normalizeApiKey(raw) {
    let key = String(raw || '').trim().replace(/^["']|["']$/g, '');
    // If the whole endpoint URL was pasted, take the last path segment as the key.
    if (/kavenegar\.com/i.test(key)) {
        const parts = key.split('/').filter(Boolean);
        if (parts.length) key = parts[parts.length - 1];
    }
    // Copy-paste killers: any whitespace anywhere inside the key.
    key = key.replace(/\s+/g, '');
    return key;
}

/** Kavenegar keys are pure hex. Anything else will 404 with «متد نامشخص است». */
export function apiKeyFormatCheck(key) {
    const k = normalizeApiKey(key);
    if (!k) return { ok: false, set: false, problem: 'کلید ذخیره نشده است' };
    if (/\s/i.test(String(key || '')))
        return { ok: false, set: true, length: k.length, problem: `کلید شامل فاصله/سطر جدید بود (پاک شد) — ${k.length} کاراکتر باقی ماند` };
    if (!/^[0-9a-fA-F]+$/.test(k))
        return { ok: false, set: true, length: k.length, problem: 'کلید فقط باید حروف و اعداد باشد (هگز) — کاراکتر بیگانه مثل خط تیره یا «...» دارد' };
    if (k.length < 32 || k.length > 64)
        return { ok: false, set: true, length: k.length, problem: `طول کلید (${k.length} کاراکتر) با کلیدهای کاوه‌نگار (معمولا ۴۸ کاراکتر) هم‌خوان نیست` };
    return { ok: true, set: true, length: k.length, problem: '' };
}

/** Safe status of the stored key for the admin panel — NEVER returns the key itself. */
export function storedKeyStatus() {
    return apiKeyFormatCheck(getSetting('sms_api_key', ''));
}

// Human-readable hints for Kavenegar's return.status values (their real API errors).
const KAVENEGAR_HINTS = {
    400: 'درخواست نامعتبر — پارامترها را بررسی کنید',
    401: 'احراز هویت نشد',
    403: 'کلید ناشناخته است — کلید هگز معتبر نیست یا حساب متفاوتی است',
    404: '«متد نامشخص است» از کاوه‌نگار یعنی کلید داخل آدرس کاراکتر غیرمجاز (فاصله/خط تیره/کل URL) دارد، نه اینکه متد اشتباه باشد',
    418: 'کلید API نامعتبر است',
    422: 'پارامترهای ورودی نامعتبر (مثلا شماره گیرنده یا قالب)',
    426: 'حساب غیرفعال است',
    428: 'اعتبار حساب کافی نیست',
    429: 'محدودیت نرخ ارسال — کمی بعد دوباره تلاش کنید',
    431: 'حساب غیرفعال است — از پنل کاوه‌نگار فعال کنید',
    451: 'حساب نیازمند فعال‌سازی مجدد است'
};

function sanitizeKeyText(text, key) {
    const t = String(text || '');
    return key ? t.split(key).join('***') : t;
}

async function callKavenegar(path, params) {
    const key = getSmsKey();
    const body = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '') body.append(k, String(v)); });
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12000);
    try {
        const res = await fetch(`${API}/${encodeURIComponent(key)}/${path}.json`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body,
            signal: ctrl.signal
        });
        let json = null;
        try { json = await res.json(); } catch (e) { /* non-JSON answer */ }
        const status = json && json.return ? json.return.status : res.status;
        const message = sanitizeKeyText(json && json.return ? json.return.message : `HTTP ${res.status}`, key);
        const hint = KAVENEGAR_HINTS[status] || '';
        // Full real response for the SMS report (rule: show the exact API answer).
        const detail = json && json.return
            ? `[کاوه‌نگار HTTP ${res.status} | کد ${status}] ${message}${hint ? ' — ' + hint : ''}`
            : `[HTTP ${res.status}] ${message}`;
        return { ok: status === 200, status, httpStatus: res.status, message, hint, detail, entries: json ? json.entries : null };
    } catch (e) {
        const message = e && e.name === 'AbortError' ? 'timeout' : sanitizeKeyText((e && e.message) || 'network error', key);
        return { ok: false, status: 0, httpStatus: 0, message, hint: 'اتصال به api.kavenegar.com برقرار نشد', detail: `[شبکه] ${message}`, entries: null };
    } finally {
        clearTimeout(timer);
    }
}

/** Plain text through the sender line. */
export async function sendText(phone, message, event = 'custom') {
    const receptor = toApiPhone(phone);
    if (!smsEnabled()) { writeLog(receptor, event, 'text', 'skipped', 'sms disabled'); return { ok: false, skipped: true, message: 'سرویس پیامک غیرفعال است' }; }
    // MP-ADMIN 2026-12-12: provider routing — extensible beyond Kavenegar.
    if (smsProvider() === 'generic') return sendGeneric(receptor, message, event);
    const sender = String(getSetting('sms_sender', '')).trim();
    const r = await callKavenegar('sms/send', { receptor, sender, message });
    writeLog(receptor, event, 'text', r.ok ? 'sent' : 'failed', r.detail || r.message);
    return r;
}

/**
 * Generic HTTP provider (ساختار قابل توسعه): هر پنل پیامکی که یک endpoint
 * HTTP ساده داشته باشد. تنظیمات (از /admin/sms):
 *   sms_provider        = 'generic'
 *   sms_api_url         = POST endpoint؛ متغیرهای {phone} و {message} داخل آن جایگزین می‌شوند
 *   sms_api_key_enc     = کلید/توکن (هدر Authorization: Bearer <key> ارسال می‌شود)
 *   sms_api_extra_headers = JSON اختیاری هدرها، مثل {"X-API-KEY":"..."}
 * پاسخ باید 2xx باشد تا پیامک «موفق» ثبت شود.
 */
async function sendGeneric(receptor, message, event = 'custom') {
    const urlTpl = String(getSetting('sms_api_url', '')).trim();
    if (!urlTpl) {
        writeLog(receptor, event, 'text', 'failed', 'آدرس API سرویس عمومی تنظیم نشده است (sms_api_url)');
        return { ok: false, message: 'آدرس API سرویس عمومی تنظیم نشده است' };
    }
    const url = urlTpl.replace(/\{phone\}/g, encodeURIComponent(receptor)).replace(/\{message\}/g, encodeURIComponent(message));
    const headers = { 'Content-Type': 'application/json' };
    const key = getSmsKey();
    if (key) headers['Authorization'] = 'Bearer ' + key;
    const extra = String(getSetting('sms_api_extra_headers', '')).trim();
    if (extra) {
        try { Object.assign(headers, JSON.parse(extra)); } catch (e) {
            writeLog(receptor, event, 'text', 'failed', 'sms_api_extra_headers JSON نامعتبر است');
            return { ok: false, message: 'هدرهای اضافی JSON نامعتبر است' };
        }
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12000);
    try {
        const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ to: receptor, phone: receptor, message }), signal: ctrl.signal });
        const text = (await res.text().catch(() => '')).slice(0, 400);
        const ok = res.ok;
        writeLog(receptor, event, 'text', ok ? 'sent' : 'failed', `[generic HTTP ${res.status}] ${text}`);
        return { ok, status: res.status, detail: `[generic HTTP ${res.status}] ${text}` };
    } catch (e) {
        const msg = e && e.name === 'AbortError' ? 'timeout' : (e && e.message) || 'network error';
        writeLog(receptor, event, 'text', 'failed', `[generic] ${msg}`);
        return { ok: false, message: msg };
    } finally {
        clearTimeout(timer);
    }
}

/** Template based message (verify/lookup). */
export async function sendTemplate(phone, template, tokens, event = 'custom') {
    const receptor = toApiPhone(phone);
    if (!smsEnabled()) { writeLog(receptor, event, 'template', 'skipped', 'sms disabled'); return { ok: false, skipped: true, message: 'سرویس پیامک غیرفعال است' }; }
    const p = { receptor, template };
    ['token', 'token2', 'token3'].forEach((k, i) => { if (tokens && tokens[i] !== undefined && tokens[i] !== '') p[k] = cleanToken(tokens[i]); });
    const r = await callKavenegar('verify/lookup', p);
    writeLog(receptor, event, 'template', r.ok ? 'sent' : 'failed', r.detail || r.message);
    return r;
}

/** Login code. Returns { ok, message }. */
export async function sendOtp(phone, code) {
    const tpl = String(getSetting('sms_otp_template', '')).trim();
    if (tpl) return sendTemplate(phone, tpl, [code], 'otp');
    const shop = getSetting('site_name', 'فروشگاه');
    return sendText(phone, `${shop}\nکد تایید شما: ${code}`, 'otp');
}

// =====================================================================
//  Event patterns (پترن‌های پیامک) — the /admin/sms panel CRUDs these.
// =====================================================================

/** Placeholders each event understands (shown as chips in the panel). */
export const EVENT_VARS = {
    order_new: ['name', 'order_number', 'total', 'shop', 'date'],
    order_admin: ['name', 'order_number', 'total', 'shop'],
    order_status: ['name', 'order_number', 'status', 'shop'],
    order_shipped: ['name', 'order_number', 'status', 'shop', 'tracking_url'],
    payment_status: ['name', 'order_number', 'status', 'shop'],
    order_cancelled: ['name', 'order_number', 'shop'],
    ticket_new: ['ticket_number', 'name', 'subject', 'shop'],
    ticket_reply: ['name', 'ticket_number', 'shop'],
    user_registered: ['name', 'shop'],
    password_reset: ['name', 'shop'],
    back_in_stock: ['name', 'product_name', 'shop'],
    contact_message: ['name', 'phone', 'message_short', 'shop']
};

/** Kavenegar lookup tokens (token, token2, token3) when the row uses a template. */
const EVENT_TOKENS = {
    order_new: ['order_number', 'total', 'name'],
    order_admin: ['order_number', 'total', 'name'],
    order_status: ['order_number', 'status', 'name'],
    order_shipped: ['order_number', 'status', 'name'],
    payment_status: ['order_number', 'status', 'name'],
    order_cancelled: ['order_number', 'name', 'shop'],
    ticket_new: ['ticket_number', 'name', 'subject'],
    ticket_reply: ['ticket_number', 'name', 'shop'],
    user_registered: ['name', 'shop', ''],
    password_reset: ['name', 'shop', ''],
    back_in_stock: ['product_name', 'name', 'shop'],
    contact_message: ['name', 'phone', 'message_short']
};

export function getSmsEvents() {
    try {
        return db.prepare(`SELECT * FROM sms_events ORDER BY rowid`).all();
    } catch {
        return [];
    }
}

export function getSmsEvent(key) {
    try {
        return db.prepare(`SELECT * FROM sms_events WHERE event_key = ?`).get(key) || null;
    } catch {
        return null;
    }
}

/** Validate + persist one event row from the admin panel. */
export function updateSmsEvent(key, patch = {}) {
    const row = getSmsEvent(key);
    if (!row) return null;
    const enabled = (patch.enabled === 'فعال' || patch.enabled === 1 || patch.enabled === '1' || patch.enabled === true) ? 1
        : (patch.enabled === 'غیرفعال' || patch.enabled === 0 || patch.enabled === '0' || patch.enabled === false) ? 0
        : row.enabled;
    const target = ['customer', 'admin', 'custom'].includes(patch.target) ? patch.target : row.target;
    const custom_phone = patch.custom_phone !== undefined ? String(patch.custom_phone || '').slice(0, 32) : row.custom_phone;
    const template = patch.template !== undefined ? String(patch.template || '').trim().slice(0, 190) : row.template;
    const body = patch.body !== undefined ? String(patch.body || '').slice(0, 1000) : row.body;
    db.prepare(`UPDATE sms_events SET enabled = ?, target = ?, custom_phone = ?, template = ?, body = ?, updated_at = datetime('now') WHERE event_key = ?`)
        .run(enabled, target, custom_phone, template, body, key);
    return getSmsEvent(key);
}

/**
 * Fire a configured event. Never throws — a broken SMS must not break the
 * customer flow. Resolves the recipient from the row's target:
 *   customer → ctx.phone   |   admin → settings sms_admin_phone   |   custom → row.custom_phone
 */
export function fireSmsEvent(key, vars = {}, ctx = {}) {
    (async () => {
        try {
            const row = getSmsEvent(key);
            if (!row || !row.enabled) return;
            const shop = getSetting('site_name', 'فروشگاه');
            const allVars = { shop, ...vars };
            let phone = '';
            if (row.target === 'admin') phone = String(getSetting('sms_admin_phone', '')).trim();
            else if (row.target === 'custom') phone = String(row.custom_phone || '').trim();
            else phone = String(ctx.phone || '').trim();
            if (!phone) { writeLog('-', key, 'event', 'skipped', 'شماره گیرنده پیدا نشد'); return; }
            const tpl = String(row.template || '').trim();
            if (tpl) {
                // Lookup template: tokens are the event's canonical variables.
                const tokenVars = (EVENT_TOKENS[key] || []).map(k => (k && allVars[k] !== undefined ? String(allVars[k]) : ''));
                await sendTemplate(phone, tpl, tokenVars, key);
            } else {
                await sendText(phone, fill(row.body, allVars), key);
            }
        } catch (e) { console.error(`[sms] event ${key} error:`, e && e.message); }
    })();
}

const STATUS_FA = {
    pending: 'در انتظار بررسی', confirmed: 'تایید شده', shipping: 'در حال ارسال', delivered: 'تحویل شده', cancelled: 'لغو شده',
    paid: 'پرداخت شده', failed: 'ناموفق', refunded: 'بازگشت وجه', awaiting_review: 'در انتظار تایید پرداخت'
};
export const statusLabel = (s) => STATUS_FA[s] || s;

function amount(n) { return String(Math.round(Number(n) || 0)); }

function faDate() {
    try {
        return new Intl.DateTimeFormat('fa-IR', { dateStyle: 'short' }).format(new Date());
    } catch { return ''; }
}

/** Fire-and-forget notification after an order is created (customer + admin events). */
export function notifyOrderCreated(order) {
    const vars = { name: order.customer_name || '', order_number: order.order_number, total: amount(order.total), date: faDate() };
    fireSmsEvent('order_new', vars, { phone: order.customer_phone });
    fireSmsEvent('order_admin', vars, {});
}

/** Fire-and-forget notification when an order's status changes (customer). */
export function notifyOrderStatus(orderId, statusKey) {
    (async () => {
        try {
            const o = db.prepare(`SELECT order_number, customer_name, customer_phone FROM orders WHERE id = ?`).get(orderId);
            if (!o) return;
            const vars = { name: o.customer_name || '', order_number: o.order_number, status: statusLabel(statusKey) };
            if (statusKey === 'cancelled') fireSmsEvent('order_cancelled', vars, { phone: o.customer_phone });
            else if (statusKey === 'shipping') {
                // MP-ADMIN 2026-12-12: رویداد اختصاصی «ارسال سفارش»
                fireSmsEvent('order_shipped', { ...vars, tracking_url: getSetting('site_url', '') + '/account' }, { phone: o.customer_phone });
                fireSmsEvent('order_status', vars, { phone: o.customer_phone });
            }
            else fireSmsEvent('order_status', vars, { phone: o.customer_phone });
        } catch (e) { console.error('[sms] status notify error:', e && e.message); }
    })();
}

/** Fire-and-forget notification when the PAYMENT status changes (customer). */
export function notifyOrderPayment(orderId, paymentStatus) {
    (async () => {
        try {
            const o = db.prepare(`SELECT order_number, customer_name, customer_phone FROM orders WHERE id = ?`).get(orderId);
            if (!o) return;
            fireSmsEvent('payment_status', {
                name: o.customer_name || '', order_number: o.order_number, status: statusLabel(paymentStatus)
            }, { phone: o.customer_phone });
        } catch (e) { console.error('[sms] payment notify error:', e && e.message); }
    })();
}

/** New ticket created (notify the shop admin). */
export function notifyTicketCreated(ticket) {
    fireSmsEvent('ticket_new', {
        ticket_number: ticket.ticket_number, name: ticket.customer_name || '', subject: String(ticket.subject || '').slice(0, 60)
    }, {});
}

/** Admin replied to a ticket (notify the customer). */
export function notifyTicketReply(ticket) {
    fireSmsEvent('ticket_reply', {
        ticket_number: ticket.ticket_number, name: ticket.customer_name || ''
    }, { phone: ticket.customer_phone });
}

/** Welcome SMS after a successful registration. */
export function notifyUserRegistered(user) {
    fireSmsEvent('user_registered', { name: user.full_name || '' }, { phone: user.phone });
}

/** New contact-form message (notify the shop admin). */
export function notifyContactMessage(msg) {
    fireSmsEvent('contact_message', {
        name: msg.name || '', phone: msg.phone || '', message_short: String(msg.body || '').replace(/\s+/g, ' ').slice(0, 50)
    }, {});
}

/** Remaining credit (Kavenegar account/info — or generic provider probe). */
export async function accountInfo() {
    if (!getSmsKey()) return { ok: false, message: 'کلید API وارد نشده است' };
    if (smsProvider() === 'generic') {
        // Generic providers have no standard credit endpoint — report connection state only.
        return { ok: true, provider: 'generic', message: 'سرویس‌دهنده عمومی فعال است (اعتبار توسط پنل سرویس‌دهنده بررسی می‌شود)' };
    }
    const r = await callKavenegar('account/info', {});
    if (r.ok && r.entries) {
        const ent = Array.isArray(r.entries) ? r.entries[0] : null;
        return { ok: true, provider: 'kavenegar', credit: ent ? ent.credit : null, raw: r.detail };
    }
    return { ok: r.ok, provider: 'kavenegar', message: r.detail || r.message };
}

/** Fire-and-forget: password changed / reset confirmation (customer). */
export function notifyPasswordReset(user) {
    if (!user) return;
    fireSmsEvent('password_reset', { name: user.full_name || '' }, { phone: user.phone });
}

/**
 * MP-ADMIN 2026-12-12: ارسال گروهی — sequential send with per-item logs and
 * a hard cap; used by the admin SMS panel with the customer-consent checklist.
 * Returns a per-number report; never throws.
 */
export async function sendBulk(phones, message) {
    const list = [...new Set((Array.isArray(phones) ? phones : String(phones || '').split(/[\s,;\n]+/))
        .map(p => toApiPhone(p)).filter(p => /^09\d{9}$/.test(p)))].slice(0, 100);
    if (!list.length) return { ok: false, message: 'هیچ شماره موبایل معتبری (09xxxxxxxxx) یافت نشد', results: [] };
    if (!String(message || '').trim()) return { ok: false, message: 'متن پیامک خالی است', results: [] };
    const results = [];
    for (const p of list) {
        const r = await sendText(p, String(message).slice(0, 500), 'bulk');
        results.push({ phone: p, ok: !!r.ok, skipped: !!r.skipped, detail: r.detail || r.message || '' });
        await new Promise(res => setTimeout(res, 120)); // rate-limit friendliness
    }
    const sent = results.filter(r => r.ok).length;
    return { ok: sent > 0, total: list.length, sent, failed: results.length - sent, results };
}
