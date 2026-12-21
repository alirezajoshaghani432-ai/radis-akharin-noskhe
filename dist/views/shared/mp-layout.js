import { getAllSettings, resolveSiteBaseUrl, toAbsoluteUrl } from '../../utils/helpers.js';
import { ncImg } from '../../utils/img.js';
import { getBlocks } from '../../api/content.js';
import { getChannels, primaryChannel } from '../../utils/contact.js';
import db from '../../db/index.js';
import { hiddenCategoryIds, catVisSql } from '../../utils/catvis.js';

/**
 * =====================================================================
 *  mpLayout — چیدمان فروشگاه چندمنظوره (2026-12-12)
 * =====================================================================
 *  یک چیدمان کاملاً مستقل و موازی با siteLayout که فقط برای صفحات
 *  عمومی فروشگاه (صفحه اصلی، آرشیو، دسته‌بندی‌ها، برندها، بلاگ، سبد و ...)
 *  استفاده می‌شود. صفحه تک‌محصول (/product/:slug) همچنان از siteLayout
 *  با ظاهر مرجع خود استفاده می‌کند و این فایل را هرگز لود نمی‌کند.
 *
 *  ایزولاسیون CSS: استایل‌ها فقط از mp-store.css می‌آیند (اسکوپ
 *  body.mp-shell + کلاس‌های mp-*). هیچ فایل استایل مشترکی تغییر نمی‌کند.
 * =====================================================================
 */
export const MPV = '20261221a'; // bump on mp asset changes (/static/* served immutable)

function faDigits(n) {
    return String(n).replace(/[0-9]/g, d => '۰۱۲۳۴۵۶۷۸۹'[+d]);
}

/** Root categories + their sub-categories (with active-product counts). */
function getMpNavCategories() {
    try {
        const all = db.prepare(`SELECT id, parent_id, name, slug, icon, COALESCE(is_linkable, 1) AS is_linkable FROM categories
                                WHERE COALESCE(show_in_menu, 1) = 1
                                ORDER BY sort_order, name`).all()
            .filter((h => c => !h.has(c.id))(hiddenCategoryIds()));
        const roots = all.filter(c => !c.parent_id);
        const byParent = {};
        for (const c of all) {
            if (c.parent_id) (byParent[c.parent_id] = byParent[c.parent_id] || []).push(c);
        }
        const countStmt = db.prepare(`SELECT COUNT(*) AS n FROM products WHERE status = 'active'${catVisSql('category_id')} AND category_id IN (SELECT id FROM categories WHERE id = ? OR parent_id = ?)`);
        return roots.map(r => ({
            ...r,
            children: (byParent[r.id] || []).map(ch => ({ ...ch, count: countStmt.get(ch.id, ch.id).n })),
            count: countStmt.get(r.id, r.id).n
        }));
    } catch { return []; }
}

function getMpBrands() {
    try {
        return db.prepare("SELECT name, slug, logo FROM brands WHERE logo IS NOT NULL AND logo != '' ORDER BY id LIMIT 10").all();
    } catch { return []; }
}

