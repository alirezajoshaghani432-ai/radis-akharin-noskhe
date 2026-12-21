// =====================================================================
//  SMS Campaigns Admin Pages (2026-12-20) — پیامک گروهی و کمپین‌های پیامکی
//  ۴ صفحهٔ پیشخوان، هم‌سبک با تم فعلی رادیس (Tailwind + Vazirmatn + RTL):
//    1) adminSmsCampaignsPage      داشبورد کمپین‌ها + تنظیمات
//    2) adminSmsCampaignWizardPage ایجاد/ویرایش کمپین (مخاطبان، متن، زمان‌بندی، تأیید)
//    3) adminSmsCampaignReportPage گزارش کامل ارسال هر کمپین (به تفکیک شماره)
//    4) adminSmsContactsPage       دفترچهٔ مخاطبان (ورود/خروجی CSV، رضایت، لغو دریافت)
// =====================================================================
import { adminLayout } from './layout.js';

const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** بج وضعیت کمپین — رنگ ثابت مثل بج‌های سفارش‌ها. */
const STATUS_BADGE = {
    draft: '<span class="bg-slate-100 text-slate-600 text-xs px-2 py-1 rounded-full">پیش‌نویس</span>',
    scheduled: '<span class="bg-amber-100 text-amber-700 text-xs px-2 py-1 rounded-full">زمان‌بندی‌شده</span>',
    sending: '<span class="bg-blue-100 text-blue-700 text-xs px-2 py-1 rounded-full">در حال ارسال</span>',
    paused: '<span class="bg-orange-100 text-orange-700 text-xs px-2 py-1 rounded-full">متوقف شده</span>',
    completed: '<span class="bg-emerald-100 text-emerald-700 text-xs px-2 py-1 rounded-full">تکمیل‌شده</span>',
    cancelled: '<span class="bg-red-100 text-red-700 text-xs px-2 py-1 rounded-full">لغو شده</span>',
    failed: '<span class="bg-red-100 text-red-700 text-xs px-2 py-1 rounded-full">ناموفق</span>'
};

/** محاسبهٔ صفحهٔ پیامک در سمت کلاینت — همان منطق سرور (GSM7 / UCS-2). */
const CLIENT_SMS_CALC = `
function smsPartsClient(text) {
  var GSM7 = "@\\u00A3$\\u00A5\\u00E8\\u00E9\\u00F9\\u00EC\\u00F2\\u00C7\\n\\u00D8\\u00F8\\r\\u00C5\\u00E5\\u0394_\\u03A6\\u0393\\u039B\\u03A9\\u03A0\\u03A8\\u03A3\\u0398\\u039E\\u00C6\\u00E6\\u00DF\\u00C9 !\\"#\\u00A4%&'()*+,-./0123456789:;<=>?\\u00A1ABCDEFGHIJKLMNOPQRSTUVWXYZ\\u00C4\\u00D6\\u00D1\\u00DC\\u00A7\\u00BFabcdefghijklmnopqrstuvwxyz\\u00E4\\u00F6\\u00F1\\u00FC\\u00E0";
  var EXT = "^{}\\\\[~]|\\u20AC";
  var t = String(text || ''), len = 0, gsm = true;
  for (var i = 0; i < t.length; i++) {
    var ch = t.charAt(i);
    if (GSM7.indexOf(ch) >= 0) len += 1;
    else if (EXT.indexOf(ch) >= 0) len += 2;
    else { gsm = false; break; }
  }
  if (!gsm) len = t.length;
  var parts = gsm ? (len <= 160 ? 1 : Math.ceil(len / 153)) : (len <= 70 ? 1 : Math.ceil(len / 67));
  return { parts: t.length ? Math.max(1, parts) : 0, chars: len, gsm: gsm };
}
function faNum(n) { try { return Number(n || 0).toLocaleString('fa-IR'); } catch (e) { return String(n || 0); } }
`;

