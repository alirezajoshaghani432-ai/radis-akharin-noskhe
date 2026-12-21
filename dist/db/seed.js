import bcrypt from 'bcryptjs';
import db from './index.js';
// ===== SAFETY GUARD: never wipe an existing database by accident =====
// The container runs `node dist/db/seed.js || true` at every boot; if real
// data already exists we must NOT reseed. Pass --force to reseed explicitly.
const FORCE = process.argv.includes('--force');
try {
    const existing = db.prepare('SELECT COUNT(*) AS c FROM users').get();
    if (existing && existing.c > 0 && !FORCE) {
        console.log(`ℹ️ Database already has data (${existing.c} users) — skipping seed. Use --force to reseed.`);
        process.exit(0);
    }
}
catch (e) { /* tables may not exist yet — proceed with seeding */ }
// نسخهٔ خالی (EMPTY): فقط مدیر سیستم + تنظیمات پایه + ساختار محتوایی سایت.
// هیچ محصول / دسته / برند / مقاله / سفارش / مشتری نمونه‌ای درج نمی‌شود.
console.log('🌱 Seeding رادیس database (empty store — admin + settings + site structure only)...');
const IS_MYSQL = (process.env.DB_TYPE || 'mysql').toLowerCase() === 'mysql';
// Reset autoincrement counters BEFORE the transaction (FKs are off only during clear)
if (IS_MYSQL) {
    db.exec('SET FOREIGN_KEY_CHECKS = 0');
}
else {
    db.pragma('foreign_keys = OFF');
}
db.exec(`
  DELETE FROM activity_logs;
  DELETE FROM ticket_replies;
  DELETE FROM tickets;
  DELETE FROM order_items;
  DELETE FROM orders;
  DELETE FROM comments;
  DELETE FROM posts;
  DELETE FROM messages;
  DELETE FROM newsletter_subscribers;
  DELETE FROM products;
  DELETE FROM brands;
  DELETE FROM categories;
  DELETE FROM users;
  DELETE FROM settings;
  DELETE FROM site_blocks;
  DELETE FROM site_pages;
`);
if (IS_MYSQL) {
    for (const t of ['activity_logs', 'ticket_replies', 'tickets', 'order_items', 'orders', 'comments', 'posts', 'messages', 'newsletter_subscribers', 'products', 'brands', 'categories', 'users', 'site_blocks', 'site_pages']) {
        try { db.exec(`ALTER TABLE ${t} AUTO_INCREMENT = 1`); } catch (e) { /* ignore */ }
    }
    db.exec('SET FOREIGN_KEY_CHECKS = 1');
}
else {
    try { db.exec('DELETE FROM sqlite_sequence'); } catch (e) { /* ignore */ }
    db.pragma('foreign_keys = ON');
}
const tx = db.transaction(() => {
    // Users — فقط مدیر سیستم (بدون مشتری نمونه)
    const adminPass = bcrypt.hashSync('admin123', 10);
    db.prepare(`INSERT INTO users (email, password, full_name, phone, role, company, address, city)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run('admin@netcorepro.ir', adminPass, 'مدیر سیستم', '025-37165', 'admin', 'رادیس', 'قم، خیابان آذر', 'قم');
    // Settings — تنظیمات پایه فروشگاه (قابل ویرایش از پیشخوان)
    const settings = [
        { k: 'site_name', v: 'رادیس' },
        { k: 'site_tagline', v: 'تجهیزات شبکه حرفه‌ای' },
        { k: 'site_title', v: 'رادیس - فروشگاه تخصصی تجهیزات شبکه' },
        { k: 'site_description', v: 'فروشگاه آنلاین تخصصی تجهیزات شبکه، فیبر نوری و برقی شامل سوییچ، روتر، رک، کابل و باکس' },
        { k: 'phone', v: '۰۲۵-۳۷۱۶۵' },
        { k: 'mobile', v: '۰۹۱۲-۳۴۵-۶۷۸۹' },
        { k: 'email', v: 'info@example.com' },
        { k: 'address', v: 'قم، خیابان آذر، طالقانی، پاساژ سعدی، طبقه همکف، پلاک ۲۸' },
        { k: 'shipping_cost', v: '500000' },
        { k: 'currency', v: 'تومان' },
        { k: 'footer_about', v: 'رادیس مرجع تخصصی فروش تجهیزات شبکه، فیبر نوری و برقی برای کسب‌وکارها و سازمان‌ها. ما تامین تجهیزات اصلی با گارانتی معتبر را تضمین می‌کنیم.' },
        { k: 'og_image', v: '/static/images/og-default.svg' },
        { k: 'instagram', v: 'https://instagram.com/radis' },
        { k: 'telegram', v: 'https://t.me/radis' },
        { k: 'whatsapp', v: '+989121234567' }
    ];
    const insertSetting = db.prepare(`INSERT INTO settings (key, value) VALUES (?, ?)`);
    settings.forEach(s => insertSetting.run(s.k, s.v));
    // ----- Site content blocks (was hardcoded in views) -----
    const insertBlock = db.prepare(`INSERT INTO site_blocks (page, section, icon, image, title, description, href, sort_order, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`);
    // Home → hero slider (editable from admin: icon = CTA label, image = slide image, description = subtitle)
    [
        { img: '/static/images/hero-1-datacenter.jpg', title: 'تجهیزات شبکه لگراند',    sub: 'اورجینال با گارانتی اصالت کالا',        cta: 'مشاهده محصولات', href: '/products' },
        { img: '/static/images/hero-3-rack.jpg', title: 'رک و متعلقات آماد سیستم', sub: 'رک ایستاده و دیواری با بهترین قیمت',     cta: 'خرید رک',        href: '/products?category=amad-racks' },
        { img: '/static/images/hero-2-cabling.jpg', title: 'سوییچ و روتر شبکه',       sub: 'برندهای معتبر، ارسال سریع',            cta: 'مشاهده',         href: '/products?category=switches' }
    ].forEach((s, i) => insertBlock.run('home', 'hero', s.cta, s.img, s.title, s.sub, s.href, i));
    // Home → side banners (next to hero) — icon = FontAwesome class, image = optional bg, title = main label, description = small label
    [
        { icon: 'fa-ethernet', title: 'کابل و پسیو',  sub: 'Cat6 تمام مس',  href: '/products?category=passive', img: '/static/images/banner-side-1-cable.jpg' },
        { icon: 'fa-box',      title: 'باکس CamBox',  sub: 'تا ۳۵٪ تخفیف',  href: '/products?category=ebox',    img: '/static/images/banner-side-2-ebox.jpg' }
    ].forEach((s, i) => insertBlock.run('home', 'side_banner', s.icon, s.img || null, s.title, s.sub, s.href, i));
    // Home → mid banners (between product rows) — icon = CTA label, image = optional bg
    [
        { cta: 'خرید', title: 'رک ایستاده',  sub: 'مناسب دیتاسنتر',   href: '/products?category=standing-racks', img: '/static/images/banner-mid-1-rack.jpg' },
        { cta: 'خرید', title: 'مودم و روتر', sub: '4G LTE و بی‌سیم',  href: '/products?category=routers',        img: '/static/images/banner-mid-2-router.jpg' }
    ].forEach((s, i) => insertBlock.run('home', 'mid_banner', s.cta, s.img || null, s.title, s.sub, s.href, i));
    // Home → features
    [
        { icon: 'fa-shipping-fast', title: 'ارسال سریع',     desc: 'ارسال به سراسر کشور در کمترین زمان' },
        { icon: 'fa-shield-halved', title: 'گارانتی اصالت',  desc: 'تضمین اصالت کالا از برندهای مطرح' },
        { icon: 'fa-headset',       title: 'پشتیبانی فنی',   desc: 'مشاوره تخصصی رایگان قبل و بعد از خرید' },
        { icon: 'fa-credit-card',   title: 'پرداخت امن',     desc: 'درگاه‌های پرداخت معتبر و رمزنگاری شده' }
    ].forEach((f, i) => insertBlock.run('home', 'features', f.icon, null, f.title, f.desc, null, i));
    // About → why us list
    [
        { icon: 'fa-check', title: 'تضمین اصالت کالا', desc: '' },
        { icon: 'fa-check', title: 'گارانتی معتبر و خدمات پس از فروش', desc: '' },
        { icon: 'fa-check', title: 'مشاوره فنی رایگان', desc: '' },
        { icon: 'fa-check', title: 'ارسال سریع به سراسر کشور', desc: '' },
        { icon: 'fa-check', title: 'قیمت‌گذاری شفاف و رقابتی', desc: '' }
    ].forEach((f, i) => insertBlock.run('about', 'why_us', f.icon, null, f.title, f.desc, null, i));
    // Footer → quick links
    [
        { title: 'محصولات',         href: '/products' },
        { title: 'دسته‌بندی‌ها',   href: '/categories' },
        { title: 'مقالات',           href: '/blog' },
        { title: 'درباره ما',       href: '/about' },
        { title: 'تماس با ما',       href: '/contact' }
    ].forEach((f, i) => insertBlock.run('footer', 'quick_links', null, null, f.title, null, f.href, i));
    // ----- Site page sections (rich content) -----
    const insertPage = db.prepare(`INSERT INTO site_pages (page, section, title, subtitle, body, is_active) VALUES (?, ?, ?, ?, ?, 1)`);
    insertPage.run('home', 'hero',
        'راهکار <span class="gradient-text">تجهیزات شبکه</span><br>برای کسب‌وکار شما',
        'از سوییچ و روتر تا فایروال و اکسس‌پوینت، تمام نیازهای زیرساختی شبکه شما در یک‌جا.',
        null);
    insertPage.run('about', 'intro',
        'درباره رادیس',
        'فروشگاه تخصصی B2B تجهیزات شبکه',
        '<p>رادیس یک فروشگاه آنلاین تخصصی B2B در زمینه تجهیزات شبکه است که هدف آن ارائه راهکارهای زیرساختی شبکه برای سازمان‌ها، کسب‌وکارها و متخصصان IT می‌باشد.</p>');
    insertPage.run('about', 'mission',
        'ماموریت ما',
        null,
        '<p>عرضه تجهیزات اصلی و گارانتی‌دار از برندهای مطرح جهان نظیر Cisco، Mikrotik، HP، Juniper، Fortinet و Ubiquiti همراه با مشاوره فنی تخصصی.</p>');
    insertPage.run('privacy', 'body',
        'حریم خصوصی کاربران',
        'سیاست رازداری رادیس',
        '<h3>اطلاعات جمع‌آوری شده</h3><p>ما تنها اطلاعات لازم برای ارائه خدمات (نام، ایمیل، شماره تماس، آدرس ارسال) را دریافت می‌کنیم.</p><h3>محرمانگی</h3><p>اطلاعات کاربران به هیچ شخص ثالثی فروخته نمی‌شود و فقط برای پردازش سفارش‌ها و ارتباط با شما استفاده می‌گردد.</p>');
    insertPage.run('terms', 'body',
        'شرایط و قوانین استفاده',
        null,
        '<h3>پذیرش قوانین</h3><p>با استفاده از این وب‌سایت، شما تمام قوانین زیر را پذیرفته‌اید.</p><h3>ثبت سفارش</h3><p>سفارشات پس از تایید موجودی توسط واحد فروش پردازش می‌شوند.</p><h3>گارانتی</h3><p>کلیه محصولات دارای گارانتی شرکتی هستند.</p>');
    // توجه: بدون محصول / دسته / برند / مقاله / سفارش / تیکت / پیام / مشتری نمونه.
    // قالب‌های پیامک به‌صورت خودکار در اولین اجرا از runtime ساخته می‌شوند (sms-campaigns.js).
});
tx();
console.log('✅ Empty database seeded successfully (فقط ادمین + تنظیمات + ساختار سایت).');
console.log('   Admin: admin@netcorepro.ir / admin123');
process.exit(0);
