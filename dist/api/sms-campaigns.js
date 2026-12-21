// =====================================================================
//  SMS Campaigns API (2026-12-20) — پیامک گروهی و کمپین‌های پیامکی
//  Mount: app.route('/api/admin', smsCampaignsApi)  →  /api/admin/sms-campaigns/*
//  دسترسی: همان بخش پنل پیامک (/admin/sms) — نقش‌هایی که SMS دارند.
//  همهٔ داده‌ها از دیتابیس واقعی؛ هیچ دادهٔ نمایشی وجود ندارد.
// =====================================================================
import { Hono } from 'hono';
import db from '../db/index.js';
import { adminRoleRequired } from '../middleware/auth.js';
import { logActivity } from '../utils/helpers.js';
import { sendText } from '../utils/sms.js';
import {
    AUDIENCE_GROUPS, CAMPAIGN_VARS, campaignSettings, saveCampaignSettings,
    resolveAudience, campaignSummary, campaignCredit,
    createCampaign, updateCampaign, getCampaign, listCampaigns, deleteCampaign,
    previewCampaign, confirmCampaign, pauseCampaign, resumeCampaign, cancelCampaign,
    campaignReport, listRecipients,
    listTemplates, saveTemplate, deleteTemplate,
    listContacts, upsertContact, deleteContact, importContacts,
    exportContactsCsv, exportRecipientsCsv, optOutPhone, normalizePhone, smsParts,
    fillCampaignVars
} from '../utils/sms-campaigns.js';

const api = new Hono();
const bad = (c, msg, code = 400) => c.json({ success: false, message: msg, code }, code);
const guard = adminRoleRequired(); // هر نقش مدیر؛ بخش‌بندی در middleware اصلی سرور انجام می‌شود
const pageParams = (c) => {
    let page = parseInt(c.req.query('page') || '1', 10);
    let limit = parseInt(c.req.query('limit') || '20', 10);
    if (!Number.isFinite(page) || page < 1) page = 1;
    if (!Number.isFinite(limit) || limit < 1) limit = 20;
    if (limit > 100) limit = 100;
    return { page, limit, offset: (page - 1) * limit };
};

// ---------------------------------------------------------------------
// داشبورد + تنظیمات کمپین + گروه‌ها + متغیرها
// ---------------------------------------------------------------------
api.get('/sms-campaigns/summary', guard, async (c) => {
    const summary = campaignSummary();
    const cr = await campaignCredit();
    return c.json({ success: true, data: { ...summary, credit: cr.ok ? cr.credit : null, credit_message: cr.ok ? '' : cr.message }, code: 200 });
});

api.get('/sms-campaigns/meta', guard, (c) => {
    return c.json({
        success: true,
        data: {
            groups: Object.entries(AUDIENCE_GROUPS).map(([key, v]) => ({ key, label: v.label, icon: v.icon })),
            vars: CAMPAIGN_VARS,
            order_statuses: [
                { key: 'pending', label: 'در انتظار پرداخت' }, { key: 'confirmed', label: 'تایید شده' },
                { key: 'shipping', label: 'ارسال شده' }, { key: 'delivered', label: 'تکمیل شده' }, { key: 'cancelled', label: 'لغو شده' }
            ]
        }, code: 200
    });
});

api.get('/sms-campaigns/settings', guard, (c) => c.json({ success: true, data: campaignSettings(), code: 200 }));
api.put('/sms-campaigns/settings', guard, async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const user = c.get('user');
    const next = saveCampaignSettings(body);
    logActivity({ user_id: user.id, user_name: user.full_name, action: 'update', entity_type: 'sms_campaign_settings', details: body });
    return c.json({ success: true, data: next, message: 'تنظیمات کمپین ذخیره شد', code: 200 });
});

// ---------------------------------------------------------------------
// قالب‌های آماده
// ---------------------------------------------------------------------
api.get('/sms-campaigns/templates', guard, (c) => c.json({ success: true, data: listTemplates(), code: 200 }));
api.post('/sms-campaigns/templates', guard, async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const r = saveTemplate(body);
    if (!r.ok) return bad(c, r.message);
    return c.json({ success: true, data: r, message: 'قالب ذخیره شد', code: 200 });
});
api.delete('/sms-campaigns/templates/:id', guard, (c) => {
    const r = deleteTemplate(parseInt(c.req.param('id') || '0', 10));
    if (!r.ok) return bad(c, r.message);
    return c.json({ success: true, message: 'قالب حذف شد', code: 200 });
});

// ---------------------------------------------------------------------
// لیست کمپین‌ها + ساخت/ویرایش/حذف
// ---------------------------------------------------------------------
api.get('/sms-campaigns', guard, (c) => {
    const { page, limit } = pageParams(c);
    const status = String(c.req.query('status') || '');
    return c.json({ success: true, data: listCampaigns(page, limit, status), code: 200 });
});

