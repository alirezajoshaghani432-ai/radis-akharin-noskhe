/**
 * =====================================================================
 *  discounts (2026-12-12) — لایه منطق کدهای تخفیف (مشترک بین ادمین و سفارش)
 * =====================================================================
 *  قوانین کد: percent (٪) | fixed (تومان)، سقف تعداد استفاده، حداقل مبلغ
 *  سبد، بازه شروع/پایان، فعال/غیرفعال. هیچ تخفیفی «اعتماد به کلاینت»
 *  اعمال نمی‌شود — هر بار در سرور اعتبارسنجی و مبلغ واقعی محاسبه می‌شود.
 * =====================================================================
 */
import db from '../db/index.js';

function normalizeCode(code) {
    return String(code || '').trim().toUpperCase().slice(0, 64);
}

/**
 * اعتبارسنجی کامل یک کد برای مبلغ مشخص. خروجی همیشه از نوع مشخص؛
 * { ok: true, code, type, value, amount } یا { ok: false, message }.
 */
export function validateDiscountCode(rawCode, subtotal) {
    const code = normalizeCode(rawCode);
    const sub = Math.max(0, Math.round(Number(subtotal) || 0));
    if (!code) return { ok: false, message: 'کد تخفیف را وارد کنید' };
    const row = db.prepare(`SELECT * FROM discount_codes WHERE code = ?`).get(code);
    if (!row) return { ok: false, message: 'کد تخفیف معتبر نیست' };
    if (!row.is_active) return { ok: false, message: 'این کد تخفیف غیرفعال است' };
    const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
    if (row.starts_at && String(row.starts_at) > now) return { ok: false, message: 'این کد هنوز فعال نشده است' };
    if (row.ends_at && String(row.ends_at) < now) return { ok: false, message: 'این کد تخفیف منقضی شده است' };
    if (row.max_uses > 0 && row.used_count >= row.max_uses) return { ok: false, message: 'ظرفیت استفاده از این کد تکمیل شده است' };
    if (sub < (row.min_subtotal || 0)) {
        return { ok: false, message: `حداقل مبلغ سبد برای این کد ${new Intl.NumberFormat('fa-IR').format(row.min_subtotal)} تومان است` };
    }
    let amount = 0;
    if (row.type === 'percent') {
        amount = Math.round(sub * Math.min(100, Math.max(0, row.value)) / 100);
    } else {
        amount = Math.min(Math.max(0, row.value), sub); // تخفیف ثابت هرگز از مبلغ سبد بیشتر نمی‌شود
    }
    return { ok: true, code: row.code, id: row.id, type: row.type, value: row.value, amount, description: row.description || '' };
}

/** ثبت یک استفاده واقعی (فقط بعد از ثبت موفق سفارش صدا زده می‌شود). */
export function consumeDiscountCode(code) {
    try {
        db.prepare(`UPDATE discount_codes SET used_count = used_count + 1 WHERE code = ?`).run(normalizeCode(code));
    } catch (e) { /* مصرف نباید ثبت سفارش را بشکند */ }
}