// =====================================================================
//  1) داشبورد کمپین‌ها
// =====================================================================
export function adminSmsCampaignsPage() {
    const content = `
    <div class="flex items-center justify-between flex-wrap gap-2 mb-4">
      <div>
        <h2 class="font-bold text-slate-800 text-lg"><i class="fas fa-bullhorn ml-1 text-indigo-600"></i>پیامک گروهی و کمپین‌های پیامکی</h2>
        <p class="text-xs text-slate-500 mt-1">ارسال واقعی از طریق پنل پیامکِ متصل — گزارش کامل هر کمپین، مخاطبان از دیتابیس واقعی مشتریان</p>
      </div>
      <a href="/admin/sms-campaigns/new" class="btn-indigo text-white px-5 py-2.5 rounded-lg text-sm inline-flex items-center gap-2"><i class="fas fa-plus"></i>کمپین جدید</a>
    </div>

    <div id="nc-summary" class="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
      <div class="bg-white rounded-xl shadow-sm p-4"><div class="text-xs text-slate-500">کمپین‌های فعال</div><div id="nc-active" class="text-2xl font-bold text-slate-800 mt-1">—</div></div>
      <div class="bg-white rounded-xl shadow-sm p-4"><div class="text-xs text-slate-500">مجموع ارسال موفق</div><div id="nc-sent" class="text-2xl font-bold text-emerald-600 mt-1">—</div></div>
      <div class="bg-white rounded-xl shadow-sm p-4"><div class="text-xs text-slate-500">ارسال ناموفق</div><div id="nc-failed" class="text-2xl font-bold text-red-600 mt-1">—</div></div>
      <div class="bg-white rounded-xl shadow-sm p-4"><div class="text-xs text-slate-500">پیامک مصرف‌شده</div><div id="nc-parts" class="text-2xl font-bold text-slate-800 mt-1">—</div></div>
      <div class="bg-white rounded-xl shadow-sm p-4"><div class="text-xs text-slate-500">هزینهٔ نهایی (ریال)</div><div id="nc-cost" class="text-2xl font-bold text-slate-800 mt-1">—</div></div>
      <div class="bg-white rounded-xl shadow-sm p-4"><div class="text-xs text-slate-500">اعتبار پنل پیامک</div><div id="nc-credit" class="text-2xl font-bold text-indigo-600 mt-1">—</div></div>
    </div>

    <div class="grid md:grid-cols-4 gap-3 mt-3">
      <div class="bg-white rounded-xl shadow-sm p-4"><div class="text-xs text-slate-500">کاربران دارای شمارهٔ موبایل</div><div id="nc-users" class="text-xl font-bold text-slate-800 mt-1">—</div></div>
      <div class="bg-white rounded-xl shadow-sm p-4"><div class="text-xs text-slate-500">دفترچه: مخاطب با رضایت تبلیغاتی</div><div id="nc-optin" class="text-xl font-bold text-emerald-600 mt-1">—</div></div>
      <div class="bg-white rounded-xl shadow-sm p-4"><div class="text-xs text-slate-500">لغو دریافت پیامک</div><div id="nc-optout" class="text-xl font-bold text-red-500 mt-1">—</div></div>
      <div class="bg-white rounded-xl shadow-sm p-4"><div class="text-xs text-slate-500">وضعیت اتصال پنل پیامک</div><div id="nc-ready" class="text-xl font-bold mt-1">—</div></div>
    </div>

    <div class="bg-white rounded-xl shadow-sm p-5 mt-5">
      <div class="flex items-center justify-between flex-wrap gap-2 mb-3">
        <h3 class="font-bold text-slate-800"><i class="fas fa-list ml-1 text-indigo-600"></i>کمپین‌ها</h3>
        <div class="flex items-center gap-2">
          <select id="nc-filter" class="border rounded-lg px-3 py-2 text-sm"><option value="">همهٔ وضعیت‌ها</option>
            <option value="draft">پیش‌نویس</option><option value="scheduled">زمان‌بندی‌شده</option><option value="sending">در حال ارسال</option>
            <option value="paused">متوقف شده</option><option value="completed">تکمیل‌شده</option><option value="cancelled">لغو شده</option></select>
          <button type="button" id="nc-refresh" class="border border-slate-200 px-4 py-2 rounded-lg text-sm hover:bg-slate-50"><i class="fas fa-rotate ml-1"></i>به‌روزرسانی</button>
        </div>
      </div>
      <div id="nc-list" class="overflow-x-auto text-sm"><div class="text-center py-10"><span class="spinner"></span></div></div>
      <div id="nc-pager" class="flex items-center justify-center gap-2 mt-4"></div>
    </div>

    <div class="bg-white rounded-xl shadow-sm p-5 mt-5">
      <h3 class="font-bold text-slate-800 mb-1"><i class="fas fa-sliders ml-1 text-indigo-600"></i>تنظیمات ارسال کمپین</h3>
      <p class="text-xs text-slate-500 mb-4">این تنظیمات فقط روی «کمپین‌های پیامک گروهی» اثر دارد و با تنظیمات اتصال پنل پیامک (صفحهٔ پنل پیامک) کاری ندارند. هزینهٔ هر پیامک «تخمینی» است — عدد واقعی را از پنل سرویس‌دهنده بگیرید.</p>
      <div class="grid md:grid-cols-3 gap-4">
        <label class="block"><span class="text-sm text-slate-600">هزینهٔ هر پیامک (ریال — برای محاسبهٔ تخمینی)</span>
          <input id="ncs-price" type="number" min="0" class="border rounded-lg px-3 py-2 text-sm w-full mt-1"></label>
        <label class="block"><span class="text-sm text-slate-600">فاصلهٔ بین ارسال‌ها (میلی‌ثانیه — محدودیت نرخ)</span>
          <input id="ncs-rate" type="number" min="20" max="60000" class="border rounded-lg px-3 py-2 text-sm w-full mt-1"></label>
        <label class="block"><span class="text-sm text-slate-600">اندازهٔ هر مرحلهٔ ارسال (تعداد در هر تیک)</span>
          <input id="ncs-batch" type="number" min="1" max="200" class="border rounded-lg px-3 py-2 text-sm w-full mt-1"></label>
        <label class="block"><span class="text-sm text-slate-600">پیش‌فرض رضایت پیامک تبلیغاتی (کاربرِ بدون رکورد دفترچه)</span>
          <select id="ncs-optin" class="border rounded-lg px-3 py-2 text-sm w-full mt-1"><option value="غیرفعال">بدون رضایت (امن — پیشنهاد می‌شود)</option><option value="فعال">دارای رضایت</option></select></label>
        <label class="block"><span class="text-sm text-slate-600">تعریف «مشتری جدید» (ثبت‌نام در N روز اخیر)</span>
          <input id="ncs-new" type="number" min="1" class="border rounded-lg px-3 py-2 text-sm w-full mt-1"></label>
        <label class="block"><span class="text-sm text-slate-600">تعریف «غیرفعال» (بدون خرید/ثبت‌نام در N روز اخیر)</span>
          <input id="ncs-inactive" type="number" min="1" class="border rounded-lg px-3 py-2 text-sm w-full mt-1"></label>
      </div>
      <button type="button" id="ncs-save" class="btn-indigo text-white px-5 py-2 rounded-lg text-sm mt-4"><i class="fas fa-save ml-1"></i>ذخیرهٔ تنظیمات</button>
    </div>

    <script>
    ${CLIENT_SMS_CALC}
    var SENDING = false, PAGE = 1;
    function esc(v) { return String(v == null ? '' : v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;'); }
    var BADGES = {
      draft: '<span class="bg-slate-100 text-slate-600 text-xs px-2 py-1 rounded-full">پیش‌نویس</span>',
      scheduled: '<span class="bg-amber-100 text-amber-700 text-xs px-2 py-1 rounded-full">زمان‌بندی‌شده</span>',
      sending: '<span class="bg-blue-100 text-blue-700 text-xs px-2 py-1 rounded-full">در حال ارسال</span>',
      paused: '<span class="bg-orange-100 text-orange-700 text-xs px-2 py-1 rounded-full">متوقف شده</span>',
      completed: '<span class="bg-emerald-100 text-emerald-700 text-xs px-2 py-1 rounded-full">تکمیل‌شده</span>',
      cancelled: '<span class="bg-red-100 text-red-700 text-xs px-2 py-1 rounded-full">لغو شده</span>',
      failed: '<span class="bg-red-100 text-red-700 text-xs px-2 py-1 rounded-full">ناموفق</span>'
    };

    async function loadSummary() {
      try {
        var r = await axios.get('/api/admin/sms-campaigns/summary');
        var d = r.data.data;
        var active = (d.campaigns.scheduled || 0) + (d.campaigns.sending || 0) + (d.campaigns.paused || 0);
        document.getElementById('nc-active').textContent = faNum(active);
        document.getElementById('nc-sent').textContent = faNum(d.totals.sent);
        document.getElementById('nc-failed').textContent = faNum(d.totals.failed);
        document.getElementById('nc-parts').textContent = faNum(d.totals.parts);
        document.getElementById('nc-cost').textContent = faNum(d.totals.cost);
        var creditEl = document.getElementById('nc-credit');
        if (d.credit !== null && d.credit !== undefined) creditEl.textContent = faNum(d.credit) + ' ریال';
        else { creditEl.textContent = '—'; creditEl.className = 'text-xl font-bold text-slate-400 mt-1'; creditEl.title = d.credit_message || 'اعتبار از سرویس‌دهنده دریافت نشد'; }
        document.getElementById('nc-users').textContent = faNum(d.users_with_phone);
        document.getElementById('nc-optin').textContent = faNum(d.contacts.optin);
        document.getElementById('nc-optout').textContent = faNum(d.contacts.optout);
        var ready = document.getElementById('nc-ready');
        if (d.sms_ready) { ready.innerHTML = '<span class="text-emerald-600"><i class="fas fa-circle-check ml-1"></i>متصل و فعال</span>'; }
        else { ready.innerHTML = '<span class="text-red-500"><i class="fas fa-circle-exclamation ml-1"></i>غیرفعال</span> <a href="/admin/sms" class="text-xs text-indigo-600 underline">تنظیم اتصال</a>'; }
        document.getElementById('ncs-price').value = d.settings.price_per_part;
        document.getElementById('ncs-rate').value = d.settings.rate_ms;
        document.getElementById('ncs-batch').value = d.settings.batch_size;
        document.getElementById('ncs-optin').value = d.settings.default_optin ? 'فعال' : 'غیرفعال';
        document.getElementById('ncs-new').value = d.settings.new_days;
        document.getElementById('ncs-inactive').value = d.settings.inactive_days;
      } catch (e) { toast('خلاصهٔ داشبورد بارگذاری نشد', 'error'); }
    }

    function rowActions(c) {
      var h = '<div class="flex items-center gap-1 flex-wrap">';
      h += ' <a href="/admin/sms-campaigns/' + c.id + '" class="text-indigo-600 hover:underline text-xs" title="گزارش"><i class="fas fa-chart-simple"></i> گزارش</a>';
      if (['draft','scheduled'].indexOf(c.status) >= 0) h += ' <a href="/admin/sms-campaigns/' + c.id + '/edit" class="text-slate-600 hover:underline text-xs"><i class="fas fa-pen"></i> ویرایش</a>';
      if (c.status === 'sending') h += ' <button onclick="doAction(' + c.id + ',\\'pause\\')" class="text-orange-600 hover:underline text-xs"><i class="fas fa-pause"></i> توقف</button>';
      if (c.status === 'paused') h += ' <button onclick="doAction(' + c.id + ',\\'resume\\')" class="text-emerald-600 hover:underline text-xs"><i class="fas fa-play"></i> ادامه</button>';
      if (['scheduled','sending','paused'].indexOf(c.status) >= 0) h += ' <button onclick="doAction(' + c.id + ',\\'cancel\\')" class="text-red-600 hover:underline text-xs"><i class="fas fa-ban"></i> لغو</button>';
      if (['draft','cancelled','completed'].indexOf(c.status) >= 0) h += ' <button onclick="delCampaign(' + c.id + ')" class="text-red-600 hover:underline text-xs"><i class="fas fa-trash"></i> حذف</button>';
      h += '</div>';
      return h;
    }

    async function loadList() {
      try {
        var st = document.getElementById('nc-filter').value;
        var r = await axios.get('/api/admin/sms-campaigns?page=' + PAGE + '&limit=15' + (st ? '&status=' + st : ''));
        var d = r.data.data, rows = d.rows || [];
        SENDING = rows.some(function (c) { return c.status === 'sending' || c.status === 'scheduled'; });
        var h = '<table class="w-full text-right"><thead><tr class="text-xs text-slate-400 border-b">';
        h += '<th class="py-2 px-2">کمپین</th><th>نوع</th><th>وضعیت</th><th>مخاطبان</th><th>موفق</th><th>ناموفق</th><th>هزینهٔ نهایی</th><th>گروه مخاطبان</th><th>زمان</th><th>عملیات</th></tr></thead><tbody>';
        if (!rows.length) h += '<tr><td colspan="10" class="text-center py-8 text-slate-400">کمپینی ثبت نشده است — با دکمهٔ «کمپین جدید» شروع کنید</td></tr>';
        rows.forEach(function (c) {
          var when = c.scheduled_at && c.status === 'scheduled' ? ('زمان‌بندی: ' + esc(c.scheduled_at)) : (c.finished_at ? 'پایان: ' + esc(c.finished_at) : (c.started_at ? 'شروع: ' + esc(c.started_at) : 'ساخته: ' + esc(c.created_at)));
          h += '<tr class="border-b border-slate-50 hover:bg-slate-50/60">';
          h += '<td class="py-2.5 px-2 font-bold text-slate-700">' + esc(c.name) + '</td>';
          h += '<td class="text-xs">' + (c.kind === 'service' ? '<span class="bg-cyan-100 text-cyan-700 px-2 py-1 rounded-full text-xs">خدماتی</span>' : '<span class="bg-indigo-100 text-indigo-700 px-2 py-1 rounded-full text-xs">تبلیغاتی</span>') + '</td>';
          h += '<td>' + (BADGES[c.status] || esc(c.status)) + '</td>';
          h += '<td class="font-bold">' + faNum(c.total_recipients) + '</td>';
          h += '<td class="text-emerald-600 font-bold">' + faNum(c.sent_count) + '</td>';
          h += '<td class="text-red-600 font-bold">' + faNum(c.failed_count) + '</td>';
          h += '<td>' + (c.final_cost ? faNum(c.final_cost) : (c.est_cost ? '<span class="text-slate-400 text-xs">~' + faNum(c.est_cost) + '</span>' : '—')) + '</td>';
          h += '<td class="text-xs text-slate-500 max-w-[220px] truncate" title="' + esc(c.groups_label) + '">' + esc(c.groups_label) + '</td>';
          h += '<td class="text-xs text-slate-500" dir="ltr">' + when + '</td>';
          h += '<td>' + rowActions(c) + '</td></tr>';
          if (c.last_error && ['sending','paused','failed'].indexOf(c.status) >= 0) {
            h += '<tr class="bg-orange-50/50"><td colspan="10" class="text-xs text-orange-700 px-2 py-1"><i class="fas fa-triangle-exclamation ml-1"></i>آخرین خطا: ' + esc(c.last_error) + '</td></tr>';
          }
        });
        h += '</tbody></table>';
        document.getElementById('nc-list').innerHTML = h;
        var pages = Math.max(1, Math.ceil(d.total / d.limit)), pg = '<div class="text-xs text-slate-400">مجموع: ' + faNum(d.total) + ' کمپین</div>';
        if (pages > 1) {
          for (var i = 1; i <= pages && i <= 20; i++) {
            pg += '<button onclick="goPage(' + i + ')" class="px-3 py-1 rounded ' + (i === d.page ? 'bg-indigo-600 text-white' : 'border') + ' text-xs">' + faNum(i) + '</button>';
          }
        }
        document.getElementById('nc-pager').innerHTML = pg;
      } catch (e) { document.getElementById('nc-list').innerHTML = '<div class="text-center py-8 text-red-500 text-sm">بارگذاری کمپین‌ها ناموفق بود</div>'; }
    }
    function goPage(p) { PAGE = p; loadList(); }

    async function doAction(id, act) {
      var labels = { pause: 'توقف ارسال', resume: 'ادامهٔ ارسال', cancel: 'لغو کمپین' };
      if (!confirm('«' + labels[act] + '» انجام شود؟')) return;
      try {
        var r = await axios.post('/api/admin/sms-campaigns/' + id + '/' + act);
        toast(r.data.message || 'انجام شد', 'success');
        loadList(); loadSummary();
      } catch (e) { toast((e.response && e.response.data && e.response.data.message) || 'عملیات ناموفق بود', 'error'); }
    }

    async function delCampaign(id) {
      if (!confirm('کمپین و گزارش آن برای همیشه حذف شود؟')) return;
      try { await axios.delete('/api/admin/sms-campaigns/' + id); toast('حذف شد', 'success'); loadList(); loadSummary(); }
      catch (e) { toast((e.response && e.response.data && e.response.data.message) || 'حذف ناموفق بود', 'error'); }
    }

    async function saveSettings() {
      try {
        await axios.put('/api/admin/sms-campaigns/settings', {
          price_per_part: document.getElementById('ncs-price').value,
          rate_ms: document.getElementById('ncs-rate').value,
          batch_size: document.getElementById('ncs-batch').value,
          default_optin: document.getElementById('ncs-optin').value,
          new_days: document.getElementById('ncs-new').value,
          inactive_days: document.getElementById('ncs-inactive').value
        });
        toast('تنظیمات ذخیره شد', 'success');
      } catch (e) { toast((e.response && e.response.data && e.response.data.message) || 'ذخیره ناموفق بود', 'error'); }
    }

    document.getElementById('nc-refresh').addEventListener('click', function () { PAGE = 1; loadList(); loadSummary(); });
    document.getElementById('nc-filter').addEventListener('change', function () { PAGE = 1; loadList(); });
    document.getElementById('ncs-save').addEventListener('click', saveSettings);
    loadSummary(); loadList();
    setInterval(function () { if (SENDING) { loadList(); loadSummary(); } }, 6000);
    </script>`;
    return adminLayout({ title: 'پیامک گروهی و کمپین‌ها', currentPath: '/admin/sms-campaigns' }, content);
}

