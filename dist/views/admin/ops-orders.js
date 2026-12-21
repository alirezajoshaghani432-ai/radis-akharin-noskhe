// =====================================================================
//  V4 admin views (2026-12-12) — مدیریت سفارش‌های پرتعداد + صفحات چاپ
// جدول حرفه‌ای با فیلتر/جستجو(محصول)/مرتب‌سازی/صفحه‌بندی سرور-سمت،
//  عملیات گروهی، فاکتور و لیست بسته‌بندی، یادداشت، رهگیری، لغو با دلیل،
//  مرجوعی، تاریخچه وضعیت و تشخیص سفارش تکراری.
// =====================================================================
import { adminLayout } from './layout.js';
import db from '../../db/index.js';
import { getAllSettings, formatPrice } from '../../utils/helpers.js';
import { escAdmin } from './esc.js';

const STATUS_FA = { pending: 'در انتظار', confirmed: 'تایید شده', shipping: 'ارسال شده', delivered: 'تکمیل شده', cancelled: 'لغو شده' };
const PAY_FA = { pending: 'پرداخت نشده', awaiting_review: 'در انتظار بررسی', paid: 'پرداخت شده', failed: 'ناموفق', refunded: 'بازگشت وجه' };
const METHOD_FA = { card: 'کارت به کارت', gateway: 'درگاه پرداخت', cod: 'پرداخت در محل' };
const STATUS_COLOR = {
    pending: 'bg-amber-100 text-amber-800', confirmed: 'bg-blue-100 text-blue-800',
    shipping: 'bg-indigo-100 text-indigo-800', delivered: 'bg-emerald-100 text-emerald-800',
    cancelled: 'bg-red-100 text-red-800'
};
const PAY_COLOR = {
    pending: 'bg-slate-100 text-slate-700', awaiting_review: 'bg-purple-100 text-purple-800',
    paid: 'bg-emerald-100 text-emerald-800', failed: 'bg-red-100 text-red-800', refunded: 'bg-orange-100 text-orange-800'
};