api.post('/sms-campaigns', guard, async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const user = c.get('user');
    const r = createCampaign(body, user);
    if (!r.ok) return bad(c, r.message);
    return c.json({ success: true, data: { id: r.id }, message: 'کمپین به‌صورت پیش‌نویس ذخیره شد', code: 200 });
});

// ---------------------------------------------------------------------
// دفترچه مخاطبان
// ---------------------------------------------------------------------
api.get('/sms-campaigns/contacts', guard, (c) => {
    const { page, limit } = pageParams(c);
    return c.json({
        success: true,
        data: listContacts({ q: String(c.req.query('q') || ''), tag: String(c.req.query('tag') || ''), page, limit }),
        code: 200
    });
});

api.post('/sms-campaigns/contacts', guard, async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const user = c.get('user');
    const r = upsertContact({
        phone: body.phone, name: body.name, tag: body.tag,
        marketing_optin: body.marketing_optin === undefined ? null : body.marketing_optin,
        note: body.note, source: 'manual'
    });
    if (!r.ok) return bad(c, r.message);
    logActivity({ user_id: user.id, user_name: user.full_name, action: r.updated ? 'update' : 'create', entity_type: 'sms_contact', entity_id: r.id });
    return c.json({ success: true, message: r.updated ? 'مخاطب به‌روزرسانی شد' : 'مخاطب اضافه شد', code: 200 });
});

api.put('/sms-campaigns/contacts/:id', guard, async (c) => {
    const id = parseInt(c.req.param('id') || '0', 10);
    const row = db.prepare(`SELECT * FROM sms_contacts WHERE id = ?`).get(id);
    if (!row) return bad(c, 'مخاطب پیدا نشد', 404);
    const body = await c.req.json().catch(() => ({}));
    const r = upsertContact({
        phone: body.phone !== undefined ? body.phone : row.phone,
        name: body.name !== undefined ? body.name : row.name,
        tag: body.tag !== undefined ? body.tag : row.tag,
        marketing_optin: body.marketing_optin !== undefined ? body.marketing_optin : row.marketing_optin,
        note: body.note !== undefined ? body.note : row.note,
        source: row.source
    });
    if (!r.ok) return bad(c, r.message);
    return c.json({ success: true, message: 'مخاطب ذخیره شد', code: 200 });
});

api.delete('/sms-campaigns/contacts/:id', guard, (c) => {
    const r = deleteContact(parseInt(c.req.param('id') || '0', 10));
    if (!r.ok) return bad(c, r.message);
    return c.json({ success: true, message: 'مخاطب حذف شد', code: 200 });
});

api.post('/sms-campaigns/contacts/import', guard, async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const user = c.get('user');
    const r = importContacts(String(body.csv || ''), 'import');
    logActivity({ user_id: user.id, user_name: user.full_name, action: 'create', entity_type: 'sms_contact_import', details: r });
    return c.json({ success: true, data: r, message: `ورود انجام شد: ${r.imported} جدید، ${r.updated} به‌روزرسانی، ${r.invalid} نامعتبر`, code: 200 });
});

api.get('/sms-campaigns/contacts/export', guard, (c) => {
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', 'attachment; filename="sms-contacts.csv"');
    return c.body(exportContactsCsv());
});

api.post('/sms-campaigns/contacts/optout', guard, async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const user = c.get('user');
    const r = optOutPhone(body.phone, String(body.note || 'درخواست لغو دریافت پیامک تبلیغاتی'));
    if (!r.ok) return bad(c, r.message);
    logActivity({ user_id: user.id, user_name: user.full_name, action: 'update', entity_type: 'sms_contact_optout', details: { phone: normalizePhone(body.phone) } });
    return c.json({ success: true, message: 'این شماره به فهرست عدم دریافت پیامک تبلیغاتی اضافه شد', code: 200 });
});


api.get('/sms-campaigns/:id', guard, (c) => {
    const rep = campaignReport(parseInt(c.req.param('id') || '0', 10));
    if (!rep) return bad(c, 'کمپین پیدا نشد', 404);
    return c.json({ success: true, data: rep, code: 200 });
});

api.put('/sms-campaigns/:id', guard, async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const user = c.get('user');
    const r = updateCampaign(parseInt(c.req.param('id') || '0', 10), body, user);
    if (!r.ok) return bad(c, r.message, r.message && r.message.includes('قابل ویرایش') ? 409 : 400);
    return c.json({ success: true, message: 'کمپین ذخیره شد', code: 200 });
});