// =====================================================================
//  2) ایجاد / ویرایش کمپین (ویزارد)
// =====================================================================
export function adminSmsCampaignWizardPage(id = null) {
    const content = `
    <div class="flex items-center justify-between flex-wrap gap-2 mb-4">
      <h2 class="font-bold text-slate-800 text-lg"><i class="fas fa-bullhorn ml-1 text-indigo-600"></i><span id="wz-title">کمپین جدید</span></h2>
      <a href="/admin/sms-campaigns" class="text-sm text-slate-500 hover:text-indigo-600"><i class="fas fa-arrow-right ml-1"></i>بازگشت به فهرست کمپین‌ها</a>
    </div>

    <div class="bg-white rounded-xl shadow-sm p-5">
      <h3 class="font-bold text-slate-800 mb-1"><i class="fas fa-circle-info ml-1 text-indigo-600"></i>۱. اطلاعات کمپین</h3>
      <div class="grid md:grid-cols-2 gap-4 mt-3">
        <label class="block"><span class="text-sm text-slate-600">نام کمپین (داخلی — مثلا «تخفیف نوروز ۱۴۰۵»)</span>
          <input id="wz-name" class="border rounded-lg px-3 py-2 text-sm w-full mt-1" placeholder="نام کمپین"></label>
        <label class="block"><span class="text-sm text-slate-600">نوع کمپین</span>
          <select id="wz-kind" class="border rounded-lg px-3 py-2 text-sm w-full mt-1">
            <option value="marketing">تبلیغاتی — فقط برای مشتریانِ دارای رضایت پیامک تبلیغاتی ارسال می‌شود</option>
            <option value="service">خدماتی / تراکنشی — اطلاع‌رسانی سفارش و وضعیت؛ مستقل از رضایت تبلیغاتی</option>
          </select></label>
      </div>
    </div>

    <div class="bg-white rounded-xl shadow-sm p-5 mt-4">
      <h3 class="font-bold text-slate-800 mb-1"><i class="fas fa-users ml-1 text-indigo-600"></i>۲. انتخاب مخاطبان</h3>
      <p class="text-xs text-slate-500 mb-3">حداقل یک گروه را انتخاب کنید (انتخاب چند گروه هم‌زمان مجاز است). مخاطبان از دیتابیس واقعی کاربران و سفارش‌ها حل می‌شوند.</p>
      <div id="wz-groups" class="grid md:grid-cols-3 gap-2"></div>
      <div class="mt-4">
        <div class="text-sm font-bold text-slate-600 mb-2">فیلتر پیشرفته (اختیاری — روی مجموع گروه‌ها اعمال می‌شود)</div>
        <div class="grid md:grid-cols-4 gap-3">
          <label class="block"><span class="text-xs text-slate-500">ثبت‌نام از تاریخ</span><input id="wz-reg-from" type="date" class="border rounded-lg px-2 py-2 text-sm w-full mt-1"></label>
          <label class="block"><span class="text-xs text-slate-500">ثبت‌نام تا تاریخ</span><input id="wz-reg-to" type="date" class="border rounded-lg px-2 py-2 text-sm w-full mt-1"></label>
          <label class="block"><span class="text-xs text-slate-500">آخرین خرید از</span><input id="wz-lp-from" type="date" class="border rounded-lg px-2 py-2 text-sm w-full mt-1"></label>
          <label class="block"><span class="text-xs text-slate-500">آخرین خرید تا</span><input id="wz-lp-to" type="date" class="border rounded-lg px-2 py-2 text-sm w-full mt-1"></label>
          <label class="block"><span class="text-xs text-slate-500">حداقل تعداد خرید</span><input id="wz-ord-min" type="number" min="0" class="border rounded-lg px-2 py-2 text-sm w-full mt-1"></label>
          <label class="block"><span class="text-xs text-slate-500">حداکثر تعداد خرید</span><input id="wz-ord-max" type="number" min="0" class="border rounded-lg px-2 py-2 text-sm w-full mt-1"></label>
          <label class="block"><span class="text-xs text-slate-500">حداقل مبلغ کل خرید (ریال)</span><input id="wz-spent-min" type="number" min="0" class="border rounded-lg px-2 py-2 text-sm w-full mt-1"></label>
          <label class="block"><span class="text-xs text-slate-500">حداکثر مبلغ کل خرید (ریال)</span><input id="wz-spent-max" type="number" min="0" class="border rounded-lg px-2 py-2 text-sm w-full mt-1"></label>
          <label class="block"><span class="text-xs text-slate-500">وضعیت سفارش (دارای سفارش با این وضعیت)</span>
            <select id="wz-ostatus" class="border rounded-lg px-2 py-2 text-sm w-full mt-1"><option value="">—</option>
              <option value="pending">در انتظار پرداخت</option><option value="confirmed">تایید شده</option>
              <option value="shipping">ارسال شده</option><option value="delivered">تکمیل شده</option><option value="cancelled">لغو شده</option></select></label>
          <label class="block"><span class="text-xs text-slate-500">شهر</span><input id="wz-city" class="border rounded-lg px-2 py-2 text-sm w-full mt-1"></label>
          <label class="block"><span class="text-xs text-slate-500">دستهٔ دفترچه (tag)</span><input id="wz-tag" class="border rounded-lg px-2 py-2 text-sm w-full mt-1"></label>
        </div>
      </div>
      <div class="mt-4">
        <label class="text-xs text-slate-500 block mb-1">مخاطبان منتخب دستی — شماره‌ها (هر خط یا با کاما؛ ترکیب با گروه‌ها مجاز است)</label>
        <textarea id="wz-manual" rows="3" dir="ltr" class="border rounded-lg px-3 py-2 text-sm w-full" placeholder="09123456789&#10;09121112233"></textarea>
      </div>
      <div class="flex flex-wrap items-center gap-2 mt-3">
        <button type="button" id="wz-save" class="bg-slate-700 hover:bg-slate-800 text-white px-5 py-2 rounded-lg text-sm"><i class="fas fa-save ml-1"></i>ذخیرهٔ پیش‌نویس و برآورد مخاطبان</button>
        <span id="wz-save-out" class="text-sm text-slate-500"></span>
      </div>
      <div id="wz-preview" class="hidden mt-4 border border-indigo-100 bg-indigo-50/40 rounded-lg p-4"></div>
    </div>

    <div class="bg-white rounded-xl shadow-sm p-5 mt-4">
      <h3 class="font-bold text-slate-800 mb-1"><i class="fas fa-pen-nib ml-1 text-indigo-600"></i>۳. نوشتن پیامک</h3>
      <div class="grid md:grid-cols-3 gap-4 mt-3">
        <label class="block"><span class="text-sm text-slate-600">قالب آماده</span>
          <select id="wz-template" class="border rounded-lg px-3 py-2 text-sm w-full mt-1"><option value="">— انتخاب قالب —</option></select></label>
        <label class="block"><span class="text-sm text-slate-600">محصول (برای متغیر {product_name} و {product_price})</span>
          <select id="wz-product" class="border rounded-lg px-3 py-2 text-sm w-full mt-1"><option value="">— انتخاب محصول —</option></select></label>
        <label class="block"><span class="text-sm text-slate-600">کد تخفیف (برای {discount_code} و {discount_percent})</span>
          <select id="wz-discount" class="border rounded-lg px-3 py-2 text-sm w-full mt-1"><option value="">— انتخاب کد تخفیف —</option></select></label>
      </div>
      <div class="mt-3">
        <div class="text-xs text-slate-500 mb-1">متغیرهای هوشمند — کلیک کنید تا به متن اضافه شود؛ هنگام ارسال برای هر مخاطب با اطلاعات واقعی خودش پر می‌شوند:</div>
        <div id="wz-vars" class="flex flex-wrap gap-2"></div>
      </div>
      <div class="mt-3">
        <textarea id="wz-body" rows="5" class="border rounded-lg px-3 py-2 text-sm w-full" placeholder="متن پیامک را بنویسید..."></textarea>
        <div class="flex flex-wrap gap-4 mt-2 text-xs">
          <span class="text-slate-500">کاراکتر: <b id="wz-chars" class="text-slate-700">۰</b></span>
          <span class="text-slate-500">صفحات پیامک: <b id="wz-parts" class="text-slate-700">۰</b></span>
          <span class="text-slate-500">کدگذاری: <b id="wz-enc" class="text-slate-700">—</b></span>
          <span class="text-slate-500">هزینهٔ تخمینی: <b id="wz-cost" class="text-indigo-700">—</b> <span class="text-slate-400">(بر اساس تعداد مخاطبانِ برآورد)</span></span>
        </div>
      </div>
      <div class="grid md:grid-cols-2 gap-4 mt-3">
        <div>
          <div class="text-xs text-slate-500 mb-1">پیش‌نمایش پیامک (با مقادیر نمونهٔ متغیرها)</div>
          <div id="wz-msg-preview" class="border rounded-lg p-3 bg-slate-50 text-sm whitespace-pre-wrap min-h-[80px] text-slate-700"></div>
        </div>
        <div>
          <div class="text-xs text-slate-500 mb-1">ارسال آزمایشی متن کمپین به یک شماره (قبل از ارسال گروهی)</div>
          <div class="flex gap-2">
            <input id="wz-test-phone" dir="ltr" placeholder="09123456789" class="border rounded-lg px-3 py-2 text-sm w-56">
            <button type="button" id="wz-test-btn" class="bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-lg text-sm"><i class="fas fa-paper-plane ml-1"></i>ارسال آزمایشی</button>
          </div>
          <span id="wz-test-out" class="text-xs text-slate-500 block mt-1"></span>
          <div class="mt-3 flex items-end gap-2">
            <label class="block flex-1"><span class="text-xs text-slate-500">ذخیرهٔ متن فعلی به‌عنوان قالب</span>
              <input id="wz-tpl-title" placeholder="عنوان قالب جدید" class="border rounded-lg px-3 py-2 text-sm w-full mt-1"></label>
            <button type="button" id="wz-tpl-save" class="border border-indigo-200 text-indigo-700 px-4 py-2 rounded-lg text-sm hover:bg-indigo-50"><i class="fas fa-bookmark ml-1"></i>ذخیرهٔ قالب</button>
          </div>
        </div>
      </div>
    </div>

    <div class="bg-white rounded-xl shadow-sm p-5 mt-4">
      <h3 class="font-bold text-slate-800 mb-1"><i class="fas fa-clock ml-1 text-indigo-600"></i>۴. زمان‌بندی ارسال</h3>
      <div class="flex flex-wrap gap-6 mt-3 text-sm">
        <label class="inline-flex items-center gap-2"><input type="radio" name="wz-mode" value="now" checked><span>ارسال فوری (بعد از تأیید)</span></label>
        <label class="inline-flex items-center gap-2"><input type="radio" name="wz-mode" value="scheduled"><span>زمان‌بندی‌شده</span></label>
        <input id="wz-sch" type="datetime-local" class="border rounded-lg px-3 py-2 text-sm hidden">
        <span class="text-xs text-slate-400 self-center">ساعت به‌وقت رایانهٔ شما — به‌طور خودکار به ساعت سرور تبدیل می‌شود</span>
      </div>
    </div>

    <div id="wz-confirm-card" class="bg-white rounded-xl shadow-sm p-5 mt-4 border-2 border-indigo-200">
      <h3 class="font-bold text-slate-800 mb-1"><i class="fas fa-check-double ml-1 text-indigo-600"></i>۵. بازبینی نهایی و تأیید ارسال</h3>
      <p class="text-xs text-slate-500 mb-3">ارسال بدون تأیید مدیر انجام نمی‌شود. عدد «تعداد مخاطبان» همان چیزی است که در مرحلهٔ برآورد دیده‌اید — اگر مخاطبان تغییر کنند، ارسال رد می‌شود و باید دوباره برآورد بگیرید.</p>
      <div id="wz-review" class="text-sm text-slate-500">ابتدا «ذخیرهٔ پیش‌نویس و برآورد مخاطبان» را بزنید.</div>
      <label class="flex items-center gap-2 text-sm mt-3 hidden" id="wz-confirm-wrap">
        <input type="checkbox" id="wz-confirm"> <span>تأیید می‌کنم: هزینهٔ تخمینی و تعداد مخاطبان را بررسی کرده‌ام و این کمپین باید ارسال شود.</span>
      </label>
      <div class="flex flex-wrap items-center gap-2 mt-4">
        <button type="button" id="wz-send" class="btn-indigo text-white px-6 py-2.5 rounded-lg text-sm disabled:opacity-40" disabled><i class="fas fa-paper-plane ml-1"></i>تأیید و ارسال کمپین</button>
        <span id="wz-send-out" class="text-sm"></span>
      </div>
    </div>

    <script>
    ${CLIENT_SMS_CALC}
    var CID = ${id ? Number(id) : 'null'};
    var PRICE = 0, EST_TOTAL = 0, EST_PARTS = 1;
    function esc(v) { return String(v == null ? '' : v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;'); }

    function payload() {
      return {
        name: document.getElementById('wz-name').value,
        kind: document.getElementById('wz-kind').value,
        body: document.getElementById('wz-body').value,
        product_id: document.getElementById('wz-product').value ? Number(document.getElementById('wz-product').value) : null,
        discount_code: document.getElementById('wz-discount').value || null,
        groups: Array.prototype.slice.call(document.querySelectorAll('.wz-group:checked')).map(function (el) { return el.value; }),
        filters: {
          reg_from: document.getElementById('wz-reg-from').value || null,
          reg_to: document.getElementById('wz-reg-to').value || null,
          last_purchase_from: document.getElementById('wz-lp-from').value || null,
          last_purchase_to: document.getElementById('wz-lp-to').value || null,
          orders_min: document.getElementById('wz-ord-min').value || null,
          orders_max: document.getElementById('wz-ord-max').value || null,
          spent_min: document.getElementById('wz-spent-min').value || null,
          spent_max: document.getElementById('wz-spent-max').value || null,
          order_status: document.getElementById('wz-ostatus').value || null,
          city: document.getElementById('wz-city').value || null,
          tag: document.getElementById('wz-tag').value || null
        },
        manual_phones: document.getElementById('wz-manual').value
      };
    }

    function updateCounter() {
      var text = document.getElementById('wz-body').value;
      var c = smsPartsClient(text);
      document.getElementById('wz-chars').textContent = faNum(c.chars);
      document.getElementById('wz-parts').textContent = faNum(c.parts);
      document.getElementById('wz-enc').textContent = c.gsm ? 'GSM7' : 'UCS-2 (فارسی)';
      var cost = c.parts * PRICE * EST_TOTAL;
      document.getElementById('wz-cost').textContent = EST_TOTAL ? (faNum(cost) + ' ریال') : '—';
      var vars = { customer_name: 'علی رضایی', discount_code: 'SPRING26', discount_percent: '20',
        product_name: 'روتر سیسکو CBS350', product_price: '۱۲٬۵۰۰٬۰۰۰ ریال',
        store_name: 'فروشگاه رادیس', order_number: 'NCP-123456789' };
      var prev = text.replace(/\\{(\\w+)\\}/g, function (m, k) { return vars[k] !== undefined ? vars[k] : ''; });
      document.getElementById('wz-msg-preview').textContent = prev || 'پیش‌نمایش متن پیامک اینجا نمایش داده می‌شود';
    }

    async function saveDraft() {
      var p = payload();
      if (!p.name || !p.body) { toast('نام کمپین و متن پیامک الزامی است', 'error'); return null; }
      try {
        if (CID) { await axios.put('/api/admin/sms-campaigns/' + CID, p); }
        else {
          var r = await axios.post('/api/admin/sms-campaigns', p);
          CID = r.data.data.id;
          history.replaceState(null, '', '/admin/sms-campaigns/' + CID + '/edit');
          document.getElementById('wz-title').textContent = 'ویرایش کمپین #' + CID;
        }
        document.getElementById('wz-save-out').textContent = 'پیش‌نویس ذخیره شد (#' + CID + ')';
        return CID;
      } catch (e) { toast((e.response && e.response.data && e.response.data.message) || 'ذخیره ناموفق بود', 'error'); return null; }
    }

    async function previewAudience() {
      var cid = await saveDraft();
      if (!cid) return;
      try {
        var r = await axios.post('/api/admin/sms-campaigns/' + cid + '/preview');
        var d = r.data.data;
        EST_TOTAL = d.total; EST_PARTS = d.parts_per_sms;
        var h = '<div class="grid md:grid-cols-5 gap-3 text-center">';
        h += '<div class="bg-white rounded-lg p-3 border"><div class="text-xs text-slate-500">مخاطبان نهایی</div><div class="text-2xl font-bold text-indigo-700">' + faNum(d.total) + '</div></div>';
        h += '<div class="bg-white rounded-lg p-3 border"><div class="text-xs text-slate-500">صفحات هر پیامک</div><div class="text-2xl font-bold">' + faNum(d.parts_per_sms) + '</div></div>';
        h += '<div class="bg-white rounded-lg p-3 border"><div class="text-xs text-slate-500">هزینهٔ تخمینی</div><div class="text-2xl font-bold">' + faNum(d.est_cost) + ' <span class="text-xs">ریال</span></div></div>';
        h += '<div class="bg-white rounded-lg p-3 border"><div class="text-xs text-slate-500">حذف‌شده: نامعتبر / تکراری</div><div class="text-lg font-bold text-slate-600">' + faNum(d.excluded.invalid) + ' / ' + faNum(d.excluded.duplicate) + '</div></div>';
        h += '<div class="bg-white rounded-lg p-3 border"><div class="text-xs text-slate-500">حذف‌شده: بدون رضایت تبلیغاتی</div><div class="text-lg font-bold text-orange-600">' + faNum(d.excluded.no_consent) + '</div></div>';
        h += '</div><div class="mt-3 text-xs text-slate-600 flex flex-wrap gap-x-4 gap-y-1">';
        var labels = {};
        try { var m = await axios.get('/api/admin/sms-campaigns/meta'); m.data.data.groups.forEach(function (g) { labels[g.key] = g.label; }); } catch (e) { }
        Object.keys(d.breakdown).forEach(function (k) { if (d.breakdown[k]) h += '<span><b>' + faNum(d.breakdown[k]) + '</b> ' + esc(labels[k] || k) + '</span>'; });
        h += '<span class="text-slate-400">قیمت هر پیامک: ' + faNum(d.price_per_part) + ' ریال (تخمینی)</span></div>';
        h += '<div class="mt-2 text-xs text-slate-500">نمونهٔ متن نهایی: <span class="whitespace-pre-wrap">' + esc(d.sample_text) + '</span></div>';
        document.getElementById('wz-preview').innerHTML = h;
        document.getElementById('wz-preview').classList.remove('hidden');
        document.getElementById('wz-review').innerHTML = 'مخاطبان نهایی: <b>' + faNum(d.total) + '</b> — صفحات هر پیامک: <b>' + faNum(d.parts_per_sms) + '</b> — هزینهٔ تخمینی کل: <b>' + faNum(d.est_cost) + '</b> ریال' + (d.excluded.no_consent ? ' — <span class="text-orange-600">' + faNum(d.excluded.no_consent) + ' مخاطب بدون رضایت تبلیغاتی حذف شدند</span>' : '');
        document.getElementById('wz-confirm-wrap').classList.remove('hidden');
        document.getElementById('wz-send').disabled = false;
        updateCounter();
        toast('برآورد انجام شد', 'success');
      } catch (e) { toast((e.response && e.response.data && e.response.data.message) || 'برآورد ناموفق بود', 'error'); }
    }

    async function confirmSend() {
      if (!document.getElementById('wz-confirm').checked) { toast('برای ارسال، تأیید مدیر الزامی است', 'error'); return; }
      var mode = document.querySelector('input[name=wz-mode]:checked').value;
      var body = { confirm_count: EST_TOTAL, mode: mode };
      if (mode === 'scheduled') {
        var v = document.getElementById('wz-sch').value;
        if (!v) { toast('تاریخ و ساعت ارسال را تعیین کنید', 'error'); return; }
        body.scheduled_at = new Date(v).toISOString();
      }
      try {
        var r = await axios.post('/api/admin/sms-campaigns/' + CID + '/confirm', body);
        toast(r.data.message, 'success');
        location.href = '/admin/sms-campaigns/' + CID;
      } catch (e) {
        var msg = (e.response && e.response.data && e.response.data.message) || 'ارسال ناموفق بود';
        toast(msg, 'error');
        document.getElementById('wz-send-out').innerHTML = '<span class="text-red-600 text-xs">' + esc(msg) + '</span>';
      }
    }

    async function sendTest() {
      if (!CID) { var ok = await saveDraft(); if (!ok) { toast('ابتدا کمپین را ذخیره کنید', 'error'); return; } }
      var phone = document.getElementById('wz-test-phone').value;
      try {
        var r = await axios.post('/api/admin/sms-campaigns/' + CID + '/send-test', { phone: phone });
        document.getElementById('wz-test-out').innerHTML = '<span class="text-emerald-600">' + esc(r.data.message) + ' — ' + faNum(r.data.data.parts) + ' صفحه</span>';
        toast('پیامک آزمایشی ارسال شد', 'success');
      } catch (e) {
        var msg = (e.response && e.response.data && e.response.data.message) || 'ارسال آزمایشی ناموفق بود';
        document.getElementById('wz-test-out').innerHTML = '<span class="text-red-600">' + esc(msg) + '</span>';
      }
    }

    async function saveTemplate() {
      var title = document.getElementById('wz-tpl-title').value;
      var body = document.getElementById('wz-body').value;
      if (!title || !body) { toast('عنوان قالب و متن پیامک الزامی است', 'error'); return; }
      try {
        await axios.post('/api/admin/sms-campaigns/templates', { title: title, body: body, kind: document.getElementById('wz-kind').value });
        toast('قالب ذخیره شد', 'success');
        loadTemplates();
      } catch (e) { toast((e.response && e.response.data && e.response.data.message) || 'ذخیرهٔ قالب ناموفق بود', 'error'); }
    }

    async function loadMeta() {
      try {
        var m = await axios.get('/api/admin/sms-campaigns/meta');
        var gh = '';
        m.data.data.groups.forEach(function (g) {
          gh += '<label class="flex items-start gap-2 border rounded-lg p-2.5 hover:bg-indigo-50/50 cursor-pointer"><input type="checkbox" class="wz-group mt-0.5" value="' + g.key + '"><span class="text-xs"><b>' + esc(g.label) + '</b></span><i class="fas ' + esc(g.icon) + ' text-indigo-400 mr-auto mt-0.5"></i></label>';
        });
        document.getElementById('wz-groups').innerHTML = gh;
        var vh = '';
        m.data.data.vars.forEach(function (v) {
          vh += '<button type="button" class="bg-indigo-50 text-indigo-700 border border-indigo-100 rounded-full px-3 py-1 text-xs hover:bg-indigo-100" data-var="{' + v.key + '}">' + esc(v.label) + ' <span dir="ltr" class="text-[10px] text-slate-400">{' + v.key + '}</span></button>';
        });
        document.getElementById('wz-vars').innerHTML = vh;
        document.querySelectorAll('[data-var]').forEach(function (b) {
          b.addEventListener('click', function () {
            var ta = document.getElementById('wz-body');
            var pos = ta.selectionStart || ta.value.length;
            ta.value = ta.value.slice(0, pos) + b.getAttribute('data-var') + ta.value.slice(pos);
            updateCounter();
          });
        });
      } catch (e) { toast('متادیتا بارگذاری نشد', 'error'); }
    }

    async function loadTemplates() {
      try {
        var r = await axios.get('/api/admin/sms-campaigns/templates');
        var h = '<option value="">— انتخاب قالب —</option>';
        r.data.data.forEach(function (t) {
          h += '<option value="' + t.id + '">' + esc(t.title) + (t.is_seed ? ' (پیش‌فرض)' : '') + (t.kind === 'service' ? ' [خدماتی]' : ' [تبلیغاتی]') + '</option>';
        });
        document.getElementById('wz-template').innerHTML = h;
      } catch (e) { }
    }

    async function loadPickers() {
      try {
        var pr = await axios.get('/api/products/admin/list');
        var ph = '<option value="">— انتخاب محصول —</option>';
        (pr.data.data.items || []).forEach(function (p) {
          ph += '<option value="' + p.id + '">' + esc(p.name) + '</option>';
        });
        document.getElementById('wz-product').innerHTML = ph;
      } catch (e) { }
      try {
        var dr = await axios.get('/api/admin/discounts');
        var dh = '<option value="">— انتخاب کد تخفیف —</option>';
        (dr.data.data.rows || dr.data.data || []).forEach(function (d) {
          if (!d.is_active) return;
          dh += '<option value="' + esc(d.code) + '">' + esc(d.code) + (d.type === 'percent' ? ' (' + faNum(d.value) + '٪)' : '') + '</option>';
        });
        document.getElementById('wz-discount').innerHTML = dh;
      } catch (e) { }
      try {
        var s = await axios.get('/api/admin/sms-campaigns/settings');
        PRICE = s.data.data.price_per_part;
      } catch (e) { }
    }

    async function loadCampaign() {
      if (!CID) return;
      try {
        var r = await axios.get('/api/admin/sms-campaigns/' + CID);
        var c = r.data.data;
        if (!['draft','scheduled'].includes(c.status)) {
          document.getElementById('wz-confirm-card').innerHTML = '<div class="text-sm text-orange-700"><i class="fas fa-triangle-exclamation ml-1"></i>این کمپین در وضعیت «' + esc(c.status_fa) + '» است و قابل ویرایش نیست. <a class="underline" href="/admin/sms-campaigns/' + CID + '">مشاهدهٔ گزارش</a></div>';
        }
        document.getElementById('wz-title').textContent = 'ویرایش کمپین #' + CID;
        document.getElementById('wz-name').value = c.name;
        document.getElementById('wz-kind').value = c.kind;
        document.getElementById('wz-body').value = c.body;
        document.getElementById('wz-manual').value = (c.audience && c.audience.manual_phones) || '';
        var spec = c.audience || {};
        (spec.groups || []).forEach(function (g) {
          var el = document.querySelector('.wz-group[value="' + g + '"]'); if (el) el.checked = true;
        });
        var f = spec.filters || {};
        var map = { 'wz-reg-from': f.reg_from, 'wz-reg-to': f.reg_to, 'wz-lp-from': f.last_purchase_from, 'wz-lp-to': f.last_purchase_to, 'wz-ord-min': f.orders_min, 'wz-ord-max': f.orders_max, 'wz-spent-min': f.spent_min, 'wz-spent-max': f.spent_max, 'wz-ostatus': f.order_status, 'wz-city': f.city, 'wz-tag': f.tag };
        Object.keys(map).forEach(function (idk) { if (map[idk]) document.getElementById(idk).value = map[idk]; });
        if (c.product_id) document.getElementById('wz-product').value = c.product_id;
        if (c.discount_code) document.getElementById('wz-discount').value = c.discount_code;
        updateCounter();
        previewAudience();
      } catch (e) { toast('کمپین بارگذاری نشد', 'error'); }
    }

    document.getElementById('wz-save').addEventListener('click', previewAudience);
    document.getElementById('wz-send').addEventListener('click', confirmSend);
    document.getElementById('wz-test-btn').addEventListener('click', sendTest);
    document.getElementById('wz-tpl-save').addEventListener('click', saveTemplate);
    document.getElementById('wz-body').addEventListener('input', updateCounter);
    document.querySelectorAll('input[name=wz-mode]').forEach(function (el) {
      el.addEventListener('change', function () {
        document.getElementById('wz-sch').classList.toggle('hidden', this.value !== 'scheduled');
      });
    });
    document.getElementById('wz-template').addEventListener('change', function () {
      if (!this.value) return;
      axios.get('/api/admin/sms-campaigns/templates').then(function (r) {
        var t = r.data.data.find(function (x) { return x.id == document.getElementById('wz-template').value; });
        if (t) { document.getElementById('wz-body').value = t.body; updateCounter(); }
      });
    });
    loadMeta(); loadTemplates(); loadPickers();
    setTimeout(loadCampaign, 400);
    </script>`;
    return adminLayout({ title: id ? 'ویرایش کمپین پیامکی' : 'کمپین پیامکی جدید', currentPath: '/admin/sms-campaigns' }, content);
}

