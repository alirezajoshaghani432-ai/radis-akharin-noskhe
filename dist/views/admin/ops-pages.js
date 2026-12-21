// =====================================================================
//  V4 admin views (2026-12-12) — انبار | CRM | مالی | وظایف | نقش‌ها | ترب
//  All data-driven from /api/admin/* real endpoints (no mock data).
// =====================================================================
import { adminLayout } from './layout.js';

const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

// ---------------------------------------------------------------------
// انبار و موجودی
// ---------------------------------------------------------------------
export function adminInventoryPage() {
    const content = `
    <div class="space-y-4" dir="rtl">
      <div id="inv-stats" class="grid grid-cols-3 gap-2 text-center"></div>
      <div class="bg-white rounded-xl border border-slate-200 p-3 md:p-4 space-y-3">
        <div class="flex flex-wrap items-center gap-2">
          <div class="relative flex-1 min-w-[200px]">
            <input id="inv-q" type="search" placeholder="جستجوی محصول (نام یا SKU)…" class="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm pr-9"/>
            <i class="fas fa-search absolute right-3 top-3 text-slate-400 text-sm"></i>
          </div>
          <select id="inv-state" class="border border-slate-300 rounded-lg px-2 py-2 text-sm">
            <option value="all">همه</option><option value="low">رو به اتمام</option><option value="out">ناموجود</option>
          </select>
          <button id="inv-bulk-btn" type="button" class="border border-indigo-300 bg-indigo-50 text-indigo-800 rounded-lg px-3 py-2 text-sm"><i class="fas fa-list-ol ml-1"></i>موجودی اولیه گروهی</button>
          <button id="inv-disc-btn" type="button" class="border border-amber-300 bg-amber-50 text-amber-800 rounded-lg px-3 py-2 text-sm"><i class="fas fa-scale-unbalanced ml-1"></i>گزارش مغایرت</button>
        </div>
      </div>
      <div class="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div class="overflow-x-auto">
          <table class="w-full text-sm">
            <thead class="bg-slate-50 text-slate-600 text-xs">
              <tr><th class="p-2 text-right">محصول</th><th class="p-2 text-center">موجودی</th><th class="p-2 text-center hidden sm:table-cell">قیمت فروش</th><th class="p-2 text-center hidden md:table-cell">قیمت خرید</th><th class="p-2 text-center">عملیات</th></tr>
            </thead>
            <tbody id="inv-rows" class="divide-y divide-slate-100"></tbody>
          </table>
        </div>
        <div class="p-3 border-t border-slate-100 flex items-center justify-between text-sm" id="inv-pager"></div>
      </div>
      <div id="inv-ledger" class="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div class="p-3 border-b border-slate-100 flex items-center justify-between flex-wrap gap-2">
          <h2 class="font-bold text-slate-700 text-sm"><i class="fas fa-right-left text-indigo-600 ml-1"></i>دفتر گردش کالا (ورود و خروج)</h2>
          <div class="flex items-center gap-2 text-xs">
            <select id="mv-reason" class="border border-slate-300 rounded-lg px-2 py-1.5">
              <option value="">همه علل</option>
              <option value="order">فروش (ثبت سفارش)</option><option value="order_cancel">لغو سفارش (آزادسازی)</option>
              <option value="order_reactivate">فعالسازی مجدد سفارش</option><option value="manual_in">ورود دستی</option>
              <option value="manual_out">خروج دستی</option><option value="correction">اصلاح موجودی</option><option value="initial">موجودی اولیه</option>
            </select>
            <input id="mv-from" type="date" class="border border-slate-300 rounded-lg px-2 py-1.5"/>
            <input id="mv-to" type="date" class="border border-slate-300 rounded-lg px-2 py-1.5"/>
            <button id="mv-apply" class="bg-slate-800 text-white rounded-lg px-3 py-1.5">نمایش</button>
          </div>
        </div>
        <div class="overflow-x-auto">
          <table class="w-full text-sm">
            <thead class="bg-slate-50 text-slate-600 text-xs"><tr>
              <th class="p-2 text-right">زمان</th><th class="p-2 text-right">محصول</th><th class="p-2 text-center">تغییر</th>
              <th class="p-2 text-center">مانده بعد</th><th class="p-2 text-right hidden sm:table-cell">علت</th>
              <th class="p-2 text-right hidden md:table-cell">کاربر</th><th class="p-2 text-right hidden lg:table-cell">یادداشت</th>
            </tr></thead>
            <tbody id="mv-rows" class="divide-y divide-slate-100"></tbody>
          </table>
        </div>
        <div class="p-3 border-t border-slate-100 flex items-center justify-between text-sm" id="mv-pager"></div>
      </div>
    </div>

    <script>
    (function () {
      var PAGE = 1, MPAGE = 1;
      var $ = function (id) { return document.getElementById(id); };
      function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
      function fp(n) { try { return new Intl.NumberFormat('fa-IR').format(Number(n) || 0); } catch (e) { return String(n); } }
      var REASON_FA = { order: 'فروش', order_cancel: 'لغو سفارش', order_reactivate: 'فعالسازی مجدد', manual_in: 'ورود دستی', manual_out: 'خروج دستی', correction: 'اصلاح موجودی', initial: 'موجودی اولیه', import: 'واردات گروهی', return: 'مرجوعی' };

      function loadStats(d) { $('inv-stats').innerHTML = d; }

      function load() {
        axios.get('/api/admin/inventory', { params: { page: PAGE, limit: 20, q: $('inv-q').value.trim(), state: $('inv-state').value } }).then(function (r) {
          var d = r.data.data;
          loadStats('<div class="rounded-xl border border-slate-200 bg-amber-50 px-2 py-2 text-amber-700"><div class="text-lg font-extrabold">' + fp(d.stats.low) + '</div><div class="text-[11px]">رو به اتمام (≤' + d.stats.warn_at + ')</div></div>'
            + '<div class="rounded-xl border border-slate-200 bg-red-50 px-2 py-2 text-red-700"><div class="text-lg font-extrabold">' + fp(d.stats.out) + '</div><div class="text-[11px]">ناموجود</div></div>'
            + '<div class="rounded-xl border border-slate-200 bg-slate-50 px-2 py-2 text-slate-700"><div class="text-lg font-extrabold">' + fp(d.total) + '</div><div class="text-[11px]">کل محصولات (صفحه)</div></div>');
          var html = '';
          d.items.forEach(function (p) {
            var stockCls = p.stock <= 0 ? 'text-red-600 font-bold' : (p.stock <= d.stats.warn_at ? 'text-amber-600 font-bold' : 'text-emerald-700');
            html += '<tr class="hover:bg-slate-50">'
              + '<td class="p-2"><div class="font-semibold">' + esc(p.name) + '</div><div class="text-[11px] text-slate-400" dir="ltr">' + esc(p.sku || '—') + '</div></td>'
              + '<td class="p-2 text-center ' + stockCls + '">' + fp(p.stock) + '</td>'
              + '<td class="p-2 text-center hidden sm:table-cell">' + fp(p.discount_price || p.price) + '</td>'
              + '<td class="p-2 text-center hidden md:table-cell">' + (p.cost_price ? fp(p.cost_price) : '<span class="text-slate-300">—</span>') + '</td>'
              + '<td class="p-2 text-center"><div class="flex gap-1 justify-center flex-wrap">'
              + '<button class="inv-adjust border border-emerald-200 text-emerald-700 hover:bg-emerald-50 rounded-lg px-2 py-1 text-xs" data-id="' + p.id + '" data-name="' + esc(p.name) + '" data-stock="' + p.stock + '" data-mode="in"><i class="fas fa-plus"></i> ورود</button>'
              + '<button class="inv-adjust border border-red-200 text-red-700 hover:bg-red-50 rounded-lg px-2 py-1 text-xs" data-id="' + p.id + '" data-name="' + esc(p.name) + '" data-stock="' + p.stock + '" data-mode="out"><i class="fas fa-minus"></i> خروج</button>'
              + '<button class="inv-adjust border border-slate-200 text-slate-700 hover:bg-slate-100 rounded-lg px-2 py-1 text-xs" data-id="' + p.id + '" data-name="' + esc(p.name) + '" data-stock="' + p.stock + '" data-mode="set"><i class="fas fa-pen"></i> اصلاح</button>'
              + '</div></td></tr>';
          });
          $('inv-rows').innerHTML = html || '<tr><td colspan="5" class="p-4 text-center text-slate-400 text-sm">موردی پیدا نشد</td></tr>';
          document.querySelectorAll('.inv-adjust').forEach(function (b) {
            b.onclick = function () { openAdjust(b); };
          });
          renderPager('inv-pager', d, function (p) { PAGE = p; load(); });
        }).catch(function (e) { $('inv-rows').innerHTML = '<tr><td colspan="5" class="p-4 text-center text-red-500 text-sm">خطا در دریافت موجودی</td></tr>'; });
      }

      function renderPager(elId, d, go) {
        var el = $(elId);
        var from = d.total === 0 ? 0 : (d.page - 1) * d.limit + 1;
        var to = Math.min(d.total, d.page * d.limit);
        var html = '<div class="text-slate-500 text-xs">' + fp(from) + ' تا ' + fp(to) + ' از ' + fp(d.total) + '</div><div class="flex gap-1">';
        html += '<button type="button" class="pg border border-slate-200 rounded-lg px-2 py-1" data-p="' + (d.page - 1) + '" ' + (d.page <= 1 ? 'disabled' : '') + '>قبلی</button>';
        html += '<button type="button" class="pg border border-slate-200 rounded-lg px-2 py-1" data-p="' + (d.page + 1) + '" ' + (d.page >= d.pages ? 'disabled' : '') + '>بعدی</button></div>';
        el.innerHTML = html;
        el.querySelectorAll('.pg').forEach(function (b) {
          b.onclick = function () { var p = parseInt(b.getAttribute('data-p'), 10); if (p >= 1 && p <= d.pages) go(p); };
        });
      }

      function openAdjust(btn) {
        var id = btn.getAttribute('data-id'), name = btn.getAttribute('data-name'), stock = Number(btn.getAttribute('data-stock') || 0), mode = btn.getAttribute('data-mode');
        window.showModal('تغییر موجودی — ' + name, '<form id="adj-form" class="space-y-3 text-sm">'
          + '<div class="text-xs text-slate-500">موجودی فعلی: <b>' + fp(stock) + '</b></div>'
          + '<div><label class="text-xs text-slate-500">' + (mode === 'set' ? 'موجودی جدید' : 'تعداد') + '</label>'
          + '<input id="adj-qty" type="number" min="0" class="w-full border rounded-lg px-3 py-2 text-sm mt-1"/></div>'
          + '<div><label class="text-xs text-slate-500">یادداشت / دلیل (ثبت در دفتر انبار)</label>'
          + '<input id="adj-note" class="w-full border rounded-lg px-3 py-2 text-sm mt-1" placeholder="مثلاً رسید انبار شماره ۱۲۳"/></div>'
          + '<div class="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2">هر تغییر در دفتر گردش کالا با نام کاربر و دلیل ثبت می‌شود و بعداً در گزارش مغایرت قابل بررسی است.</div>'
          + '</form>', { size: 'md' });
        document.getElementById('adj-form').onsubmit = function (ev) {
          ev.preventDefault();
          var qty = Number(document.getElementById('adj-qty').value || 0);
          if (mode !== 'set' && qty <= 0) { window.toast('تعداد را وارد کنید', 'error'); return; }
          axios.post('/api/admin/inventory/adjust', { product_id: Number(id), mode: mode, quantity: qty, note: document.getElementById('adj-note').value.trim() })
            .then(function (r) { window.toast(r.data.message, 'success'); window.closeModal(); load(); loadMv(); })
            .catch(function (e) { window.toast((e.response && e.response.data && e.response.data.message) || 'خطا', 'error'); });
        };
        setTimeout(function () { var el = document.getElementById('adj-qty'); if (el) el.focus(); }, 50);
      }

      function loadMv() {
        axios.get('/api/admin/inventory/movements', { params: { page: MPAGE, limit: 15, reason: $('mv-reason').value, from: $('mv-from').value, to: $('mv-to').value } }).then(function (r) {
          var d = r.data.data;
          var html = '';
          d.items.forEach(function (m) {
            var cls = m.delta > 0 ? 'text-emerald-700' : 'text-red-600';
            html += '<tr class="hover:bg-slate-50">'
              + '<td class="p-2 text-xs whitespace-nowrap">' + esc((m.created_at || '').slice(0, 16)) + '</td>'
              + '<td class="p-2">' + esc(m.product_name || ('#' + m.product_id)) + '</td>'
              + '<td class="p-2 text-center font-bold ' + cls + '">' + (m.delta > 0 ? '+' : '') + fp(m.delta) + '</td>'
              + '<td class="p-2 text-center">' + fp(m.stock_after) + '</td>'
              + '<td class="p-2 hidden sm:table-cell text-xs">' + (REASON_FA[m.reason] || esc(m.reason)) + '</td>'
              + '<td class="p-2 hidden md:table-cell text-xs">' + esc(m.user_name || '—') + '</td>'
              + '<td class="p-2 hidden lg:table-cell text-xs text-slate-500">' + esc(m.note || '') + '</td></tr>';
          });
          $('mv-rows').innerHTML = html || '<tr><td colspan="7" class="p-4 text-center text-slate-400 text-sm">گردشی ثبت نشده</td></tr>';
          renderPager('mv-pager', d, function (p) { MPAGE = p; loadMv(); });
        }).catch(function () { $('mv-rows').innerHTML = '<tr><td colspan="7" class="p-4 text-center text-red-500 text-sm">خطا</td></tr>'; });
      }

      $('mv-apply').onclick = function () { MPAGE = 1; loadMv(); };
      $('inv-bulk-btn').onclick = function () {
        window.showModal('ثبت گروهی موجودی اولیه', '<div class="space-y-3 text-sm">'
          + '<div class="text-xs text-slate-500">در هر خط: <code dir="ltr">شناسه محصول,موجودی</code> — حداکثر ۵۰۰ خط. موجودی محصولات به همین مقدار تنظیم می‌شود.</div>'
          + '<textarea id="bulk-inv" rows="8" dir="ltr" class="w-full border rounded-lg px-3 py-2 text-xs font-mono" placeholder="1,25&#10;2,0"></textarea>'
          + '<div class="flex justify-end gap-2"><button onclick="window.closeModal()" class="border border-slate-300 rounded-lg px-4 py-2 text-sm">بستن</button><button id="bulk-inv-go" class="bg-indigo-600 text-white rounded-lg px-4 py-2 text-sm">اعمال</button></div>'
          + '<div id="bulk-inv-res" class="text-xs"></div></div>', { size: 'xl' });
        var apply = function () {
          var lines = document.getElementById('bulk-inv').value.split('\\n').map(function (l) { return l.trim(); }).filter(Boolean).map(function (l) {
            var parts = l.split(/[،,\\t]/); return { product_id: parseInt(parts[0], 10), stock: parseInt(parts[1], 10) };
          }).filter(function (x) { return x.product_id > 0 && x.stock >= 0; });
          if (!lines.length) { window.toast('خطی معتبر وارد نشده', 'error'); return; }
          axios.post('/api/admin/inventory/bulk-initial', { items: lines }).then(function (r) {
            var d = r.data.data;
            document.getElementById('bulk-inv-res').innerHTML = '<span class="text-emerald-700">' + d.changed + ' به‌روزرسانی شد، ' + d.unchanged + ' بدون تغییر، ' + d.missing + ' یافت نشد</span>';
            window.toast(r.data.message, 'success'); load(); loadMv();
          }).catch(function (e) { window.toast((e.response && e.response.data && e.response.data.message) || 'خطا', 'error'); });
        };
        setTimeout(function () {
          var el = document.getElementById('bulk-inv-go');
          if (el) el.onclick = apply;
        }, 60);
      };
      $('inv-disc-btn').onclick = function () {
        axios.get('/api/admin/inventory/discrepancy').then(function (r) {
          var items = (r.data.data.items || []);
          var rows = items.map(function (i) {
            return '<tr><td class="py-1">' + esc(i.name) + '</td><td class="py-1 text-center">' + fp(i.stock) + '</td><td class="py-1 text-center">' + fp(i.movement_sum) + '</td>'
              + '<td class="py-1 text-center">' + fp(i.reserved_qty) + '</td><td class="py-1 text-center ' + (i.mismatch !== 0 ? 'text-red-600 font-bold' : 'text-emerald-700') + '">' + fp(i.mismatch) + '</td></tr>';
          }).join('') || '<tr><td colspan="5" class="py-2 text-center text-slate-400 text-xs">مغایرتی ثبت نشده (اطلاعات گردش خالی است)</td></tr>';
          window.showModal('گزارش مغایرت موجودی', '<div class="text-sm">'
            + '<div class="text-xs text-slate-500 mb-2">مغایرت = موجودی فعلی − مجموع گردش ثبت‌شده. رزرو = تعداد در سفارش‌های فعال (در انتظار/تایید/ارسال).</div>'
            + '<table class="w-full text-xs border rounded-lg"><thead class="bg-slate-50"><tr><th class="p-1.5 text-right">محصول</th><th class="p-1.5">موجودی</th><th class="p-1.5">گردش</th><th class="p-1.5">رزرو</th><th class="p-1.5">مغایرت</th></tr></thead><tbody class="divide-y">' + rows + '</tbody></table></div>', { size: '3xl' });
        });
      };
      var qTimer = null;
      $('inv-q').oninput = function () { clearTimeout(qTimer); qTimer = setTimeout(function () { PAGE = 1; load(); }, 350); };
      $('inv-state').onchange = function () { PAGE = 1; load(); };
      load(); loadMv();
    })();
    </script>`;
    return adminLayout({ title: 'مدیریت انبار', currentPath: '/admin/inventory' }, content);
}