export function adminOrdersV2Page() {
    const content = `
    <div class="space-y-4" dir="rtl">
      <!-- KPI strip (live counts) -->
      <div id="ord-kpis" class="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2 text-center"></div>
      <!-- Toolbar -->
      <div class="bg-white rounded-xl border border-slate-200 p-3 md:p-4 space-y-3">
        <div class="flex flex-wrap items-center gap-2">
          <div class="relative flex-1 min-w-[220px]">
            <input id="f-q" type="search" placeholder="جستجو: شماره سفارش، نام مشتری، موبایل، ایمیل یا نام محصول…" class="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm pr-9" />
            <i class="fas fa-search absolute right-3 top-3 text-slate-400 text-sm"></i>
          </div>
          <select id="f-status" class="border border-slate-300 rounded-lg px-2 py-2 text-sm"><option value="">همه وضعیت‌ها</option></select>
          <select id="f-pay" class="border border-slate-300 rounded-lg px-2 py-2 text-sm">
            <option value="">همه وضعیت‌های پرداخت</option>
            <option value="pending">پرداخت نشده</option><option value="awaiting_review">در انتظار بررسی</option>
            <option value="paid">پرداخت شده</option><option value="failed">ناموفق</option><option value="refunded">بازگشت وجه</option>
          </select>
          <select id="f-method" class="border border-slate-300 rounded-lg px-2 py-2 text-sm">
            <option value="">همه روش‌ها</option><option value="card">کارت به کارت</option><option value="gateway">درگاه</option><option value="cod">در محل</option>
          </select>
          <button id="f-more-toggle" type="button" class="border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-600 hover:bg-slate-50"><i class="fas fa-sliders ml-1"></i>فیلتر پیشرفته</button>
          <button id="f-refresh" type="button" class="bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg px-3 py-2 text-sm"><i class="fas fa-rotate ml-1"></i>بروزرسانی</button>
          <button id="f-dups" type="button" class="border border-amber-300 bg-amber-50 text-amber-800 rounded-lg px-3 py-2 text-sm" title="سفارش‌های تکراری یا مشکوک"><i class="fas fa-clone ml-1"></i>سفارش‌های مشکوک</button>
          <button id="f-export" type="button" class="border border-emerald-300 bg-emerald-50 text-emerald-800 rounded-lg px-3 py-2 text-sm" title="خروجی CSV از همه سفارش‌ها"><i class="fas fa-file-csv ml-1"></i>خروجی</button>
        </div>
        <div id="f-more" class="hidden flex-wrap items-end gap-2 border-t border-dashed border-slate-200 pt-3 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6">
          <label class="text-xs text-slate-500 block">از تاریخ <input id="f-from" type="date" class="w-full border border-slate-300 rounded-lg px-2 py-1.5 text-sm mt-1"/></label>
          <label class="text-xs text-slate-500 block">تا تاریخ <input id="f-to" type="date" class="w-full border border-slate-300 rounded-lg px-2 py-1.5 text-sm mt-1"/></label>
          <label class="text-xs text-slate-500 block">مبلغ از <input id="f-min" type="number" min="0" placeholder="0" class="w-full border border-slate-300 rounded-lg px-2 py-1.5 text-sm mt-1"/></label>
          <label class="text-xs text-slate-500 block">مبلغ تا <input id="f-max" type="number" min="0" placeholder="∞" class="w-full border border-slate-300 rounded-lg px-2 py-1.5 text-sm mt-1"/></label>
          <label class="text-xs text-slate-500 block">مرتب‌سازی
            <select id="f-sort" class="w-full border border-slate-300 rounded-lg px-2 py-1.5 text-sm mt-1">
              <option value="created_at:desc">جدیدترین</option><option value="created_at:asc">قدیمی‌ترین</option>
              <option value="total:desc">بیشترین مبلغ</option><option value="total:asc">کمترین مبلغ</option>
              <option value="updated_at:desc">آخرین تغییر</option>
            </select></label>
          <label class="text-xs text-slate-500 block">تعداد در صفحه
            <select id="f-limit" class="w-full border border-slate-300 rounded-lg px-2 py-1.5 text-sm mt-1">
              <option>20</option><option>50</option><option>100</option>
            </select></label>
          <div class="col-span-2 sm:col-span-3 lg:col-span-6 flex gap-2">
            <button id="f-apply" type="button" class="bg-slate-800 hover:bg-slate-900 text-white rounded-lg px-4 py-1.5 text-sm">اعمال فیلترها</button>
            <button id="f-reset" type="button" class="border border-slate-300 rounded-lg px-4 py-1.5 text-sm text-slate-600">بازنشانی</button>
          </div>
        </div>
      </div>
      <!-- Bulk bar -->
      <div id="bulk-bar" class="hidden bg-indigo-50 border border-indigo-200 rounded-xl px-3 py-2 flex flex-wrap items-center gap-2 text-sm">
        <span><b id="bulk-count">0</b> سفارش انتخاب شده</span>
        <select id="bulk-status" class="border border-indigo-300 rounded-lg px-2 py-1.5 text-sm bg-white">
          <option value="">تغییر گروهی وضعیت به…</option>
          <option value="confirmed">تایید شده</option><option value="shipping">ارسال شده</option>
          <option value="delivered">تکمیل شده</option><option value="cancelled">لغو شده</option><option value="pending">در انتظار</option>
        </select>
        <button id="bulk-apply" type="button" class="bg-indigo-600 hover:bg-indigo-700 text-white px-3 py-1.5 rounded-lg text-xs">اعمال</button>
        <span class="text-slate-300">|</span>
        <button id="bulk-invoice" type="button" class="border border-slate-300 bg-white px-3 py-1.5 rounded-lg text-xs"><i class="fas fa-print ml-1"></i>چاپ گروهی فاکتور</button>
        <button id="bulk-packing" type="button" class="border border-slate-300 bg-white px-3 py-1.5 rounded-lg text-xs"><i class="fas fa-boxes-stacked ml-1"></i>چاپ لیست بسته‌بندی</button>
        <button id="bulk-clear" type="button" class="text-slate-600 hover:text-red-600 px-2">لغو انتخاب</button>
      </div>
      <!-- Table -->
      <div class="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div class="overflow-x-auto" id="ord-table-wrap">
          <table class="w-full text-sm">
            <thead class="bg-slate-50 text-slate-600 text-xs">
              <tr>
                <th class="p-2 w-8"><input type="checkbox" id="sel-all" title="انتخاب همه در این صفحه"/></th>
                <th class="p-2 text-right">سفارش</th>
                <th class="p-2 text-right">مشتری</th>
                <th class="p-2 text-right hidden md:table-cell">اقلام</th>
                <th class="p-2 text-right">مبلغ (تومان)</th>
                <th class="p-2 text-right">وضعیت</th>
                <th class="p-2 text-right">پرداخت</th>
                <th class="p-2 text-right hidden lg:table-cell">رهگیری</th>
                <th class="p-2 text-center">عملیات</th>
              </tr>
            </thead>
            <tbody id="ord-rows" class="divide-y divide-slate-100"></tbody>
          </table>
        </div>
        <div class="p-3 border-t border-slate-100 flex items-center justify-between text-sm" id="ord-pager"></div>
      </div>
    </div>

    <script>
    (function () {
      var PAGE = 1, TOTAL = 0, PAGES = 1, LIMIT = 20;
      var SELECTED = {};
      var COUNTS = {};
      var $ = function (id) { return document.getElementById(id); };

      function sfa(s) { return ({ pending: 'در انتظار', confirmed: 'تایید شده', shipping: 'ارسال شده', delivered: 'تکمیل شده', cancelled: 'لغو شده' })[s] || s; }
      function pfa(s) { return ({ pending: 'پرداخت نشده', awaiting_review: 'در انتظار بررسی', paid: 'پرداخت شده', failed: 'ناموفق', refunded: 'بازگشت وجه' })[s] || s; }
      function mfa(s) { return ({ card: 'کارت به کارت', gateway: 'درگاه', cod: 'در محل' })[s] || (s || '—'); }
      function pill(txt, cls) { return '<span class="inline-block rounded-full px-2 py-0.5 text-[11px] font-bold ' + cls + '">' + txt + '</span>'; }
      function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
      function fp(n) { try { return new Intl.NumberFormat('fa-IR').format(Number(n) || 0); } catch (e) { return String(n); } }

      // deep link: /admin/orders?q=... fills the search box before the first load()
      (function () {
        var uq = null;
        try { uq = new URLSearchParams(location.search).get('q'); } catch (e) { /* old browsers */ }
        if (uq) { var qi = $('f-q'); if (qi) qi.value = uq; }
      })();

      function filters() {
        var sort = ($('f-sort').value || 'created_at:desc').split(':');
        return {
          page: PAGE, limit: LIMIT,
          q: $('f-q').value.trim(), status: $('f-status').value,
          payment_status: $('f-pay').value, payment_method: $('f-method').value,
          date_from: $('f-from').value, date_to: $('f-to').value,
          min_total: $('f-min').value, max_total: $('f-max').value,
          sort: sort[0], dir: sort[1]
        };
      }

      function loadKpis() {
        axios.get('/api/admin/orders2', { params: { page: 1, limit: 1 } }).then(function (r) {
          COUNTS = r.data.data.counts || {};
          var kpis = [
            ['pending', 'در انتظار', 'bg-amber-50 text-amber-700'],
            ['confirmed', 'تایید شده', 'bg-blue-50 text-blue-700'],
            ['shipping', 'ارسال شده', 'bg-indigo-50 text-indigo-700'],
            ['delivered', 'تکمیل شده', 'bg-emerald-50 text-emerald-700'],
            ['cancelled', 'لغو شده', 'bg-red-50 text-red-700']
          ];
          var html = '';
          kpis.forEach(function (k) {
            html += '<button type="button" data-st="' + k[0] + '" class="rounded-xl border border-slate-200 px-2 py-2 hover:border-indigo-400 ' + k[2] + '">'
              + '<div class="text-lg font-extrabold">' + fp(COUNTS[k[0]] || 0) + '</div><div class="text-[11px]">' + k[1] + '</div></button>';
          });
          html += '<div class="rounded-xl border border-slate-200 bg-slate-50 px-2 py-2"><div class="text-lg font-extrabold">' + fp(r.data.data.total) + '</div><div class="text-[11px] text-slate-600">کل سفارش‌ها</div></div>';
          $('ord-kpis').innerHTML = html;
          $('ord-kpis').querySelectorAll('[data-st]').forEach(function (b) {
            b.onclick = function () { $('f-status').value = b.getAttribute('data-st'); PAGE = 1; load(); };
          });
        }).catch(function () { });
      }

      function load() {
        var body = $('ord-rows');
        body.innerHTML = '<tr><td colspan="9" class="p-6 text-center text-slate-400 text-sm">در حال دریافت…</td></tr>';
        axios.get('/api/admin/orders2', { params: filters() }).then(function (r) {
          var d = r.data.data;
          PAGE = d.page; TOTAL = d.total; PAGES = d.pages; LIMIT = d.limit;
          if (!d.items.length) {
            body.innerHTML = '<tr><td colspan="9" class="p-6 text-center text-slate-400 text-sm">سفارشی با این فیلترها پیدا نشد</td></tr>';
            renderPager(); return;
          }
          var html = '';
          d.items.forEach(function (o) {
            var items = o.items || [];
            var names = items.map(function (i) { return i.product_name + ' × ' + i.quantity; }).join('، ');
            html += '<tr data-id="' + o.id + '" class="hover:bg-slate-50">'
              + '<td class="p-2"><input type="checkbox" class="ord-sel" data-id="' + o.id + '"' + (SELECTED[o.id] ? ' checked' : '') + '/></td>'
              + '<td class="p-2 whitespace-nowrap"><a href="#" class="ord-view font-bold text-indigo-700" data-id="' + o.id + '">' + esc(o.order_number) + '</a>'
              + '<div class="text-[11px] text-slate-400">' + esc((o.created_at || '').slice(0, 16)) + '</div></td>'
              + '<td class="p-2"><div class="font-semibold">' + esc(o.customer_name) + '</div><div class="text-[11px] text-slate-500" dir="ltr">' + esc(o.customer_phone) + '</div></td>'
              + '<td class="p-2 hidden md:table-cell max-w-[240px]"><div class="truncate" title="' + esc(names) + '">' + esc(names) + '</div><div class="text-[11px] text-slate-400">' + items.length + ' قلم کالا</div></td>'
              + '<td class="p-2 whitespace-nowrap"><div class="font-bold">' + fp(o.total) + '</div>'
              + (Number(o.discount_amount) > 0 ? '<div class="text-[11px] text-emerald-600">تخفیف: ' + fp(o.discount_amount) + (o.discount_code ? ' (' + esc(o.discount_code) + ')' : '') + '</div>' : '')
              + '</td>'
              + '<td class="p-2">' + pill(sfa(o.status), ({ pending: 'bg-amber-100 text-amber-800', confirmed: 'bg-blue-100 text-blue-800', shipping: 'bg-indigo-100 text-indigo-800', delivered: 'bg-emerald-100 text-emerald-800', cancelled: 'bg-red-100 text-red-800' })[o.status] || 'bg-slate-100') + '</td>'
              + '<td class="p-2">' + pill(pfa(o.payment_status), ({ pending: 'bg-slate-100 text-slate-700', awaiting_review: 'bg-purple-100 text-purple-800', paid: 'bg-emerald-100 text-emerald-800', failed: 'bg-red-100 text-red-800', refunded: 'bg-orange-100 text-orange-800' })[o.payment_status] || 'bg-slate-100') + '<div class="text-[11px] text-slate-400 mt-1">' + mfa(o.payment_method) + '</div></td>'
              + '<td class="p-2 hidden lg:table-cell text-xs" dir="ltr">' + (o.tracking_code ? esc(o.tracking_code) : '<span class="text-slate-300">—</span>') + '</td>'
              + '<td class="p-2"><div class="flex items-center justify-center gap-1 flex-wrap">'
              + '<button class="ord-view border border-slate-200 hover:bg-indigo-50 rounded-lg px-2 py-1 text-xs" data-id="' + o.id + '" title="جزئیات"><i class="fas fa-eye"></i></button>'
              + '<a href="/admin/print/invoice/' + o.id + '" target="_blank" class="border border-slate-200 hover:bg-emerald-50 rounded-lg px-2 py-1 text-xs" title="چاپ فاکتور"><i class="fas fa-file-invoice"></i></a>'
              + '<a href="/admin/print/packing/' + o.id + '" target="_blank" class="border border-slate-200 hover:bg-amber-50 rounded-lg px-2 py-1 text-xs" title="لیست بسته‌بندی"><i class="fas fa-box"></i></a>'
              + '</div></td></tr>';
          });
          body.innerHTML = html;
          body.querySelectorAll('.ord-sel').forEach(function (cb) {
            cb.onchange = function () { var id = cb.getAttribute('data-id'); if (cb.checked) SELECTED[id] = true; else delete SELECTED[id]; refreshBulk(); };
          });
          body.querySelectorAll('.ord-view').forEach(function (a) {
            a.onclick = function (ev) { ev.preventDefault(); openDetail(a.getAttribute('data-id')); };
          });
          renderPager();
        }).catch(function (e) {
          body.innerHTML = '<tr><td colspan="9" class="p-6 text-center text-red-500 text-sm">خطا در دریافت سفارش‌ها</td></tr>';
          if (window.toast) window.toast(e && e.response && e.response.data && e.response.data.message ? e.response.data.message : 'خطا', 'error');
        });
      }

      function renderPager() {
        var from = TOTAL === 0 ? 0 : (PAGE - 1) * LIMIT + 1;
        var to = Math.min(TOTAL, PAGE * LIMIT);
        var html = '<div class="text-slate-500 text-xs">نمایش ' + fp(from) + ' تا ' + fp(to) + ' از ' + fp(TOTAL) + '</div><div class="flex items-center gap-1">';
        html += '<button type="button" class="pg border border-slate-200 rounded-lg px-2 py-1 disabled:opacity-40" data-p="1" ' + (PAGE <= 1 ? 'disabled' : '') + '>«</button>';
        html += '<button type="button" class="pg border border-slate-200 rounded-lg px-2 py-1 disabled:opacity-40" data-p="' + (PAGE - 1) + '" ' + (PAGE <= 1 ? 'disabled' : '') + '>‹</button>';
        var start = Math.max(1, PAGE - 2), end = Math.min(PAGES, start + 4);
        for (var p = start; p <= end; p++) {
          html += '<button type="button" class="pg border rounded-lg px-3 py-1 ' + (p === PAGE ? 'bg-indigo-600 text-white border-indigo-600' : 'border-slate-200') + '" data-p="' + p + '">' + fp(p) + '</button>';
        }
        html += '<button type="button" class="pg border border-slate-200 rounded-lg px-2 py-1 disabled:opacity-40" data-p="' + (PAGE + 1) + '" ' + (PAGE >= PAGES ? 'disabled' : '') + '>›</button>';
        html += '<button type="button" class="pg border border-slate-200 rounded-lg px-2 py-1 disabled:opacity-40" data-p="' + PAGES + '" ' + (PAGE >= PAGES ? 'disabled' : '') + '>»</button>';
        html += '</div>';
        $('ord-pager').innerHTML = html;
        $('ord-pager').querySelectorAll('.pg').forEach(function (b) {
          b.onclick = function () { var p = parseInt(b.getAttribute('data-p'), 10); if (p >= 1 && p <= PAGES && p !== PAGE) { PAGE = p; load(); } };
        });
      }

      function refreshBulk() {
        var n = Object.keys(SELECTED).length;
        $('bulk-bar').classList.toggle('hidden', n === 0);
        $('bulk-count').textContent = String(n);
      }

      // ---------- detail modal ----------
      function openDetail(id) {
        axios.get('/api/admin/orders2/' + id).then(function (r) {
          var o = r.data.data;
          var hist = (o.history || []).map(function (h) {
            return '<li class="text-xs mb-1"><span class="font-bold">' + sfa(h.to_status) + '</span>'
              + (h.from_status ? ' <span class="text-slate-400">(از ' + sfa(h.from_status) + ')</span>' : '')
              + ' — ' + esc(h.user_name || 'سیستم') + ' <span class="text-slate-400">' + esc((h.created_at || '').slice(0, 16)) + '</span>'
              + (h.note ? ' <span class="text-slate-500">«' + esc(h.note) + '»</span>' : '') + '</li>';
          }).join('') || '<li class="text-xs text-slate-400">تاریخچه‌ای ثبت نشده</li>';
          var notes = (o.admin_notes || []).map(function (n) {
            return '<li class="text-xs mb-1 bg-slate-50 rounded-lg p-2"><b>' + esc(n.user_name || '—') + ':</b> ' + esc(n.note) + ' <span class="text-slate-400">' + esc((n.created_at || '').slice(0, 16)) + '</span></li>';
          }).join('');
          var refunds = (o.refunds || []).map(function (rf) {
            return '<li class="text-xs mb-1">مبلغ ' + fp(rf.amount) + ' — ' + ({ requested: 'درخواست', approved: 'تایید شده', paid: 'واریز شد', rejected: 'رد شده' })[rf.status] + ' ' + esc(rf.reason || '') + '</li>';
          }).join('');
          var items = (o.items || []).map(function (i) {
            return '<tr><td class="py-1">' + esc(i.product_name) + '</td><td class="py-1 text-center">' + fp(i.quantity) + '</td>'
              + '<td class="py-1 text-center" dir="ltr">' + esc(i.product_sku || '—') + '</td>'
              + '<td class="py-1 text-center whitespace-nowrap">' + fp(i.unit_price) + '</td>'
              + '<td class="py-1 text-center font-bold whitespace-nowrap">' + fp(i.total) + '</td>'
              + (Number(i.current_stock) !== undefined ? '<td class="py-1 text-center text-[11px] ' + (i.current_stock <= 0 ? 'text-red-600' : 'text-slate-500') + '">موجودی فعلی: ' + fp(i.current_stock) + '</td>' : '') + '</tr>';
          }).join('');
          var html = '<div class="space-y-3 text-sm">'
            + '<div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">'
            + '<div class="bg-slate-50 rounded-lg p-2"><div class="text-slate-400">شماره</div><div class="font-bold">' + esc(o.order_number) + '</div></div>'
            + '<div class="bg-slate-50 rounded-lg p-2"><div class="text-slate-400">تاریخ ثبت</div><div class="font-bold">' + esc((o.created_at || '').slice(0, 16)) + '</div></div>'
            + '<div class="bg-slate-50 rounded-lg p-2"><div class="text-slate-400">وضعیت</div><div class="font-bold">' + sfa(o.status) + '</div></div>'
            + '<div class="bg-slate-50 rounded-lg p-2"><div class="text-slate-400">پرداخت</div><div class="font-bold">' + pfa(o.payment_status) + ' — ' + mfa(o.payment_method) + '</div></div>'
            + '</div>'
            + '<div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">'
            + '<div class="border rounded-lg p-2"><div class="text-slate-400 mb-1">مشتری</div><div>' + esc(o.customer_name) + ' — <span dir="ltr">' + esc(o.customer_phone) + '</span>' + (o.customer_email ? ' — ' + esc(o.customer_email) : '') + '</div>'
            + '<div class="mt-1 text-slate-500">آدرس: ' + esc(o.shipping_address) + (o.shipping_city ? ' — ' + esc(o.shipping_city) : '') + (o.shipping_postal ? ' — کدپستی ' + esc(o.shipping_postal) : '') + '</div>'
            + (o.notes ? '<div class="mt-1 text-slate-500">توضیح مشتری: ' + esc(o.notes) + '</div>' : '') + '</div>'
            + '<div class="border rounded-lg p-2"><div class="text-slate-400 mb-1">مالی و پرداخت</div>'
            + '<div>جمع اقلام: <b>' + fp(o.subtotal) + '</b></div>'
            + (Number(o.discount_amount) > 0 ? '<div>تخفیف (' + esc(o.discount_code || '') + '): <b class="text-emerald-600">' + fp(o.discount_amount) + '</b></div>' : '')
            + '<div>ارسال: <b>' + fp(o.shipping_cost) + '</b> — مالیات: <b>' + fp(o.tax) + '</b></div>'
            + '<div>مبلغ نهایی: <b class="text-indigo-700">' + fp(o.total) + '</b></div>'
            + (o.payment_ref ? '<div class="mt-1">مرجع پرداخت: <span dir="ltr">' + esc(o.payment_ref) + '</span>' + (o.payment_note ? ' — ' + esc(o.payment_note) : '') + '</div>' : '')
            + (o.paid_at ? '<div>تاریخ پرداخت: ' + esc((o.paid_at || '').slice(0, 16)) + '</div>' : '')
            + '</div></div>'
            + '<div class="border rounded-lg overflow-hidden"><table class="w-full text-xs"><thead class="bg-slate-50"><tr><th class="p-1.5 text-right">کالا</th><th class="p-1.5">تعداد</th><th class="p-1.5">SKU</th><th class="p-1.5">قیمت واحد</th><th class="p-1.5">جمع</th></tr></thead><tbody class="divide-y">' + items + '</tbody></table></div>'
            + '<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">'
            + '<div class="border rounded-lg p-2"><div class="font-bold text-xs mb-1 text-slate-500">تاریخچه وضعیت</div><ul>' + hist + '</ul></div>'
            + '<div class="border rounded-lg p-2"><div class="font-bold text-xs mb-1 text-slate-500">یادداشت‌های داخلی</div><ul>' + notes + '<li class="flex gap-1 mt-2"><input id="ord-note" class="flex-1 border rounded-lg px-2 py-1 text-xs" placeholder="یادداشت جدید…"/><button id="ord-note-add" class="bg-indigo-600 text-white rounded-lg px-2 text-xs">ثبت</button></li></ul></div>'
            + '</div>'
            + (refunds ? '<div class="border border-orange-200 bg-orange-50 rounded-lg p-2 text-xs"><div class="font-bold mb-1">مرجوعی‌ها</div><ul>' + refunds + '</ul></div>' : '')
            + '<div class="border rounded-lg p-2 space-y-2">'
            + '<div class="flex flex-wrap items-center gap-2">'
            + '<label class="text-xs text-slate-500">تغییر وضعیت:</label>'
            + '<select id="ord-status" class="border rounded-lg px-2 py-1 text-xs">'
            + ['pending', 'confirmed', 'shipping', 'delivered', 'cancelled'].map(function (s) { return '<option value="' + s + '"' + (o.status === s ? ' selected' : '') + '>' + sfa(s) + '</option>'; }).join('')
            + '</select>'
            + '<input id="ord-status-note" class="border rounded-lg px-2 py-1 text-xs" placeholder="یادداشت تغییر (دلیل لغو و…)"/>'
            + '<button id="ord-status-save" class="bg-blue-600 text-white rounded-lg px-3 py-1 text-xs">ثبت تغییر</button>'
            + '</div>'
            + '<div class="flex flex-wrap items-center gap-2">'
            + '<label class="text-xs text-slate-500">کد رهگیری:</label>'
            + '<input id="ord-tracking" value="' + esc(o.tracking_code || '') + '" class="border rounded-lg px-2 py-1 text-xs" dir="ltr"/>'
            + '<label class="text-xs flex items-center gap-1"><input type="checkbox" id="ord-ship"/> تغییر وضعیت به ارسال شده</label>'
            + '<button id="ord-tracking-save" class="bg-slate-700 text-white rounded-lg px-3 py-1 text-xs">ذخیره رهگیری</button>'
            + '</div>'
            + '<div class="flex flex-wrap items-center gap-2 pt-1 border-t border-dashed">'
            + '<label class="text-xs text-slate-500">ثبت مرجوعی:</label>'
            + '<input id="ord-refund-amount" type="number" min="0" max="' + Number(o.total) + '" placeholder="مبلغ" class="border rounded-lg px-2 py-1 text-xs w-28"/>'
            + '<input id="ord-refund-reason" placeholder="دلیل" class="border rounded-lg px-2 py-1 text-xs flex-1 min-w-[120px]"/>'
            + '<button id="ord-refund-save" class="bg-orange-600 text-white rounded-lg px-3 py-1 text-xs">ثبت درخواست مرجوعی</button>'
            + '</div>'
            + '</div>'
            + '</div>';
          window.showModal('سفارش ' + esc(o.order_number), html, { size: '4xl' });
          var addNote = function () {
            var v = document.getElementById('ord-note').value.trim();
            if (!v) return;
            axios.post('/api/admin/orders2/' + id + '/notes', { note: v }).then(function (r2) {
              window.toast(r2.data.message, 'success'); window.closeModal(); openDetail(id);
            }).catch(function (e2) { window.toast((e2.response && e2.response.data && e2.response.data.message) || 'خطا', 'error'); });
          };
          document.getElementById('ord-note-add').onclick = addNote;
          document.getElementById('ord-note').onkeydown = function (e) { if (e.key === 'Enter') addNote(); };
          document.getElementById('ord-status-save').onclick = function () {
            var st = document.getElementById('ord-status').value;
            var nt = document.getElementById('ord-status-note').value.trim();
            axios.put('/api/admin/orders2/' + id + '/status-v2', { status: st, note: nt }).then(function (r2) {
              window.toast(r2.data.message || 'به‌روزرسانی شد', 'success'); window.closeModal(); load(); loadKpis();
            }).catch(function (e2) { window.toast((e2.response && e2.response.data && e2.response.data.message) || 'خطا', 'error'); });
          };
          document.getElementById('ord-tracking-save').onclick = function () {
            axios.put('/api/admin/orders2/' + id + '/tracking', {
              tracking_code: document.getElementById('ord-tracking').value.trim(),
              mark_shipped: document.getElementById('ord-ship').checked
            }).then(function (r2) { window.toast(r2.data.message, 'success'); window.closeModal(); load(); })
              .catch(function (e2) { window.toast((e2.response && e2.response.data && e2.response.data.message) || 'خطا', 'error'); });
          };
          document.getElementById('ord-refund-save').onclick = function () {
            axios.post('/api/admin/orders2/' + id + '/refunds', {
              amount: Number(document.getElementById('ord-refund-amount').value || 0),
              reason: document.getElementById('ord-refund-reason').value.trim()
            }).then(function (r2) { window.toast(r2.data.message, 'success'); window.closeModal(); openDetail(id); })
              .catch(function (e2) { window.toast((e2.response && e2.response.data && e2.response.data.message) || 'خطا', 'error'); });
          };
        }).catch(function (e) {
          window.toast((e.response && e.response.data && e.response.data.message) || 'خطا در دریافت سفارش', 'error');
        });
      }

      // ---------- duplicates ----------
      $('f-dups').onclick = function () {
        axios.get('/api/admin/orders2-duplicates').then(function (r) {
          var d = r.data.data;
          var rowA = (d.same_total || []).map(function (g) {
            return '<tr><td class="py-1" dir="ltr">' + esc(g.customer_phone) + '</td><td class="py-1">' + fp(g.total) + '</td><td class="py-1 text-center font-bold text-amber-700">' + fp(g.n) + '</td><td class="py-1 text-xs text-slate-500">' + esc(g.last_at || '') + '</td></tr>';
          }).join('') || '<tr><td colspan="4" class="py-2 text-center text-slate-400 text-xs">موردی نیست</td></tr>';
          var rowB = (d.pending_flood || []).map(function (g) {
            return '<tr><td class="py-1" dir="ltr">' + esc(g.customer_phone) + '</td><td class="py-1 text-center font-bold text-red-700">' + fp(g.n) + '</td><td class="py-1 text-xs">' + esc(g.order_numbers || '') + '</td></tr>';
          }).join('') || '<tr><td colspan="3" class="py-2 text-center text-slate-400 text-xs">موردی نیست</td></tr>';
          window.showModal('سفارش‌های تکراری یا مشکوک', '<div class="text-sm space-y-3">'
            + '<div><div class="font-bold text-xs text-slate-500 mb-1">تلفن + مبلغ یکسان در ۲۴ ساعت اخیر</div><table class="w-full text-xs border rounded-lg"><thead class="bg-slate-50"><tr><th class="p-1.5">موبایل</th><th class="p-1.5">مبلغ</th><th class="p-1.5">تعداد</th><th class="p-1.5">آخرین</th></tr></thead><tbody class="divide-y">' + rowA + '</tbody></table></div>'
            + '<div><div class="font-bold text-xs text-slate-500 mb-1">۳ سفارش پرداخت‌نشده یا بیشتر در ۷ روز اخیر (احتمال دوبار ارسال درخواست پرداخت)</div><table class="w-full text-xs border rounded-lg"><thead class="bg-slate-50"><tr><th class="p-1.5">موبایل</th><th class="p-1.5">تعداد</th><th class="p-1.5">شماره سفارش‌ها</th></tr></thead><tbody class="divide-y">' + rowB + '</tbody></table></div>'
            + '</div>', { size: '3xl' });
        });
      };

      // ---------- bulk ----------
      $('sel-all').onchange = function () {
        var boxes = document.querySelectorAll('.ord-sel');
        boxes.forEach(function (cb) { cb.checked = $('sel-all').checked; var id = cb.getAttribute('data-id'); if (cb.checked) SELECTED[id] = true; else delete SELECTED[id]; });
        refreshBulk();
      };
      $('bulk-clear').onclick = function () { SELECTED = {}; document.querySelectorAll('.ord-sel').forEach(function (cb) { cb.checked = false; }); $('sel-all').checked = false; refreshBulk(); };
      $('bulk-apply').onclick = function () {
        var st = $('bulk-status').value;
        if (!st) { window.toast('وضعیت مقصد را انتخاب کنید', 'error'); return; }
        var ids = Object.keys(SELECTED).map(Number);
        if (!ids.length) return;
        window.confirmAction('وضعیت ' + ids.length + ' سفارش به «' + sfa(st) + '» تغییر کند؟ موجودی و پیامک‌ها طبق قوانین اعمال می‌شود.').then(function (ok) {
          if (!ok) return;
          axios.post('/api/admin/orders2/bulk-status', { ids: ids, status: st }).then(function (r) {
            window.toast(r.data.message || 'انجام شد', 'success');
            if (r.data.data && r.data.data.queued) window.toast('عملیات سنگین در صف پردازش قرار گرفت و به‌تدریج انجام می‌شود', 'info');
            SELECTED = {}; refreshBulk(); load(); loadKpis();
          }).catch(function (e) { window.toast((e.response && e.response.data && e.response.data.message) || 'خطا', 'error'); });
        });
      };
      $('bulk-invoice').onclick = function () {
        var ids = Object.keys(SELECTED);
        if (!ids.length) return;
        window.open('/admin/print/invoice/' + ids.join(','), '_blank');
      };
      $('bulk-packing').onclick = function () {
        var ids = Object.keys(SELECTED);
        if (!ids.length) return;
        window.open('/admin/print/packing/' + ids.join(','), '_blank');
      };

      // ---------- toolbar wiring ----------
      $('f-status').innerHTML = '<option value="">همه وضعیت‌ها</option>' +
        ['pending', 'confirmed', 'shipping', 'delivered', 'cancelled'].map(function (s) {
          return '<option value="' + s + '">' + sfa(s) + '</option>';
        }).join('');
      $('f-refresh').onclick = function () { PAGE = 1; load(); loadKpis(); };
      $('f-apply').onclick = function () { PAGE = 1; load(); };
      $('f-reset').onclick = function () {
        ['f-q', 'f-from', 'f-to', 'f-min', 'f-max'].forEach(function (i) { $(i).value = ''; });
        $('f-status').value = ''; $('f-pay').value = ''; $('f-method').value = ''; $('f-sort').value = 'created_at:desc';
        PAGE = 1; load();
      };
      $('f-more-toggle').onclick = function () { $('f-more').classList.toggle('hidden'); };
      $('f-limit').onchange = function () { LIMIT = parseInt($('f-limit').value, 10) || 20; PAGE = 1; load(); };
      $('f-export').onclick = function () { window.location.href = '/api/admin/finance/export.csv?type=orders'; };
      var qTimer = null;
      $('f-q').oninput = function () { clearTimeout(qTimer); qTimer = setTimeout(function () { PAGE = 1; load(); }, 350); };

      loadKpis();
      load();
      // poll KPI counts lightly (2 min) so the manager sees new orders live
      setInterval(loadKpis, 120000);
    })();
    </script>`;
    return adminLayout({ title: 'مدیریت سفارش‌ها', currentPath: '/admin/orders' }, content);
}