export function mpLayout(opts, content) {
    const settings = getAllSettings();
    const siteName = settings.site_name || 'رادیس';
    const tagline = settings.site_tagline_mp || 'فروشگاه جامع آنلاین'; // dedicated MP tagline: the classic product-page header keeps its original text
    const logoSrc = settings.site_logo || '/static/images/logo.png';
    const logoNum = (v, d, lo, hi) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
    const logoStyle = `--nc-logo-h:${logoNum(settings.logo_height, 46, 24, 140)}px;--nc-logo-y:${logoNum(settings.logo_offset_y, 0, -40, 40)}px;--nc-logo-hm:${logoNum(settings.logo_height_mobile, 40, 20, 90)}px`;
    const logoDims = settings.site_logo ? '' : 'width="139" height="176"';
    const enamadUrl = ((settings.enamad_url ?? 'https://trustseal.enamad.ir/?id=679276&Code=QP59HdYkl13Yw7bbsIR4ce1jhmPPzt4J') + '').trim();
    const desc = opts.description || settings.site_description || '';
    const path = opts.currentPath || '/';
    const phone = settings.phone || '۰۲۵-۳۷۱۶۵';
    const navCats = getMpNavCategories();
    const navBrands = getMpBrands();
    const channels = getChannels(settings);
    const expert = primaryChannel(settings);
    const callCh = channels.find(c => c.key === 'call') || channels.find(c => c.key === 'mobile');
    const telHref = callCh ? callCh.href : 'tel:' + String(phone).replace(/[^+0-9]/g, '');
    const expertLabel = (settings.chan_expert_label || '').trim() || 'گفتگو با کارشناسان';

    const baseUrl = resolveSiteBaseUrl(settings, opts.reqOrigin || '');
    const cleanSiteSuffix = ` | ${siteName}`;
    const rawTitle = String(opts.title || '').trim();
    const fullTitle = rawTitle.endsWith(cleanSiteSuffix) ? rawTitle : `${rawTitle}${cleanSiteSuffix}`;
    const ogDesc = (desc || 'فروشگاه اینترنتی رادیس؛ خرید آنلاین انواع کالا از دسته‌بندی‌های دیجیتال، لوازم جانبی، لوازم خانگی، زیبایی و سلامت، ابزار و صنعتی').replace(/\s+/g, ' ').trim();
    const rawOgImage = opts.ogImage || settings.og_image || '/static/images/og-logo.png';
    const safeOgImageRel = /\.svg(\?|$)/i.test(String(rawOgImage)) ? '/static/images/og-logo.png' : rawOgImage;
    const ogImageAbs = toAbsoluteUrl(safeOgImageRel, baseUrl);
    const ogType = opts.ogType || 'website';
    const metaKeywords = opts.keywords ? `<meta name="keywords" content="${escapeAttr(opts.keywords)}">` : '';
    const canonicalHref = opts.canonicalUrl || (baseUrl ? baseUrl + path : path);
    const canonicalTag = `<link rel="canonical" href="${escapeAttr(canonicalHref)}">`;
    const ogUrlTag = `<meta property="og:url" content="${escapeAttr(canonicalHref)}">`;
    const jsonLdSafe = opts.jsonLd ? JSON.stringify(opts.jsonLd).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026') : '';
    const jsonLdTag = jsonLdSafe ? `<script type="application/ld+json">${jsonLdSafe}</script>` : '';

    const isActive = (p) => path === p || (p !== '/' && path.startsWith(p));
    const navLink = (href, label, icon, extraCls = '') =>
        `<a href="${href}" class="mp-nav-link ${extraCls} ${isActive(href) ? 'is-active' : ''}"><i class="fas ${icon}"></i>${label}</a>`;

    const footQuick = (() => {
        const links = getBlocks('footer', 'quick_links');
        const fallback = [
            { title: 'محصولات', href: '/products' },
            { title: 'دسته‌بندی‌ها', href: '/categories' },
            { title: 'برندهای معتبر', href: '/brands' },
            { title: 'مجله رادیس', href: '/blog' },
            { title: 'درباره ما', href: '/about' }
        ];
        const items = links.length ? links.map(l => ({ ...l })) : fallback;
        // MP footer keeps a «برندها» entry (the shared quick_links blocks belong to the
        // classic product-page footer too, so their content stays untouched).
        if (!items.some(l => String(l.href || '') === '/brands')) items.push({ title: 'برندهای معتبر', href: '/brands' });
        return items;
    })();

    return `<!DOCTYPE html>
<html lang="fa" dir="rtl">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
${opts.torobHead ? opts.torobHead + '\n' : ''}<meta name="theme-color" content="#1e6dc8">
<title>${escapeHtml(fullTitle)}</title>
<meta name="description" content="${escapeHtml(ogDesc)}">
<meta name="robots" content="index, follow">${metaKeywords}
<meta name="format-detection" content="telephone=no">
<meta property="og:type" content="${escapeAttr(ogType)}">
<meta property="og:site_name" content="${escapeHtml(siteName)}">
<meta property="og:title" content="${escapeHtml(fullTitle)}">
<meta property="og:description" content="${escapeHtml(ogDesc)}">
<meta property="og:image" content="${escapeAttr(ogImageAbs)}">
${ogUrlTag}
<meta property="og:locale" content="fa_IR">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${escapeHtml(fullTitle)}">
<meta name="twitter:description" content="${escapeHtml(ogDesc)}">
<meta name="twitter:image" content="${escapeAttr(ogImageAbs)}">
${canonicalTag}${jsonLdTag}
<link rel="icon" type="image/png" sizes="32x32" href="/static/images/favicon-32.png">
<link rel="icon" type="image/png" sizes="192x192" href="/static/images/favicon-192.png">
<link rel="apple-touch-icon" href="/static/images/apple-touch-icon.png">
<link rel="preload" href="/static/fonts/vazirmatn/Vazirmatn-var.sub.woff2?v=${MPV}" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/static/webfonts/fa-solid-900.woff2?v=${MPV}" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/static/css/nc-site.min.css?v=${MPV}">
<link rel="stylesheet" href="/static/css/mp-store.css?v=${MPV}">
<script src="/static/js/axios.min.js" defer></script>
${opts.extraHead || ''}
<script>
  (function () {
    window.ncpReady = function (cb) {
      if (typeof cb !== 'function') return;
      function ready() { return window.NCPCart && typeof window.NCPCart.get === 'function'; }
      function run() {
        if (ready()) { try { cb(); } catch (e) { console.error('[ncpReady]', e); } return true; }
        return false;
      }
      if (run()) return;
      var tries = 0;
      var timer = setInterval(function () {
        if (run() || ++tries > 100) clearInterval(timer);
      }, 50);
      document.addEventListener('DOMContentLoaded', function () { if (ready()) { clearInterval(timer); run(); } });
    };
  })();
</script>
</head>
<body class="${opts.bodyClass || ''} mp-shell nc-body">

<a href="#main-content" class="skip-link">پرش به محتوای اصلی</a>

<!-- ===== Topbar ===== -->
<div class="mp-topbar">
  <div class="mp-container mp-topbar-inner">
    <div class="mp-topbar-feats">
      <span class="mp-topbar-feat"><i class="fas fa-truck-fast"></i> ارسال سریع به سراسر کشور</span>
      <span class="mp-topbar-feat"><i class="fas fa-shield-halved"></i> ضمانت اصالت کالا</span>
      <span class="mp-topbar-feat"><i class="fas fa-headset"></i> پشتیبانی ۷ روز هفته</span>
    </div>
    <div class="mp-topbar-links">
      ${expert ? `<a href="${escapeAttr(expert.href)}"${expert.external ? ' target="_blank" rel="noopener"' : ''}><i class="far fa-comment-dots"></i> ${escapeHtml(expertLabel)}</a>` : ''}
      <a href="${escapeAttr(telHref)}"><i class="fas fa-phone-volume"></i> ${escapeHtml(phone)}</a>
    </div>
  </div>
</div>

<!-- ===== Header ===== -->
<header class="mp-header" role="banner">
  <div class="mp-container mp-header-inner">
    <a href="/" class="mp-logo" style="${logoStyle}" aria-label="صفحه اصلی ${escapeHtml(siteName)}">
      ${ncImg(logoSrc, { alt: siteName, cls: 'mp-logo-img', sizes: '120px', ratio: false, loading: 'eager', fetchpriority: 'high', attrs: logoDims })}
      <span class="mp-logo-text">
        <span class="mp-logo-title">${escapeHtml(siteName)}</span>
        <span class="mp-logo-sub">${escapeHtml(tagline)}</span>
      </span>
    </a>

    <!-- advanced search -->
    <form class="mp-search" id="mp-search-form" role="search" autocomplete="off">
      <div class="mp-search-box">
        <select class="mp-search-cat" aria-label="دسته‌بندی جستجو">
          <option value="">همه دسته‌ها</option>
          ${navCats.map(c => `<option value="${escapeAttr(c.slug)}">${escapeHtml(c.name)}</option>`).join('')}
        </select>
        <input class="mp-search-input" type="text" name="q" placeholder="جستجو در بین هزاران کالا..." aria-label="جستجوی محصول">
        <button type="button" class="mp-search-submit" aria-label="جستجو"><i class="fas fa-search"></i></button>
      </div>
      <div class="mp-suggest" id="mp-suggest"></div>
    </form>

    <!-- actions -->
    <div class="mp-actions">
      <div class="mp-user-wrap" id="mp-user-wrap">
        <div id="header-user-area" class="mp-user-slot"></div>
        <div class="mp-user-menu">
          <div class="mp-um-name">حساب کاربری من</div>
          <a href="/account"><i class="far fa-user"></i> پنل کاربری</a>
          <a href="/account"><i class="far fa-clipboard-list"></i> سفارش‌های من</a>
          <a href="/cart"><i class="fas fa-shopping-cart"></i> سبد خرید</a>
        </div>
      </div>
      <a href="/account" class="mp-act mp-hide-mobile" title="علاقه‌مندی‌ها" aria-label="علاقه‌مندی‌ها"><i class="far fa-heart"></i></a>
      <a href="/cart" class="mp-act mp-cart-btn" title="سبد خرید" aria-label="سبد خرید">
        <i class="fas fa-shopping-cart"></i>
        <span id="cart-count" class="mp-act-badge hidden">۰</span>
      </a>
    </div>
  </div>

  <!-- ===== Nav row + mega menu ===== -->
  <nav class="mp-navrow mp-hide-mobile" role="navigation" aria-label="منوی اصلی">
    <div class="mp-container mp-navrow-inner">
      <div class="mp-cats-wrap" id="mp-cats-wrap">
        <button class="mp-cats-btn" id="mp-cats-btn" aria-haspopup="true" aria-expanded="false">
          <i class="fas fa-th-large"></i> دسته‌بندی کالاها <i class="fas fa-angle-down"></i>
        </button>
        <div class="mp-mega" id="mp-mega" role="menu" aria-label="مگامنوی دسته‌بندی‌ها">
          <ul class="mp-mega-rail">
            ${navCats.map((c, i) => `
            <li data-mega="${i}">
              <a href="${c.is_linkable === 0 ? 'javascript:void(0)' : `/products?category=${escapeAttr(c.slug)}`}"${c.is_linkable === 0 ? ' title="این دسته فقط عنوان است"' : ''}>
                <i class="fas ${escapeAttr(c.icon || 'fa-layer-group')}"></i>
                <span>${escapeHtml(c.name)}</span>
                ${c.count ? `<span class="n">${faDigits(c.count)}</span>` : ''}
              </a>
            </li>`).join('')}
          </ul>
          <div class="mp-mega-panelarea">
            ${navCats.map((c, i) => `
            <div class="mp-mega-sub${i === 0 ? ' active' : ''}" data-mega-panel="${i}">
              <ul class="mp-mega-sub-grid">
                ${(c.children || []).map(sc => sc.is_linkable === 0
                    ? `<li><a class="nc-nolink" title="این دسته فقط عنوان است"><span>${escapeHtml(sc.name)}</span>${sc.count ? `<span class="n">${faDigits(sc.count)}</span>` : ''}</a></li>`
                    : `<li><a href="/products?category=${escapeAttr(sc.slug)}"><span>${escapeHtml(sc.name)}</span>${sc.count ? `<span class="n">${faDigits(sc.count)}</span>` : ''}</a></li>`).join('')}
                ${(c.children || []).length === 0 ? '<li class="nc-nolink"><span style="font-size:12px;color:#76809a">محصولات این دسته به‌زودی تکمیل می‌شود</span></li>' : ''}
              </ul>
              ${c.is_linkable !== 0 ? `<a href="/products?category=${escapeAttr(c.slug)}" class="mp-mega-sub-more">مشاهده همه محصولات ${escapeHtml(c.name)} ${c.count ? `(${faDigits(c.count)} کالا)` : ''} <i class="fas fa-angle-left"></i></a>` : ''}
            </div>`).join('')}
          </div>
        </div>
      </div>
      <div class="mp-nav-links">
        ${navLink('/products?sort=views', 'پرفروش‌ترین‌ها', 'fa-fire', 'mp-hot')}
        ${navLink('/products?sort=discount', 'شگفت‌انگیزها', 'fa-bolt', 'mp-hot')}
        ${navLink('/products?sort=newest', 'جدیدترین‌ها', 'fa-wand-magic-sparkles')}
        ${navLink('/brands', 'برندها', 'fa-award')}
        ${navLink('/blog', 'مجله', 'fa-newspaper')}
        ${navLink('/about', 'درباره ما', 'fa-circle-info')}
        ${navLink('/contact', 'تماس با ما', 'fa-envelope')}
      </div>
      <a href="/contact" class="mp-nav-cta"><i class="fas fa-briefcase"></i> خرید سازمانی</a>
    </div>
  </nav>

  <!-- ===== Mobile bar ===== -->
  <div class="mp-mobbar mp-show-mobile">
    <button id="mp-menu-btn" class="mp-act" aria-label="منو"><i class="fas fa-bars"></i></button>
    <a href="/" class="mp-logo" style="${logoStyle}" aria-label="${escapeAttr(siteName)}">${ncImg(logoSrc, { alt: siteName, cls: 'mp-logo-img', sizes: '60px', ratio: false, loading: 'eager', attrs: logoDims })}</a>
    <a href="/account" class="mp-act" aria-label="حساب کاربری"><i class="far fa-user"></i></a>
  </div>
  <div class="mp-container mp-search-mobile mp-show-mobile">
    <form class="mp-search" id="mp-search-form-m" role="search" autocomplete="off">
      <div class="mp-search-box">
        <input class="mp-search-input" type="text" name="q" placeholder="جستجو در بین هزاران کالا..." aria-label="جستجوی محصول">
        <button type="button" class="mp-search-submit" aria-label="جستجو"><i class="fas fa-search"></i></button>
      </div>
      <div class="mp-suggest"></div>
    </form>
  </div>
</header>

<!-- ===== Mobile drawer ===== -->
<div id="mp-drawer-overlay" class="mp-drawer-overlay"></div>
<aside id="mp-drawer" class="mp-drawer" aria-label="منوی موبایل">
  <div class="mp-drawer-head">
    <span style="font-weight:800;font-size:16px;color:var(--mp-primary)">${escapeHtml(siteName)}</span>
    <button id="mp-drawer-close" class="mp-act" aria-label="بستن"><i class="fas fa-times"></i></button>
  </div>
  <div id="nc-drawer-user" class="mp-drawer-user"></div>
  <div class="mp-drawer-sec">دسته‌بندی کالاها</div>
  ${navCats.map(c => `
  <div class="mp-drawer-acc">
    <button type="button" class="mp-drawer-acc-btn">
      <i class="fas ${escapeAttr(c.icon || 'fa-layer-group')} ic"></i>
      <span>${escapeHtml(c.name)}</span>
      <i class="fas fa-chevron-down"></i>
    </button>
    <div class="mp-drawer-acc-body">
      ${c.is_linkable !== 0 ? `<a href="/products?category=${escapeAttr(c.slug)}"><span>همه ${escapeHtml(c.name)}</span>${c.count ? `<span class="n">${faDigits(c.count)}</span>` : ''}</a>` : ''}
      ${(c.children || []).map(sc => sc.is_linkable === 0
        ? `<a class="nc-nolink"><span>${escapeHtml(sc.name)}</span></a>`
        : `<a href="/products?category=${escapeAttr(sc.slug)}"><span>${escapeHtml(sc.name)}</span>${sc.count ? `<span class="n">${faDigits(sc.count)}</span>` : ''}</a>`).join('')}
    </div>
  </div>`).join('')}
  <div class="mp-drawer-sec">دسترسی سریع</div>
  <a href="/products" class="mp-drawer-link"><i class="fas fa-box"></i>همه محصولات</a>
  <a href="/brands" class="mp-drawer-link"><i class="fas fa-award"></i>برندهای معتبر</a>
  <a href="/blog" class="mp-drawer-link"><i class="fas fa-newspaper"></i>مجله</a>
  <a href="/about" class="mp-drawer-link"><i class="fas fa-circle-info"></i>درباره ما</a>
  <a href="/contact" class="mp-drawer-link"><i class="fas fa-envelope"></i>تماس با ما</a>
  ${channels.length ? `
  <div class="mp-drawer-sec">${escapeHtml(expertLabel)}</div>
  <div class="mp-drawer-chans">
    ${channels.map(c => `<a href="${escapeAttr(c.href)}"${c.external ? ' target="_blank" rel="noopener"' : ''} class="mp-chan-chip"><i class="${c.icon}"></i><span>${escapeHtml(c.display || c.label)}</span></a>`).join('')}
  </div>` : ''}
</aside>

<main id="main-content" data-lv="mp" class="flex-1" role="main" tabindex="-1">
${content}
</main>

<!-- ===== Footer ===== -->
<footer class="mp-footer" role="contentinfo">
  <div class="mp-container mp-footer-top">
    <div class="mp-footer-sellpoints">
      <span class="mp-fsell"><i class="fas fa-truck-fast"></i><span><b>ارسال سریع</b><span>به سراسر کشور</span></span></span>
      <span class="mp-fsell"><i class="fas fa-shield-halved"></i><span><b>ضمانت اصالت</b><span>کالای اورجینال</span></span></span>
      <span class="mp-fsell"><i class="fas fa-rotate-left"></i><span><b>۷ روز ضمانت بازگشت</b><span>بدون قید و شرط</span></span></span>
      <span class="mp-fsell"><i class="fas fa-headset"></i><span><b>پشتیبانی</b><span>۷ روز هفته پاسخگو</span></span></span>
    </div>
  </div>
  <div class="mp-container mp-footer-grid">
    <div>
      <h4 class="mp-footer-title">${escapeHtml(siteName)}</h4>
      <p class="mp-footer-about">${escapeHtml(settings.footer_about || `${siteName} یک فروشگاه اینترنتی چندمنظوره است؛ از تجهیزات شبکه و قطعات الکترونیکی تا لوازم جانبی موبایل، کالای دیجیتال، لوازم خانگی، محصولات آرایشی و بهداشتی و ابزارآلات صنعتی. هدف ما خریدی مطمئن، سریع و با قیمت منصفانه برای همه مشتریان است.`)}</p>
      <div class="mp-footer-social">
        ${channels.map(c => chanLink(c, 'mp-social')).join('')}
      </div>
    </div>
    <div>
      <h4 class="mp-footer-title">دسترسی سریع</h4>
      <ul class="mp-footer-links">
        ${footQuick.map(l => `<li><a href="${escapeAttr(l.href || '#')}">${escapeHtml(l.title)}</a></li>`).join('')}
      </ul>
    </div>
    <div>
      <h4 class="mp-footer-title">خدمات مشتریان</h4>
      <ul class="mp-footer-links">
        <li><a href="/account">حساب کاربری</a></li>
        <li><a href="/account">سفارش‌های من</a></li>
        <li><a href="/cart">سبد خرید</a></li>
        <li><a href="/terms">شرایط گارانتی</a></li>
        <li><a href="/privacy">حریم خصوصی</a></li>
        <li><a href="/terms">شرایط استفاده</a></li>
      </ul>
    </div>
    <div>
      <h4 class="mp-footer-title">اطلاع از تخفیف‌ها</h4>
      <ul class="mp-footer-contact">
        ${settings.phone   ? `<li><i class="fas fa-phone"></i><span>${escapeHtml(settings.phone)}</span></li>` : ''}
        ${settings.email   ? `<li><i class="far fa-envelope"></i><span>${escapeHtml(settings.email)}</span></li>` : ''}
        ${settings.address ? `<li><i class="fas fa-location-dot"></i><span>${escapeHtml(settings.address)}</span></li>` : ''}
      </ul>
      <form id="newsletter-form" class="mp-newsletter">
        <input type="email" name="email" required placeholder="ایمیل شما برای دریافت تخفیف‌ها" aria-label="ایمیل">
        <button type="submit">عضویت</button>
      </form>
      <div class="mp-footer-cats">
        ${navCats.slice(0, 8).map(c => c.is_linkable === 0 ? '' : `<a href="/products?category=${escapeAttr(c.slug)}">${escapeHtml(c.name)}</a>`).join('')}
      </div>
    </div>
  </div>
  <div class="mp-container mp-footer-trust">
    ${enamadUrl ? `<div class="mp-enamad-box"><a href="${escapeHtml(enamadUrl)}" target="_blank" rel="noopener" title="نماد اعتماد الکترونیکی"><img src="/static/images/enamad.png" width="110" height="131" alt="نماد اعتماد الکترونیکی" decoding="async"></a></div>` : ''}
  </div>
  <div class="mp-container mp-footer-bottom">
    <span>© ${new Date().getFullYear()} ${escapeHtml(siteName)} — فروشگاه اینترنتی چندمنظوره | تمام حقوق محفوظ است.</span>
    <span>طراحی و توسعه: تیم فنی ${escapeHtml(siteName)}</span>
  </div>
</footer>

<!-- ===== Mobile bottom nav ===== -->
<nav class="nc-bottomnav mp-show-mobile" aria-label="ناوبری موبایل">
  <a href="/" class="nc-bottomnav-item ${path === '/' ? 'is-active' : ''}"><i class="fas fa-home"></i><span>خانه</span></a>
  <a href="/categories" class="nc-bottomnav-item ${isActive('/categories') ? 'is-active' : ''}"><i class="fas fa-th-large"></i><span>دسته‌ها</span></a>
  <a href="/products" class="nc-bottomnav-item ${isActive('/products') ? 'is-active' : ''}"><i class="fas fa-box"></i><span>محصولات</span></a>
  <a href="/cart" class="nc-bottomnav-item nc-bottomnav-cart ${isActive('/cart') ? 'is-active' : ''}"><i class="fas fa-shopping-cart"></i><span id="cart-count-m" class="nc-bottomnav-badge hidden">0</span><span>سبد</span></a>
  <a href="/account" class="nc-bottomnav-item ${isActive('/account') ? 'is-active' : ''}"><i class="far fa-user"></i><span>حساب</span></a>
</nav>

<button id="mp-backtop" class="mp-backtop" aria-label="بازگشت به بالا"><i class="fas fa-chevron-up"></i></button>

<div id="toast-container" class="fixed top-24 left-4 z-[200] space-y-2" role="region" aria-live="polite" aria-label="اعلان‌ها"></div>

<script src="/static/js/site.js?v=${MPV}" defer></script>
<script src="/static/js/mp-store.js?v=${MPV}" defer></script>
</body>
</html>`;
}

function escapeHtml(s) {
    if (s === null || s === undefined) return '';
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function escapeAttr(s) { return escapeHtml(s); }
function chanLink(c, cls) {
    return `<a href="${escapeAttr(c.href)}"${c.external ? ' target="_blank" rel="noopener"' : ''} class="${cls}" aria-label="${escapeAttr(c.label)}"><i class="${c.icon}"></i></a>`;
}