// ---------------------------------------------------------------------
// CRM مشتریان
// ---------------------------------------------------------------------
export function adminCrmPage() {
    const content = `
    <div class="space-y-4" dir="rtl">
      <div id="crm-seg" class="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2 text-center"></div>
      <div class="bg-white rounded-xl border border-slate-200 p-3 md:p-4">
        <div class="flex flex-wrap items-center gap-2">
          <div class="relative flex-1 min-w-[200px]">
            <input id="crm-q" type="search" placeholder="جستجو با موبایل یا نام…" class="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm pr-9"/>
            <i class="fas fa-search absolute right-3 top-3 text-slate-400 text-sm"></i>
          </div>
          <select id="crm-seg-f" class="border border-slate-300 rounded-lg px-2 py-2 text-sm">
            <option value="all">همه مشتریان</option><option value="valuable">ارزشمند</option><option value="loyal">وفادار</option>
            <option value="new">جدید</option><option value="inactive">غیرفعال (&gt;۹۰ روز)</option><option value="active">فعال عادی</option>
          </select>
        </div>
      </div>
      <div class="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div class="overflow-x-auto">
          <table class="w-full text-sm">
            <thead class="bg-slate-50 text-slate-600 text-xs"><tr>
              <th class="p-2 text-right">مشتری</th><th class="p-2 text-center">سفارش‌ها</th><th class="p-2 text-center">موفق / لغو</th>
              <th class="p-2 text-right">مجموع خرید</th><th class="p-2 text-center hidden sm:table-cell">میانگین</th>
              <th class="p-2 text-center hidden md:table-cell">آخرین خرید</th><th class="p-2 text-right">دسته</th><th class="p-2 text-center">پرونده</th>
            </tr></thead>
            <tbody id="crm-rows" class="divide-y divide-slate-100"></tbody>
          </table>
        </div>
        <div class="p-3 border-t border-slate-100 flex items-center justify-between text-sm" id="crm-pager"></div>
      </div>
    </div>

    <script>
    (function () {
      var PAGE = 1;
      var $ = function (id) { return document.getElementById(id); };
      function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
      function fp(n) { try { return new Intl.NumberFormat('fa-IR').format(Number(n) || 0); } catch (e) { return String(n); } }
      var SEG = { valuable: ['ارزشمند', 'bg-purple-100 text-purple-800'], loyal: ['وفادار', 'bg-emerald-100 text-emerald-800'], new: ['جدید', 'bg-blue-100 text-blue-800'], inactive: ['غیرفعال', 'bg-slate-100 text-slate-600'], active: ['فعال', 'bg-amber-100 text-amber-800'] };

      function load() {
        axios.get('/api/admin/crm/customers', { params: { page: PAGE, limit: 20, segment: $('crm-seg-f').value, q: $('crm-q').value.trim() } }).then(function (r) {
          var d = r.data.data;
          var c = d.counts || {};
          var segHtml = '';
          Object.keys(SEG).forEach(function (k) {
            segHtml += '<div class="rounded-xl border border-slate-200 px-2 py-2"><div class="text-lg font-extrabold ' + SEG[k][1].split(' ')[0] + '">' + fp(c[k] || 0) + '</div><div class="text-[11px] text-slate-600">' + SEG[k][0] + '</div></div>';
          });
          segHtml += '<div class="rounded-xl border border-slate-200 bg-slate-50 px-2 py-2"><div class="text-lg font-extrabold">' + fp(c.all || 0) + '</div><div class="text-[11px] text-slate-600">کل مشتریان</div></div>';
          $('crm-seg').innerHTML = segHtml;
          var html = '';
          d.items.forEach(function (u) {
            var s = SEG[u.segment] || SEG.active;
            html += '<tr class="hover:bg-slate-50">'
              + '<td class="p-2"><div class="font-semibold">' + esc(u.name) + '</div><div class="text-[11px] text-slate-500" dir="ltr">' + esc(u.phone) + '</div></td>'
              + '<td class="p-2 text-center">' + fp(u.orders_count) + '</td>'
              + '<td class="p-2 text-center"><span class="text-emerald-700">' + fp(u.paid_count) + '</span> / <span class="text-red-600">' + fp(u.cancelled_count) + '</span></td>'
              + '<td class="p-2 font-bold whitespace-nowrap">' + fp(u.total_spent) + '</td>'
              + '<td class="p-2 text-center hidden sm:table-cell whitespace-nowrap">' + fp(u.avg_order) + '</td>'
              + '<td class="p-2 text-center hidden md:table-cell text-xs">' + esc((u.last_order_at || '').slice(0, 10)) + (u.days_since_last !== null && u.days_since_last !== undefined ? '<div class="text-[11px] text-slate-400">' + fp(u.days_since_last) + ' روز پیش</div>' : '') + '</td>'
              + '<td class="p-2"><span class="inline-block rounded-full px-2 py-0.5 text-[11px] font-bold ' + s[1] + '">' + s[0] + '</span></td>'
              + '<td class="p-2 text-center"><button class="crm-open border border-indigo-200 text-indigo-700 hover:bg-indigo-50 rounded-lg px-2 py-1 text-xs" data-phone="' + esc(u.phone) + '" data-name="' + esc(u.name) + '"><i class="fas fa-folder-open"></i> پرونده</button></td></tr>';
          });
          $('crm-rows').innerHTML = html || '<tr><td colspan="8" class="p-4 text-center text-slate-400 text-sm">مشتری‌ای پیدا نشد</td></tr>';
          document.querySelectorAll('.crm-open').forEach(function (b) { b.onclick = function () { openProfile(b.getAttribute('data-phone'), b.getAttribute('data-name')); }; });
          var el = $('crm-pager');
          el.innerHTML = '<div class="text-slate-500 text-xs">' + fp(d.total) + ' مشتری</div><div class="flex gap-1">'
            + '<button type="button" class="pg border border-slate-200 rounded-lg px-2 py-1" data-p="' + (d.page - 1) + '" ' + (d.page <= 1 ? 'disabled' : '') + '>قبلی</button>'
            + '<button type="button" class="pg border border-slate-200 rounded-lg px-2 py-1" data-p="' + (d.page + 1) + '" ' + (d.page >= d.pages ? 'disabled' : '') + '>بعدی</button></div>';
          el.querySelectorAll('.pg').forEach(function (b) {
            b.onclick = function () { var p = parseInt(b.getAttribute('data-p'), 10); if (p >= 1 && p <= d.pages) { PAGE = p; load(); } };
          });
        }).catch(function () { $('crm-rows').innerHTML = '<tr><td colspan="8" class="p-4 text-center text-red-500 text-sm">خطا</td></tr>'; });
      }

      function openProfile(phone, name) {
        axios.get('/api/admin/crm/customer/' + encodeURIComponent(phone)).then(function (r) {
          var d = r.data.data;
          var st = d.stats;
          var orders = (d.orders || []).slice(0, 10).map(function (o) {
            return '<tr><td class="py-1"><a href="/admin/orders?q=' + encodeURIComponent(o.order_number) + '" class="ord-jump text-indigo-700 font-bold" data-id="' + o.id + '">' + esc(o.order_number) + '</a><div class="text-[10px] text-slate-400">' + esc((o.created_at || '').slice(0, 10)) + '</div></td>'
              + '<td class="py-1 font-bold whitespace-nowrap">' + fp(o.total) + '</td>'
              + '<td class="py-1 text-center text-xs">' + ({ pending: 'در انتظار', confirmed: 'تایید', shipping: 'ارسال', delivered: 'تکمیل', cancelled: 'لغو' })[o.status] + '</td>'
              + '<td class="py-1 text-center text-xs">' + ({ pending: 'پرداخت نشده', awaiting_review: 'در بررسی', paid: 'پرداخت شده', failed: 'ناموفق', refunded: 'بازگشت' })[o.payment_status] + '</td></tr>';
          }).join('') || '<tr><td colspan="4" class="py-2 text-center text-slate-400 text-xs">سفارشی ندارد</td></tr>';
          var notes = (d.notes || []).map(function (n) { return '<li class="text-xs bg-slate-50 rounded-lg p-2 mb-1"><b>' + esc(n.user_name || '—') + ':</b> ' + esc(n.note) + ' <span class="text-slate-400">' + esc((n.created_at || '').slice(0, 16)) + '</span></li>'; }).join('');
          var sms = (d.sms || []).slice(0, 8).map(function (m) { return '<li class="text-xs flex justify-between gap-2 border-b border-dashed py-1"><span>' + esc(m.event || '') + '</span><span class="' + (m.status === 'success' ? 'text-emerald-600' : 'text-red-600') + '">' + esc(m.status) + ' — ' + esc((m.created_at || '').slice(0, 10)) + '</span></li>'; }).join('') || '<li class="text-xs text-slate-400">پیامکی ارسال نشده</li>';
          var tickets = (d.tickets || []).map(function (t) { return '<li class="text-xs">' + esc(t.ticket_number) + ' — ' + esc(t.subject) + ' <span class="text-slate-400">(' + esc(t.status) + ')</span></li>'; }).join('') || '<li class="text-xs text-slate-400">تیکتی ثبت نشده</li>';
          window.showModal('پرونده مشتری — ' + (name || phone), '<div class="space-y-3 text-sm">'
            + '<div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">'
            + '<div class="bg-slate-50 rounded-lg p-2"><div class="text-slate-400">مجموع خرید</div><div class="font-bold">' + fp(st.total_spent) + '</div></div>'
            + '<div class="bg-slate-50 rounded-lg p-2"><div class="text-slate-400">میانگین خرید</div><div class="font-bold">' + fp(st.avg_order) + '</div></div>'
            + '<div class="bg-slate-50 rounded-lg p-2"><div class="text-slate-400">خرید موفق / لغو</div><div class="font-bold">' + fp(st.paid_count) + ' / ' + fp(st.cancelled_count) + '</div></div>'
            + '<div class="bg-slate-50 rounded-lg p-2"><div class="text-slate-400">دسته</div><div class="font-bold">' + (SEG[st.segment] || SEG.active)[0] + '</div></div>'
            + '</div>'
            + (d.user ? '<div class="text-xs text-slate-500">حساب کاربری: ' + esc(d.user.full_name || '—') + ' — ' + esc(d.user.email || '') + (d.user.company ? ' — ' + esc(d.user.company) : '') + '</div>' : '<div class="text-xs text-slate-400">بدون حساب کاربری (مشتری مهمان)</div>')
            + '<div class="border rounded-lg overflow-hidden"><table class="w-full text-xs"><thead class="bg-slate-50"><tr><th class="p-1.5 text-right">سفارش</th><th class="p-1.5">مبلغ</th><th class="p-1.5">وضعیت</th><th class="p-1.5">پرداخت</th></tr></thead><tbody class="divide-y">' + orders + '</tbody></table></div>'
            + '<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">'
            + '<div class="border rounded-lg p-2"><div class="font-bold text-xs mb-1 text-slate-500">یادداشت داخلی</div><ul>' + notes + ''
            + '<li class="flex gap-1 mt-2"><input id="crm-note" class="flex-1 border rounded-lg px-2 py-1 text-xs" placeholder="یادداشت جدید…"/><button id="crm-note-add" class="bg-indigo-600 text-white rounded-lg px-2 text-xs">ثبت</button></li></ul></div>'
            + '<div class="border rounded-lg p-2"><div class="font-bold text-xs mb-1 text-slate-500">پیامک‌ها</div><ul>' + sms + '</ul>'
            + '<div class="font-bold text-xs mt-2 mb-1 text-slate-500">تیکت‌های پشتیبانی</div><ul>' + tickets + '</ul></div>'
            + '</div></div>', { size: '4xl' });
          document.getElementById('crm-note-add').onclick = function () {
            var v = document.getElementById('crm-note').value.trim();
            if (!v) return;
            axios.post('/api/admin/crm/customer/notes', { phone: phone, note: v }).then(function (r2) {
              window.toast(r2.data.message, 'success'); window.closeModal(); openProfile(phone, name);
            }).catch(function (e2) { window.toast((e2.response && e2.response.data && e2.response.data.message) || 'خطا', 'error'); });
          };
        }).catch(function (e) { window.toast((e.response && e.response.data && e.response.data.message) || 'خطا', 'error'); });
      }

      var qTimer = null;
      $('crm-q').oninput = function () { clearTimeout(qTimer); qTimer = setTimeout(function () { PAGE = 1; load(); }, 350); };
      $('crm-seg-f').onchange = function () { PAGE = 1; load(); };
      load();
    })();
    </script>`;
    return adminLayout({ title: 'مدیریت ارتباط با مشتریان', currentPath: '/admin/crm' }, content);
}

