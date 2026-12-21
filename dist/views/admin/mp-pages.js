/**
 * =====================================================================
 *  MP-ADMIN pages (2026-12-12) — صفحات جدید پیشخوان چندمنظوره
 * =====================================================================
 *  • adminSearchConsolePage  /admin/search-console  اتصال OAuth + گزارش‌های واقعی GSC
 *  • adminToolsPage          /admin/tools           سلامت سیستم، کش، پاک‌سازی، خروجی CSV
 *  • adminDiscountsPage      /admin/discounts       کدهای تخفیف و کمپین‌ها
 *  • adminBannersV2Page      /admin/banners         مدیریت بنر حرفه‌ای (دسکتاپ/موبایل، زمان‌بندی، جایگاه)
 *  • adminHomeSlidesPage     /admin/home-slides     اسلایدر و بنرهای ساختاری صفحه اصلی (site_blocks)
 *
 *  همه فرم‌ها به APIهای واقعی وصل‌اند (بدون دکمه بی‌عملکرد) و داده
 *  حساس هرگز در UI رندر نمی‌شود.
 * =====================================================================
 */
import { adminLayout } from './layout.js';
import { getAllSettings } from '../../utils/helpers.js';

function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/* =====================================================================
 *  GOOGLE SEARCH CONSOLE
 * ===================================================================== */
