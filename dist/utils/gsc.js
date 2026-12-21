/**
 * =====================================================================
 *  Google Search Console (MP-ADMIN 2026-12-12) — اتصال واقعی به API رسمی
 * =====================================================================
 *  OAuth 2.0 (offline refresh token) + Search Console API v3:
 *    • sites.list        فهرست property ها
 *    • searchAnalytics   کلیک/ایمپرشن/CTR/میانگین رتبه + ابعاد page/query
 *    • sitemaps.list     وضعیت سایت‌مپ‌ها
 *    • urlInspection     بررسی وضعیت ایندکس یک URL (API رسمی index:inspect)
 *
 *  ⚠️ هیچ داده ساختگی تولید نمی‌شود؛ هر خروجی یا پاسخ واقعی گوگل است یا
 *  خطای وضعیت اتصال. کلید client_secret و refresh_token رمزنگاری‌شده
 *  (AES-256-GCM) در settings ذخیره می‌شوند و هرگز به مرورگر نمی‌روند.
 * =====================================================================
 */
import { getSetting, setSetting } from './helpers.js';
import { readSecretSetting, writeSecretSetting } from './secure-store.js';

const AUTH_BASE = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SC_API = 'https://searchconsole.googleapis.com';
const SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly https://www.googleapis.com/auth/siteverification.verify_only';

export const GSC_SETTINGS = {
    clientId: 'gsc_client_id',
    clientSecret: 'gsc_client_secret_enc',
    refreshToken: 'gsc_refresh_token_enc',
    property: 'gsc_property',
    connectedAt: 'gsc_connected_at',
    lastCheck: 'gsc_last_check'
};

function redirectUri(origin) {
    return String(origin || '').replace(/\/+$/, '') + '/api/admin/gsc/oauth/callback';
}

/** وضعیت اتصال برای UI — هرگز مقادیر محرمانه را برنمی‌گرداند. */
export function gscStatus(origin) {
    const clientId = String(getSetting('gsc_client_id', '')).trim();
    const secret = readSecretSetting((k) => getSetting(k, ''), GSC_SETTINGS.clientSecret);
    const refresh = readSecretSetting((k) => getSetting(k, ''), GSC_SETTINGS.refreshToken);
    const property = String(getSetting('gsc_property', '')).trim();
    const configured = !!(clientId && secret);
    const connected = !!(configured && refresh);
    return {
        configured,
        connected,
        clientId: clientId || '',
        clientSecretMasked: secret ? '••••' + secret.slice(-4) : '',
        property,
        redirectUri: redirectUri(origin),
        connectedAt: getSetting('gsc_connected_at', ''),
        lastCheck: getSetting('gsc_last_check', ''),
        missing: [
            !clientId && 'Client ID گوگل',
            !secret && 'Client Secret گوگل',
        ].filter(Boolean),
        setupSteps: [
            'در Google Cloud Console یک پروژه بسازید و API «Search Console API» را فعال کنید.',
            'در بخش OAuth consent screen، نوع External و کاربر مالک سایت را اضافه کنید.',
            'Credentials → Create OAuth client ID → نوع Web application',
            'Authorized redirect URI را دقیقاً برابر مقدار «Redirect URI» همین صفحه قرار دهید.',
            'Client ID و Client Secret را ذخیره کنید و روی «اتصال حساب گوگل» بزنید.',
            'پس از تأیید گوگل، یک Property را انتخاب کنید و گزارش‌ها را ببینید.'
        ]
    };
}

/** ذخیره تنظیمات اتصال (client secret همیشه رمزنگاری‌شده). */
export function saveGscConfig({ clientId, clientSecret }) {
    let saved = 0;
    if (clientId !== undefined && String(clientId).trim()) {
        setSetting('gsc_client_id', String(clientId).trim());
        saved++;
    }
    if (clientSecret !== undefined && String(clientSecret).trim() && !String(clientSecret).includes('••')) {
        writeSecretSetting(setSetting, GSC_SETTINGS.clientSecret, String(clientSecret).trim());
        saved++;
    }
    return saved;
}

/** آدرس صفحه رضایت گوگل برای شروع OAuth. */
export function gscAuthorizeUrl(origin) {
    const clientId = String(getSetting('gsc_client_id', '')).trim();
    if (!clientId) return null;
    const u = new URL(AUTH_BASE);
    u.searchParams.set('client_id', clientId);
    u.searchParams.set('redirect_uri', redirectUri(origin));
    u.searchParams.set('response_type', 'code');
    u.searchParams.set('scope', SCOPE);
    u.searchParams.set('access_type', 'offline');
    u.searchParams.set('prompt', 'consent');
    u.searchParams.set('include_granted_scopes', 'true');
    return u.toString();
}