// =====================================================================
//  3) گزارش کامل ارسال یک کمپین — به تفکیک شماره با علت خطا
// =====================================================================
export function adminSmsCampaignReportPage(id) {
    const content = `
    <div class="flex items-center justify-between flex-wrap gap-2 mb-4">
      <h2 class="font-bold text-slate-800 text-lg"><i class="fas fa-chart-simple ml-1 text-indigo-600"></i>گزارش کمپین #${Number(id) || ''}</h2>
      <a href="/admin/sms-campaigns" class="text-sm text-slate-500 hover:text-indigo-600"><i class="fas fa-arrow-right ml-1"></i>فهرست کمپین‌ها</a>
    </div>

    <div id="rp-head" class="bg-white rounded-xl shadow-sm p-5"></div>

    <div id="rp-cards" class="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-3 mt-4"></div>

    <div class="bg-white rounded-xl shadow-sm p-5 mt-4">
      <div class="flex items-center justify-between flex-wrap gap-2 mb-3">
        <h3 class="font-bold text-slate-800"><i class="fas fa-mobile-screen ml-1 text-indigo-600"></i>جزئیات ارسال به تفکیک شماره</h3>
        <div class="flex items-center gap-2 flex-wrap">
          <a id="rp-export" href="#" class="border border-slate-200 px-4 py-2 rounded-lg text-sm hover:bg-slate-50"><i class="fas fa-file-csv ml-1"></i>خروجی CSV</a>
          <input id="rp-q" placeholder="جستجوی شماره/نام..." class="border rounded-lg px-3 py-2 text-sm w-52">
          <button type="button" id="rp-refresh" class="border border-slate-200 px-4 py-2 rounded-lg text-sm hover:bg-slate-50"><i class="fas fa-rotate ml-1"></i>به‌روزرسانی</button>
        </div>
      </div>
      <div class="flex flex-wrap gap-2 mb-3" id="rp-tabs"></div>
      <div id="rp-table" class="overflow-x-auto text-sm"><div class="text-center py-10"><span class="spinner"></span></div></div>
      <div id="rp-pager" class="flex items-center justify-center gap-2 mt-4"></div>
    </div>

    <script>
    ${CLIENT_SMS_CALC}
    var CID = ${Number(id) || 'null'};
    var PAGE = 1, TAB = '', POLLING = false;
    var RCOUNTS = {};
    function esc(v) { return String(v == null ? '' : v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;'); }
    var BADGES = {
      draft: '<span class="bg-slate-100 text-slate-600 text-xs px-2 py-1 rounded-full">پیش‌نویس</span>',
      scheduled: '<span class="bg-amber-100 text-amber-700 text-xs px-2 py-1 rounded-full">زمان‌بندی‌شده</span>',
      sending: '<span class="bg-blue-100 text-blue-700 text-xs px-2 py-1 rounded-full">در حال ارسال</span>',
      paused: '<span class="bg-orange-100 text-orange-700 text-xs px-2 py-1 rounded-full">متوقف شده</span>',
      completed: '<span class="bg-emerald-100 text-emerald-700 text-xs px-2 py-1 rounded-full">تکمیل‌شده</span>',
      cancelled: '<span class="bg-red-100 text-red-700 text-xs px-2 py-1 rounded-full">لغو شده</span>',
      failed: '<span class="bg-red-100 text-red-700 text-xs px-2 py-1 rounded-full">ناموفق</span>'
    };
    var RSTATUS_FA = { pending: 'در انتظار', sent: 'موفق', failed: 'ناموفق', skipped: 'رد شده', invalid: 'نامعتبر', opted_out: 'بدون رضایت' };
    var RSTATUS_BADGE = {
      pending: '<span class="bg-slate-100 text-slate-600 text-xs px-2 py-0.5 rounded-full">در انتظار</span>',
      sent: '<span class="bg-emerald-100 text-emerald-700 text-xs px-2 py-0.5 rounded-full">موفق</span>',
      failed: '<span class="bg-red-100 text-red-700 text-xs px-2 py-0.5 rounded-full">ناموفق</span>',
      skipped: '<span class="bg-orange-100 text-orange-700 text-xs px-2 py-0.5 rounded-full">رد شده</span>'
    };

    async function loadHead() {
      try {
        var r = await axios.get('/api/admin/sms-campaigns/' + CID);
        var c = r.data.data;
        POLLING = (c.status === 'sending' || c.status === 'scheduled');
        var h = '<div class="flex items-center justify-between flex-wrap gap-2">';
        h += '<div><div class="text-xs text-slate-400">نام کمپین</div><div class="font-bold text-lg text-slate-800">' + esc(c.name) + ' ' + (BADGES[c.status] || '') + '</div>';
        h += '<div class="text-xs text-slate-500 mt-1">نوع: ' + esc(c.kind_fa) + ' • گروه مخاطبان: ' + esc(c.groups_label) + (c.sender ? ' • خط ارسال: ' + esc(c.sender) : '') + '</div>';
        h += '<div class="text-xs text-slate-500">متن پیامک: <span class="whitespace-pre-wrap">' + esc(c.body) + '</span></div>';
        if (c.scheduled_at && c.status === 'scheduled') h += '<div class="text-xs text-amber-700 mt-1"><i class="fas fa-clock ml-1"></i>ارسال زمان‌بندی‌شده: ' + esc(c.scheduled_at) + '</div>';
        if (c.last_error) h += '<div class="text-xs text-orange-700 mt-1"><i class="fas fa-triangle-exclamation ml-1"></i>' + esc(c.last_error) + ' (تلاش مجدد: ' + faNum(c.retries) + ')</div>';
        h += '</div>';
        h += '<div class="flex items-center gap-2 flex-wrap">';
        if (c.status === 'sending') h += '<button onclick="rpAction(\\'pause\\')" class="bg-orange-600 text-white px-4 py-2 rounded-lg text-sm"><i class="fas fa-pause ml-1"></i>توقف</button>';
        if (c.status === 'paused') h += '<button onclick="rpAction(\\'resume\\')" class="bg-emerald-600 text-white px-4 py-2 rounded-lg text-sm"><i class="fas fa-play ml-1"></i>ادامه</button>';
        if (['scheduled','sending','paused'].indexOf(c.status) >= 0) h += '<button onclick="rpAction(\\'cancel\\')" class="bg-red-600 text-white px-4 py-2 rounded-lg text-sm"><i class="fas fa-ban ml-1"></i>لغو کمپین</button>';
        h += '</div></div>';
        document.getElementById('rp-head').innerHTML = h;
        var agg = c.agg, ex = c.excluded || {};
        var pct = agg.total ? Math.round(((agg.sent + agg.failed + agg.skipped) / agg.total) * 100) : 0;
        var cards = [
          ['مخاطبان کل', agg.total, 'text-slate-800'], ['ارسال موفق', agg.sent, 'text-emerald-600'],
          ['ارسال ناموفق', agg.failed, 'text-red-600'], ['رد شده', agg.skipped, 'text-orange-500'],
          ['پیامک مصرف‌شده', agg.parts, 'text-slate-800'], ['هزینهٔ نهایی (ریال)', c.final_cost, 'text-slate-800'],
          ['حذف‌شده (بدون رضایت)', ex.no_consent || 0, 'text-orange-600']
        ];
        var ch = '';
        cards.forEach(function (cd) {
          ch += '<div class="bg-white rounded-xl shadow-sm p-4"><div class="text-xs text-slate-500">' + cd[0] + '</div><div class="text-2xl font-bold ' + cd[2] + ' mt-1">' + faNum(cd[1]) + '</div></div>';
        });
        document.getElementById('rp-cards').innerHTML = ch;
        document.getElementById('rp-export').href = '/api/admin/sms-campaigns/' + CID + '/recipients/export';
      } catch (e) { document.getElementById('rp-head').innerHTML = '<div class="text-red-500 text-sm">کمپین پیدا نشد</div>'; }
    }

    function tabsHtml() {
      var defs = [['', 'همه'], ['pending', 'در انتظار'], ['sent', 'موفق'], ['failed', 'ناموفق'], ['skipped', 'رد شده']];
      var h = '';
      defs.forEach(function (d) {
        var n = d[0] ? (RCOUNTS[d[0]] || 0) : Object.values(RCOUNTS).reduce(function (a, b) { return a + b; }, 0);
        h += '<button onclick="setTab(\\'' + d[0] + '\\')" class="px-4 py-1.5 rounded-full text-xs border ' + (TAB === d[0] ? 'bg-indigo-600 text-white border-indigo-600' : 'border-slate-200 text-slate-600 hover:bg-slate-50') + '">' + d[1] + ' (' + faNum(n) + ')</button>';
      });
      return h;
    }
    function setTab(t) { TAB = t; PAGE = 1; loadTable(); }

    async function loadTable() {
      try {
        var q = document.getElementById('rp-q').value || '';
        var r = await axios.get('/api/admin/sms-campaigns/' + CID + '/recipients?page=' + PAGE + '&limit=50&status=' + TAB + '&q=' + encodeURIComponent(q));
        var d = r.data.data;
        d.counts.forEach(function (x) { RCOUNTS[x.status] = x.n; });
        document.getElementById('rp-tabs').innerHTML = tabsHtml();
        var h = '<table class="w-full text-right"><thead><tr class="text-xs text-slate-400 border-b">';
        h += '<th class="py-2 px-2">#</th><th>شماره موبایل</th><th>نام</th><th>شهر</th><th>وضعیت</th><th>صفحات</th><th>هزینه</th><th>زمان ارسال</th><th>جزئیات / علت خطا</th></tr></thead><tbody>';
        if (!d.rows.length) h += '<tr><td colspan="9" class="text-center py-8 text-slate-400">مخاطبی در این دسته نیست</td></tr>';
        d.rows.forEach(function (r2, i) {
          h += '<tr class="border-b border-slate-50 hover:bg-slate-50/60">';
          h += '<td class="py-2 px-2 text-slate-400 text-xs">' + faNum((PAGE - 1) * 50 + i + 1) + '</td>';
          h += '<td dir="ltr" class="font-bold text-slate-700">' + esc(r2.phone) + '</td>';
          h += '<td class="text-xs">' + esc(r2.name || '—') + '</td>';
          h += '<td class="text-xs text-slate-500">' + esc(r2.city || '—') + '</td>';
          h += '<td>' + (RSTATUS_BADGE[r2.status] || esc(RSTATUS_FA[r2.status] || r2.status)) + '</td>';
          h += '<td class="text-xs">' + faNum(r2.sms_parts) + '</td>';
          h += '<td class="text-xs">' + (r2.status === 'sent' ? faNum(r2.est_cost) : '—') + '</td>';
          h += '<td class="text-xs text-slate-500" dir="ltr">' + esc(r2.sent_at || '—') + '</td>';
          h += '<td class="text-xs max-w-[280px]" title="' + esc(r2.detail || '') + '">' + esc((r2.detail || '—').slice(0, 90)) + '</td></tr>';
        });
        h += '</tbody></table>';
        document.getElementById('rp-table').innerHTML = h;
        var pages = Math.max(1, Math.ceil(d.total / 50)), pg = '<div class="text-xs text-slate-400">مجموع: ' + faNum(d.total) + ' شماره</div>';
        if (pages > 1) for (var i = 1; i <= pages && i <= 30; i++) pg += '<button onclick="rpPage(' + i + ')" class="px-3 py-1 rounded ' + (i === d.page ? 'bg-indigo-600 text-white' : 'border') + ' text-xs">' + faNum(i) + '</button>';
        document.getElementById('rp-pager').innerHTML = pg;
      } catch (e) { document.getElementById('rp-table').innerHTML = '<div class="text-center py-8 text-red-500">بارگذاری ناموفق بود</div>'; }
    }
    function rpPage(p) { PAGE = p; loadTable(); }

    async function rpAction(act) {
      if (!confirm('«' + act + '» انجام شود؟')) return;
      try {
        var r = await axios.post('/api/admin/sms-campaigns/' + CID + '/' + act);
        toast(r.data.message || 'انجام شد', 'success');
        loadHead(); loadTable();
      } catch (e) { toast((e.response && e.response.data && e.response.data.message) || 'عملیات ناموفق بود', 'error'); }
    }

    document.getElementById('rp-refresh').addEventListener('click', function () { PAGE = 1; loadHead(); loadTable(); });
    document.getElementById('rp-q').addEventListener('keydown', function (e) { if (e.key === 'Enter') { PAGE = 1; loadTable(); } });
    loadHead(); loadTable();
    setInterval(function () { if (POLLING) { loadHead(); loadTable(); } }, 5000);
    </script>`;
    return adminLayout({ title: 'گزارش کمپین پیامکی', currentPath: '/admin/sms-campaigns' }, content);
}