// ---------------------------------------------------------------------
// مالی و حسابداری فروشگاه
// ---------------------------------------------------------------------
export function adminFinancePage() {
    const content = `
    <div class="space-y-4" dir="rtl">
      <div class="bg-white rounded-xl border border-slate-200 p-3 flex flex-wrap items-end gap-2 text-sm">
        <label class="text-xs text-slate-500">از <input id="fin-from" type="date" class="border border-slate-300 rounded-lg px-2 py-1.5 mt-1"/></label>
        <label class="text-xs text-slate-500">تا <input id="fin-to" type="date" class="border border-slate-300 rounded-lg px-2 py-1.5 mt-1"/></label>
        <button id="fin-apply" class="bg-indigo-600 text-white rounded-lg px-4 py-2">اعمال</button>
        <button id="fin-reset" class="border border-slate-300 rounded-lg px-4 py-2 text-slate-600">همه زمان‌ها</button>
        <span class="flex-1"></span>
        <a href="/api/admin/finance/export.csv?type=orders" class="border border-emerald-300 bg-emerald-50 text-emerald-800 rounded-lg px-3 py-2 text-xs"><i class="fas fa-file-csv ml-1"></i>خروجی سفارش‌ها</a>
        <a href="/api/admin/finance/export.csv?type=expenses" class="border border-emerald-300 bg-emerald-50 text-emerald-800 rounded-lg px-3 py-2 text-xs"><i class="fas fa-file-csv ml-1"></i>خروجی هزینه‌ها</a>
        <a href="/api/admin/finance/export.csv?type=profitability" class="border border-emerald-300 bg-emerald-50 text-emerald-800 rounded-lg px-3 py-2 text-xs"><i class="fas fa-file-csv ml-1"></i>سود محصولات</a>
      </div>
      <div id="fin-kpis" class="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2 text-center"></div>
      <div class="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <div class="bg-white rounded-xl border border-slate-200 p-4">
          <h2 class="font-bold text-slate-700 text-sm mb-3"><i class="fas fa-coins text-amber-500 ml-1"></i>سودآوری محصولات (فروش پرداخت‌شده)</h2>
          <div id="fin-profit-note" class="text-[11px] text-slate-500 mb-2"></div>
          <div class="overflow-x-auto max-h-72 overflow-y-auto"><table class="w-full text-xs">
            <thead class="bg-slate-50 text-slate-600"><tr><th class="p-1.5 text-right">محصول</th><th class="p-1.5">تعداد</th><th class="p-1.5">درآمد</th><th class="p-1.5">هزینه خرید</th><th class="p-1.5">سود</th></tr></thead>
            <tbody id="fin-products" class="divide-y"></tbody></table></div>
        </div>
        <div class="bg-white rounded-xl border border-slate-200 p-4">
          <h2 class="font-bold text-slate-700 text-sm mb-3"><i class="fas fa-building-columns text-indigo-500 ml-1"></i>تسویه درگاه‌ها (پرداخت‌های موفق بر اساس روز)</h2>
          <div class="overflow-x-auto max-h-72 overflow-y-auto"><table class="w-full text-xs">
            <thead class="bg-slate-50 text-slate-600"><tr><th class="p-1.5 text-right">روز</th><th class="p-1.5">روش</th><th class="p-1.5">تعداد</th><th class="p-1.5">مبلغ</th></tr></thead>
            <tbody id="fin-settle" class="divide-y"></tbody></table></div>
        </div>
      </div>
      <div class="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div class="p-3 border-b border-slate-100 flex items-center justify-between flex-wrap gap-2">
          <h2 class="font-bold text-slate-700 text-sm"><i class="fas fa-receipt text-red-500 ml-1"></i>هزینه‌های عملیاتی و تأمین (برای محاسبه سود واقعی)</h2>
          <button id="fin-exp-add" class="bg-red-600 hover:bg-red-700 text-white rounded-lg px-3 py-1.5 text-xs"><i class="fas fa-plus ml-1"></i>ثبت هزینه</button>
        </div>
        <div class="overflow-x-auto"><table class="w-full text-sm">
          <thead class="bg-slate-50 text-slate-600 text-xs"><tr><th class="p-2 text-right">عنوان</th><th class="p-2 text-right">نوع</th><th class="p-2 text-center">مبلغ</th><th class="p-2 text-right hidden sm:table-cell">توضیح</th><th class="p-2 text-center">تاریخ</th><th class="p-2 text-center">عملیات</th></tr></thead>
          <tbody id="fin-exp" class="divide-y divide-slate-100"></tbody></table></div>
        <div class="p-3 border-t border-slate-100 flex items-center justify-between text-sm" id="fin-exp-pager"></div>
      </div>
    </div>

    <script>
    (function () {
      var EPAGE = 1;
      var $ = function (id) { return document.getElementById(id); };
      function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
      function fp(n) { try { return new Intl.NumberFormat('fa-IR').format(Number(n) || 0); } catch (e) { return String(n); } }
      var KIND = { operational: 'عملیاتی', procurement: 'خرید کالا / تأمین', shipping: 'ارسال', marketing: 'تبلیغات', other: 'سایر' };

      function loadSummary() {
        axios.get('/api/admin/finance/summary', { params: { from: $('fin-from').value, to: $('fin-to').value } }).then(function (r) {
          var d = r.data.data;
          var kpi = function (t, v, cls) { return '<div class="rounded-xl border border-slate-200 bg-white px-2 py-2"><div class="text-[11px] text-slate-500">' + t + '</div><div class="text-sm font-extrabold ' + (cls || '') + ' whitespace-nowrap">' + v + '</div></div>'; };
          $('fin-kpis').innerHTML =
            kpi('درآمد فروش (پرداخت‌شده)', fp(d.paid_revenue), 'text-emerald-700')
            + kpi('در انتظار پرداخت', fp(d.pending_amount), 'text-amber-700')
            + kpi('بازگشت وجه', fp(d.refunds_paid), 'text-orange-700')
            + kpi('تخفیف‌ها', fp(d.discounts), 'text-indigo-700')
            + kpi('هزینه‌های ثبت‌شده', fp(d.expenses_total), 'text-red-700')
            + kpi('سود ناخالص', d.gross_profit === null ? 'داده کافی نیست' : fp(d.gross_profit), d.gross_profit === null ? 'text-slate-400 text-[11px]' : 'text-emerald-700');
          var note = document.getElementById('fin-profit-note');
          if (d.has_cost_data === 'none') note.innerHTML = 'سفارش‌های پرداخت‌شدهٔ این بازه هنوز «قیمت خرید» ثبت‌شده ندارند؛ بنابراین سود نمایش داده نمی‌شود. قیمت خرید هر محصول را در فرم محصول ثبت کنید تا محاسبه سود فعال شود.';
          else if (d.has_cost_data === 'partial') note.innerHTML = 'برای برخی اقلام قیمت خرید ثبت نشده؛ سود فقط بر اساس اقلام دارای قیمت خرید محاسبه شده و می‌تواند دست‌کم گرفته شود.';
          else note.innerHTML = 'سود = درآمد پرداخت‌شده − هزینهٔ خرید کالا − بازگشت وجه.';
        }).catch(function (e) { window.toast((e.response && e.response.data && e.response.data.message) || 'خطا', 'error'); });
        axios.get('/api/admin/finance/products', { params: { from: $('fin-from').value, to: $('fin-to').value, limit: 50 } }).then(function (r) {
          var rows = (r.data.data.items || []).map(function (i) {
            return '<tr><td class="p-1.5">' + esc(i.product_name) + '</td><td class="p-1.5 text-center">' + fp(i.qty) + '</td>'
              + '<td class="p-1.5 text-center whitespace-nowrap">' + fp(i.revenue) + '</td>'
              + '<td class="p-1.5 text-center whitespace-nowrap">' + (i.cost === null ? '<span class="text-slate-300">—</span>' : fp(i.cost)) + '</td>'
              + '<td class="p-1.5 text-center font-bold whitespace-nowrap ' + (i.cost === null ? 'text-slate-300' : 'text-emerald-700') + '">' + (i.cost === null ? '—' : fp(i.revenue - i.cost)) + '</td></tr>';
          }).join('');
          document.getElementById('fin-products').innerHTML = rows || '<tr><td colspan="5" class="p-3 text-center text-slate-400 text-xs">فروشی در این بازه ثبت نشده</td></tr>';
        });
        axios.get('/api/admin/finance/settlement', { params: { from: $('fin-from').value, to: $('fin-to').value } }).then(function (r) {
          var M = { card: 'کارت به کارت', gateway: 'درگاه', cod: 'در محل' };
          var rows = (r.data.data.items || []).map(function (s) {
            return '<tr><td class="p-1.5 whitespace-nowrap">' + esc(s.day || '—') + '</td><td class="p-1.5">' + (M[s.payment_method] || s.payment_method) + '</td><td class="p-1.5 text-center">' + fp(s.n) + '</td><td class="p-1.5 font-bold whitespace-nowrap">' + fp(s.amount) + '</td></tr>';
          }).join('');
          document.getElementById('fin-settle').innerHTML = rows || '<tr><td colspan="4" class="p-3 text-center text-slate-400 text-xs">پرداخت موفقی ثبت نشده</td></tr>';
        });
      }

      function loadExp() {
        axios.get('/api/admin/finance/expenses', { params: { page: EPAGE, limit: 15 } }).then(function (r) {
          var d = r.data.data;
          var rows = d.items.map(function (x) {
            return '<tr class="hover:bg-slate-50"><td class="p-2 font-semibold">' + esc(x.title) + '</td><td class="p-2 text-xs">' + (KIND[x.kind] || x.kind) + '</td>'
              + '<td class="p-2 text-center font-bold whitespace-nowrap text-red-700">' + fp(x.amount) + '</td>'
              + '<td class="p-2 hidden sm:table-cell text-xs text-slate-500">' + esc(x.note || '') + '</td>'
              + '<td class="p-2 text-center text-xs whitespace-nowrap">' + esc((x.spent_at || '').slice(0, 10)) + '</td>'
              + '<td class="p-2 text-center"><button class="exp-del border border-red-200 text-red-600 hover:bg-red-50 rounded-lg px-2 py-1 text-xs" data-id="' + x.id + '"><i class="fas fa-trash"></i></button></td></tr>';
          }).join('');
          $('fin-exp').innerHTML = rows || '<tr><td colspan="6" class="p-4 text-center text-slate-400 text-sm">هزینه‌ای ثبت نشده</td></tr>';
          document.querySelectorAll('.exp-del').forEach(function (b) {
            b.onclick = function () {
              window.confirmAction('این هزینه حذف شود؟').then(function (ok) {
                if (!ok) return;
                axios.delete('/api/admin/finance/expenses/' + b.getAttribute('data-id')).then(function () { window.toast('حذف شد', 'success'); loadExp(); loadSummary(); });
              });
            };
          });
          var el = $('fin-exp-pager');
          el.innerHTML = '<div class="text-slate-500 text-xs">' + fp(d.total) + ' ردیف</div><div class="flex gap-1">'
            + '<button type="button" class="pg border border-slate-200 rounded-lg px-2 py-1" data-p="' + (d.page - 1) + '" ' + (d.page <= 1 ? 'disabled' : '') + '>قبلی</button>'
            + '<button type="button" class="pg border border-slate-200 rounded-lg px-2 py-1" data-p="' + (d.page + 1) + '" ' + (d.page >= d.pages ? 'disabled' : '') + '>بعدی</button></div>';
          el.querySelectorAll('.pg').forEach(function (b) {
            b.onclick = function () { var p = parseInt(b.getAttribute('data-p'), 10); if (p >= 1 && p <= d.pages) { EPAGE = p; loadExp(); } };
          });
        });
      }

      $('fin-exp-add').onclick = function () {
        window.showModal('ثبت هزینه', '<form id="exp-form" class="space-y-3 text-sm">'
          + '<div><label class="text-xs text-slate-500">عنوان</label><input id="exp-title" class="w-full border rounded-lg px-3 py-2 text-sm mt-1"/></div>'
          + '<div class="grid grid-cols-2 gap-2"><div><label class="text-xs text-slate-500">نوع</label><select id="exp-kind" class="w-full border rounded-lg px-2 py-2 text-sm mt-1">'
          + Object.keys(KIND).map(function (k) { return '<option value="' + k + '">' + KIND[k] + '</option>'; }).join('')
          + '</select></div><div><label class="text-xs text-slate-500">مبلغ (تومان)</label><input id="exp-amount" type="number" min="0" class="w-full border rounded-lg px-3 py-2 text-sm mt-1"/></div></div>'
          + '<div><label class="text-xs text-slate-500">تاریخ (خالی = امروز)</label><input id="exp-date" type="date" class="w-full border rounded-lg px-3 py-2 text-sm mt-1"/></div>'
          + '<div><label class="text-xs text-slate-500">توضیح</label><input id="exp-note" class="w-full border rounded-lg px-3 py-2 text-sm mt-1"/></div>'
          + '</form>', { size: 'md' });
        setTimeout(function () {
          document.getElementById('exp-form').onsubmit = function (ev) {
            ev.preventDefault();
            axios.post('/api/admin/finance/expenses', {
              kind: document.getElementById('exp-kind').value,
              title: document.getElementById('exp-title').value.trim(),
              amount: Number(document.getElementById('exp-amount').value || 0),
              note: document.getElementById('exp-note').value.trim(),
              spent_at: document.getElementById('exp-date').value
            }).then(function (r) { window.toast(r.data.message, 'success'); window.closeModal(); loadExp(); loadSummary(); })
              .catch(function (e) { window.toast((e.response && e.response.data && e.response.data.message) || 'خطا', 'error'); });
          };
        }, 60);
      };
      $('fin-apply').onclick = loadSummary;
      $('fin-reset').onclick = function () { $('fin-from').value = ''; $('fin-to').value = ''; loadSummary(); };
      loadSummary(); loadExp();
    })();
    </script>`;
    return adminLayout({ title: 'مدیریت مالی', currentPath: '/admin/finance' }, content);
}

