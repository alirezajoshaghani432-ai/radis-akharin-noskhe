/**
 * =====================================================================
 *  MP-MIGRATE (2026-12-12) — تبدیل فروشگاه تخصصی به فروشگاه چندمنظوره
 * =====================================================================
 *  Additive, idempotent migration:
 *   1. Adds the 11 domain ROOT categories of a general-purpose store.
 *   2. Reparents the existing (network) categories under the matching
 *      roots — ids, slugs, products, orders and prices are NOT touched.
 *   3. Adds ready-to-fill leaf categories for every new domain.
 *   4. Updates the general-store copy of editable home blocks and the
 *      site tagline/description (UPDATE in place — nothing is deleted).
 *
 *  Safe to re-run (every step checks before insert/update).
 *  Rollback of reparenting = set parent_id back to NULL (documented in
 *  the migration report file written next to the DB).
 * =====================================================================
 */
import Database from 'better-sqlite3';
import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DB_PATH = process.env.DB_PATH || join(__dirname, '../data/netcorepro.db');
const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');

const log = [];
const say = (m) => { log.push(m); console.log(m); };

/* --------------------------------------------------------------- *
 * 1) Domain ROOT categories (11 domains, sort_order 10..110)
 * --------------------------------------------------------------- */
const ROOTS = [
    { slug: 'power-electronics',    name: 'قطعات الکترونیکی و تجهیزات برق', icon: 'fa-plug-circle-bolt', sort: 10,
      desc: 'آداپتور، منبع تغذیه، قطعات الکترونیکی، سیم و کابل و روشنایی' },
    { slug: 'network-telecom',      name: 'تجهیزات شبکه و مخابرات', icon: 'fa-network-wired', sort: 20,
      desc: 'سوییچ، رک و متعلقات، تجهیزات پسیو و فعال شبکه' },
    { slug: 'modem-router-fiber',   name: 'مودم، روتر و فیبر نوری', icon: 'fa-wifi', sort: 30,
      desc: 'مودم 4G و 5G، روتر بی‌سیم و تجهیزات فیبر نوری' },
    { slug: 'mobile-computer',      name: 'لوازم جانبی موبایل و کامپیوتر', icon: 'fa-mobile-screen-button', sort: 40,
      desc: 'شارژر، پاوربانک، ماوس و کیبورد، حافظه و ذخیره‌سازی' },
    { slug: 'audio-gear',           name: 'هدفون و تجهیزات صوتی', icon: 'fa-headphones', sort: 50,
      desc: 'هدفون و هندزفری، اسپیکر، میکروفون و سیستم صوتی' },
    { slug: 'care-hygiene',         name: 'محصولات بهداشتی و مراقبت شخصی', icon: 'fa-pump-soap', sort: 60,
      desc: 'مراقبت پوست و مو، بهداشت دهان و دندان و لوازم بهداشتی' },
    { slug: 'beauty-cosmetics',     name: 'لوازم آرایشی و زیبایی', icon: 'fa-spray-can-sparkles', sort: 70,
      desc: 'آرایش صورت، چشم و لب، عطر و محصولات مراقبتی' },
    { slug: 'home-appliances',      name: 'لوازم خانگی و تجهیزات کاربردی', icon: 'fa-blender', sort: 80,
      desc: 'لوازم برقی آشپزخانه، نظافت، گرمایش و تهویه' },
    { slug: 'tools-industrial',     name: 'ابزارآلات و تجهیزات صنعتی', icon: 'fa-screwdriver-wrench', sort: 90,
      desc: 'ابزار برقی، دستی و اندازه‌گیری برای کارگاه و صنعت' },
    { slug: 'digital-electronics',  name: 'محصولات دیجیتال و الکترونیکی', icon: 'fa-microchip', sort: 100,
      desc: 'لپ‌تاپ، تبلت، ساعت هوشمند، دوربین و گیمینگ' },
    { slug: 'consumer-goods',       name: 'سایر کالاهای مصرفی', icon: 'fa-basket-shopping', sort: 110,
      desc: 'لوازم تحریر، اداری، ورزشی و سایر کالاهای عمومی' },
];

const insertCat = db.prepare(`INSERT INTO categories
    (name, slug, description, icon, parent_id, sort_order, is_active, is_linkable, show_in_menu, created_at)
    SELECT ?, ?, ?, ?, ?, ?, 1, 1, 1, CURRENT_TIMESTAMP
    WHERE NOT EXISTS (SELECT 1 FROM categories WHERE slug = ?)`);