async function tokenFetch(params) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
        const res = await fetch(TOKEN_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams(params),
            signal: ctrl.signal
        });
        const json = await res.json().catch(() => null);
        if (!res.ok) {
            return { ok: false, detail: `[google-oauth HTTP ${res.status}] ${(json && (json.error_description || json.error)) || res.statusText}` };
        }
        return { ok: true, data: json };
    } catch (e) {
        return { ok: false, detail: '[google-oauth] ' + ((e && e.message) || 'network error') };
    } finally {
        clearTimeout(timer);
    }
}

/** تبادل code با توکن‌ها (callback). refresh_token رمزنگاری‌شده ذخیره می‌شود. */
export async function gscExchangeCode(code, origin) {
    const clientId = String(getSetting('gsc_client_id', '')).trim();
    const clientSecret = readSecretSetting((k) => getSetting(k, ''), GSC_SETTINGS.clientSecret);
    if (!clientId || !clientSecret) return { ok: false, detail: 'Client ID/Secret ذخیره نشده است' };
    const r = await tokenFetch({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri(origin),
        grant_type: 'authorization_code'
    });
    if (!r.ok) return r;
    const d = r.data || {};
    if (!d.refresh_token) return { ok: false, detail: 'گوگل refresh_token برنگرداند — دوباره با prompt=consent امتحان کنید' };
    writeSecretSetting(setSetting, GSC_SETTINGS.refreshToken, d.refresh_token);
    setSetting('gsc_connected_at', new Date().toISOString().slice(0, 19).replace('T', ' '));
    return { ok: true, email_hint: d.id_token ? null : null };
}

async function accessToken() {
    const clientId = String(getSetting('gsc_client_id', '')).trim();
    const clientSecret = readSecretSetting((k) => getSetting(k, ''), GSC_SETTINGS.clientSecret);
    const refresh = readSecretSetting((k) => getSetting(k, ''), GSC_SETTINGS.refreshToken);
    if (!clientId || !clientSecret || !refresh) return { ok: false, detail: 'not_connected' };
    const r = await tokenFetch({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refresh,
        grant_type: 'refresh_token'
    });
    if (!r.ok) return r;
    return { ok: true, token: r.data.access_token };
}

/** فراخوانی عمومی API سرچ کنسول — پاسخ/خطای واقعی گوگل را برمی‌گرداند. */
async function gscApi(path, { method = 'GET', body = null } = {}) {
    const tok = await accessToken();
    if (!tok.ok) return { ok: false, status: 0, detail: tok.detail === 'not_connected' ? 'اتصال برقرار نیست' : tok.detail, notConnected: tok.detail === 'not_connected' };
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    try {
        const res = await fetch(SC_API + path, {
            method,
            headers: {
                'Authorization': 'Bearer ' + tok.token,
                'Content-Type': 'application/json'
            },
            body: body ? JSON.stringify(body) : undefined,
            signal: ctrl.signal
        });
        const json = await res.json().catch(() => null);
        if (!res.ok) {
            const msg = json && json.error ? (json.error.message || JSON.stringify(json.error)) : res.statusText;
            return { ok: false, status: res.status, detail: `[GSC HTTP ${res.status}] ${msg}`, data: json };
        }
        return { ok: true, data: json };
    } catch (e) {
        return { ok: false, status: 0, detail: '[GSC] ' + ((e && e.message) || 'network error') };
    } finally {
        clearTimeout(timer);
    }
}

export async function gscProperties() {
    const r = await gscApi('/webmasters/v3/sites');
    if (!r.ok) return r;
    return { ok: true, data: (r.data.siteEntry || []).map(s => ({ url: s.siteUrl, permission: s.permissionLevel })) };
}