// =====================================================================
// صفحات چاپ: فاکتور (تکی/گروهی) و لیست بسته‌بندی
// =====================================================================
function printShell(title, bodyHtml) {
    return `<!DOCTYPE html><html lang="fa" dir="rtl"><head><meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>${escAdmin(title)}</title>
<link rel="stylesheet" href="/static/css/vazirmatn.css">
<style>
  * { box-sizing: border-box; }
  body { font-family: 'Vazirmatn', system-ui, sans-serif; color: #111827; padding: 24px; max-width: 800px; margin: 0 auto; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  h2 { font-size: 16px; margin: 18px 0 8px; border-bottom: 2px solid #111; padding-bottom: 4px; }
  table { width: 100%; border-collapse: collapse; margin: 8px 0 16px; font-size: 13px; }
  th, td { border: 1px solid #9ca3af; padding: 6px 8px; text-align: right; }
  th { background: #f3f4f6; }
  .head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #111; padding-bottom: 10px; }
  .muted { color: #6b7280; font-size: 12px; }
  .totals td { border: none; padding: 3px 6px; }
  .totals td:last-child { text-align: left; direction: ltr; font-weight: bold; }
  .box { border: 1.5px dashed #374151; border-radius: 8px; padding: 10px; margin: 8px 0; page-break-inside: avoid; }
  .no-print { position: fixed; top: 12px; left: 12px; display: flex; gap: 8px; }
  @media print { .no-print { display: none; } body { padding: 0; } .order-block { page-break-after: always; } .order-block:last-child { page-break-after: auto; } }
</style></head><body>
<div class="no-print"><button onclick="window.print()" style="padding:8px 14px;background:#4f46e5;color:#fff;border:0;border-radius:8px;cursor:pointer">چاپ</button></div>
${bodyHtml}
</body></html>`;
}

