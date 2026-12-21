// =====================================================================
//  V4 migration (2026-12-12) — بخش اول/دوم/چهارم درخواست مالک
//  مدیریت سفارش‌های پرتعداد + انبار + CRM + مالی + نقش‌ها + وظایف + صف کار
//  COMPLETAMENTE ADDITIVE: no existing table/column is altered or dropped.
//  Every statement is CREATE TABLE IF NOT EXISTS / ADD COLUMN IF MISSING /
//  CREATE INDEX IF NOT EXISTS, so re-running is always safe (reversible via
//  the pre-change DB backup).
// =====================================================================
import { log4 } from './migrate-log.js';
export function runV4Migrations(db, DIALECT) {
    const isMysql = DIALECT === 'mysql';
    const T = {
        pk: isMysql ? 'INT AUTO_INCREMENT PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT',
        ts: isMysql ? 'DATETIME DEFAULT CURRENT_TIMESTAMP' : 'DATETIME DEFAULT CURRENT_TIMESTAMP',
        tsNull: isMysql ? 'DATETIME NULL' : 'DATETIME'
    };
    // Helper: run a statement, swallowing only "already exists" style errors
    const tryExec = (label, sql) => {
        try { db.exec(sql); }
        catch (e) {
            if (!/already exists|Duplicate key name|Duplicate entry|duplicate column/i.test(String(e.message)))
                log4(`ERR ${label}: ${String(e.message).slice(0, 160)}`);
        }
    };
    const mk = (name, cols) => tryExec(name, `CREATE TABLE IF NOT EXISTS ${name} (${cols.join(', ')}) ${isMysql ? 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci' : ''}`);
    const addCol = (table, column, def) => {
        try {
            const cols = isMysql
                ? db.prepare(`SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`).all(table)
                : db.prepare(`PRAGMA table_info(${table})`).all();
            if (!cols.some((c) => c.name === column)) {
                db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${def}`);
                log4(`+ ${table}.${column}`);
            }
        } catch (e) { log4(`ERR ${table}.${column}: ${String(e.message).slice(0, 160)}`); }
    };

    // ---------- 1) سفارش‌ها: یادداشت / تاریخچه وضعیت / رهگیری / لغو با دلیل ----------
    mk('order_status_history', [
        `${T.pk}`,
        `order_id INTEGER NOT NULL`,
        `from_status VARCHAR(32)`,
        `to_status VARCHAR(32) NOT NULL`,
        `note VARCHAR(500)`,
        `user_name VARCHAR(190)`,
        `created_at ${T.ts}`
    ]);
    mk('order_notes', [
        `${T.pk}`,
        `order_id INTEGER NOT NULL`,
        `note TEXT NOT NULL`,
        `user_name VARCHAR(190)`,
        `created_at ${T.ts}`
    ]);
    addCol('orders', 'tracking_code', 'VARCHAR(190)');
    addCol('orders', 'cancel_reason', 'VARCHAR(500)');
    addCol('orders', 'admin_note', 'TEXT');
    addCol('orders', 'client_token', 'VARCHAR(64)');
    // Unique token makes order creation idempotent (double-submit of the payment
    // step can never create two orders). MySQL duplicate-index errors are swallowed.
    tryExec('idx orders.client_token unique', isMysql
        ? `CREATE UNIQUE INDEX uq_orders_client_token ON orders(client_token)`
        : `CREATE UNIQUE INDEX IF NOT EXISTS uq_orders_client_token ON orders(client_token)`);

    // ---------- 2) انبار: دفتر گردش کالا ----------
    mk('stock_movements', [
        `${T.pk}`,
        `product_id INTEGER NOT NULL`,
        `delta INTEGER NOT NULL`,
        `stock_after INTEGER`,
        `reason VARCHAR(64) NOT NULL`, // order | order_cancel | manual_in | manual_out | correction | initial | import | return
        `ref_type VARCHAR(32)`,
        `ref_id INTEGER`,
        `user_name VARCHAR(190)`,
        `note VARCHAR(500)`,
        `created_at ${T.ts}`
    ]);

    // ---------- 3) CRM: یادداشت مشتری ----------
    mk('customer_notes', [
        `${T.pk}`,
        `user_id INTEGER`,
        `phone VARCHAR(32)`,
        `note TEXT NOT NULL`,
        `user_name VARCHAR(190)`,
        `created_at ${T.ts}`
    ]);

    // ---------- 4) مالی: هزینه‌های عملیاتی و خرید کالا ----------
    mk('expenses', [
        `${T.pk}`,
        `kind VARCHAR(32) NOT NULL DEFAULT 'operational'`, // operational | procurement | shipping | marketing | other
        `title VARCHAR(255) NOT NULL`,
        `amount REAL NOT NULL DEFAULT 0`,
        `note VARCHAR(500)`,
        `spent_at ${T.ts}`,
        `created_at ${T.ts}`
    ]);
    addCol('products', 'cost_price', 'REAL'); // قیمت خرید (اختیاری) — سود فقط وقتی ثبت شده باشد گزارش می‌شود

    // ---------- 5) مرجوعی و استرداد وجه ----------
    mk('refunds', [
        `${T.pk}`,
        `order_id INTEGER NOT NULL`,
        `amount REAL NOT NULL DEFAULT 0`,
        `reason VARCHAR(500)`,
        `status VARCHAR(24) NOT NULL DEFAULT 'requested'`, // requested | approved | paid | rejected
        `requested_by VARCHAR(190)`,
        `handled_by VARCHAR(190)`,
        `note VARCHAR(500)`,
        `created_at ${T.ts}`,
        `updated_at ${T.ts}`
    ]);

    // ---------- 6) وظایف و اعلان‌ها ----------
    mk('tasks', [
        `${T.pk}`,
        `title VARCHAR(255) NOT NULL`,
        `description VARCHAR(1000)`,
        `assigned_to VARCHAR(190)`, // user full_name / email
        `assigned_by VARCHAR(190)`,
        `priority VARCHAR(16) DEFAULT 'normal'`, // low | normal | high | urgent
        `status VARCHAR(16) NOT NULL DEFAULT 'open'`, // open | done | cancelled
        `due_at ${T.tsNull}`,
        `done_at ${T.tsNull}`,
        `created_at ${T.ts}`
    ]);
    mk('notifications', [
        `${T.pk}`,
        `kind VARCHAR(32) NOT NULL`, // order_new | order_unpaid | low_stock | payment_error | sms_failed | refund_request | tech_error | task
        `title VARCHAR(255) NOT NULL`,
        `body VARCHAR(1000)`,
        `entity_type VARCHAR(32)`,
        `entity_id INTEGER`,
        `is_read INTEGER NOT NULL DEFAULT 0`,
        `created_at ${T.ts}`
    ]);

    // ---------- 7) صف کار (عملیات سنگین گروهی) ----------
    mk('jobs', [
        `${T.pk}`,
        `kind VARCHAR(64) NOT NULL`, // bulk_order_status | stock_import | ...
        `payload TEXT NOT NULL`,
        `status VARCHAR(16) NOT NULL DEFAULT 'pending'`, // pending | running | done | failed
        `result TEXT`,
        `attempts INTEGER NOT NULL DEFAULT 0`,
        `created_at ${T.ts}`,
        `started_at ${T.tsNull}`,
        `finished_at ${T.tsNull}`
    ]);

    // ---------- 8) نقش‌های سفارشی (ماتریس دسترسی) ----------
    mk('admin_roles', [
        `role_key VARCHAR(64) PRIMARY KEY`,
        `title VARCHAR(190) NOT NULL`,
        `sections TEXT NOT NULL DEFAULT ''`, // CSV of /admin/* section paths, '*' = all
        `is_system INTEGER NOT NULL DEFAULT 0`,
        `created_at ${T.ts}`
    ]);

    // ---------- 9) لاگ پایدار خزش ترب (قبلاً فقط در حافظه بود) ----------
    mk('torob_logs', [
        `${T.pk}`,
        `mode VARCHAR(40)`,
        `slug VARCHAR(255)`,
        `status INTEGER`,
        `ua VARCHAR(190)`,
        `error VARCHAR(500)`,
        `created_at ${T.ts}`
    ]);

    // ---------- 10) ایندکس‌های کارایی (سفارش پرتعداد) ----------
    const idx = [
        ['idx_orders_phone', 'orders(customer_phone)'],
        ['idx_orders_paystatus', 'orders(payment_status)'],
        ['idx_orders_updated', 'orders(updated_at)'],
        ['idx_order_items_order', 'order_items(order_id)'],
        ['idx_order_items_product', 'order_items(product_id)'],
        ['idx_order_hist_order', 'order_status_history(order_id)'],
        ['idx_order_notes_order', 'order_notes(order_id)'],
        ['idx_stock_mov_product', 'stock_movements(product_id, created_at)'],
        ['idx_stock_mov_reason', 'stock_movements(reason, created_at)'],
        ['idx_cust_notes_phone', 'customer_notes(phone)'],
        ['idx_tasks_status', 'tasks(status, assigned_to)'],
        ['idx_notif_read', 'notifications(is_read, created_at)'],
        ['idx_jobs_status', 'jobs(status, created_at)'],
        ['idx_expenses_date', 'expenses(spent_at)'],
        ['idx_refunds_order', 'refunds(order_id)'],
        ['idx_torob_logs_created', 'torob_logs(created_at)'],
        ['idx_orders_token', 'orders(client_token)']
    ];
    for (const [name, cols] of idx) {
        tryExec(`idx ${name}`, isMysql
            ? `CREATE INDEX ${name} ON ${cols}` // MySQL: errors on duplicate are swallowed
            : `CREATE INDEX IF NOT EXISTS ${name} ON ${cols}`);
    }

    // ---------- 11) نقش‌های سیستمی (seed فقط برای ردیف‌های جدید) ----------
    const systemRoles = [
        ['superadmin', 'مدیر کل', '*', 1],
        ['sales_manager', 'مدیر فروش', '/admin,/admin/orders,/admin/customers,/admin/discounts,/admin/finance,/admin/reports,/admin/sms,/admin/tasks,/admin/activity-logs', 1],
        ['orders_operator', 'اپراتور سفارش‌ها', '/admin,/admin/orders,/admin/tasks,/admin/activity-logs', 1],
        ['warehouse', 'مسئول انبار', '/admin,/admin/inventory,/admin/products,/admin/tasks,/admin/activity-logs', 1],
        ['products', 'مسئول محصولات', '/admin/products,/admin/product-order,/admin/pricing,/admin/categories,/admin/brands,/admin/menu-builder,/admin/banners,/admin/home-slides,/admin/inventory,/admin/activity-logs', 1],
        ['finance', 'مسئول مالی', '/admin,/admin/finance,/admin/orders,/admin/reports,/admin/tools,/admin/activity-logs', 1],
        ['support', 'مسئول پشتیبانی', '/admin/tickets,/admin/messages,/admin/newsletter,/admin/sms,/admin/comments,/admin/posts,/admin/site-content,/admin/home-pages,/admin/tasks,/admin/activity-logs', 1],
        ['seo_content', 'مدیر محتوا و سئو', '/admin/posts,/admin/comments,/admin/site-content,/admin/home-pages,/admin/home-slides,/admin/search-console,/admin/tools,/admin/tasks,/admin/activity-logs', 1]
    ];
    try {
        const hasRole = db.prepare(`SELECT role_key FROM admin_roles WHERE role_key = ?`);
        const insRole = db.prepare(`INSERT INTO admin_roles (role_key, title, sections, is_system) VALUES (?, ?, ?, ?)`);
        for (const r of systemRoles) {
            if (!hasRole.get(r[0])) insRole.run(r[0], r[1], r[2], r[3]);
        }
        // Legacy DBs: the old 'products'/'orders'/'support' roles must keep working.
        // 'orders' is now called 'orders_operator' — keep a row with the old key too.
        if (!hasRole.get('orders')) insRole.run('orders', 'اپراتور سفارش‌ها', '/admin,/admin/orders,/admin/tasks,/admin/activity-logs', 1);
    } catch (e) { log4(`ERR role seed: ${String(e.message).slice(0, 160)}`); }

    log4('v4 done');
}