export async function gscSelectProperty(siteUrl) {
    const u = String(siteUrl || '').trim();
    if (!/^sc-domain:|^https?:\/\//i.test(u)) return { ok: false, detail: 'فرمت Property معتبر نیست (sc-domain:example.com یا https://example.com/)' };
    setSetting('gsc_property', u);
    return { ok: true };
}

/**
 * گزارش عملکرد واقعی از searchAnalytics.
 * dims: [] | ['page'] | ['query'] — dates به فرمت YYYY-MM-DD
 */
export async function gscQuery({ startDate, endDate, dims = [], rowLimit = 250 }) {
    const property = String(getSetting('gsc_property', '')).trim();
    if (!property) return { ok: false, notConnected: true, detail: 'اتصال برقرار نیست — ابتدا Property را انتخاب کنید' };
    const today = new Date().toISOString().slice(0, 10);
    const s = /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? startDate : new Date(Date.now() - 28 * 864e5).toISOString().slice(0, 10);
    const e = /^\d{4}-\d{2}-\d{2}$/.test(endDate) ? endDate : today;
    const body = {
        startDate: s,
        endDate: e,
        dimensions: dims,
        rowLimit: Math.min(5000, Math.max(1, parseInt(rowLimit) || 250)),
        dataState: 'final'
    };
    const r = await gscApi('/webmasters/v3/sites/' + encodeURIComponent(property) + '/searchAnalytics/query', { method: 'POST', body });
    setSetting('gsc_last_check', new Date().toISOString().slice(0, 19).replace('T', ' '));
    if (!r.ok) return r;
    const rows = (r.data.rows || []).map(row => ({
        keys: row.keys,
        clicks: row.clicks || 0,
        impressions: row.impressions || 0,
        ctr: typeof row.ctr === 'number' ? +(row.ctr * 100).toFixed(2) : 0,
        position: typeof row.position === 'number' ? +row.position.toFixed(1) : 0
    }));
    const totals = rows.length ? {
        clicks: rows.reduce((s2, x) => s2 + x.clicks, 0),
        impressions: rows.reduce((s2, x) => s2 + x.impressions, 0),
        position: +(rows.reduce((s2, x) => s2 + x.position * (x.impressions || 1), 0) / Math.max(1, rows.reduce((s2, x) => s2 + (x.impressions || 1), 0))).toFixed(1)
    } : { clicks: 0, impressions: 0, position: 0 };
    totals.ctr = totals.impressions ? +((totals.clicks / totals.impressions) * 100).toFixed(2) : 0;
    return { ok: true, startDate: s, endDate: e, totals, rows };
}

export async function gscSitemaps() {
    const property = String(getSetting('gsc_property', '')).trim();
    if (!property) return { ok: false, notConnected: true, detail: 'اتصال برقرار نیست' };
    const r = await gscApi('/webmasters/v3/sites/' + encodeURIComponent(property) + '/sitemaps');
    if (!r.ok) return r;
    const list = (r.data.sitemap || []).map(s => ({
        path: s.path,
        lastSubmitted: s.lastSubmitted,
        lastDownloaded: s.lastDownloaded,
        type: s.type,
        isPending: s.isPending,
        warnings: s.warnings,
        errors: s.errors,
        submittedUrls: s.submittedContentPages ?? s.submitted,
        indexedUrls: s.indexedContentPages ?? s.indexed
    }));
    return { ok: true, data: list };
}

/** بررسی واقعی URL با API رسمی (URL Inspection). */
export async function gscInspectUrl(inspectionUrl) {
    const property = String(getSetting('gsc_property', '')).trim();
    if (!property) return { ok: false, notConnected: true, detail: 'اتصال برقرار نیست' };
    if (!/^https?:\/\//i.test(String(inspectionUrl || ''))) return { ok: false, detail: 'آدرس URL باید کامل باشد (https://...)' };
    const r = await gscApi('/v1/urlInspection/index:inspect', {
        method: 'POST',
        body: { inspectionUrl: String(inspectionUrl).trim(), siteUrl: property, languageCode: 'fa' }
    });
    if (!r.ok) return r;
    setSetting('gsc_last_check', new Date().toISOString().slice(0, 19).replace('T', ' '));
    const res = r.data.inspectionResult || {};
    const idx = res.indexStatusResult || {};
    return {
        ok: true,
        data: {
            verdict: res.verdict || 'UNKNOWN',
            robotsTxtState: idx.robotsTxtState,
            indexingState: idx.indexingState,
            lastCrawlTime: idx.lastCrawlTime,
            pageFetchState: idx.pageFetchState,
            googleCanonical: idx.googleCanonical && idx.googleCanonical.toString(),
            userCanonical: idx.userCanonical && idx.userCanonical.toString(),
            sitemap: idx.sitemap,
            referringUrls: idx.referringUrls,
            mobileUsability: res.mobileUsabilityResult ? res.mobileUsabilityResult.verdict : null,
            richResults: res.richResultsResult ? res.richResultsResult.verdict : null
        }
    };
}

export function gscDisconnect() {
    for (const k of ['gsc_refresh_token_enc', 'gsc_property', 'gsc_connected_at', 'gsc_last_check']) {
        try { setSetting(k, ''); } catch { /* */ }
    }
    return { ok: true };
}