function orderRowForPrint(o, items, settings) {
    const rows = items.map(i => `<tr><td>${escAdmin(i.product_name)}</td><td style="text-align:center">${escAdmin(i.quantity)}</td><td style="text-align:center">${escAdmin(i.product_sku || '—')}</td><td style="text-align:center">${formatPrice(i.unit_price)}</td><td style="text-align:center">${formatPrice(i.total)}</td></tr>`).join('');
    return `<div class="order-block">
  <div class="head">
    <div><h1>${escAdmin(settings.site_name || 'فروشگاه')}</h1><div class="muted">${escAdmin(settings.site_tagline || '')}</div>
    <div class="muted">${escAdmin(settings.contact_address || '')} ${settings.contact_phone ? '— تلفن: ' + escAdmin(settings.contact_phone) : ''}</div></div>
    <div style="text-align:left"><div style="font-size:16px;font-weight:bold">فاکتور فروش</div>
    <div>شماره: <b>${escAdmin(o.order_number)}</b></div><div class="muted">${escAdmin(String(o.created_at || '').slice(0, 16))}</div></div>
  </div>
  <h2>مشتری و ارسال</h2>
  <div>نام: <b>${escAdmin(o.customer_name)}</b> — موبایل: <b>${escAdmin(o.customer_phone)}</b>${o.customer_email ? ' — ' + escAdmin(o.customer_email) : ''}</div>
  <div>آدرس: ${escAdmin(o.shipping_address)}${o.shipping_city ? ' — ' + escAdmin(o.shipping_city) : ''}${o.shipping_postal ? ' — کدپستی: ' + escAdmin(o.shipping_postal) : ''}</div>
  ${o.notes ? '<div class="muted">توضیح مشتری: ' + escAdmin(o.notes) + '</div>' : ''}
  <h2>اقلام سفارش</h2>
  <table><thead><tr><th>کالا</th><th>تعداد</th><th>کد</th><th>قیمت واحد</th><th>جمع</th></tr></thead><tbody>${rows}</tbody></table>
  <table class="totals" style="margin-top:-6px">
    <tr><td>جمع اقلام:</td><td>${formatPrice(o.subtotal)}</td></tr>
    ${Number(o.discount_amount) > 0 ? `<tr><td>تخفیف${o.discount_code ? ' (' + escAdmin(o.discount_code) + ')' : ''}:</td><td>${formatPrice(o.discount_amount)}</td></tr>` : ''}
    <tr><td>هزینه ارسال:</td><td>${formatPrice(o.shipping_cost)}</td></tr>
    ${Number(o.tax) > 0 ? `<tr><td>مالیات:</td><td>${formatPrice(o.tax)}</td></tr>` : ''}
    <tr style="font-size:15px"><td><b>مبلغ نهایی:</b></td><td>${formatPrice(o.total)} تومان</td></tr>
  </table>
  <div class="muted">روش پرداخت: ${escAdmin(({ card: 'کارت به کارت', gateway: 'درگاه پرداخت', cod: 'پرداخت در محل' })[o.payment_method] || o.payment_method)} — وضعیت: ${escAdmin(({ pending: 'پرداخت نشده', awaiting_review: 'در انتظار بررسی', paid: 'پرداخت شده', failed: 'ناموفق', refunded: 'بازگشت وجه' })[o.payment_status] || o.payment_status)}${o.tracking_code ? ' — کد رهگیری: ' + escAdmin(o.tracking_code) : ''}</div>
</div>`;
}