// ---------------------------------------------------------------------
// وظایف و اعلان‌ها
// ---------------------------------------------------------------------
export function adminTasksPage() {
    const content = `
    <div class="space-y-4" dir="rtl">
      <div class="bg-white rounded-xl border border-slate-200 p-3 flex flex-wrap items-center gap-2 text-sm">
        <select id="tk-status" class="border border-slate-300 rounded-lg px-2 py-2">
          <option value="">همه</option><option value="open">باز / انجام‌نشده</option><option value="done">انجام‌شده</option>
        </select>
        <select id="tk-who" class="border border-slate-300 rounded-lg px-2 py-2"><option value="">همه کارکنان</option></select>
        <button id="tk-new" class="bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg px-3 py-2 text-xs"><i class="fas fa-plus ml-1"></i>وظیفه جدید</button>
        <span id="tk-counts" class="text-xs text-slate-500 mr-auto"></span>
      </div>
      <div class="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div class="overflow-x-auto"><table class="w-full text-sm">
          <thead class="bg-slate-50 text-slate-600 text-xs"><tr><th class="p-2 text-right">وظیفه</th><th class="p-2 text-right hidden sm:table-cell">ارجاع به</th><th class="p-2 text-center">اولویت</th><th class="p-2 text-center hidden md:table-cell">مهلت</th><th class="p-2 text-center">وضعیت</th><th class="p-2 text-center">عملیات</th></tr></thead>
          <tbody id="tk-rows" class="divide-y divide-slate-100"></tbody></table></div>
        <div class="p-3 border-t border-slate-100 flex items-center justify-between text-sm" id="tk-pager"></div>
      </div>
    </div>

    <script>
    (function () {
      var PAGE = 1;
      var $ = function (id) { return document.getElementById(id); };
      function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
      var PR = { low: ['کم', 'bg-slate-100 text-slate-600'], normal: ['معمولی', 'bg-blue-100 text-blue-700'], high: ['بالا', 'bg-amber-100 text-amber-800'], urgent: ['فوری', 'bg-red-100 text-red-800'] };

      function loadStaff() {
        axios.get('/api/admin/staff-list').then(function (r) {
          var opts = (r.data.data.items || []).map(function (u) { return '<option>' + esc(u.full_name || u.email) + '</option>'; }).join('');
          $('tk-who').innerHTML = '<option value="">همه کارکنان</option>' + opts;
        });
      }
      function load() {
        axios.get('/api/admin/tasks', { params: { page: PAGE, limit: 20, status: $('tk-status').value, assigned_to: $('tk-who').value } }).then(function (r) {
          var d = r.data.data;
          $('tk-counts').textContent = 'باز: ' + d.counts.open + ' — انجام‌شده: ' + d.counts.done + ' — عقب‌افتاده: ' + d.counts.overdue;
          var now = Date.now();
          var rows = d.items.map(function (t) {
            var p = PR[t.priority] || PR.normal;
            var overdue = t.status === 'open' && t.due_at && Date.parse(String(t.due_at).replace(' ', 'T')) < now;
            return '<tr class="hover:bg-slate-50' + (t.status === 'done' ? ' opacity-60' : '') + '">'
              + '<td class="p-2"><div class="font-semibold">' + esc(t.title) + '</div>' + (t.description ? '<div class="text-[11px] text-slate-400">' + esc(t.description) + '</div>' : '') + '</td>'
              + '<td class="p-2 hidden sm:table-cell text-xs">' + esc(t.assigned_to || '—') + '</td>'
              + '<td class="p-2 text-center"><span class="inline-block rounded-full px-2 py-0.5 text-[11px] font-bold ' + p[1] + '">' + p[0] + '</span></td>'
              + '<td class="p-2 text-center text-xs ' + (overdue ? 'text-red-600 font-bold' : '') + '">' + (t.due_at ? esc(String(t.due_at).slice(0, 10)) : '—') + '</td>'
              + '<td class="p-2 text-center text-xs">' + (t.status === 'done' ? '<span class="text-emerald-700">انجام شد</span>' : t.status === 'cancelled' ? 'لغو شد' : '<span class="text-amber-700">باز</span>') + '</td>'
              + '<td class="p-2 text-center"><div class="flex gap-1 justify-center">'
              + (t.status === 'open' ? '<button class="tk-done border border-emerald-200 text-emerald-700 hover:bg-emerald-50 rounded-lg px-2 py-1 text-xs" data-id="' + t.id + '" title="انجام شد"><i class="fas fa-check"></i></button>' : '<button class="tk-reopen border border-slate-200 rounded-lg px-2 py-1 text-xs" data-id="' + t.id + '" title="بازگشایی"><i class="fas fa-rotate-left"></i></button>')
              + '<button class="tk-del border border-red-200 text-red-600 hover:bg-red-50 rounded-lg px-2 py-1 text-xs" data-id="' + t.id + '"><i class="fas fa-trash"></i></button>'
              + '</div></td></tr>';
          }).join('');
          $('tk-rows').innerHTML = rows || '<tr><td colspan="6" class="p-4 text-center text-slate-400 text-sm">وظیفه‌ای نیست</td></tr>';
          document.querySelectorAll('.tk-done').forEach(function (b) { b.onclick = function () { axios.put('/api/admin/tasks/' + b.getAttribute('data-id'), { status: 'done' }).then(function () { load(); }); }; });
          document.querySelectorAll('.tk-reopen').forEach(function (b) { b.onclick = function () { axios.put('/api/admin/tasks/' + b.getAttribute('data-id'), { status: 'open' }).then(function () { load(); }); }; });
          document.querySelectorAll('.tk-del').forEach(function (b) {
            b.onclick = function () { window.confirmAction('حذف این وظیفه؟').then(function (ok) { if (ok) axios.delete('/api/admin/tasks/' + b.getAttribute('data-id')).then(function () { load(); }); }); };
          });
          var el = $('tk-pager');
          el.innerHTML = '<div class="text-slate-500 text-xs">' + d.total + ' وظیفه</div><div class="flex gap-1">'
            + '<button type="button" class="pg border border-slate-200 rounded-lg px-2 py-1" data-p="' + (d.page - 1) + '" ' + (d.page <= 1 ? 'disabled' : '') + '>قبلی</button>'
            + '<button type="button" class="pg border border-slate-200 rounded-lg px-2 py-1" data-p="' + (d.page + 1) + '" ' + (d.page >= d.pages ? 'disabled' : '') + '>بعدی</button></div>';
          el.querySelectorAll('.pg').forEach(function (b) {
            b.onclick = function () { var p = parseInt(b.getAttribute('data-p'), 10); if (p >= 1 && p <= d.pages) { PAGE = p; load(); } };
          });
        });
      }
      $('tk-new').onclick = function () {
        window.showModal('وظیفه جدید', '<form id="tk-form" class="space-y-3 text-sm">'
          + '<div><label class="text-xs text-slate-500">عنوان</label><input id="tk-title" class="w-full border rounded-lg px-3 py-2 text-sm mt-1"/></div>'
          + '<div><label class="text-xs text-slate-500">توضیح</label><textarea id="tk-desc" rows="3" class="w-full border rounded-lg px-3 py-2 text-sm mt-1"></textarea></div>'
          + '<div class="grid grid-cols-3 gap-2"><div><label class="text-xs text-slate-500">ارجاع به</label><select id="tk-assign" class="w-full border rounded-lg px-2 py-2 text-sm mt-1"><option value="">بدون ارجاع</option></select></div>'
          + '<div><label class="text-xs text-slate-500">اولویت</label><select id="tk-pri" class="w-full border rounded-lg px-2 py-2 text-sm mt-1"><option value="low">کم</option><option value="normal" selected>معمولی</option><option value="high">بالا</option><option value="urgent">فوری</option></select></div>'
          + '<div><label class="text-xs text-slate-500">مهلت</label><input id="tk-due" type="date" class="w-full border rounded-lg px-3 py-2 text-sm mt-1"/></div></div>'
          + '</form>', { size: 'md' });
        setTimeout(function () {
          axios.get('/api/admin/staff-list').then(function (r) {
            var sel = document.getElementById('tk-assign');
            if (sel) sel.innerHTML = '<option value="">بدون ارجاع</option>' + (r.data.data.items || []).map(function (u) { return '<option>' + esc(u.full_name || u.email) + '</option>'; }).join('');
          });
          document.getElementById('tk-form').onsubmit = function (ev) {
            ev.preventDefault();
            axios.post('/api/admin/tasks', {
              title: document.getElementById('tk-title').value.trim(),
              description: document.getElementById('tk-desc').value.trim(),
              assigned_to: document.getElementById('tk-assign').value,
              priority: document.getElementById('tk-pri').value,
              due_at: document.getElementById('tk-due').value
            }).then(function (r2) { window.toast(r2.data.message, 'success'); window.closeModal(); load(); })
              .catch(function (e2) { window.toast((e2.response && e2.response.data && e2.response.data.message) || 'خطا', 'error'); });
          };
        }, 60);
      };
      $('tk-status').onchange = function () { PAGE = 1; load(); };
      $('tk-who').onchange = function () { PAGE = 1; load(); };
      loadStaff(); load();
    })();
    </script>`;
    return adminLayout({ title: 'وظایف کارکنان', currentPath: '/admin/tasks' }, content);
}