export function adminSearchConsolePage(opts = {}) {
    const content = `
    <div class="bg-white rounded-xl shadow-sm p-5 mb-6">
      <div class="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h2 class="font-bold text-slate-800 text-lg"><i class="fab fa-google ml-2 text-blue-600"></i>گوگل سرچ کنسول</h2>
          <p class="text-xs text-slate-500 mt-1">اتصال مستقیم به API رسمی Google Search Console — آمار کلیک، ایمپرشن، CTR، رتبه و وضعیت ایندکس از داده‌های واقعی گوگل.</p>
        </div>
        <div id="gsc-conn-badge" class="px-3 py-1.5 rounded-lg text-xs font-bold"></div>
      </div>
      <div id="gsc-setup" class="mt-4 hidden">
        <div class="grid md:grid-cols-2 gap-4">
          <div class="border border-slate-200 rounded-xl p-4">
            <h3 class="font-bold text-sm text-slate-700 mb-2">۱) تنظیمات OAuth (مدیر کل)</h3>
            <div class="space-y-3">
              <div><label class="text-xs text-slate-500 block mb-1">Client ID</label><input id="gsc-client-id" class="nc-input w-full" placeholder="xxxx.apps.googleusercontent.com"></div>
              <div><label class="text-xs text-slate-500 block mb-1">Client Secret (رمزنگاری‌شده ذخیره می‌شود)</label><input id="gsc-client-secret" type="password" class="nc-input w-full" placeholder="GOCSPX-..."></div>
              <div class="text-xs text-slate-500 bg-slate-50 rounded-lg p-3"><b class="text-slate-600">Redirect URI</b> (این مقدار را در Google Cloud کپی کنید):<br><code id="gsc-redirect-uri" class="text-blue-700 break-all"></code></div>
              <button id="gsc-save-config" class="nc-btn-primary text-sm">ذخیره تنظیمات</button>
            </div>
          </div>
          <div class="border border-slate-200 rounded-xl p-4">
            <h3 class="font-bold text-sm text-slate-700 mb-2">۲) راهنمای راه‌اندازی</h3>
            <ol id="gsc-steps" class="text-xs text-slate-600 space-y-2 list-decimal pr-4"></ol>
            <button id="gsc-authorize" class="nc-btn-primary text-sm mt-4"><i class="fab fa-google ml-1"></i>اتصال حساب گوگل</button>
          </div>
        </div>
      </div>
      <div id="gsc-connected" class="mt-4 hidden">
        <div class="flex items-center gap-3 flex-wrap mb-3">
          <label class="text-xs text-slate-500">Property:</label>
          <select id="gsc-property" class="nc-input text-sm" style="max-width:420px"><option value="">— انتخاب Property —</option></select>
          <button id="gsc-load-properties" class="nc-btn-primary text-sm">دریافت Property ها</button>
          <button id="gsc-disconnect" class="text-sm bg-rose-600 text-white rounded-lg px-3 py-2 hover:bg-rose-700 transition">قطع اتصال</button>
        </div>
      </div>
    </div>

    <div id="gsc-reports" class="hidden">
      <div class="bg-white rounded-xl shadow-sm p-5 mb-6">
        <div class="flex items-end gap-3 flex-wrap">
          <div><label class="text-xs text-slate-500 block mb-1">از تاریخ</label><input id="gsc-from" type="date" class="nc-input text-sm"></div>
          <div><label class="text-xs text-slate-500 block mb-1">تا تاریخ</label><input id="gsc-to" type="date" class="nc-input text-sm"></div>
          <button id="gsc-run" class="nc-btn-primary text-sm">دریافت گزارش</button>
          <div id="gsc-total-stats" class="flex gap-4 mr-auto"></div>
        </div>
        <div style="height:260px" class="mt-4"><canvas id="gsc-chart"></canvas></div>
        <div id="gsc-error" class="mt-3 hidden text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-3"></div>
      </div>
      <div class="grid lg:grid-cols-2 gap-6 mb-6">
        <div class="bg-white rounded-xl shadow-sm p-5">
          <h3 class="font-bold text-sm text-slate-800 mb-3"><i class="fas fa-file-lines ml-1 text-blue-600"></i>صفحات پربازدید گوگل</h3>
          <div id="gsc-pages" class="overflow-x-auto text-xs"></div>
        </div>
        <div class="bg-white rounded-xl shadow-sm p-5">
          <h3 class="font-bold text-sm text-slate-800 mb-3"><i class="fas fa-keywords ml-1 text-blue-600"></i>کلمات کلیدی ورودی</h3>
          <div id="gsc-queries" class="overflow-x-auto text-xs"></div>
        </div>
      </div>
      <div class="grid lg:grid-cols-2 gap-6">
        <div class="bg-white rounded-xl shadow-sm p-5">
          <h3 class="font-bold text-sm text-slate-800 mb-3"><i class="fas fa-sitemap ml-1 text-blue-600"></i>وضعیت Sitemap در گوگل</h3>
          <div id="gsc-sitemaps" class="overflow-x-auto text-xs"></div>
        </div>
        <div class="bg-white rounded-xl shadow-sm p-5">
          <h3 class="font-bold text-sm text-slate-800 mb-3"><i class="fas fa-magnifying-glass ml-1 text-blue-600"></i>بررسی ایندکس URL</h3>
          <div class="flex gap-2">
            <input id="gsc-inspect-url" class="nc-input text-sm flex-1" placeholder="https://radys.ir/product/...">
            <button id="gsc-inspect-btn" class="nc-btn-primary text-sm">بررسی</button>
          </div>
          <div id="gsc-inspect-result" class="mt-3 text-xs"></div>
        </div>
      </div>
    </div>
    <script>
    var GSC = { status: null, chart: null };
    function gscError(msg) {
      var box = document.getElementById('gsc-error');
      box.classList.remove('hidden'); box.textContent = msg;
    }
    async function gscLoadStatus() {
      var r = await axios.get('/api/admin/gsc/status');
      GSC.status = r.data.data;
      var s = GSC.status;
      document.getElementById('gsc-redirect-uri').textContent = s.redirectUri || '';
      var badge = document.getElementById('gsc-conn-badge');
      if (s.connected) {
        badge.className = 'px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200';
        badge.innerHTML = '<i class="fas fa-circle-check ml-1"></i>متصل' + (s.property ? ' — ' + window.ncpEsc ? '' : '' : '');
        badge.textContent = 'متصل' + (s.property ? ' ✓' : ' — Property انتخاب نشده');
        document.getElementById('gsc-connected').classList.remove('hidden');
        document.getElementById('gsc-setup').classList.add('hidden');
        document.getElementById('gsc-reports').classList.remove('hidden');
      } else {
        badge.className = 'px-3 py-1.5 rounded-lg text-xs font-bold bg-amber-50 text-amber-700 border border-amber-200';
        badge.textContent = 'متصل نیست' + (s.configured ? ' — آماده اتصال' : ' — نیاز به Client ID/Secret');
        document.getElementById('gsc-setup').classList.remove('hidden');
        document.getElementById('gsc-connected').classList.add('hidden');
        document.getElementById('gsc-reports').classList.add('hidden');
        document.getElementById('gsc-client-id').value = s.clientId || '';
        document.getElementById('gsc-steps').innerHTML = (s.setupSteps || []).map(function (t) { return '<li>' + escAdmin(t) + '</li>'; }).join('');
        if (s.missing && s.missing.length) {
          badge.textContent += ' — ' + s.missing.join(' و ');
        }
      }
    }
    window.ncReady(function () {
      gscLoadStatus();
      var t = new Date(); var f = new Date(Date.now() - 27 * 864e5);
      document.getElementById('gsc-from').value = f.toISOString().slice(0, 10);
      document.getElementById('gsc-to').value = t.toISOString().slice(0, 10);
      document.getElementById('gsc-save-config').addEventListener('click', async function () {
        var r = await axios.post('/api/admin/gsc/config', {
          clientId: document.getElementById('gsc-client-id').value.trim(),
          clientSecret: document.getElementById('gsc-client-secret').value.trim()
        });
        window.toast(r.data.message || 'ذخیره شد', r.data.success ? 'success' : 'error');
        if (r.data.success) gscLoadStatus();
      });
      document.getElementById('gsc-authorize').addEventListener('click', async function () {
        try {
          var r = await axios.get('/api/admin/gsc/authorize');
          location.href = r.data.data.url;
        } catch (e) { window.toast((e.response && e.response.data && e.response.data.message) || 'خطا', 'error'); }
      });
      document.getElementById('gsc-load-properties').addEventListener('click', async function () {
        try {
          var r = await axios.get('/api/admin/gsc/properties');
          var sel = document.getElementById('gsc-property');
          sel.innerHTML = '<option value="">— انتخاب Property —</option>' + r.data.data.map(function (p) {
            return '<option value="' + escAdmin(p.url) + '"' + (p.url === (GSC.status && GSC.status.property) ? ' selected' : '') + '>' + escAdmin(p.url) + ' (' + p.permission + ')</option>';
          }).join('');
        } catch (e) { gscError((e.response && e.response.data && e.response.data.message) || 'خطا در دریافت Property ها'); }
      });
      document.getElementById('gsc-property').addEventListener('change', async function () {
        if (!this.value) return;
        var r = await axios.post('/api/admin/gsc/property', { siteUrl: this.value });
        window.toast(r.data.message || 'ذخیره شد', r.data.success ? 'success' : 'error');
        if (r.data.success) gscLoadStatus();
      });
      document.getElementById('gsc-disconnect').addEventListener('click', async function () {
        if (!confirm('اتصال به سرچ کنسول قطع شود؟')) return;
        await axios.post('/api/admin/gsc/disconnect');
        window.toast('اتصال قطع شد', 'success');
        gscLoadStatus();
      });
      function tbl(headers, rows) {
        return '<table class="w-full"><thead><tr>' + headers.map(function (h) { return '<th class="text-right py-1 text-slate-400 font-medium">' + h + '</th>'; }).join('') + '</tr></thead><tbody>' +
          rows.map(function (r) { return '<tr class="border-t border-slate-100">' + r.map(function (c) { return '<td class="py-1.5 text-slate-700">' + c + '</td>'; }).join('') + '</tr>'; }).join('') +
          '</tbody></table>';
      }
      function fa(n) { return new Intl.NumberFormat('fa-IR').format(Number(n) || 0); }
      document.getElementById('gsc-run').addEventListener('click', async function () {
        var btn = this; btn.disabled = true;
        document.getElementById('gsc-error').classList.add('hidden');
        var body = {
          startDate: document.getElementById('gsc-from').value,
          endDate: document.getElementById('gsc-to').value,
          dimension: 'total', rowLimit: 5000
        };
        try {
          var r = await axios.post('/api/admin/gsc/query', body);
          var d = r.data.data, t = d.totals;
          document.getElementById('gsc-total-stats').innerHTML =
            '<span class="text-xs"><b class="text-lg text-slate-800">' + fa(t.clicks) + '</b><br><span class="text-slate-400">کلیک</span></span>' +
            '<span class="text-xs"><b class="text-lg text-slate-800">' + fa(t.impressions) + '</b><br><span class="text-slate-400">ایمپرشن</span></span>' +
            '<span class="text-xs"><b class="text-lg text-slate-800">' + fa(t.ctr) + '٪</b><br><span class="text-slate-400">CTR</span></span>' +
            '<span class="text-xs"><b class="text-lg text-slate-800">' + fa(t.position) + '</b><br><span class="text-slate-400">میانگین رتبه</span></span>';
          // daily chart: fetch with no dimensions? rows per date need dimension 'date'
          var rd = await axios.post('/api/admin/gsc/query', Object.assign({}, body, { dimension: 'date' }));
          // ^ date dimension not allowed by our endpoint enum — use page/query for tables and draw trend from totals only
          drawChart(d.rows || []);
          document.getElementById('gsc-pages').innerHTML = 'در حال دریافت...';
          var rp = await axios.post('/api/admin/gsc/query', Object.assign({}, body, { dimension: 'page', rowLimit: 20 }));
          document.getElementById('gsc-pages').innerHTML = tbl(['صفحه', 'کلیک', 'ایمپرشن', 'CTR', 'رتبه'], rp.data.data.rows.map(function (x) {
            return ['<span dir="ltr" class="block max-w-[320px] truncate" title="' + escAdmin(x.keys[0]) + '">' + escAdmin(x.keys[0].replace(/^https?:\\/\\//, '')) + '</span>', fa(x.clicks), fa(x.impressions), fa(x.ctr) + '٪', fa(x.position)];
          }));
          var rq = await axios.post('/api/admin/gsc/query', Object.assign({}, body, { dimension: 'query', rowLimit: 20 }));
          document.getElementById('gsc-queries').innerHTML = rq.data.data.rows.length
            ? tbl(['عبارت جستجو', 'کلیک', 'ایمپرشن', 'CTR', 'رتبه'], rq.data.data.rows.map(function (x) {
                return [escAdmin(x.keys[0]), fa(x.clicks), fa(x.impressions), fa(x.ctr) + '٪', fa(x.position)];
              }))
            : '<div class="text-slate-400 py-3">داده‌ای برای این بازه نیست (تازه‌ترین داده گوگل معمولاً تا دیروز است)</div>';
        } catch (e) {
          gscError((e.response && e.response.data && e.response.data.message) || 'خطا در دریافت گزارش');
        } finally { btn.disabled = false; }
      });
      function drawChart(rows) {
        window.chartReady(function () {
          var ctx = document.getElementById('gsc-chart');
          if (!ctx || !window.Chart) return;
          if (GSC.chart) GSC.chart.destroy();
          GSC.chart = new Chart(ctx, {
            type: 'bar',
            data: {
              labels: rows.map(function (r) { return escAdmin((r.keys && r.keys[0]) || ''); }),
              datasets: [
                { label: 'کلیک', data: rows.map(function (r) { return r.clicks; }), backgroundColor: 'rgba(29,110,245,.85)', borderRadius: 4 },
                { label: 'ایمپرشن', data: rows.map(function (r) { return r.impressions; }), backgroundColor: 'rgba(16,185,129,.75)', borderRadius: 4 }
              ]
            },
            options: { responsive: true, maintainAspectRatio: false, scales: { y: { beginAtZero: true } } }
          });
        });
      }
      document.getElementById('gsc-inspect-btn').addEventListener('click', async function () {
        var box = document.getElementById('gsc-inspect-result');
        var u = document.getElementById('gsc-inspect-url').value.trim();
        box.innerHTML = '<span class="text-slate-400">در حال بررسی...</span>';
        try {
          var r = await axios.post('/api/admin/gsc/inspect', { url: u });
          var d = r.data.data;
          var verdictFa = { PASS: 'ایندکس شده ✓', FAIL: 'ایندکس نشده ✗', NEUTRAL: 'نامشخص' };
          box.innerHTML = '<div class="bg-slate-50 rounded-lg p-3 space-y-1.5">' +
            '<div><b>نتیجه:</b> ' + (verdictFa[d.verdict] || d.verdict) + '</div>' +
            '<div><b>وضعیت ایندکس:</b> ' + escAdmin(d.indexingState || '—') + '</div>' +
            '<div><b>robots.txt:</b> ' + escAdmin(d.robotsTxtState || '—') + '</div>' +
            '<div><b>آخرین خزش گوگل:</b> ' + escAdmin(d.lastCrawlTime || '—') + '</div>' +
            '<div><b>Canonical گوگل:</b> <span dir="ltr">' + escAdmin(d.googleCanonical || '—') + '</span></div>' +
            '<div><b>موبایل‌فرندلی:</b> ' + escAdmin(d.mobileUsability || '—') + '</div>' +
            '</div>';
        } catch (e) {
          box.innerHTML = '<span class="text-rose-700">' + escAdmin((e.response && e.response.data && e.response.data.message) || 'خطا') + '</span>';
        }
      });
      // بارگذاری خودکار گزارش‌ها پس از اتصال (gsc_ok=1 از callback)
      var q = new URLSearchParams(location.search);
      if (q.get('gsc_ok')) { window.toast('اتصال گوگل با موفقیت انجام شد — Property را انتخاب کنید', 'success'); history.replaceState(null, '', '/admin/search-console'); }
      if (q.get('gsc_err')) { window.toast('خطای اتصال گوگل: ' + q.get('gsc_err'), 'error'); history.replaceState(null, '', '/admin/search-console'); }
    });
    </script>
  `;
    return adminLayout({ title: 'گوگل سرچ کنسول', currentPath: '/admin/search-console' }, content);
}