const bySlug = db.prepare(`SELECT id, parent_id FROM categories WHERE slug = ?`);
const reparent = db.prepare(`UPDATE categories SET parent_id = ?, sort_order = ? WHERE slug = ? AND (parent_id IS NULL OR parent_id = 0)`);

let rootIds = {};
for (const r of ROOTS) {
    insertCat.run(r.name, r.slug, r.desc, r.icon, null, r.sort, r.slug);
    const row = bySlug.get(r.slug);
    rootIds[r.slug] = row.id;
    say(`ROOT ok: ${r.name} (#${row.id})`);
}

/* --------------------------------------------------------------- *
 * 2) Move the EXISTING 9 network categories under the matching
 *    roots (keeps every id/slug/product link — pure reparenting).
 * --------------------------------------------------------------- */
const MOVES = [
    // [slug, targetRootSlug, newSortOrder]
    ['switches',        'network-telecom', 21],
    ['passive',         'network-telecom', 22],
    ['amad-racks',      'network-telecom', 23],
    ['wall-racks',      'network-telecom', 24],
    ['standing-racks',  'network-telecom', 25],
    ['rack-accessories','network-telecom', 26],
    ['ebox',            'network-telecom', 27],
    ['adapters',        'power-electronics', 11],
    ['routers',         'modem-router-fiber', 31],
];
for (const [slug, root, sort] of MOVES) {
    reparent.run(rootIds[root], sort, slug);
    const c = bySlug.get(slug);
    say(`MOVE ok: ${slug} -> ${root} (#${c ? c.id : '?'})`);
}

/* --------------------------------------------------------------- *
 * 3) Ready-to-fill LEAF categories per domain (empty = awaiting
 *    products from the admin panel; nothing invented).
 * --------------------------------------------------------------- */