// ---------------------------------------------------------------------
// کارکنان و نقش‌ها (ماتریس دسترسی)
// ---------------------------------------------------------------------
export function adminStaffPage() {
    const content = `
    <div class="space-y-4" dir="rtl">
      <div class="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div class="p-3 border-b border-slate-100 flex items-center justify-between flex-wrap gap-2">
          <h2 class="font-bold text-slate-700 text-sm"><i class="fas fa-user-shield text-indigo-600 ml-1"></i>کارکنان سیستم و نقش هر نفر</h2>
          <span class="text-[11px] text-slate-400">تغییر نقش فوراً اعمال می‌شود (بدون نیاز به خروج/ورود)</span>
        </div>
        <div class="overflow-x-auto"><table class="w-full text-sm">
          <thead class="bg-slate-50 text-slate-600 text-xs"><tr><th class="p-2 text-right">کارمند</th><th class="p-2 text-right">ایمیل</th><th class="p-2 text-center">نقش</th><th class="p-2 text-center">وضعیت</th></tr></thead>
          <tbody id="stf-rows" class="divide-y divide-slate-100"></tbody></table></div>
      </div>
      <div class="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div class="p-3 border-b border-slate-100 flex items-center justify-between flex-wrap gap-2">
          <h2 class="font-bold text-slate-700 text-sm"><i class="fas fa-key text-amber-500 ml-1"></i>نقش‌ها و بخش‌های مجاز</h2>
          <button id="role-new" class="bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg px-3 py-1.5 text-xs"><i class="fas fa-plus ml-1"></i>نقش اختصاصی جدید</button>
        </div>
        <div id="role-rows" class="divide-y"></div>
      </div>
    </div>

    <script>
    (function () {
      var $ = function (id) { return document.getElementById(id); };
      function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }

      function load() {
        axios.get('/api/admin/staff/roles').then(function (r) {
          var d = r.data.data;
          var staff = d.staff.map(function (u) {
            return '<tr class="hover:bg-slate-50"><td class="p-2 font-semibold">' + esc(u.full_name || '—') + '</td>'
              + '<td class="p-2 text-xs" dir="ltr">' + esc(u.email || '') + '</td>'
              + '<td class="p-2 text-center"><select class="stf-role border rounded-lg px-2 py-1 text-xs" data-id="' + u.id + '">'
              + d.roles.map(function (rr) { return '<option value="' + esc(rr.role_key) + '"' + (rr.role_key === u.admin_role ? ' selected' : '') + '>' + esc(rr.title) + '</option>'; }).join('')
              + '</select></td>'
              + '<td class="p-2 text-center text-xs">' + (u.status === 'blocked' ? '<span class="text-red-600">مسدود</span>' : '<span class="text-emerald-700">فعال</span>') + '</td></tr>';
          }).join('');
          $('stf-rows').innerHTML = staff || '<tr><td colspan="4" class="p-4 text-center text-slate-400 text-sm">کارمندی ثبت نشده</td></tr>';
          document.querySelectorAll('.stf-role').forEach(function (sel) {
            sel.onchange = function () {
              axios.put('/api/admin/users/' + sel.getAttribute('data-id') + '/role', { admin_role: sel.value })
                .then(function (r2) { window.toast(r2.data.message, 'success'); })
                .catch(function (e2) { window.toast((e2.response && e2.response.data && e2.response.data.message) || 'خطا', 'error'); load(); });
            };
          });
          $('role-rows').innerHTML = d.roles.map(function (rr) {
            var secs = String(rr.sections || '').split(',').filter(Boolean);
            return '<div class="p-3 flex flex-wrap items-center gap-2">'
              + '<div class="min-w-[160px]"><div class="font-bold text-sm">' + esc(rr.title) + '</div><div class="text-[11px] text-slate-400" dir="ltr">' + esc(rr.role_key) + '</div></div>'
              + '<div class="flex-1 min-w-[200px] text-xs text-slate-600">' + (secs[0] === '*' ? '<span class="text-emerald-700 font-bold">دسترسی کامل به همه بخش‌ها</span>' : secs.length + ' بخش: ' + esc(secs.join('، '))) + '</div>'
              + '<div class="flex gap-1">' + (d.usage[rr.role_key] ? '<span class="bg-slate-100 rounded-lg px-2 py-1 text-[11px]">' + d.usage[rr.role_key] + ' کارمند</span>' : '')
              + (!rr.is_system ? '<button class="role-edit border border-indigo-200 text-indigo-700 hover:bg-indigo-50 rounded-lg px-2 py-1 text-xs" data-key="' + esc(rr.role_key) + '" data-sections="' + esc(String(rr.sections || '')) + '" data-title="' + esc(rr.title) + '"><i class="fas fa-pen"></i> ویرایش بخش‌ها</button>'
              + '<button class="role-del border border-red-200 text-red-600 hover:bg-red-50 rounded-lg px-2 py-1 text-xs" data-key="' + esc(rr.role_key) + '"><i class="fas fa-trash"></i></button>' : '<span class="bg-amber-50 text-amber-700 rounded-lg px-2 py-1 text-[11px]">سیستمی</span>') + '</div></div>';
          }).join('');
          document.querySelectorAll('.role-del').forEach(function (b) {
            b.onclick = function () { window.confirmAction('حذف این نقش اختصاصی؟').then(function (ok) { if (ok) axios.delete('/api/admin/staff/roles/' + b.getAttribute('data-key')).then(function (r2) { window.toast(r2.data.message, 'success'); load(); }).catch(function (e2) { window.toast((e2.response && e2.response.data && e2.response.data.message) || 'خطا', 'error'); }); }); };
          });
          document.querySelectorAll('.role-edit').forEach(function (b) {
            b.onclick = function () { openRoleEditor(b.getAttribute('data-key'), b.getAttribute('data-title'), b.getAttribute('data-sections')); };
          });
        }).catch(function (e) { window.toast((e.response && e.response.data && e.response.data.message) || 'خطا', 'error'); });
      }

      var SECTIONS = [
        ['/admin/products', 'محصولات'], ['/admin/inventory', 'انبار'], ['/admin/orders', 'سفارش‌ها'],
        ['/admin/customers', 'مشتریان (CRM)'], ['/admin/finance', 'مالی'], ['/admin/discounts', 'کدهای تخفیف'],
        ['/admin/reports', 'گزارش‌ها'], ['/admin/sms', 'پنل پیامک'], ['/admin/tickets', 'تیکت‌ها'],
        ['/admin/messages', 'پیام‌ها'], ['/admin/newsletter', 'خبرنامه'], ['/admin/comments', 'دیدگاه‌ها'],
        ['/admin/posts', 'مقالات'], ['/admin/site-content', 'محتوای صفحات'], ['/admin/banners', 'بنرها'],
        ['/admin/home-slides', 'اسلایدر'], ['/admin/categories', 'دسته‌بندی‌ها'], ['/admin/brands', 'برندها'],
        ['/admin/menu-builder', 'منوی سایت'], ['/admin/search-console', 'سرچ کنسول'], ['/admin/tools', 'ابزارها'],
        ['/admin/users', 'کاربران سیستم'], ['/admin/staff', 'نقش‌های کارکنان'], ['/admin/tasks', 'وظایف'],
        ['/admin/torob', 'ترب'], ['/admin/activity-logs', 'گزارش فعالیت‌ها'], ['/admin/backup', 'پشتیبان‌گیری'], ['/admin/settings', 'تنظیمات']
      ];
      function openRoleEditor(key, title, sectionsCsv) {
        var chosen = String(sectionsCsv || '').split(',').filter(Boolean);
        var isNew = !key;
        window.showModal(isNew ? 'نقش اختصاصی جدید' : 'ویرایش نقش: ' + title, '<div class="space-y-3 text-sm">'
          + '<div class="grid grid-cols-2 gap-2"><div><label class="text-xs text-slate-500">عنوان نقش</label><input id="role-title" value="' + esc(title || '') + '" class="w-full border rounded-lg px-3 py-2 text-sm mt-1"/></div>'
          + (isNew ? '<div><label class="text-xs text-slate-500">کلید (لاتین کوچک)</label><input id="role-key" dir="ltr" class="w-full border rounded-lg px-3 py-2 text-sm mt-1" placeholder="warehouse_helper"/></div>' : '<div class="text-xs text-slate-400 self-end" dir="ltr">' + esc(key) + '</div>')
          + '</div>'
          + '<div class="text-xs text-slate-500 font-bold">بخش‌های مجاز:</div>'
          + '<div class="grid grid-cols-2 sm:grid-cols-3 gap-1 max-h-64 overflow-y-auto border rounded-lg p-2">'
          + SECTIONS.map(function (s) { return '<label class="flex items-center gap-2 text-xs"><input type="checkbox" class="role-sec" value="' + s[0] + '"' + (chosen.indexOf(s[0]) !== -1 ? ' checked' : '') + '/>' + s[1] + '</label>'; }).join('')
          + '</div>'
          + '<div class="flex justify-end gap-2"><button onclick="window.closeModal()" class="border border-slate-300 rounded-lg px-4 py-2 text-sm">انصراف</button><button id="role-save" class="bg-indigo-600 text-white rounded-lg px-4 py-2 text-sm">ذخیره</button></div>'
          + '</div>', { size: '2xl' });
        setTimeout(function () {
          document.getElementById('role-save').onclick = function () {
            var secs = Array.prototype.map.call(document.querySelectorAll('.role-sec:checked'), function (cb) { return cb.value; });
            var t = document.getElementById('role-title').value.trim();
            if (isNew) {
              axios.post('/api/admin/staff/roles', { role_key: document.getElementById('role-key').value.trim(), title: t, sections: secs.join(',') })
                .then(function (r2) { window.toast(r2.data.message, 'success'); window.closeModal(); load(); })
                .catch(function (e2) { window.toast((e2.response && e2.response.data && e2.response.data.message) || 'خطا', 'error'); });
            }
            else {
              axios.put('/api/admin/staff/roles/' + key, { title: t, sections: secs.join(',') })
                .then(function (r2) { window.toast(r2.data.message, 'success'); window.closeModal(); load(); })
                .catch(function (e2) { window.toast((e2.response && e2.response.data && e2.response.data.message) || 'خطا', 'error'); });
            }
          };
        }, 60);
      }
      $('role-new').onclick = function () { openRoleEditor('', '', '/admin,/admin/activity-logs'); };
      load();
    })();
    </script>`;
    return adminLayout({ title: 'کارکنان و نقش‌های دسترسی', currentPath: '/admin/staff' }, content);
}