// =====================================================================
//  4) دفترچهٔ مخاطبان پیامک
// =====================================================================
export function adminSmsContactsPage() {
    const content = `
    <div class="flex items-center justify-between flex-wrap gap-2 mb-4">
      <div>
        <h2 class="font-bold text-slate-800 text-lg"><i class="fas fa-address-card ml-1 text-indigo-600"></i>دفترچهٔ مخاطبان پیامک</h2>
        <p class="text-xs text-slate-500 mt-1">مخاطبان دستی و واردشده از فایل — رضایت دریافت پیامک تبلیغاتی و فهرست «عدم دریافت» اینجا مدیریت می‌شود. کمپین‌های تبلیغاتی فقط به رکوردهای دارای رضایت ارسال می‌کنند.</p>
      </div>
      <div class="flex items-center gap-2 flex-wrap">
        <button type="button" id="ct-add" class="btn-indigo text-white px-5 py-2 rounded-lg text-sm"><i class="fas fa-plus ml-1"></i>افزودن مخاطب</button>
        <button type="button" id="ct-import" class="bg-slate-700 hover:bg-slate-800 text-white px-4 py-2 rounded-lg text-sm"><i class="fas fa-file-import ml-1"></i>ورود از CSV</button>
        <a href="/api/admin/sms-campaigns/contacts/export" class="border border-slate-200 px-4 py-2 rounded-lg text-sm hover:bg-slate-50"><i class="fas fa-file-export ml-1"></i>خروجی CSV</a>
        <button type="button" id="ct-optout" class="border border-red-200 text-red-600 px-4 py-2 rounded-lg text-sm hover:bg-red-50"><i class="fas fa-ban ml-1"></i>ثبت لغو دریافت</button>
      </div>
    </div>

    <div class="grid grid-cols-3 gap-3">
      <div class="bg-white rounded-xl shadow-sm p-4"><div class="text-xs text-slate-500">کل مخاطبان دفترچه</div><div id="ct-total" class="text-2xl font-bold text-slate-800 mt-1">—</div></div>
      <div class="bg-white rounded-xl shadow-sm p-4"><div class="text-xs text-slate-500">دارای رضایت تبلیغاتی</div><div id="ct-optin" class="text-2xl font-bold text-emerald-600 mt-1">—</div></div>
      <div class="bg-white rounded-xl shadow-sm p-4"><div class="text-xs text-slate-500">لغو دریافت (بدون رضایت)</div><div id="ct-optout" class="text-2xl font-bold text-red-500 mt-1">—</div></div>
    </div>

    <div class="bg-white rounded-xl shadow-sm p-5 mt-4">
      <div class="flex items-center gap-2 flex-wrap mb-3">
        <input id="ct-q" placeholder="جستجوی شماره یا نام..." class="border rounded-lg px-3 py-2 text-sm w-64">
        <select id="ct-tag" class="border rounded-lg px-3 py-2 text-sm"><option value="">همهٔ دسته‌ها</option></select>
        <button type="button" id="ct-refresh" class="border border-slate-200 px-4 py-2 rounded-lg text-sm hover:bg-slate-50"><i class="fas fa-rotate ml-1"></i>به‌روزرسانی</button>
      </div>
      <div id="ct-table" class="overflow-x-auto text-sm"><div class="text-center py-10"><span class="spinner"></span></div></div>
      <div id="ct-pager" class="flex items-center justify-center gap-2 mt-4"></div>
    </div>

    <script>
    var PAGE = 1;
    function esc(v) { return String(v == null ? '' : v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;'); }
    function faNum(n) { try { return Number(n || 0).toLocaleString('fa-IR'); } catch (e) { return String(n || 0); } }

    async function loadStats() {
      try {
        var r = await axios.get('/api/admin/sms-campaigns/contacts?page=1&limit=1');
        var s = r.data.data.stats;
        document.getElementById('ct-total').textContent = faNum(s.total);
        document.getElementById('ct-optin').textContent = faNum(s.optin);
        document.getElementById('ct-optout').textContent = faNum(s.optout);
        var th = '<option value="">همهٔ دسته‌ها</option>';
        (r.data.data.tags || []).forEach(function (t) { th += '<option value="' + esc(t.tag) + '">' + esc(t.tag) + ' (' + faNum(t.n) + ')</option>'; });
        document.getElementById('ct-tag').innerHTML = th;
      } catch (e) { }
    }

    async function loadTable() {
      try {
        var q = document.getElementById('ct-q').value || '';
        var tag = document.getElementById('ct-tag').value || '';
        var r = await axios.get('/api/admin/sms-campaigns/contacts?page=' + PAGE + '&limit=25&q=' + encodeURIComponent(q) + '&tag=' + encodeURIComponent(tag));
        var d = r.data.data, rows = d.rows || [];
        window.__ctRow = {};
        rows.forEach(function (c) { window.__ctRow[c.id] = c; });
        var h = '<table class="w-full text-right"><thead><tr class="text-xs text-slate-400 border-b">';
        h += '<th class="py-2 px-2">شماره</th><th>نام</th><th>دسته</th><th>رضایت تبلیغاتی</th><th>منبع</th><th>یادداشت</th><th>تاریخ</th><th>عملیات</th></tr></thead><tbody>';
        if (!rows.length) h += '<tr><td colspan="8" class="text-center py-8 text-slate-400">مخاطبی یافت نشد — با «افزودن مخاطب» یا «ورود از CSV» دفترچه را بسازید</td></tr>';
        rows.forEach(function (c) {
          var consent = c.optout_at
            ? '<span class="bg-red-100 text-red-700 text-xs px-2 py-0.5 rounded-full">لغو دریافت</span>'
            : (c.marketing_optin ? '<span class="bg-emerald-100 text-emerald-700 text-xs px-2 py-0.5 rounded-full">دارای رضایت</span>' : '<span class="bg-slate-100 text-slate-600 text-xs px-2 py-0.5 rounded-full">بدون رضایت</span>');
          h += '<tr class="border-b border-slate-50 hover:bg-slate-50/60">';
          h += '<td class="py-2.5 px-2 font-bold" dir="ltr">' + esc(c.phone) + '</td>';
          h += '<td class="text-xs">' + esc(c.name || '—') + '</td>';
          h += '<td class="text-xs">' + esc(c.tag || '—') + '</td>';
          h += '<td>' + consent + '</td>';
          h += '<td class="text-xs text-slate-500">' + esc(c.source || '') + '</td>';
          h += '<td class="text-xs text-slate-500 max-w-[200px] truncate" title="' + esc(c.note || '') + '">' + esc(c.note || '—') + '</td>';
          h += '<td class="text-xs text-slate-400" dir="ltr">' + esc(c.created_at || '') + '</td>';
          h += '<td class="text-xs"><div class="flex items-center gap-2">';
          h += '<button onclick="ctEdit(' + c.id + ',' + (c.marketing_optin ? 1 : 0) + ')" class="text-indigo-600 hover:underline"><i class="fas fa-pen"></i> ویرایش</button>';
          h += '<button onclick="ctDel(' + c.id + ')" class="text-red-600 hover:underline"><i class="fas fa-trash"></i> حذف</button></div></td></tr>';
        });
        h += '</tbody></table>';
        document.getElementById('ct-table').innerHTML = h;
        var pages = Math.max(1, Math.ceil(d.total / 25)), pg = '<div class="text-xs text-slate-400">مجموع: ' + faNum(d.total) + ' مخاطب</div>';
        if (pages > 1) for (var i = 1; i <= pages && i <= 30; i++) pg += '<button onclick="ctPage(' + i + ')" class="px-3 py-1 rounded ' + (i === d.page ? 'bg-indigo-600 text-white' : 'border') + ' text-xs">' + faNum(i) + '</button>';
        document.getElementById('ct-pager').innerHTML = pg;
      } catch (e) { document.getElementById('ct-table').innerHTML = '<div class="text-center py-8 text-red-500">بارگذاری ناموفق بود</div>'; }
    }
    function ctPage(p) { PAGE = p; loadTable(); }

    function contactFormHtml(c) {
      c = c || {};
      return '<div class="space-y-3 text-sm">'
        + '<label class="block"><span class="text-xs text-slate-500">شماره موبایل (09xxxxxxxxx)</span><input id="mf-phone" dir="ltr" value="' + esc(c.phone || '') + '" class="border rounded-lg px-3 py-2 w-full mt-1"></label>'
        + '<label class="block"><span class="text-xs text-slate-500">نام</span><input id="mf-name" value="' + esc(c.name || '') + '" class="border rounded-lg px-3 py-2 w-full mt-1"></label>'
        + '<label class="block"><span class="text-xs text-slate-500">دسته (tag)</span><input id="mf-tag" value="' + esc(c.tag || '') + '" placeholder="مثلا VIP یا مشتریان تهران" class="border rounded-lg px-3 py-2 w-full mt-1"></label>'
        + '<label class="block"><span class="text-xs text-slate-500">رضایت دریافت پیامک تبلیغاتی</span><select id="mf-optin" class="border rounded-lg px-3 py-2 w-full mt-1"><option value="1"' + (c.marketing_optin ? ' selected' : '') + '>دارای رضایت</option><option value="0"' + (c.marketing_optin ? '' : ' selected') + '>بدون رضایت</option></select></label>'
        + '<label class="block"><span class="text-xs text-slate-500">یادداشت</span><input id="mf-note" value="' + esc(c.note || '') + '" class="border rounded-lg px-3 py-2 w-full mt-1"></label>'
        + '</div>';
    }

    function openAdd() {
      showModal('افزودن مخاطب', contactFormHtml(null) +
        '<div class="flex justify-end gap-2 mt-4"><button onclick="closeModal()" class="border px-4 py-2 rounded-lg text-sm">انصراف</button>' +
        '<button onclick="saveContact(null)" class="btn-indigo text-white px-5 py-2 rounded-lg text-sm">ذخیره</button></div>');
    }

    function ctEdit(id, optin) {
      var row = window.__ctRow && window.__ctRow[id] ? window.__ctRow[id] : { marketing_optin: optin };
      showModal('ویرایش مخاطب', contactFormHtml(row) +
        '<div class="flex justify-end gap-2 mt-4"><button onclick="closeModal()" class="border px-4 py-2 rounded-lg text-sm">انصراف</button>' +
        '<button onclick="saveContact(' + id + ')" class="btn-indigo text-white px-5 py-2 rounded-lg text-sm">ذخیره</button></div>');
    }

    async function saveContact(id) {
      var body = {
        phone: document.getElementById('mf-phone').value,
        name: document.getElementById('mf-name').value,
        tag: document.getElementById('mf-tag').value,
        marketing_optin: Number(document.getElementById('mf-optin').value),
        note: document.getElementById('mf-note').value
      };
      try {
        if (id) await axios.put('/api/admin/sms-campaigns/contacts/' + id, body);
        else await axios.post('/api/admin/sms-campaigns/contacts', body);
        closeModal(); toast('ذخیره شد', 'success'); loadTable(); loadStats();
      } catch (e) { toast((e.response && e.response.data && e.response.data.message) || 'ذخیره ناموفق بود', 'error'); }
    }

    async function ctDel(id) {
      if (!confirm('این مخاطب حذف شود؟')) return;
      try { await axios.delete('/api/admin/sms-campaigns/contacts/' + id); toast('حذف شد', 'success'); loadTable(); loadStats(); }
      catch (e) { toast('حذف ناموفق بود', 'error'); }
    }

    function openImport() {
      showModal('ورود مخاطبان از CSV',
        '<p class="text-xs text-slate-500 mb-2">هر سطر یک مخاطب؛ ستون‌ها: شماره, نام, دسته, رضایت(1/0). جداکنندهٔ کاما، سمی‌کالن یا tab. سطر عنوان اختیاری است. مخاطبِ موجود بر اساس شماره به‌روزرسانی می‌شود.</p>' +
        '<textarea id="ct-csv" rows="8" dir="ltr" class="border rounded-lg px-3 py-2 text-sm w-full" placeholder="09123456789, علی رضایی, VIP, 1&#10;09121112233, مریم کریمی, مشتریان تهران, 0"></textarea>' +
        '<div class="flex justify-end gap-2 mt-4"><button onclick="closeModal()" class="border px-4 py-2 rounded-lg text-sm">انصراف</button>' +
        '<button onclick="doImport()" class="btn-indigo text-white px-5 py-2 rounded-lg text-sm">ورود مخاطبان</button></div>');
    }

    async function doImport() {
      var csv = document.getElementById('ct-csv').value;
      try {
        var r = await axios.post('/api/admin/sms-campaigns/contacts/import', { csv: csv });
        toast(r.data.message, 'success'); closeModal(); loadTable(); loadStats();
      } catch (e) { toast((e.response && e.response.data && e.response.data.message) || 'ورود ناموفق بود', 'error'); }
    }

    function openOptout() {
      showModal('ثبت درخواست لغو دریافت پیامک تبلیغاتی',
        '<p class="text-xs text-slate-500 mb-2">این شماره از همهٔ کمپین‌های تبلیغاتی آینده حذف می‌شود (در جدول «عدم دریافت» ثبت می‌شود).</p>' +
        '<input id="ct-optout-phone" dir="ltr" placeholder="09xxxxxxxxx" class="border rounded-lg px-3 py-2 text-sm w-full">' +
        '<div class="flex justify-end gap-2 mt-4"><button onclick="closeModal()" class="border px-4 py-2 rounded-lg text-sm">انصراف</button>' +
        '<button onclick="doOptout()" class="bg-red-600 text-white px-5 py-2 rounded-lg text-sm">ثبت لغو دریافت</button></div>');
    }

    async function doOptout() {
      var phone = document.getElementById('ct-optout-phone').value;
      try {
        var r = await axios.post('/api/admin/sms-campaigns/contacts/optout', { phone: phone });
        toast(r.data.message, 'success'); closeModal(); loadTable(); loadStats();
      } catch (e) { toast((e.response && e.response.data && e.response.data.message) || 'ثبت ناموفق بود', 'error'); }
    }

    document.getElementById('ct-add').addEventListener('click', openAdd);
    document.getElementById('ct-import').addEventListener('click', openImport);
    document.getElementById('ct-optout').addEventListener('click', openOptout);
    document.getElementById('ct-refresh').addEventListener('click', function () { PAGE = 1; loadTable(); loadStats(); });
    document.getElementById('ct-tag').addEventListener('change', function () { PAGE = 1; loadTable(); });
    document.getElementById('ct-q').addEventListener('keydown', function (e) { if (e.key === 'Enter') { PAGE = 1; loadTable(); } });
    loadStats(); loadTable();
    </script>`;
    return adminLayout({ title: 'دفترچهٔ مخاطبان پیامک', currentPath: '/admin/sms-contacts' }, content);
}