api.delete('/sms-campaigns/:id', guard, (c) => {
    const user = c.get('user');
    const r = deleteCampaign(parseInt(c.req.param('id') || '0', 10), user);
    if (!r.ok) return bad(c, r.message);
    return c.json({ success: true, message: 'کمپین حذف شد', code: 200 });
});

// ---------------------------------------------------------------------
// پیش‌نمایش مخاطبان / تأیید و ارسال / توقف / ادامه / لغو / ارسال آزمایشی
// ---------------------------------------------------------------------
api.post('/sms-campaigns/:id/preview', guard, (c) => {
    const r = previewCampaign(parseInt(c.req.param('id') || '0', 10));
    if (!r.ok) return bad(c, r.message, 404);
    return c.json({ success: true, data: r.data, code: 200 });
});

api.post('/sms-campaigns/:id/confirm', guard, async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const user = c.get('user');
    const r = await confirmCampaign(parseInt(c.req.param('id') || '0', 10), {
        confirm_count: body.confirm_count !== undefined ? Number(body.confirm_count) : null,
        mode: body.mode === 'scheduled' ? 'scheduled' : 'now',
        scheduled_at: body.scheduled_at || null
    }, user);
    if (!r.ok) return bad(c, r.message, r.code || 400);
    return c.json({ success: true, data: r.data, message: r.data.mode === 'scheduled' ? 'کمپین زمان‌بندی شد' : 'ارسال کمپین آغاز شد', code: 200 });
});

api.post('/sms-campaigns/:id/pause', guard, (c) => {
    const r = pauseCampaign(parseInt(c.req.param('id') || '0', 10), c.get('user'));
    if (!r.ok) return bad(c, r.message);
    return c.json({ success: true, message: 'کمپین متوقف شد — از همین‌جا قابل ادامه است', code: 200 });
});

api.post('/sms-campaigns/:id/resume', guard, (c) => {
    const r = resumeCampaign(parseInt(c.req.param('id') || '0', 10), c.get('user'));
    if (!r.ok) return bad(c, r.message);
    return c.json({ success: true, message: 'ادامهٔ ارسال از سر گرفته شد', code: 200 });
});

api.post('/sms-campaigns/:id/cancel', guard, (c) => {
    const r = cancelCampaign(parseInt(c.req.param('id') || '0', 10), c.get('user'));
    if (!r.ok) return bad(c, r.message);
    return c.json({ success: true, message: 'کمپین لغو شد؛ مخاطبان ارسال‌نشده رد شدند', code: 200 });
});

/** ارسال آزمایشی متن کمپین با متغیرهای نمونه به یک شمارهٔ آزمایشی (قبل از تأیید). */
api.post('/sms-campaigns/:id/send-test', guard, async (c) => {
    const id = parseInt(c.req.param('id') || '0', 10);
    const camp = getCampaign(id);
    if (!camp) return bad(c, 'کمپین پیدا نشد', 404);
    const body = await c.req.json().catch(() => ({}));
    const phone = normalizePhone(body.phone);
    if (!/^09\d{9}$/.test(phone)) return bad(c, 'شماره آزمایشی معتبر نیست (09xxxxxxxxx)');
    const vars = {};
    CAMPAIGN_VARS.forEach((v) => { vars[v.key] = body.vars && body.vars[v.key] ? String(body.vars[v.key]) : v.sample; });
    const text = fillCampaignVars(camp.body, vars);
    const r = await sendText(phone, text, 'campaign_test');
    if (!r.ok) return bad(c, 'ارسال آزمایشی ناموفق: ' + ((r.detail || r.message || '') + (r.hint ? ' (' + r.hint + ')' : '')), 502);
    return c.json({ success: true, message: 'پیامک آزمایشی ارسال شد', data: { text, parts: smsParts(text).parts }, code: 200 });
});

// ---------------------------------------------------------------------
// گزارش مخاطبان هر کمپین
// ---------------------------------------------------------------------
api.get('/sms-campaigns/:id/recipients', guard, (c) => {
    const id = parseInt(c.req.param('id') || '0', 10);
    if (!getCampaign(id)) return bad(c, 'کمپین پیدا نشد', 404);
    const { page, limit } = pageParams(c);
    return c.json({
        success: true,
        data: listRecipients(id, { page, limit, status: String(c.req.query('status') || ''), q: String(c.req.query('q') || '') }),
        code: 200
    });
});

api.get('/sms-campaigns/:id/recipients/export', guard, (c) => {
    const id = parseInt(c.req.param('id') || '0', 10);
    const csv = exportRecipientsCsv(id);
    if (csv === null) return bad(c, 'کمپین پیدا نشد', 404);
    const camp = getCampaign(id);
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', `attachment; filename="sms-campaign-${id}-report.csv"`);
    return c.body(csv);
});

export default api;