// ---------------------------------------------------------------------
// ترب — لاگ خزش و سلامت فید
// ---------------------------------------------------------------------
export function adminTorobPage() {
    const content = `
    <div class="space-y-4" dir="rtl">
      <div class="bg-white rounded-xl border border-slate-200 p-3 text-sm">
        <div class="flex flex-wrap items-center gap-2">
          <select id="tb-mode" class="border border-slate-300 rounded-lg px-2 py-2 text-sm">
            <option value="">همه حالت‌ها</option><option value="html_crawl">خزش HTML محصول</option>
            <option value="page">API صفحه</option><option value="cursor">API cursor</option>
            <option value="page_uniques">API uniques</option><option value="auth_failed">خطای احراز</option>
            <option value="bad_json">JSON نامعتبر</option><option value="empty_body">بدنه خالی</option>
            <option value="missing_sort">پارامتر ناقص</option>
          </select>
          <a href="/torob_api/v3/products" target="_blank" class="border border-indigo-300 bg-indigo-50 text-indigo-800 rounded-lg px-3 py-2 text-xs"><i class="fas fa-up-right-from-square ml-1"></i>فید Torob API v3</a>
          <a href="/wp-json/wcpe/v1/products" target="_blank" class="border border-indigo-300 bg-indigo-50 text-indigo-800 rounded-lg px-3 py-2 text-xs"><i class="fas fa-up-right-from-square ml-1"></i>فید WooCommerce (wcpe)</a>
          <a href="/robots.txt" target="_blank" class="border border-slate-300 rounded-lg px-3 py-2 text-xs"><i class="fas fa-robot ml-1"></i>robots.txt</a>
        </div>
        <div id="tb-modes" class="mt-3 text-xs text-slate-500"></div>
      </div>
      <div class="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div class="overflow-x-auto"><table class="w-full text-sm">
          <thead class="bg-slate-50 text-slate-600 text-xs"><tr><th class="p-2 text-right">زمان</th><th class="p-2 text-right">حالت</th><th class="p-2 text-right">اسلاگ / مسیر</th><th class="p-2 text-center">HTTP</th><th class="p-2 text-right hidden sm:table-cell">User-Agent</th><th class="p-2 text-right hidden md:table-cell">خطا</th></tr></thead>
          <tbody id="tb-rows" class="divide-y divide-slate-100"></tbody></table></div>
        <div class="p-3 border-t border-slate-100 flex items-center justify-between text-sm" id="tb-pager"></div>
      </div>
    </div>

    <script>
    (function () {
      var PAGE = 1;
      var $ = function (id) { return document.getElementById(id); };
      function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
      function load() {
        axios.get('/api/admin/torob/logs', { params: { page: PAGE, limit: 30, mode: $('tb-mode').value } }).then(function (r) {
          var d = r.data.data;
          $('tb-modes').innerHTML = 'خزش ۷ روز اخیر: ' + (d.modes_7d || []).map(function (m) { return '<span class="inline-block bg-slate-100 rounded-lg px-2 py-1 ml-1 mb-1">' + esc(m.mode) + ': <b>' + m.n + '</b></span>'; }).join('') || 'بدون درخواست ثبت‌شده';
          var rows = d.items.map(function (l) {
            return '<tr class="hover:bg-slate-50"><td class="p-2 text-xs whitespace-nowrap">' + esc((l.created_at || '').slice(0, 19)) + '</td>'
              + '<td class="p-2 text-xs">' + esc(l.mode) + '</td><td class="p-2 text-xs" dir="ltr">' + esc(l.slug || '—') + '</td>'
              + '<td class="p-2 text-center ' + (Number(l.status) >= 500 ? 'text-red-600 font-bold' : Number(l.status) >= 400 ? 'text-amber-600' : 'text-emerald-700') + '">' + (l.status || '—') + '</td>'
              + '<td class="p-2 text-xs hidden sm:table-cell text-slate-500" dir="ltr">' + esc(l.ua || '') + '</td>'
              + '<td class="p-2 text-xs hidden md:table-cell text-red-600">' + esc(l.error || '') + '</td></tr>';
          }).join('');
          $('tb-rows').innerHTML = rows || '<tr><td colspan="6" class="p-4 text-center text-slate-400 text-sm">لاگی ثبت نشده</td></tr>';
          var el = $('tb-pager');
          el.innerHTML = '<div class="text-slate-500 text-xs">' + d.total + ' ردیف</div><div class="flex gap-1">'
            + '<button type="button" class="pg border border-slate-200 rounded-lg px-2 py-1" data-p="' + (d.page - 1) + '" ' + (d.page <= 1 ? 'disabled' : '') + '>قبلی</button>'
            + '<button type="button" class="pg border border-slate-200 rounded-lg px-2 py-1" data-p="' + (d.page + 1) + '" ' + (d.page >= d.pages ? 'disabled' : '') + '>بعدی</button></div>';
          el.querySelectorAll('.pg').forEach(function (b) {
            b.onclick = function () { var p = parseInt(b.getAttribute('data-p'), 10); if (p >= 1 && p <= d.pages) { PAGE = p; load(); } };
          });
        });
      }
      $('tb-mode').onchange = function () { PAGE = 1; load(); };
      load();
    })();
    </script>`;
    return adminLayout({ title: 'سلامت اتصال ترب', currentPath: '/admin/torob' }, content);
}