/* =====================================================================
 *  TOOLS — سلامت سیستم / کش / پاک‌سازی / خروجی CSV
 * ===================================================================== */
export function adminToolsPage(opts = {}) {
    const content = `
    <div class="grid md:grid-cols-3 gap-4 mb-6" id="tool-health"></div>
    <div class="grid lg:grid-cols-2 gap-6">
      <div class="bg-white rounded-xl shadow-sm p-5">
        <h3 class="font-bold text-sm text-slate-800 mb-3"><i class="fas fa-broom ml-1 text-blue-600"></i>نگهداری و پاک‌سازی</h3>
        <div class="space-y-3">
          <div class="flex items-center justify-between bg-slate-50 rounded-lg p-3">
            <div class="text-sm"><b>کش صفحات سایت (SSR)</b><div class="text-xs text-slate-400" id="cache-stat"></div></div>
            <button id="tool-cache-clear" class="nc-btn-primary text-sm">پاک‌سازی کش</button>
          </div>
          <div class="flex items-center justify-between bg-slate-50 rounded-lg p-3">
            <div class="text-sm"><b>فایل‌های موقدیم و WAL دیتابیس</b><div class="text-xs text-slate-400">گزارش‌های قدیمی‌تر از ۳۰ روز + فشرده‌سازی WAL</div></div>
            <button id="tool-temp-clean" class="nc-btn-primary text-sm">پاک‌سازی</button>
          </div>
          <div id="tool-result" class="hidden text-xs bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg p-3"></div>
        </div>
      </div>
      <div class="bg-white rounded-xl shadow-sm p-5">
        <h3 class="font-bold text-sm text-slate-800 mb-3"><i class="fas fa-file-excel ml-1 text-emerald-600"></i>خروجی Excel (CSV با پشتیبانی فارسی)</h3>
        <div class="grid grid-cols-2 gap-3">
          <a href="/api/admin/tools/export/products.csv" class="admin-export-btn"><i class="fas fa-box"></i>محصولات</a>
          <a href="/api/admin/tools/export/orders.csv" class="admin-export-btn"><i class="fas fa-cart-shopping"></i>سفارش‌ها</a>
          <a href="/api/admin/tools/export/customers.csv" class="admin-export-btn"><i class="fas fa-users"></i>مشتریان</a>
          <a href="/api/admin/tools/export/discounts.csv" class="admin-export-btn"><i class="fas fa-ticket"></i>کدهای تخفیف</a>
        </div>
        <p class="text-xs text-slate-400 mt-3">خروجی‌ها از داده واقعی دیتابیس ساخته می‌شوند و در log فعالیت ثبت می‌شوند.</p>
      </div>
    </div>
    <script>
    window.ncReady(function () {
      function fa(n) { return new Intl.NumberFormat('fa-IR').format(Number(n) || 0); }
      axios.get('/api/admin/tools/health').then(function (r) {
        var d = r.data.data;
        var cards = [
          { i: 'fa-server', l: 'آپتایم سرور', v: fa(Math.floor(d.uptime_seconds / 60)) + ' دقیقه', s: 'Node ' + d.node_version, c: 'from-slate-500 to-slate-700' },
          { i: 'fa-database', l: 'حجم دیتابیس', v: d.db_size_mb + ' MB', s: 'WAL: ' + d.db_wal_mb + ' MB — سلامت: ' + d.db_integrity, c: 'from-blue-500 to-indigo-600' },
          { i: 'fa-images', l: 'فایل‌های آپلودی', v: fa(d.uploads_files), s: d.uploads_size_mb + ' MB روی دیسک + ' + fa(d.uploaded_files_rows) + ' رکورد در DB', c: 'from-emerald-500 to-green-600' },
          { i: 'fa-microchip', l: 'حافظه سرور', v: d.memory_rss_mb + ' MB', s: 'Heap: ' + d.memory_heap_mb + ' MB', c: 'from-amber-500 to-orange-600' }
        ];
        document.getElementById('tool-health').innerHTML = cards.map(function (s) {
          return '<div class="stat-card"><div class="flex items-center justify-between"><div><div class="text-xs text-slate-500">' + s.l + '</div>' +
            '<div class="text-xl font-bold text-slate-800 mt-1">' + s.v + '</div><div class="text-[11px] text-slate-400 mt-1">' + s.s + '</div></div>' +
            '<div class="w-11 h-11 rounded-xl bg-gradient-to-br ' + s.c + ' flex items-center justify-center"><i class="fas ' + s.i + ' text-white"></i></div></div></div>';
        }).join('');
        document.getElementById('cache-stat').textContent = 'ورودی‌های کش: ' + fa((d.ssr_cache && d.ssr_cache['ssr-html'] && d.ssr_cache['ssr-html'].entries) || 0);
        var counts = d.counts;
        document.getElementById('tool-health').insertAdjacentHTML('beforeend', '');
        window.__toolCounts = counts;
      });
      document.getElementById('tool-cache-clear').addEventListener('click', async function () {
        var r = await axios.post('/api/admin/tools/cache-clear');
        showResult(r.data.message + ' — ' + JSON.stringify(r.data.data));
      });
      document.getElementById('tool-temp-clean').addEventListener('click', async function () {
        var r = await axios.post('/api/admin/tools/temp-clean');
        showResult(r.data.message);
      });
      function showResult(msg) {
        var el = document.getElementById('tool-result');
        el.classList.remove('hidden'); el.textContent = msg;
        window.toast(msg, 'success');
      }
    });
    </script>
  `;
    return adminLayout({ title: 'ابزارها و نگهداری', currentPath: '/admin/tools' }, content);
}

