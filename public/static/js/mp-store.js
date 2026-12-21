/* رادیس — MP runtime (صفحات فروشگاه چندمنظوره)
 * فقط با چیدمان mpLayout لود می‌شود؛ صفحه تک‌محصول این فایل را لود نمی‌کند.
 * Behaviors: drawer, mega menu, advanced search suggestions, user menu, back-to-top.
 * Delegated listeners survive pjax swaps (header stays mounted).
 */
(function () {
  'use strict';

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /* ---------------- drawer ---------------- */
  var drawer = document.getElementById('mp-drawer');
  var overlay = document.getElementById('mp-drawer-overlay');
  var drawerBtn = document.getElementById('mp-menu-btn');
  var drawerClose = document.getElementById('mp-drawer-close');
  function openDrawer() { if (!drawer) return; drawer.classList.add('open'); overlay.classList.add('open'); document.body.classList.add('mp-noscroll'); }
  function closeDrawer() { if (!drawer) return; drawer.classList.remove('open'); overlay.classList.remove('open'); document.body.classList.remove('mp-noscroll'); }
  if (drawerBtn) drawerBtn.addEventListener('click', openDrawer);
  if (drawerClose) drawerClose.addEventListener('click', closeDrawer);
  if (overlay) overlay.addEventListener('click', closeDrawer);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeDrawer(); });

  // accordion (delegated so it works after pjax too)
  document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('.mp-drawer-acc-btn') : null;
    if (!b) return;
    b.parentElement.classList.toggle('open');
  });

  /* ---------------- mega menu ---------------- */
  var catsWrap = document.getElementById('mp-cats-wrap');
  if (catsWrap) {
    var closeT = null;
    function openMega() { clearTimeout(closeT); catsWrap.classList.add('open'); }
    function closeMega() { catsWrap.classList.remove('open'); }
    function scheduleClose() { clearTimeout(closeT); closeT = setTimeout(closeMega, 220); }
    catsWrap.addEventListener('mouseenter', openMega);
    catsWrap.addEventListener('mouseleave', scheduleClose);
    var btn = catsWrap.querySelector('.mp-cats-btn');
    if (btn) btn.addEventListener('click', function (e) {
      e.preventDefault();
      catsWrap.classList.contains('open') ? scheduleClose() : openMega();
    });
    document.addEventListener('click', function (e) {
      if (!catsWrap.contains(e.target)) closeMega();
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeMega(); });

    // rail -> panel switching (hover + focus)
    var rails = catsWrap.querySelectorAll('.mp-mega-rail > li');
    var panels = catsWrap.querySelectorAll('.mp-mega-sub');
    function activate(idx) {
      rails.forEach(function (li) { li.classList.toggle('active', li.getAttribute('data-mega') === String(idx)); });
      panels.forEach(function (p) { p.classList.toggle('active', p.getAttribute('data-mega-panel') === String(idx)); });
    }
    rails.forEach(function (li) {
      var idx = li.getAttribute('data-mega');
      li.addEventListener('mouseenter', function () { activate(idx); });
      li.querySelector('a').addEventListener('focus', function () { activate(idx); });
    });
    activate(rails.length ? rails[0].getAttribute('data-mega') : '0');
  }

  /* ---------------- user dropdown ---------------- */
  var userWrap = document.getElementById('mp-user-wrap');
  if (userWrap) {
    var uMenu = userWrap.querySelector('.mp-user-menu');
    var uBtn = userWrap.querySelector('.mp-act') || userWrap.querySelector('.mp-user-slot');
    if (uMenu && uBtn) {
      uBtn.addEventListener('click', function (e) {
        e.preventDefault();
        uMenu.classList.toggle('open');
      });
      document.addEventListener('click', function (e) { if (!userWrap.contains(e.target)) uMenu.classList.remove('open'); });
    }
  }

  /* ---------------- back to top ---------------- */
  var topBtn = document.getElementById('mp-backtop');
  if (topBtn) {
    window.addEventListener('scroll', function () {
      topBtn.classList.toggle('show', window.scrollY > 480);
    }, { passive: true });
    topBtn.addEventListener('click', function () { window.scrollTo({ top: 0, behavior: 'smooth' }); });
  }

  /* ---------------- advanced search suggestions ---------------- */
  var TRENDS = [
    { t: 'سوییچ شبکه', href: '/products?q=' + encodeURIComponent('سوییچ') },
    { t: 'مودم و روتر', href: '/products?q=' + encodeURIComponent('مودم') },
    { t: 'هدفون', href: '/products?q=' + encodeURIComponent('هدفون') },
    { t: 'پاوربانک', href: '/products?q=' + encodeURIComponent('پاوربانک') },
    { t: 'ابزار برقی', href: '/products?q=' + encodeURIComponent('ابزار') },
    { t: 'آداپتور', href: '/products?q=' + encodeURIComponent('آداپتور') }
  ];

  function priceLabel(p) {
    var v = Number(p.discount_price || p.price || 0);
    if (!v) return 'استعلام قیمت';
    try { return new Intl.NumberFormat('fa-IR').format(v) + ' تومان'; }
    catch (e) { return String(v); }
  }

  function bindSearch(formId) {
    var form = document.getElementById(formId);
    if (!form) return;
    var input = form.querySelector('.mp-search-input');
    var catSel = form.querySelector('.mp-search-cat');
    var box = form.querySelector('.mp-suggest');
    if (!input || !box) return;
    var timer = null, seq = 0, items = [], selIdx = -1, lastQ = '';

    function showEmpty(msg) {
      box.innerHTML = '<div class="mp-suggest-empty">' + esc(msg || 'نتیجه‌ای یافت نشد') + '</div>';
      box.classList.add('open');
    }
    function showTrends() {
      box.innerHTML = '<div class="mp-suggest-trends"><b>جستجوهای پرطرفدار</b><div class="mp-trend-chips">' +
        TRENDS.map(function (t) { return '<a href="' + esc(t.href) + '">' + esc(t.t) + '</a>'; }).join('') +
        '</div></div>';
      box.classList.add('open');
    }
    function render(items) {
      if (!items.length) { showEmpty(); return; }
      box.innerHTML = '<div class="mp-suggest-head"><span>نتایج پیشنهادی</span><span>' +
        new Intl.NumberFormat('fa-IR').format(items._total || items.length) + ' نتیجه</span></div>' +
        '<ul class="mp-suggest-list">' + items.map(function (p) {
          return '<li><a class="mp-suggest-item" href="/product/' + encodeURIComponent(p.slug || '') + '">' +
            '<img src="' + esc(p.image || '/static/images/p1.svg') + '" alt="" loading="lazy" onerror="this.onerror=null;this.src=\'/static/images/p1.svg\'">' +
            '<span class="t"><b>' + esc(p.name) + '</b><span>' + esc(p.category_name || '') + '</span></span>' +
            '<span class="p">' + esc(priceLabel(p)) + '</span></a></li>';
        }).join('') + '</ul>' +
        '<a class="mp-suggest-foot" href="#">مشاهده همه نتایج برای «' + esc(lastQ) + '»</a>';
      box.classList.add('open');
      items = Array.prototype.slice.call(box.querySelectorAll('.mp-suggest-item'));
      var foot = box.querySelector('.mp-suggest-foot');
      if (foot) foot.addEventListener('click', function (e) { e.preventDefault(); submitSearch(); });
      selIdx = -1;
    }
    function submitSearch() {
      close();
      var q = input.value.trim();
      var cat = catSel ? catSel.value : '';
      var u = '/products?' + (q ? 'q=' + encodeURIComponent(q) + '&' : '') + (cat ? 'category=' + encodeURIComponent(cat) + '&' : '') + 'sort=newest';
      location.href = u.replace(/[?&]+$/, '');
    }
    function close() { box.classList.remove('open'); selIdx = -1; }

    input.addEventListener('input', function () {
      clearTimeout(timer);
      var q = input.value.trim();
      if (q.length < 2) { lastQ = ''; showTrends(); return; }
      timer = setTimeout(function () {
        var my = ++seq;
        lastQ = q;
        var params = { q: q, limit: 6, sort: 'popular' };
        if (catSel && catSel.value) params.category = catSel.value;
        axios.get('/api/products', { params: params }).then(function (r) {
          if (my !== seq) return;
          var d = (r.data && r.data.data) || {};
          var list = (d.items || []).slice(0, 6);
          list._total = d.total || list.length;
          render(list);
        }).catch(function () { if (my === seq) showEmpty('خطا در دریافت نتایج'); });
      }, 260);
    });
    input.addEventListener('focus', function () {
      if (!box.classList.contains('open')) {
        if (input.value.trim().length >= 2 && items.length) box.classList.add('open');
        else showTrends();
      }
    });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (selIdx >= 0 && items[selIdx]) { location.href = items[selIdx].getAttribute('href'); return; }
        submitSearch();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (!items.length) return;
        e.preventDefault();
        selIdx = e.key === 'ArrowDown' ? Math.min(items.length - 1, selIdx + 1) : Math.max(0, selIdx - 1);
        items.forEach(function (el, i) { el.classList.toggle('sel', i === selIdx); });
      } else if (e.key === 'Escape') { close(); }
    });
    var sub = form.querySelector('.mp-search-submit');
    if (sub) sub.addEventListener('click', function (e) { e.preventDefault(); submitSearch(); });
    form.addEventListener('submit', function (e) { e.preventDefault(); submitSearch(); });
    document.addEventListener('click', function (e) { if (!form.contains(e.target)) close(); });
  }
  bindSearch('mp-search-form');
  bindSearch('mp-search-form-m');
})();