const LEAVES = [
    // power-electronics
    { root: 'power-electronics', slug: 'power-supply-ups', name: 'منبع تغذیه و UPS', icon: 'fa-battery-full', sort: 12 },
    { root: 'power-electronics', slug: 'electronic-parts', name: 'قطعات الکترونیکی', icon: 'fa-microchip', sort: 13 },
    { root: 'power-electronics', slug: 'power-cables', name: 'سیم و کابل برق', icon: 'fa-cable', sort: 14 },
    { root: 'power-electronics', slug: 'lighting-led', name: 'روشنایی و LED', icon: 'fa-lightbulb', sort: 15 },
    // network-telecom
    { root: 'network-telecom', slug: 'wireless-antenna', name: 'آنتن و وایرلس', icon: 'fa-tower-cell', sort: 28 },
    { root: 'network-telecom', slug: 'telecom-equipment', name: 'تجهیزات مخابراتی', icon: 'fa-satellite-dish', sort: 29 },
    // modem-router-fiber
    { root: 'modem-router-fiber', slug: 'modem-4g-5g', name: 'مودم 4G و 5G', icon: 'fa-signal', sort: 32 },
    { root: 'modem-router-fiber', slug: 'fiber-optic', name: 'تجهیزات فیبر نوری', icon: 'fa-circle-nodes', sort: 33 },
    // mobile-computer
    { root: 'mobile-computer', slug: 'chargers-cables', name: 'شارژر و کابل', icon: 'fa-plug', sort: 41 },
    { root: 'mobile-computer', slug: 'powerbank', name: 'پاوربانک', icon: 'fa-battery-three-quarters', sort: 42 },
    { root: 'mobile-computer', slug: 'cases-glass', name: 'قاب و محافظ صفحه', icon: 'fa-mobile-screen', sort: 43 },
    { root: 'mobile-computer', slug: 'mouse-keyboard', name: 'ماوس و کیبورد', icon: 'fa-keyboard', sort: 44 },
    { root: 'mobile-computer', slug: 'storage-devices', name: 'حافظه و ذخیره‌سازی', icon: 'fa-hard-drive', sort: 45 },
    { root: 'mobile-computer', slug: 'conference-webcam', name: 'لوازم کنفرانس و وبکم', icon: 'fa-video', sort: 46 },
    // audio-gear
    { root: 'audio-gear', slug: 'headphones-earphones', name: 'هدفون و هندزفری', icon: 'fa-headphones', sort: 51 },
    { root: 'audio-gear', slug: 'bluetooth-speakers', name: 'اسپیکر بلوتوثی', icon: 'fa-volume-high', sort: 52 },
    { root: 'audio-gear', slug: 'microphones-recording', name: 'میکروفون و ضبط', icon: 'fa-microphone', sort: 53 },
    { root: 'audio-gear', slug: 'home-audio', name: 'سیستم صوتی و سینمای خانگی', icon: 'fa-music', sort: 54 },
    // care-hygiene
    { root: 'care-hygiene', slug: 'skin-care', name: 'مراقبت پوست', icon: 'fa-hand-holding-heart', sort: 61 },
    { root: 'care-hygiene', slug: 'hair-care', name: 'مراقبت مو', icon: 'fa-spa', sort: 62 },
    { root: 'care-hygiene', slug: 'oral-care', name: 'بهداشت دهان و دندان', icon: 'fa-tooth', sort: 63 },
    { root: 'care-hygiene', slug: 'daily-hygiene', name: 'بهداشت روزانه', icon: 'fa-soap', sort: 64 },
    // beauty-cosmetics
    { root: 'beauty-cosmetics', slug: 'face-makeup', name: 'آرایش صورت', icon: 'fa-face-smile', sort: 71 },
    { root: 'beauty-cosmetics', slug: 'eye-lip-makeup', name: 'آرایش چشم و لب', icon: 'fa-eye', sort: 72 },
    { root: 'beauty-cosmetics', slug: 'perfumes', name: 'عطر و ادکلن', icon: 'fa-bottle-droplet', sort: 73 },
    { root: 'beauty-cosmetics', slug: 'nail-care', name: 'مراقبت ناخن', icon: 'fa-hand-sparkles', sort: 74 },
    // home-appliances
    { root: 'home-appliances', slug: 'kitchen-electric', name: 'لوازم برقی آشپزخانه', icon: 'fa-blender', sort: 81 },
    { root: 'home-appliances', slug: 'vacuum-cleaning', name: 'جاروبرقی و نظافت', icon: 'fa-broom', sort: 82 },
    { root: 'home-appliances', slug: 'heating-cooling', name: 'گرمایش و تهویه', icon: 'fa-fan', sort: 83 },
    { root: 'home-appliances', slug: 'cookware', name: 'سرویس پخت و پز', icon: 'fa-utensils', sort: 84 },
    // tools-industrial
    { root: 'tools-industrial', slug: 'power-tools', name: 'ابزار برقی', icon: 'fa-gear', sort: 91 },
    { root: 'tools-industrial', slug: 'hand-tools', name: 'ابزار دستی', icon: 'fa-hammer', sort: 92 },
    { root: 'tools-industrial', slug: 'measuring-tools', name: 'ابزار اندازه‌گیری', icon: 'fa-ruler', sort: 93 },
    { root: 'tools-industrial', slug: 'workshop-warehouse', name: 'تجهیزات کارگاه و انبار', icon: 'fa-warehouse', sort: 94 },
    // digital-electronics
    { root: 'digital-electronics', slug: 'laptop-computer', name: 'لپ‌تاپ و کامپیوتر', icon: 'fa-laptop', sort: 101 },
    { root: 'digital-electronics', slug: 'tablet-phone', name: 'تبلت و موبایل', icon: 'fa-tablet-screen-button', sort: 102 },
    { root: 'digital-electronics', slug: 'smart-wearables', name: 'ساعت هوشمند و پوشیدنی‌ها', icon: 'fa-clock', sort: 103 },
    { root: 'digital-electronics', slug: 'cameras-photo', name: 'دوربین و عکاسی', icon: 'fa-camera', sort: 104 },
    { root: 'digital-electronics', slug: 'gaming-console', name: 'گیمینگ و کنسول', icon: 'fa-gamepad', sort: 105 },
    { root: 'digital-electronics', slug: 'digital-accessories', name: 'لوازم جانبی دیجیتال', icon: 'fa-usb', sort: 106 },
    // consumer-goods
    { root: 'consumer-goods', slug: 'office-stationery', name: 'لوازم تحریر و اداری', icon: 'fa-pen-ruler', sort: 111 },
    { root: 'consumer-goods', slug: 'travel-sport', name: 'مسافرت و ورزش', icon: 'fa-person-walking-luggage', sort: 112 },
    { root: 'consumer-goods', slug: 'books-entertainment', name: 'کتاب و سرگرمی', icon: 'fa-book-open', sort: 113 },
];
for (const l of LEAVES) {
    insertCat.run(l.name, l.slug, '', l.icon, rootIds[l.root], l.sort, l.slug);
    const row = bySlug.get(l.slug);
    say(`LEAF ok: ${l.name} (#${row.id}) under ${l.root}`);
}

/* --------------------------------------------------------------- *
 * 4) General-store copy for editable home blocks (UPDATE only)
 * --------------------------------------------------------------- */