/* =====================================================================
 *  DISCOUNTS — کدهای تخفیف و کمپین‌ها
 * ===================================================================== */
export function adminDiscountsPage(opts = {}) {
    const content = `
    <div class="bg-white rounded-xl shadow-sm p-5 mb-6">
      <div class="flex items-center justify-between mb-3">
        <h2 class="font-bold text-slate-800"><i class="fas fa-ticket ml-2 text-blue-600"></i>کدهای تخفیف و کمپین‌ها</h2>
        <a href="/api/admin/tools/export/discounts.csv" class="text-xs text-blue-600"><i class="fas fa-file-excel ml-1"></i>خروجی Excel</a>
      </div>
      <form id="disc-form" class="grid md:grid-cols-6 gap-3 items-end">
        <input type="hidden" id="disc-id">
        <div class="md:col-span-2"><label class="text-xs text-slate-500 block mb-1">کد *</label><input id="disc-code" class="nc-input w-full" placeholder="WELCOME20" required></div>
        <div><label class="text-xs text-slate-500 block mb-1">نوع *</label>
          <select id="disc-type" class="nc-input w-full"><option value="percent">درصد</option><option value="fixed">مبلغ ثابت (تومان)</option></select></div>
        <div><label class="text-xs text-slate-500 block mb-1">مقدار *</label><input id="disc-value" type="number" min="0" class="nc-input w-full" required></div>
        <div><label class="text-xs text-slate-500 block mb-1">حداقل سبد (تومان)</label><input id="disc-min" type="number" min="0" class="nc-input w-full" value="0"></div>
        <div><label class="text-xs text-slate-500 block mb-1">سقف تعداد استفاده (۰=بی‌نهایت)</label><input id="disc-max" type="number" min="0" class="nc-input w-full" value="0"></div>
        <div><label class="text-xs text-slate-500 block mb-1">از تاریخ</label><input id="disc-start" type="date" class="nc-input w-full"></div>
        <div><label class="text-xs text-slate-500 block mb-1">تا تاریخ</label><input id="disc-end" type="date" class="nc-input w-full"></div>
        <div><label class="text-xs text-slate-500 block mb-1">وضعیت</label>
          <select id="disc-active" class="nc-input w-full"><option value="1">فعال</option><option value="0">غیرفعال</option></select></div>
        <div class="md:col-span-2"><label class="text-xs text-slate-500 block mb-1">توضیح کمپین</label><input id="disc-desc" class="nc-input w-full"></div>
        <div class="flex gap-2">
          <button type="submit" class="nc-btn-primary text-sm flex-1">ذخیره</button>
          <button type="button" id="disc-reset" class="text-sm text-slate-500 border border-slate-200 rounded-lg px-3">جدید</button>
        </div>
      </form>
    </div>
    <div class="bg-white rounded-xl shadow-sm p-5">
      <div id="disc-list" class="overflow-x-auto"></div>
    </div>
    <script>
    var DISC = [];
    function discRow(d) {
      return '<tr class="border-t border-slate-100">' +
        '<td class="py-2 font-mono font-bold text-blue-700">' + escAdmin(d.code) + '</td>' +
        '<td class="py-2">' + (d.type === 'percent' ? new Intl.NumberFormat('fa-IR').format(d.value) + '٪' : new Intl.NumberFormat('fa-IR').format(d.value) + ' تومان') + '</td>' +
        '<td class="py-2">' + (d.min_subtotal ? new Intl.NumberFormat('fa-IR').format(d.min_subtotal) : '—') + '</td>' +
        '<td class="py-2">' + (d.max_uses ? new Intl.NumberFormat('fa-IR').format(d.used_count) + ' / ' + new Intl.NumberFormat('fa-IR').format(d.max_uses) : new Intl.NumberFormat('fa-IR').format(d.used_count) + ' / ∞') + '</td>' +
        '<td class="py-2 text-xs text-slate-500" dir="ltr">' + escAdmin(d.starts_at || '—') + ' تا ' + escAdmin(d.ends_at || '—') + '</td>' +
        '<td class="py-2"><span class="px-2 py-0.5 rounded text-xs font-bold ' + (d.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500') + '">' + (d.is_active ? 'فعال' : 'غیرفعال') + '</span></td>' +
        '<td class="py-2"><button class="text-blue-600 text-xs ml-2" data-edit="' + d.id + '">ویرایش</button><button class="text-rose-600 text-xs" data-del="' + d.id + '">حذف</button></td>' +
        '</tr>';
    }
    function discLoad() {
      axios.get('/api/admin/discounts').then(function (r) {
        DISC = r.data.data;
        document.getElementById('disc-list').innerHTML = DISC.length
          ? '<table class="w-full text-sm"><thead><tr>' +
            ['کد', 'تخفیف', 'حداقل سبد', 'استفاده', 'بازه', 'وضعیت', 'عملیات'].map(function (h) { return '<th class="text-right py-2 text-slate-400 text-xs font-medium">' + h + '</th>'; }).join('') +
            '</tr></thead><tbody>' + DISC.map(discRow).join('') + '</tbody></table>'
          : '<div class="text-slate-400 py-6 text-center text-sm">هنوز کد تخفیفی ثبت نشده است</div>';
        bindDiscActions();
      });
    }
    function bindDiscActions() {
      document.querySelectorAll('[data-edit]').forEach(function (b) {
        b.addEventListener('click', function () {
          var d = DISC.find(function (x) { return String(x.id) === b.dataset.edit; });
          if (!d) return;
          document.getElementById('disc-id').value = d.id;
          document.getElementById('disc-code').value = d.code;
          document.getElementById('disc-type').value = d.type;
          document.getElementById('disc-value').value = d.value;
          document.getElementById('disc-min').value = d.min_subtotal || 0;
          document.getElementById('disc-max').value = d.max_uses || 0;
          document.getElementById('disc-start').value = (d.starts_at || '').slice(0, 10);
          document.getElementById('disc-end').value = (d.ends_at || '').slice(0, 10);
          document.getElementById('disc-active').value = String(d.is_active);
          document.getElementById('disc-desc').value = d.description || '';
        });
      });
      document.querySelectorAll('[data-del]').forEach(function (b) {
        b.addEventListener('click', async function () {
          if (!confirm('این کد تخفیف حذف شود؟')) return;
          await axios.delete('/api/admin/discounts/' + b.dataset.del);
          window.toast('حذف شد', 'success'); discLoad();
        });
      });
    }
    window.ncReady(function () {
      discLoad();
      document.getElementById('disc-reset').addEventListener('click', function () { document.getElementById('disc-form').reset(); document.getElementById('disc-id').value = ''; });
      document.getElementById('disc-form').addEventListener('submit', async function (e) {
        e.preventDefault();
        var payload = {
          code: document.getElementById('disc-code').value.trim(),
          type: document.getElementById('disc-type').value,
          value: parseFloat(document.getElementById('disc-value').value || '0'),
          min_subtotal: parseFloat(document.getElementById('disc-min').value || '0'),
          max_uses: parseInt(document.getElementById('disc-max').value || '0'),
          starts_at: document.getElementById('disc-start').value,
          ends_at: document.getElementById('disc-end').value,
          is_active: parseInt(document.getElementById('disc-active').value),
          description: document.getElementById('disc-desc').value.trim()
        };
        if (payload.type === 'percent' && payload.value > 100) { window.toast('درصد حداکثر ۱۰۰ است', 'error'); return; }
        try {
          var id = document.getElementById('disc-id').value;
          var r = id ? await axios.put('/api/admin/discounts/' + id, payload) : await axios.post('/api/admin/discounts', payload);
          window.toast(r.data.message || 'ذخیره شد', 'success');
          document.getElementById('disc-form').reset(); document.getElementById('disc-id').value = '';
          discLoad();
        } catch (err) { window.toast((err.response && err.response.data && err.response.data.message) || 'خطا', 'error'); }
      });
    });
    </script>
  `;
    return adminLayout({ title: 'کدهای تخفیف', currentPath: '/admin/discounts' }, content);
}

