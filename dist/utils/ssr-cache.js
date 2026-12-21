/**
 * SSR HTML cache registry (2026-12-12).
 * cachedHtml() در server.js از این رجیستری استفاده می‌کند تا پنل ادمین
 * بتواند کش صفحات را بدون ری‌استارت سرور پاک کند (پنل ابزارها).
 */
const registry = new Map(); // name -> { map: Map, ttlMs }

export function registerCache(name, ttlMs) {
    if (!registry.has(name)) registry.set(name, { map: new Map(), ttlMs });
    return registry.get(name);
}

export function cacheGet(name, key) {
    const c = registry.get(name);
    if (!c) return undefined;
    const hit = c.map.get(key);
    if (!hit) return undefined;
    if (Date.now() - hit.at > c.ttlMs) { c.map.delete(key); return undefined; }
    return hit.value;
}

export function cacheSet(name, key, value) {
    const c = registry.get(name);
    if (!c) return;
    c.map.set(key, { value, at: Date.now() });
}

/** پاک‌سازی کش(های) SSR — خروجی: تعداد کلیدهای پاک‌شده به تفکیک. */
export function cacheClearAll() {
    const report = {};
    for (const [name, c] of registry) {
        report[name] = c.map.size;
        c.map.clear();
    }
    return report;
}

export function cacheStats() {
    const out = {};
    for (const [name, c] of registry) out[name] = { entries: c.map.size, ttlMs: c.ttlMs };
    return out;
}
