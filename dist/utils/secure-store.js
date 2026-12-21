/**
 * =====================================================================
 *  secure-store (2026-12-12) — رمزنگاری اطلاعات حساس در دیتابیس
 * =====================================================================
 *  کلیدهای API پنل پیامک و Google Search Console با AES-256-GCM رمزنگاری
 *  می‌شوند و فقط به‌صورت ciphertext در جدول settings ذخیره می‌شوند.
 *  کلید رمزنگاری از JWT_SECRET (متغیر محیطی، هرگز در کد) با scrypt مشتق
 *  می‌شود؛ بنابراین secrets در کد سمت کاربر یا فایل‌ها ظاهر نمی‌شوند.
 *
 *  قالب ذخیره:  enc:v1:<iv_b64>:<tag_b64>:<data_b64>
 *  مقدار بدون پیشوند enc:v1: یعنی «متن خام قدیمی» و در اولین استفاده
 *  خودکار رمزنگاری می‌شود (migration شفاف).
 * =====================================================================
 */
import crypto from 'node:crypto';

const PREFIX = 'enc:v1:';

function masterKey() {
    const secret = process.env.JWT_SECRET || 'netcorepro-dev-fallback-do-not-use-in-production';
    return crypto.scryptSync(secret, 'ncp-secure-store-v1', 32);
}

/** رمزنگاری متن → رشته امن برای ذخیره در دیتابیس. */
export function encryptSecret(plain) {
    const text = String(plain == null ? '' : plain);
    if (!text) return '';
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', masterKey(), iv);
    const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return PREFIX + iv.toString('base64') + ':' + tag.toString('base64') + ':' + data.toString('base64');
}

/** رمزگشایی — ورودی نامعتبر ⇒ null (هرگز throw نمی‌کند). */
export function decryptSecret(stored) {
    const raw = String(stored == null ? '' : stored);
    if (!raw.startsWith(PREFIX)) return null; // not encrypted (legacy plain value)
    try {
        const [ivB64, tagB64, dataB64] = raw.slice(PREFIX.length).split(':');
        const decipher = crypto.createDecipheriv('aes-256-gcm', masterKey(), Buffer.from(ivB64, 'base64'));
        decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
        const out = Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]);
        return out.toString('utf8');
    } catch {
        return null;
    }
}

/** آیا مقدار ذخیره‌شده رمزنگاری شده است؟ */
export function isEncrypted(stored) {
    return String(stored || '').startsWith(PREFIX);
}

/**
 * خواندن امن یک setting حساس: مقدار رمزنگاری‌شده را باز می‌کند؛
 * اگر مقدار قدیمیِ متنِ خام بود، همان را برمی‌گرداند (برای migration).
 */
export function readSecretSetting(getSettingFn, key) {
    const stored = String(getSettingFn(key, ''));
    if (!stored) return '';
    const dec = decryptSecret(stored);
    return dec !== null ? dec : stored;
}

/**
 * ذخیره امن یک setting حساس (همیشه ciphertext می‌نویسد).
 * اگر مقدار شامل «••» باشد یعنی مقدار ماسک‌شده از فرم آمده — دست‌نخورده می‌ماند.
 */
export function writeSecretSetting(setSettingFn, key, plain) {
    const text = String(plain == null ? '' : plain).trim();
    if (!text || text.includes('••')) return false;
    setSettingFn(key, encryptSecret(text));
    return true;
}

/** نمایش امن برای فرانت‌اند: هرگز خود مقدار را نشان نمی‌دهد. */
export function maskSecretStatus(stored) {
    const raw = String(stored || '');
    if (!raw) return { set: false, encrypted: false };
    const dec = decryptSecret(raw);
    const plain = dec !== null ? dec : raw;
    return {
        set: plain.length > 0,
        encrypted: isEncrypted(raw),
        tail: plain.length > 4 ? '••••' + plain.slice(-4) : '••••',
        length: plain.length
    };
}
