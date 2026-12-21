import { verifyToken } from '../utils/jwt.js';
import db from '../db/index.js';
// Methods that never change state — safe to authenticate from the SSR cookie.
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
function extractToken(c) {
    const auth = c.req.header('Authorization');
    if (auth && auth.startsWith('Bearer ')) {
        return auth.substring(7);
    }
    // Cookie fallback (used only so SSR pages can read the logged-in user).
    // For CSRF safety, the cookie is honored ONLY on safe/idempotent methods.
    // Any state-changing request (POST/PUT/DELETE/PATCH) MUST send the
    // Authorization: Bearer header, which a cross-site attacker cannot forge.
    const method = (c.req.method || 'GET').toUpperCase();
    if (!SAFE_METHODS.has(method))
        return null;
    const cookieHeader = c.req.header('Cookie') || '';
    const match = cookieHeader.match(/(?:^|;\s*)token=([^;]+)/);
    if (match)
        return decodeURIComponent(match[1]);
    return null;
}
export async function authOptional(c, next) {
    const token = extractToken(c);
    const user = token ? verifyToken(token) : null;
    c.set('user', user);
    await next();
}
export async function authRequired(c, next) {
    const token = extractToken(c);
    const user = token ? verifyToken(token) : null;
    if (!user) {
        return c.json({ success: false, message: 'احراز هویت لازم است', code: 401 }, 401);
    }
    c.set('user', user);
    await next();
}
export async function adminRequired(c, next) {
    const token = extractToken(c);
    const user = token ? verifyToken(token) : null;
    if (!user) {
        return c.json({ success: false, message: 'احراز هویت لازم است', code: 401 }, 401);
    }
    if (user.role !== 'admin') {
        return c.json({ success: false, message: 'دسترسی فقط برای مدیر', code: 403 }, 403);
    }
    c.set('user', user);
    await next();
}

// =====================================================================
//  MP-ADMIN (2026-12-12): نقش‌های مدیریتی و کنترل دسترسی
//  V4 (2026-12-12): نقش‌ها و بخش‌های مجاز اکنون از جدول admin_roles خوانده
//  می‌شوند (نقش سیستمی + نقش سفارشی مدیر). مقادیر ثابت زیر فقط fallback
//  هستند تا حتی اگر جدول در دسترس نبود، سامانه از کار نیفتد.
//  The role is read FRESH from the database on every check, so a role
//  change by the superadmin takes effect immediately (no stale JWT).
// =====================================================================
export const ADMIN_ROLES = {
    superadmin: 'مدیر کل',
    sales_manager: 'مدیر فروش',
    orders_operator: 'اپراتور سفارش‌ها',
    warehouse: 'مسئول انبار',
    products: 'مسئول محصولات',
    finance: 'مسئول مالی',
    support: 'مسئول پشتیبانی',
    seo_content: 'مدیر محتوا و سئو',
    // legacy keys kept working:
    products_old: 'مسئول محصولات (قدیمی)',
    orders: 'اپراتور سفارش‌ها'
};
// Fallback sections (used only if the admin_roles table is unavailable)
export const ROLE_SECTIONS = {
    superadmin: ['*'],
    sales_manager: ['/admin,/admin/orders,/admin/customers,/admin/discounts,/admin/finance,/admin/reports,/admin/sms,/admin/tasks,/admin/activity-logs'],
    orders_operator: ['/admin,/admin/orders,/admin/tasks,/admin/activity-logs'],
    warehouse: ['/admin,/admin/inventory,/admin/products,/admin/tasks,/admin/activity-logs'],
    products: ['/admin/products', '/admin/product-order', '/admin/pricing', '/admin/categories', '/admin/brands', '/admin/menu-builder', '/admin/banners', '/admin/home-slides', '/admin/inventory', '/admin/activity-logs'],
    finance: ['/admin,/admin/finance,/admin/orders,/admin/reports,/admin/tools,/admin/activity-logs'],
    support: ['/admin/tickets', '/admin/messages', '/admin/newsletter', '/admin/sms', '/admin/comments', '/admin/posts', '/admin/site-content', '/admin/home-pages', '/admin/tasks', '/admin/activity-logs'],
    seo_content: ['/admin/posts,/admin/comments,/admin/site-content,/admin/home-pages,/admin/home-slides,/admin/search-console,/admin/tools,/admin/tasks,/admin/activity-logs'],
    orders: ['/admin,/admin/orders,/admin/tasks,/admin/activity-logs']
};
const ROLE_FALLBACK_SECTIONS = {
    superadmin: ['*'],
    sales_manager: ['/admin', '/admin/orders', '/admin/customers', '/admin/discounts', '/admin/finance', '/admin/reports', '/admin/sms', '/admin/tasks', '/admin/activity-logs'],
    orders_operator: ['/admin', '/admin/orders', '/admin/tasks', '/admin/activity-logs'],
    warehouse: ['/admin', '/admin/inventory', '/admin/products', '/admin/tasks', '/admin/activity-logs'],
    products: ['/admin/products', '/admin/product-order', '/admin/pricing', '/admin/categories', '/admin/brands', '/admin/menu-builder', '/admin/banners', '/admin/home-slides', '/admin/inventory', '/admin/activity-logs'],
    finance: ['/admin', '/admin/finance', '/admin/orders', '/admin/reports', '/admin/tools', '/admin/activity-logs'],
    support: ['/admin/tickets', '/admin/messages', '/admin/newsletter', '/admin/sms', '/admin/comments', '/admin/posts', '/admin/site-content', '/admin/home-pages', '/admin/tasks', '/admin/activity-logs'],
    seo_content: ['/admin/posts', '/admin/comments', '/admin/site-content', '/admin/home-pages', '/admin/home-slides', '/admin/search-console', '/admin/tools', '/admin/tasks', '/admin/activity-logs'],
    orders: ['/admin', '/admin/orders', '/admin/tasks', '/admin/activity-logs']
};
const ROLE_KEY_MAP = { products_old: 'products', orders: 'orders_operator' };
// Every admin (any role) can open these shared sections
export const ADMIN_SHARED_SECTIONS = ['/admin', '/admin/profile', '/admin/search-console', '/admin/tasks', '/admin/notifications'];