const updBlock = db.prepare(`UPDATE site_blocks SET title = ?, description = ?, href = ?, icon = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND page = ? AND section = ?`);
const blockUpd = [
    // hero slides (rows 1..3 of page='home' section='hero')
    // NOTE: homePage reuses the 'icon' field of hero/mid_banner rows as the CTA
    // button label, so it must hold a Persian label — never an icon class.
    [1, 'فروشگاه جامع رادیس', 'از قطعات الکترونیکی تا لوازم خانگی؛ همه‌چیز در یک فروشگاه', '/categories', 'مشاهده محصولات'],
    [2, 'دنیای دیجیتال و موبایل', 'لوازم جانبی، صوتی و تصویری با گارانتی اصالت کالا', '/products?category=digital-electronics', 'خرید کنید'],
    [3, 'خانه، زیبایی و سلامت', 'لوازم خانگی، آرایشی و بهداشتی برگزیده', '/products?category=home-appliances', 'مشاهده'],
    // side banners (rows 4..5) — icon used only when the banner has no image
    [4, 'لوازم جانبی موبایل', 'شارژر، پاوربانک و کابل', '/products?category=mobile-computer', 'fa-mobile-screen-button'],
    [5, 'هدفون و تجهیزات صوتی', 'با کیفیت اورجینال', '/products?category=audio-gear', 'fa-headphones'],
    // mid banners (rows 6..7) — icon = CTA label (see note above)
    [6, 'ابزارآلات حرفه‌ای', 'ابزار برقی، دستی و صنعتی', '/products?category=tools-industrial', 'خرید کنید'],
    [7, 'زیبایی و مراقبت', 'لوازم آرایشی و بهداشتی اصل', '/products?category=beauty-cosmetics', 'خرید کنید'],
    // features (rows 8..11) — real FontAwesome classes
    [8, 'ارسال سریع', 'به سراسر کشور', null, 'fa-truck-fast'],
    [9, 'ضمانت اصالت', 'کالای اورجینال', null, 'fa-shield-halved'],
    [10, 'پشتیبانی', 'مشاوره خرید ۷ روز هفته', null, 'fa-headset'],
    [11, 'پرداخت امن', 'درگاه معتبر بانکی', null, 'fa-credit-card'],
];
for (const u of blockUpd) {
    const [id, title, desc, href, icon] = u;
    const section = id <= 3 ? 'hero' : (id === 4 || id === 5 ? 'side_banner' : (id === 6 || id === 7 ? 'mid_banner' : 'features'));
    if (href) updBlock.run(title, desc, href, icon, id, 'home', section);
    else updBlock.run(title, desc, null, icon, id, 'home', section);
    say(`BLOCK ok: #${id} [${section}] -> ${title}`);
}

// NOTE: the shared footer quick_links blocks (page='footer') belong to the
// classic product-page footer too, so they are intentionally NOT modified.
// The MP footer adds its own «برندها» entry in mp-layout.js instead.

/* --------------------------------------------------------------- *
 * 5) Site identity copy (UPDATE only)
 *    NOTE: the classic 'site_tagline' is intentionally NOT changed —
 *    the single product page (which keeps the classic layout) must
 *    preserve its previous appearance. The MP header uses its own
 *    'site_tagline_mp' setting instead.
 * --------------------------------------------------------------- */
const insSetting = db.prepare(`INSERT INTO settings (key, value) SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM settings WHERE key = ?)`);
insSetting.run('site_tagline_mp', 'فروشگاه جامع آنلاین', 'site_tagline_mp');
const updSetting = db.prepare(`UPDATE settings SET value = ? WHERE key = ? AND value != ?`);
updSetting.run('رادیس - فروشگاه اینترنتی چندمنظوره', 'site_title', 'x');
updSetting.run('فروشگاه اینترنتی رادیس: خرید آنلاین تجهیزات شبکه و فیبر نوری، لوازم جانبی موبایل و کامپیوتر، صوتی و تصویری، لوازم خانگی، آرایشی و بهداشتی، ابزارآلات صنعتی و کالاهای مصرفی با گارانتی اصالت', 'site_description', 'x');
say('SETTINGS ok: mp tagline / title / description updated');

// quick audit
const cats = db.prepare(`SELECT COUNT(*) n FROM categories`).get().n;
const products = db.prepare(`SELECT COUNT(*) n FROM products`).get().n;
say(`AUDIT: categories=${cats} products=${products} (products untouched)`);

writeFileSync(join(__dirname, '../data/mp-migrate-report.txt'), log.join('\n'), 'utf8');
db.close();
console.log('\n✅ Migration complete. Report: data/mp-migrate-report.txt');