export function invoicePrintPage(idsCsv) {
    const ids = String(idsCsv || '').split(',').map(s => parseInt(s, 10)).filter(n => n > 0).slice(0, 200);
    if (!ids.length) return printShell('فاکتور', '<p>سفارشی انتخاب نشده است.</p>');
    const settings = getAllSettings();
    const parts = [];
    for (const id of ids) {
        const o = db.prepare(`SELECT * FROM orders WHERE id = ?`).get(id);
        if (!o) continue;
        const items = db.prepare(`SELECT * FROM order_items WHERE order_id = ?`).all(id);
        parts.push(orderRowForPrint(o, items, settings));
    }
    if (!parts.length) return printShell('فاکتور', '<p>سفارش یافت نشد.</p>');
    return printShell('فاکتور فروش', parts.join('\n'));
}

export function packingPrintPage(idsCsv) {
    const ids = String(idsCsv || '').split(',').map(s => parseInt(s, 10)).filter(n => n > 0).slice(0, 200);
    if (!ids.length) return printShell('بسته‌بندی', '<p>سفارشی انتخاب نشده است.</p>');
    const settings = getAllSettings();
    const parts = [];
    for (const id of ids) {
        const o = db.prepare(`SELECT * FROM orders WHERE id = ?`).get(id);
        if (!o) continue;
        const items = db.prepare(`SELECT * FROM order_items WHERE order_id = ?`).all(id);
        const lines = items.map(i => `<li>${escAdmin(i.product_name)} — تعداد: <b>${escAdmin(i.quantity)}</b>${i.product_sku ? ` — کد: ${escAdmin(i.product_sku)}` : ''}</li>`).join('');
        parts.push(`<div class="order-block box">
    <div style="display:flex;justify-content:space-between">
      <div><b style="font-size:15px">${escAdmin(o.order_number)}</b><div class="muted">${escAdmin(String(o.created_at || '').slice(0, 16))}</div></div>
      <div style="text-align:left"><div>${escAdmin(settings.site_name || '')}</div><div class="muted">لیست بسته‌بندی</div></div>
    </div>
    <div style="margin-top:6px">مشتری: <b>${escAdmin(o.customer_name)}</b> — موبایل: <b>${escAdmin(o.customer_phone)}</b></div>
    <div class="muted">آدرس: ${escAdmin(o.shipping_address)}${o.shipping_city ? ' — ' + escAdmin(o.shipping_city) : ''}</div>
    <ul style="margin:8px 0 4px">${lines}</ul>
    <div class="muted">اقلام بسته‌شده را تیک بزنید: ${items.map(i => '<span style="display:inline-block;border:1px solid #6b7280;width:14px;height:14px;margin:0 2px;vertical-align:middle"></span>').join(' ')}</div>
  </div>`);
    }
    if (!parts.length) return printShell('بسته‌بندی', '<p>سفارش یافت نشد.</p>');
    return printShell('لیست بسته‌بندی', parts.join('\n'));
}