/** Resolve the admin's role fresh from DB. Legacy role keys ('orders', old
 *  'products') map to their V4 equivalents; unknown values fall back to
 *  superadmin so an existing shop never loses admin access. */
export function adminRoleOf(user) {
    try {
        const row = db.prepare(`SELECT admin_role FROM users WHERE id = ? AND role = 'admin'`).get(user.id);
        const raw = row && row.admin_role;
        if (!raw || String(raw).trim() === '') return 'superadmin';
        const r = String(raw).trim();
        if (ADMIN_ROLES[r]) return ROLE_KEY_MAP[r] ? ROLE_KEY_MAP[r] : r;
        const exists = db.prepare(`SELECT role_key FROM admin_roles WHERE role_key = ?`).get(r);
        return exists ? r : 'superadmin';
    } catch {
        return 'superadmin';
    }
}

/** Sections list for a role — from admin_roles table (CSV) or fallback. Exported
 *  for /admin/me-role so the sidebar always matches the live role matrix. */
export function sectionsOfRole(role) {
    try {
        const row = db.prepare(`SELECT sections FROM admin_roles WHERE role_key = ?`).get(role);
        if (row && row.sections) {
            const list = String(row.sections).split(',').map(s => s.trim()).filter(Boolean);
            if (list.length) return list;
        }
    } catch { /* fall back below */ }
    return ROLE_FALLBACK_SECTIONS[role] || ROLE_FALLBACK_SECTIONS.superadmin;
}
function roleSections(role) {
    return sectionsOfRole(role);
}

/** Can this admin open the given section path? */
export function adminCanAccess(user, sectionPath) {
    if (!user || user.role !== 'admin') return false;
    const role = adminRoleOf(user);
    const allowed = roleSections(role);
    if (allowed.includes('*')) return true;
    const matches = (s) => s === '/admin' ? sectionPath === '/admin' || sectionPath === '/admin/' : (sectionPath === s || sectionPath.startsWith(s + '/'));
    if (ADMIN_SHARED_SECTIONS.some(matches)) return true;
    return allowed.some(matches);
}

/** API guard: admin + one of the given roles (default = any admin role). */
export function adminRoleRequired(...roles) {
    return async (c, next) => {
        const token = extractToken(c);
        const user = token ? verifyToken(token) : null;
        if (!user) {
            return c.json({ success: false, message: 'احراز هویت لازم است', code: 401 }, 401);
        }
        if (user.role !== 'admin') {
            return c.json({ success: false, message: 'دسترسی فقط برای مدیر', code: 403 }, 403);
        }
        const role = adminRoleOf(user);
        if (roles.length && !roles.includes(role) && role !== 'superadmin') {
            return c.json({ success: false, message: 'این بخش خارج از سطح دسترسی نقش شماست', code: 403 }, 403);
        }
        c.set('user', user);
        c.set('admin_role', role);
        await next();
    };
}

/** SSR page guard: redirect anonymous / unauthorized admins to the login page.
 *  With roles given: only those roles pass. Without roles: any admin whose
 *  role may open THIS section path (adminCanAccess) passes. */
export function adminPageRequired(...roles) {
    return async (c, next) => {
        const token = extractToken(c);
        const user = token ? verifyToken(token) : null;
        if (!user || user.role !== 'admin') {
            return c.redirect('/admin/login?redirect=' + encodeURIComponent(new URL(c.req.url).pathname));
        }
        const role = adminRoleOf(user);
        const path = new URL(c.req.url).pathname;
        const allowed = roles.length
            ? (role === 'superadmin' || roles.includes(role))
            : adminCanAccess(user, path);
        if (!allowed) {
            return c.redirect('/admin?denied=' + encodeURIComponent(path));
        }
        c.set('user', user);
        c.set('admin_role', role);
        await next();
    };
}