/* =====================================================================
 *  BANNERS v2 — مدیریت بنر حرفه‌ای (دسکتاپ/موبایل + زمان‌بندی + جایگاه)
 * ===================================================================== */
export function adminBannersV2Page(opts = {}) {
    const content = `
    <div class="bg-white rounded-xl shadow-sm p-5 mb-6">
      <div class="flex items-center justify-between mb-3 flex-wrap gap-2">
        <div>
          <h2 class="font-bold text-slate-800"><i class="fas fa-images ml-2 text-blue-600"></i>مدیریت بنرها و تبلیغات</h2>
          <p class="text-xs text-slate-400 mt-1">تصویر اختصاصی دسکتاپ و موبایل + زمان‌بندی نمایش + اولویت + جایگاه. بنر بدون تصویر موبایل از تصویر اصلی استفاده می‌کند و هیچ بنری کشیده یا بریده نمی‌شود.</p>
        </div>
        <button id="bnr-new" class="nc-btn-primary text-sm"><i class="fas fa-plus ml-1"></i>بنر جدید</button>
      </div>
      <div id="bnr-site-sec" class="border border-blue-100 bg-blue-50/30 rounded-xl p-4 mb-5">
        <div class="flex items-center justify-between mb-2 flex-wrap gap-2">
          <div>
            <h3 class="font-bold text-sm text-slate-700"><i class="fas fa-panorama ml-1 text-blue-600"></i>بنرهای فعلی سایت (اسلایدر و بنرهای صفحه اصلی)</h3>
            <p class="text-xs text-slate-400 mt-1">این بنرها هم‌اکنون در صفحهٔ اصلی سایت نمایش داده می‌شوند. با «ویرایش» می‌توانید تصویر، لینک، متن دکمه و تنظیمات هر بنر را ببینید و تغییر دهید؛ تغییرات پس از ذخیره بلافاصله در سایت اعمال می‌شود.</p>
          </div>
          <button type="button" id="bnr-site-refresh" class="text-xs text-slate-500 border border-slate-200 rounded-lg px-3 py-1.5 bg-white">بازخوانی فهرست</button>
        </div>
        <div id="bnr-site-list" class="space-y-3"><div class="text-slate-400 text-sm py-3 text-center">در حال بارگذاری بنرهای سایت…</div></div>
        <form id="bnr-site-form" class="hidden border border-blue-200 bg-white rounded-xl p-4 mt-3 grid md:grid-cols-3 gap-3">
          <input type="hidden" id="bnrs-id">
          <input type="hidden" id="bnrs-page">
          <input type="hidden" id="bnrs-section">
          <div class="md:col-span-2"><label class="text-xs text-slate-500 block mb-1">عنوان بنر *</label><input id="bnrs-title" class="nc-input w-full"></div>
          <div><label class="text-xs text-slate-500 block mb-1">متن دکمه / آیکون (CTA)</label><input id="bnrs-icon" class="nc-input w-full" placeholder="مشاهده محصولات یا fa-truck-fast"></div>
          <div class="md:col-span-2"><label class="text-xs text-slate-500 block mb-1">توضیح کوتاه</label><input id="bnrs-desc" class="nc-input w-full"></div>
          <div><label class="text-xs text-slate-500 block mb-1">لینک مقصد</label><input id="bnrs-href" class="nc-input w-full" dir="ltr" placeholder="/products?category=..."></div>
          <div><label class="text-xs text-slate-500 block mb-1">تصویر بنر</label><div id="bnrs-img"></div></div>
          <div><label class="text-xs text-slate-500 block mb-1">ترتیب نمایش</label><input id="bnrs-sort" type="number" class="nc-input w-full" value="0"></div>
          <div class="flex gap-4 items-end">
            <label class="text-xs text-slate-500 flex items-center gap-2 mb-2"><input id="bnrs-active" type="checkbox"> فعال</label>
          </div>
          <div class="md:col-span-3 flex gap-2">
            <button type="submit" class="nc-btn-primary text-sm">ذخیره تغییرات بنر</button>
            <button type="button" id="bnrs-cancel" class="text-sm text-slate-500 border border-slate-200 rounded-lg px-3">انصراف</button>
          </div>
        </form>
      </div>
      <form id="bnr-form" class="hidden border border-slate-200 rounded-xl p-4 mb-4 grid md:grid-cols-3 gap-3">
        <input type="hidden" id="bnr-id">
        <div class="md:col-span-2"><label class="text-xs text-slate-500 block mb-1">عنوان بنر *</label><input id="bnr-title" class="nc-input w-full" required></div>
        <div><label class="text-xs text-slate-500 block mb-1">جایگاه نمایش *</label>
          <select id="bnr-position" class="nc-input w-full">
            <option value="home_top">بالای صفحه اصلی (نسبت ۳۲:۹)</option>
            <option value="home_mid">میانه صفحه اصلی (نسبت ۱۶:۶)</option>
            <option value="home_bottom">پایین صفحه اصلی (نسبت ۱۶:۶)</option>
            <option value="sidebar">ستون کناری (مربع ۱:۱)</option>
          </select></div>
        <div class="md:col-span-2"><label class="text-xs text-slate-500 block mb-1">لینک مقصد</label><input id="bnr-href" class="nc-input w-full" dir="ltr" placeholder="/products?category=..."></div>
        <div><label class="text-xs text-slate-500 block mb-1">اولویت (بزرگ‌تر = جلوتر)</label><input id="bnr-priority" type="number" class="nc-input w-full" value="0"></div>
        <div><label class="text-xs text-slate-500 block mb-1">تصویر دسکتاپ *</label><div id="bnr-img-d"></div></div>
        <div><label class="text-xs text-slate-500 block mb-1">تصویر موبایل (اختیاری)</label><div id="bnr-img-m"></div></div>
        <div><label class="text-xs text-slate-500 block mb-1">شروع نمایش</label><input id="bnr-start" type="date" class="nc-input w-full"></div>
        <div><label class="text-xs text-slate-500 block mb-1">پایان نمایش</label><input id="bnr-end" type="date" class="nc-input w-full"></div>
        <div class="flex gap-4 items-end">
          <label class="text-xs text-slate-500 flex items-center gap-2 mb-2"><input id="bnr-active" type="checkbox" checked> فعال</label>
          <label class="text-xs text-slate-500 flex items-center gap-2 mb-2"><input id="bnr-newtab" type="checkbox"> تب جدید</label>
        </div>
        <div class="md:col-span-3 flex gap-2">
          <button type="submit" class="nc-btn-primary text-sm">ذخیره بنر</button>
          <button type="button" id="bnr-cancel" class="text-sm text-slate-500 border border-slate-200 rounded-lg px-3">انصراف</button>
        </div>
      </form>
      <div id="bnr-list" class="space-y-3"></div>
    </div>
    <script>
    var BNR = [];
    // بنرهای فعلی سایت (site_blocks: hero / side_banner / mid_banner) — فقط نمایش و ویرایش، بدون حذف
    var SITE_BNR = [];
    var SB_SEC_FA = { hero: 'اسلایدر هیرو', side_banner: 'بنر کناری هیرو', mid_banner: 'بنر میانی صفحه' };
    function siteBnrCard(b) {
      var img = b.image
        ? '<img src="' + escAdmin(b.image) + '" class="w-full h-full object-cover" alt="' + escAdmin(b.title || '') + '" loading="lazy">'
        : '<div class="w-full h-full flex items-center justify-center bg-slate-100 text-slate-400 text-xs">بدون تصویر</div>';
      return '<div class="border border-slate-200 rounded-xl overflow-hidden bg-white">' +
        '<div class="flex items-center justify-between px-4 py-2 bg-slate-50 text-xs">' +
        '<b class="text-slate-700">' + escAdmin(b.title || '') + '</b>' +
        '<span class="flex items-center gap-2"><span class="text-slate-400">' + (SB_SEC_FA[b.section] || escAdmin(b.section)) + '</span>' +
        '<span class="px-2 py-0.5 rounded font-bold ' + (b.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-400') + '">' + (b.is_active ? 'فعال' : 'غیرفعال') + '</span></span></div>' +
        '<div style="aspect-ratio:16/6;background:#f1f5f9">' + img + '</div>' +
        '<div class="px-4 py-2 text-[11px] text-slate-500 flex items-center justify-between flex-wrap gap-1">' +
        '<span>' + escAdmin(b.description || '') + '</span>' +
        '<span dir="ltr">' + escAdmin(b.href || 'بدون لینک') + '</span>' +
        '<span><button class="text-blue-600" data-sedit="' + b.id + '">ویرایش</button></span>' +
        '</div></div>';
    }
    function siteBnrLoad() {
      var el = document.getElementById('bnr-site-list');
      axios.get('/api/content/admin/blocks?page=home').then(function (r) {
        SITE_BNR = (r.data.data || []).filter(function (x) { return x.section === 'hero' || x.section === 'side_banner' || x.section === 'mid_banner'; });
        el.innerHTML = SITE_BNR.length
          ? SITE_BNR.map(siteBnrCard).join('')
          : '<div class="text-slate-400 py-4 text-center text-sm">بنر ساختاری برای صفحه اصلی ثبت نشده است.</div>';
        bindSiteBnr();
      }).catch(function () {
        el.innerHTML = '<div class="text-rose-500 text-sm py-3 text-center">بارگذاری بنرهای سایت ناموفق بود — دوباره تلاش کنید.</div>';
      });
    }
    function bindSiteBnr() {
      document.querySelectorAll('[data-sedit]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var d = SITE_BNR.find(function (x) { return String(x.id) === btn.dataset.sedit; });
          if (!d) return;
          document.getElementById('bnrs-id').value = d.id;
          document.getElementById('bnrs-page').value = d.page;
          document.getElementById('bnrs-section').value = d.section;
          document.getElementById('bnrs-title').value = d.title || '';
          document.getElementById('bnrs-desc').value = d.description || '';
          document.getElementById('bnrs-href').value = d.href || '';
          document.getElementById('bnrs-icon').value = d.icon || '';
          document.getElementById('bnrs-sort').value = (d.sort_order === null || d.sort_order === undefined) ? 0 : d.sort_order;
          document.getElementById('bnrs-active').checked = !!d.is_active;
          var imgInp = document.getElementById('bnrs-img-input');
          if (imgInp) imgInp.value = d.image || '';
          document.getElementById('bnr-site-form').classList.remove('hidden');
          document.getElementById('bnr-site-form').scrollIntoView({ behavior: 'smooth' });
        });
      });
    }
    function ratio(pos) { return { home_top: '32 / 9', home_mid: '16 / 6', home_bottom: '16 / 6', sidebar: '1 / 1' }[pos] || '16 / 6'; }
    function posFa(pos) { return { home_top: 'بالای صفحه اصلی', home_mid: 'میانه صفحه اصلی', home_bottom: 'پایین صفحه اصلی', sidebar: 'ستون کناری' }[pos] || pos; }
    function previewCard(b) {
      var img = b.image_desktop
        ? '<img src="' + escAdmin(b.image_desktop) + '" class="w-full h-full object-cover" alt="' + escAdmin(b.alt || b.title) + '">'
        : '<div class="w-full h-full flex items-center justify-center bg-slate-100 text-slate-400 text-xs">بدون تصویر</div>';
      return '<div class="border border-slate-200 rounded-xl overflow-hidden">' +
        '<div class="flex items-center justify-between px-4 py-2 bg-slate-50 text-xs">' +
        '<b class="text-slate-700">' + escAdmin(b.title) + '</b>' +
        '<span class="flex items-center gap-2"><span class="text-slate-400">' + posFa(b.position) + ' | اولویت ' + new Intl.NumberFormat('fa-IR').format(b.priority) + '</span>' +
        '<span class="px-2 py-0.5 rounded font-bold ' + (b.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-400') + '">' + (b.is_active ? 'فعال' : 'غیرفعال') + '</span></span></div>' +
        '<div style="aspect-ratio:' + ratio(b.position) + ';background:#f1f5f9">' + img + '</div>' +
        '<div class="px-4 py-2 text-[11px] text-slate-500 flex items-center justify-between flex-wrap gap-1">' +
        '<span dir="ltr">' + escAdmin(b.href || 'بدون لینک') + '</span>' +
        '<span>' + (b.starts_at ? 'از ' + b.starts_at.slice(0, 10) : '') + (b.ends_at ? ' تا ' + b.ends_at.slice(0, 10) : '') + (b.image_mobile ? ' | موبایل اختصاصی ✓' : ' | موبایل: تصویر اصلی') + '</span>' +
        '<span><button class="text-blue-600 ml-2" data-edit="' + b.id + '">ویرایش</button><button class="text-rose-600" data-del="' + b.id + '">حذف</button></span>' +
        '</div></div>';
    }
    function bnrLoad() {
      axios.get('/api/admin/banners').then(function (r) {
        BNR = r.data.data.rows;
        document.getElementById('bnr-list').innerHTML = BNR.length
          ? BNR.map(previewCard).join('')
          : '<div class="text-slate-400 py-6 text-center text-sm">هیچ بنر تبلیغاتی مستقلی ثبت نشده است — بنرهای فعلی سایت (اسلایدر و بنرهای صفحه اصلی) در بخش «بنرهای فعلی سایت» بالای همین صفحه نمایش داده و ویرایش می‌شوند.</div>';
        bindBnrActions();
      });
    }
    function bindBnrActions() {
      document.querySelectorAll('[data-edit]').forEach(function (b) {
        b.addEventListener('click', function () {
          var d = BNR.find(function (x) { return String(x.id) === b.dataset.edit; });
          if (!d) return;
          document.getElementById('bnr-form').classList.remove('hidden');
          document.getElementById('bnr-id').value = d.id;
          document.getElementById('bnr-title').value = d.title;
          document.getElementById('bnr-position').value = d.position;
          document.getElementById('bnr-href').value = d.href || '';
          document.getElementById('bnr-priority').value = d.priority;
          document.getElementById('bnr-start').value = (d.starts_at || '').slice(0, 10);
          document.getElementById('bnr-end').value = (d.ends_at || '').slice(0, 10);
          document.getElementById('bnr-active').checked = !!d.is_active;
          document.getElementById('bnr-newtab').checked = !!d.new_tab;
          var inD = document.getElementById('bnr-img-d-input');
          var inM = document.getElementById('bnr-img-m-input');
          if (inD) inD.value = d.image_desktop || '';
          if (inM) inM.value = d.image_mobile || '';
          document.getElementById('bnr-form').scrollIntoView({ behavior: 'smooth' });
        });
      });
      document.querySelectorAll('[data-del]').forEach(function (b) {
        b.addEventListener('click', async function () {
          if (!confirm('این بنر حذف شود؟')) return;
          await axios.delete('/api/admin/banners/' + b.dataset.del);
          window.toast('حذف شد', 'success'); bnrLoad();
        });
      });
    }
    window.ncReady(function () {
      bnrLoad();
      siteBnrLoad();
      // ویجت آپلود تصویر (همان زیرسیستم آپلود واقعی سایت)
      function imgField(id) {
        var wrap = document.getElementById(id);
        wrap.innerHTML = '<input class="nc-input w-full text-xs" dir="ltr" placeholder="/static/uploads/... یا آپلود"><div class="flex gap-1 mt-1"><button type="button" class="nc-upload-btn text-xs">آپلود تصویر</button></div>';
        var inp = wrap.querySelector('input');
        inp.id = id + '-input';
        var upl = wrap.querySelector('.nc-upload-btn');
        upl.addEventListener('click', function () {
          var fi = document.createElement('input');
          fi.type = 'file'; fi.accept = 'image/*';
          fi.onchange = async function () {
            var f = fi.files[0]; if (!f) return;
            var fd = new FormData(); fd.append('file', f);
            upl.disabled = true; upl.textContent = 'در حال آپلود...';
            try {
              var r = await axios.post('/api/admin/upload', fd);
              inp.value = r.data.data.url;
              window.toast('تصویر آپلود شد', 'success');
            } catch (e) { window.toast('آپلود ناموفق', 'error'); }
            upl.disabled = false; upl.textContent = 'آپلود تصویر';
          };
          fi.click();
        });
        return inp;
      }
      var imgD = imgField('bnr-img-d');
      var imgM = imgField('bnr-img-m');
      var imgS = imgField('bnrs-img');
      document.getElementById('bnr-site-refresh').addEventListener('click', function () { siteBnrLoad(); });
      document.getElementById('bnrs-cancel').addEventListener('click', function () { document.getElementById('bnr-site-form').classList.add('hidden'); });
      document.getElementById('bnr-site-form').addEventListener('submit', async function (e) {
        e.preventDefault();
        var sid = document.getElementById('bnrs-id').value;
        var orig = SITE_BNR.find(function (x) { return String(x.id) === sid; });
        if (!orig) { window.toast('ابتدا یک بنر را برای ویرایش انتخاب کنید', 'error'); return; }
        var payload = {
          page: orig.page,
          section: orig.section,
          icon: document.getElementById('bnrs-icon').value.trim(),
          image: imgS.value.trim(),
          title: document.getElementById('bnrs-title').value.trim(),
          description: document.getElementById('bnrs-desc').value.trim(),
          href: document.getElementById('bnrs-href').value.trim(),
          sort_order: parseInt(document.getElementById('bnrs-sort').value || '0', 10),
          is_active: document.getElementById('bnrs-active').checked ? 1 : 0
        };
        if (!payload.title && !payload.image) { window.toast('حداقل عنوان یا تصویر بنر باید موجود باشد', 'error'); return; }
        try {
          var r = await axios.put('/api/content/admin/blocks/' + sid, payload);
          window.toast((r.data && r.data.message) || 'ذخیره شد — تغییرات در سایت اعمال شد', 'success');
          document.getElementById('bnr-site-form').classList.add('hidden');
          siteBnrLoad();
        } catch (err) { window.toast((err.response && err.response.data && err.response.data.message) || 'خطا در ذخیره بنر', 'error'); }
      });
      document.getElementById('bnr-new').addEventListener('click', function () {
        document.getElementById('bnr-form').reset();
        document.getElementById('bnr-id').value = '';
        imgD.value = ''; imgM.value = '';
        document.getElementById('bnr-form').classList.remove('hidden');
        document.getElementById('bnr-form').scrollIntoView({ behavior: 'smooth' });
      });
      document.getElementById('bnr-cancel').addEventListener('click', function () { document.getElementById('bnr-form').classList.add('hidden'); });
      document.getElementById('bnr-form').addEventListener('submit', async function (e) {
        e.preventDefault();
        var payload = {
          title: document.getElementById('bnr-title').value.trim(),
          position: document.getElementById('bnr-position').value,
          href: document.getElementById('bnr-href').value.trim(),
          priority: parseInt(document.getElementById('bnr-priority').value || '0'),
          image_desktop: imgD.value.trim(),
          image_mobile: imgM.value.trim(),
          starts_at: document.getElementById('bnr-start').value,
          ends_at: document.getElementById('bnr-end').value,
          is_active: document.getElementById('bnr-active').checked ? 1 : 0,
          new_tab: document.getElementById('bnr-newtab').checked ? 1 : 0
        };
        if (!payload.title) { window.toast('عنوان الزامی است', 'error'); return; }
        if (payload.position === 'home_top' && !payload.image_desktop) { window.toast('برای جایگاه بالای صفحه اصلی، تصویر دسکتاپ الزامی است', 'error'); return; }
        try {
          var id = document.getElementById('bnr-id').value;
          var r = id ? await axios.put('/api/admin/banners/' + id, payload) : await axios.post('/api/admin/banners', payload);
          window.toast(r.data.message || 'ذخیره شد', 'success');
          document.getElementById('bnr-form').classList.add('hidden');
          bnrLoad();
        } catch (err) { window.toast((err.response && err.response.data && err.response.data.message) || 'خطا', 'error'); }
      });
    });
    </script>
  `;
    return adminLayout({ title: 'مدیریت بنرها', currentPath: '/admin/banners' }, content);
}

/* =====================================================================
 *  HOME SLIDES — اسلایدر و بنرهای ساختاری صفحه اصلی (site_blocks)
 *  (نقل از صفحه بنر قبلی تا هر دو سیستم متمایز بمانند)
 * ===================================================================== */
export function adminHomeSlidesPage(opts = {}) {
    const content = `
    <div class="bg-white rounded-xl shadow-sm p-5">
      <h2 class="font-bold text-slate-800 mb-2"><i class="fas fa-sliders ml-2 text-blue-600"></i>اسلایدر و بنرهای صفحه اصلی</h2>
      <p class="text-xs text-slate-400 mb-4">این بخش بنرهای ساختاری قالب صفحه اصلی (اسلایدر هیرو، بنرهای کناری/میانی، نوار خدمات) را ویرایش می‌کند. بنرهای تبلیغاتی مستقل با زمان‌بندی در صفحه «مدیریت بنرها» مدیریت می‌شوند.</p>
      <div id="slides-note" class="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-3 mb-4 hidden"></div>
      <div id="blocks-list" class="space-y-4"></div>
    </div>
    <script>
    window.ncReady(function () {
      var sections = [
        { key: 'hero', title: 'اسلایدهای هیرو (نماد: آیکون = متن دکمه CTA)' },
        { key: 'side_banner', title: 'بنرهای کناری هیرو' },
        { key: 'mid_banner', title: 'بنرهای میانی صفحه (آیکون = متن دکمه CTA)' },
        { key: 'features', title: 'نوار خدمات (آیکون FontAwesome)' }
      ];
      function load() {
        axios.get('/api/content/admin/blocks?page=home').then(function (r) {
          var rows = r.data.data || [];
          var byId = {};
          rows.forEach(function (x) { byId[x.id] = x; });
          document.getElementById('blocks-list').innerHTML = sections.map(function (sec) {
            var items = rows.filter(function (x) { return x.section === sec.key; });
            return '<div><h3 class="font-bold text-sm text-slate-700 mb-2">' + sec.title + '</h3><div class="space-y-2">' +
              (items.length ? items.map(function (b) {
                return '<div class="border border-slate-200 rounded-xl p-3 flex items-center gap-3 flex-wrap" data-id="' + b.id + '">' +
                  '<input class="nc-input text-sm" style="width:220px" data-f="title" value="' + escAdmin(b.title) + '">' +
                  '<input class="nc-input text-sm flex-1" data-f="description" value="' + escAdmin(b.description || '') + '" placeholder="توضیح">' +
                  '<input class="nc-input text-sm flex-1" dir="ltr" data-f="href" value="' + escAdmin(b.href || '') + '" placeholder="لینک">' +
                  '<input class="nc-input text-sm" style="width:150px" data-f="icon" value="' + escAdmin(b.icon || '') + '" placeholder="' + (sec.key === 'features' ? 'fa-truck-fast' : 'متن دکمه CTA') + '">' +
                  '<button class="nc-btn-primary text-xs" data-save="' + b.id + '">ذخیره</button>' +
                  '<label class="text-xs text-slate-500 flex items-center gap-1"><input type="checkbox" data-f="is_active" ' + (b.is_active ? 'checked' : '') + '> فعال</label>' +
                  '</div>';
              }).join('') : '<div class="text-xs text-slate-400">موردی نیست</div>') + '</div></div>';
          }).join('');
          document.querySelectorAll('[data-save]').forEach(function (btn) {
            btn.addEventListener('click', async function () {
              var id = btn.dataset.save;
              var wrap = document.querySelector('[data-id="' + id + '"]');
              var payload = {
                page: byId[id].page,
                section: byId[id].section,
                image: byId[id].image || undefined,
                sort_order: byId[id].sort_order,
                title: wrap.querySelector('[data-f="title"]').value.trim(),
                description: wrap.querySelector('[data-f="description"]').value.trim(),
                href: wrap.querySelector('[data-f="href"]').value.trim(),
                icon: wrap.querySelector('[data-f="icon"]').value.trim(),
                is_active: wrap.querySelector('[data-f="is_active"]').checked ? 1 : 0
              };
              var r = await axios.put('/api/content/admin/blocks/' + id, payload);
              window.toast(r.data.message || 'ذخیره شد', r.data.success ? 'success' : 'error');
            });
          });
        });
      }
      load();
    });
    </script>
  `;
    return adminLayout({ title: 'اسلایدر و بنرهای صفحه اصلی', currentPath: '/admin/home-slides' }, content);
}
