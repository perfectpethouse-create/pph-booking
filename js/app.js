// ═══════════════════════════════════════════════════════════════
// app.js — จุดเริ่มต้น: boot DB, ล็อกอิน, และ router สลับหน้า
// ═══════════════════════════════════════════════════════════════
import { initDb, MODE, onAuthChanged, signIn, signOutUser, listenSettings, saveSettings, reconnect, onLoading, whenLoaded, skipCacheOnce } from './db.js';
import { el, setSettingsCache, setUser, toast, escapeHtml, isStaff, staffCan, getSettings, currentUser, confirmDialog } from './ui.js';
import { STAFF_PERM_ITEMS } from './config-shop.js';
import { icons, brandLogo } from './icons.js';

import { renderDashboard } from './dashboard.js';
import { renderAnnouncements, initNewsPopup } from './announcements.js';
import { renderStaffToday } from './staff-today.js';
import { renderBookings } from './bookings.js';
import { renderCalendar } from './calendar.js';
import { renderAppointments } from './appointments.js';
import { renderCustomers } from './customers.js';
import { renderRegistrations } from './registrations.js';
import { renderBookingRequests } from './booking-requests.js';
import { renderReports } from './reports.js';
import { renderSettings } from './settings.js';
import { renderBackup } from './backup.js';
import { startAvailabilityPublisher } from './public-availability.js';
import { startMemberCountPublisher } from './public-stats.js';
import { startIdPhotoCleanup } from './registrations.js';
import { applyTheme, currentTheme, themePicker } from './theme.js';
import { openBookingForm } from './bookings.js';
import { openAppointmentForm } from './appointments.js';
import { openCustomerForm } from './customers.js';

// หน้าเลขไมล์และสตูดิโอโหลดเมื่อเปิดเท่านั้น — หลังอัปเดตแอป เครื่องที่ยังแคชไฟล์เก่าปนใหม่จะพลาดแค่หน้านั้น ไม่ใช่ทั้งแอป
const loadMileage = () => import('./mileage.js');
const lazyPage = (route, name, load, show) => (container) => {
  container.innerHTML = '<p class="muted" style="padding:30px;text-align:center">กำลังโหลด…</p>';
  load().then(m => {
    if (container.dataset.route !== route) return; // เปลี่ยนหน้าไปแล้วระหว่างโหลด
    container.innerHTML = '';
    show(m, container);
  }).catch(err => {
    console.error(err);
    if (container.dataset.route !== route) return;
    container.innerHTML = `<div class="card" style="text-align:center"><p>เปิดหน้า${name}ไม่สำเร็จ เช็กอินเทอร์เน็ตแล้วโหลดแอปใหม่</p><button class="btn primary" onclick="location.reload()">โหลดใหม่</button></div>`;
  });
};
const renderMileage = lazyPage('mileage', 'เลขไมล์', loadMileage, (m, c) => m.renderMileage(c));
const renderStudio = lazyPage('studio', 'สตูดิโอคอนเทนต์', () => import('./studio.js'), (m, c) => m.renderStudio(c));

const ROUTES = {
  dashboard: renderDashboard,
  news: renderAnnouncements,
  today: renderStaffToday,
  bookings: renderBookings,
  appointments: renderAppointments,
  calendar: renderCalendar,
  customers: renderCustomers,
  requests: renderBookingRequests,
  registrations: renderRegistrations,
  mileage: renderMileage,
  studio: renderStudio,
  reports: renderReports,
  settings: renderSettings,
  backup: renderBackup,
};

const loginScreen = document.getElementById('login-screen');
const appEl = document.getElementById('app');
const contentEl = document.getElementById('content');

// ใส่ไอคอน SVG ให้เมนูตาม route (แทน emoji — คมชัด/สม่ำเสมอทุกเครื่อง)
const NAV_ICONS = {
  dashboard: icons.home,
  news: icons.megaphone,
  today: icons.home,
  bookings: icons.bookings,
  appointments: icons.star,
  calendar: icons.calendar,
  customers: icons.paw,
  requests: icons.bookings,
  registrations: icons.inbox,
  mileage: icons.car,
  studio: icons.studio,
  reports: icons.chart,
  settings: icons.settings,
  backup: icons.backup,
};
document.querySelectorAll('.navlink').forEach(b => {
  const ico = b.querySelector('.ico');
  if (ico && NAV_ICONS[b.dataset.route]) ico.innerHTML = NAV_ICONS[b.dataset.route];
});
document.querySelector('#logout-btn .ico').innerHTML = icons.logout;
document.querySelector('#nav-more-btn .ico').innerHTML = icons.more;
document.getElementById('nav-more-btn').addEventListener('click', openNavSheet);
document.querySelector('#nav-fab-btn .fab-in').innerHTML = icons.plus;
document.getElementById('nav-fab-btn').addEventListener('click', openCreateSheet);
applyTheme(currentTheme());
document.getElementById('theme-slot').appendChild(themePicker(true));

let settingsUnsub = null;

// งานเบื้องหลัง — เริ่มหลังข้อมูลของหน้าแรกมาครบ ห้ามเริ่มก่อน settings (จะถ่วงให้แอปเปิดไม่ขึ้น ดู trackLoad ใน db.js)
function startBackgroundJobs() {
  whenLoaded().then(() => {
    startAvailabilityPublisher();  // ส่งห้องว่าง (ไม่มีข้อมูลลูกค้า) ให้หน้าจองออนไลน์ perfectbkk.com/booking.html
    startMemberCountPublisher();   // ส่งยอดสมาชิก (ตัวเลขรวม ไม่มีข้อมูลลูกค้า) ให้กล่องตัวเลขบนหน้าเว็บ
    startIdPhotoCleanup();         // ลบรูปบัตรประชาชนที่เช็คเอาท์เกิน 90 วัน (PDPA)
    initNewsPopup();               // เด้งข่าวปักหมุด (ถ้ามี) หลังหน้าแรกพร้อม — กันเด้งทับจอโหลด
    import('./auto-backup.js').then(m => m.startAutoBackup()).catch(console.error); // ต้องรู้สิทธิ์จาก settings ก่อน
  });
}

// ป้ายลอยบอกว่าข้อมูลของหน้านี้ยังมาไม่ครบ — กันเข้าใจว่า "ไม่มีคิว" หรือแอปค้าง
function watchLoading() {
  const pill = el('div', { class: 'load-pill hidden', role: 'status' });
  document.body.appendChild(pill);
  let soon = null, slow = null;
  onLoading(n => {
    if (n) {
      soon ??= setTimeout(() => { pill.textContent = 'กำลังโหลดข้อมูล…'; pill.classList.remove('hidden'); }, 700);
      slow ??= setTimeout(() => {
        pill.textContent = 'เน็ตช้า · ข้อมูลยังมาไม่ครบ ';
        pill.appendChild(el('button', { type: 'button', text: 'โหลดใหม่', onclick: () => location.reload() }));
      }, 12000);
    } else {
      clearTimeout(soon); clearTimeout(slow); soon = slow = null;
      pill.classList.add('hidden');
    }
  });
  // เน็ตกลับมา / สลับกลับมาที่แอปหลังพับไว้ → สายเดิมมักตายแล้ว ต่อใหม่เลยถ้ายังโหลดไม่เสร็จ
  let hiddenAt = 0;
  const retry = () => { if (slow || !getSettings()) reconnect().catch(console.error); };
  window.addEventListener('online', retry);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) hiddenAt = Date.now();
    else if (hiddenAt && Date.now() - hiddenAt > 10000) retry();
  });
}

async function boot() {
  await initDb();

  // ป้ายบอกโหมด
  const badge = document.getElementById('mode-badge');
  const hint = document.getElementById('login-hint');
  if (MODE === 'mock') {
    badge.textContent = 'โหมดทดลอง · ข้อมูลอยู่ในเครื่องนี้';
    badge.classList.remove('hidden');
    hint.textContent = 'โหมดทดลอง: พิมพ์อีเมล/รหัสอะไรก็เข้าได้ (ยังไม่ได้ตั้ง Firebase)';
  }

  watchLoading();
  onAuthChanged((user) => {
    if (user) showApp(user);
    else showLogin();
  });
}

function showLogin() {
  if (settingsUnsub) { settingsUnsub(); settingsUnsub = null; }
  appEl.classList.add('hidden');
  loginScreen.classList.remove('hidden');
}

function showApp(user) {
  setUser(user);
  document.getElementById('who-email').textContent = user.email || '';
  loginScreen.classList.add('hidden');
  appEl.classList.remove('hidden');

  // subscribe settings เรียลไทม์ → เก็บในแคชให้ทุกหน้าใช้
  // สิทธิ์ (staffEmails) อยู่ใน settings ซึ่งโหลดแบบ async →
  // "รอ settings รอบแรกก่อน" ค่อยเปิดหน้าแรก ไม่งั้นพี่เลี้ยงจะเห็น
  // แดชบอร์ดเจ้าของ (มียอดเงิน) แวบหนึ่งก่อนถูกเด้งออก
  let firstNavPending = !getSettings();
  // โหลด settings ไม่ได้ = ค้าง "กำลังโหลด…" เงียบๆ ตลอด (เคยเกิดบน iPhone) → บอกสาเหตุ + ให้กดโหลดใหม่เอง
  const loadFailed = (err) => {
    if (!firstNavPending) return;
    if (err) console.error(err);
    else skipCacheOnce();
    contentEl.innerHTML = '<div class="muted" style="padding:30px;text-align:center">'
      + '<p>โหลดข้อมูลร้านไม่สำเร็จ · เช็กอินเทอร์เน็ตแล้วลองใหม่</p>'
      + `<p style="font-size:12px">${err ? escapeHtml(err.code || err.message || String(err)) : 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ใน 15 วินาที'}</p>`
      + '<button class="btn" onclick="location.reload()">โหลดใหม่</button></div>';
  };
  if (!settingsUnsub) settingsUnsub = listenSettings((s) => {
    setSettingsCache(s);
    applyRoleUI();
    cleanupRetiredAddons(s);
    if (firstNavPending) {
      firstNavPending = false;
      navigate(location.hash.replace('#', '') || defaultRoute());
      startBackgroundJobs();
    }
  }, loadFailed);
  // settings เล็กมาก (1 KB) ปกติมาใน 1 วินาที · 5 วินาทียังไม่มา = สายค้าง ต่อใหม่ให้เองก่อนแจ้งว่าไม่สำเร็จ
  if (firstNavPending) setTimeout(() => {
    if (!firstNavPending) return;
    const p = contentEl.querySelector('p');
    if (p) p.textContent = 'เน็ตช้า · กำลังต่อระบบอีกครั้ง…';
    reconnect().catch(console.error);
  }, 5000);
  setTimeout(() => loadFailed(), 15000);

  if (!firstNavPending) {
    applyRoleUI();
    navigate(location.hash.replace('#', '') || defaultRoute());
    startBackgroundJobs();
  } else {
    // ระหว่างรอ: ซ่อนเมนูทั้งหมดไว้ก่อน กันข้อมูลแวบ
    document.querySelectorAll('.navlink').forEach(b => b.classList.add('hidden'));
    syncNavGroups();
    applyMobileNav();
    contentEl.innerHTML = '<p class="muted" style="padding:30px;text-align:center">กำลังโหลด…</p>';
  }
}

// ลบบริการเสริมที่ซ้ำกับตัวเลือก "ราคาตามไซส์" ออกจากหน้าตั้งค่า (เจ้าของร้านสั่งลบ 26 พ.ย. 2569)
//   "อาบน้ำ/ตัดขน (Grooming)" ฿0 → ทำให้ใบจองขึ้นว่าฟรี (ร้านเลิกอาบน้ำฟรีแล้ว)
//   "Day Care (เหมาวัน)" ฿450 → ราคาเดียวทุกไซส์ ทั้งที่จริงคิดตามน้ำหนัก
// ใช้ "อาบน้ำ / อาบน้ำตัดขน / Day Care เหมาวัน (ราคาตามไซส์)" ในฟอร์มใบจองแทน
// ทำครั้งเดียวตอนเจ้าของร้านเปิดแอป (พี่เลี้ยงไม่มีสิทธิ์แก้ settings) · ไม่มีรายการนี้แล้ว = ไม่ทำอะไร
const RETIRED_ADDON_SERVICES = ['อาบน้ำ/ตัดขน (Grooming)', 'Day Care (เหมาวัน)'];
let addonCleanupDone = false;
function cleanupRetiredAddons(s) {
  if (addonCleanupDone || isStaff()) return;
  addonCleanupDone = true;
  const list = s?.addOnServices || [];
  const keep = list.filter(a => !RETIRED_ADDON_SERVICES.includes(String(a?.name || '').trim()));
  if (keep.length === list.length) return;
  saveSettings({ addOnServices: keep })
    .then(() => toast('ลบบริการเสริมที่ซ้ำ (อาบน้ำ ฿0 / Day Care ฿450) ออกจากหน้าตั้งค่าแล้ว'))
    .catch(err => { addonCleanupDone = false; console.error(err); });
}

// หน้าเริ่มต้นตามสิทธิ์: เจ้าของ = แดชบอร์ด · พี่เลี้ยง = เมนูแรกที่เปิดสิทธิ์ไว้
// (ไม่ fix เป็น 'today' เพราะเจ้าของร้านปิดสวิตช์ 'งานวันนี้' ได้ ถ้า fix ไว้จะวนกลับมาหน้าที่ไม่มีสิทธิ์)
function defaultRoute() {
  if (!isStaff()) return 'dashboard';
  return STAFF_PERM_ITEMS.map(i => i.route).find(r => staffCan(r)) || null;
}

// พี่เลี้ยงเข้าได้เฉพาะเมนูที่เจ้าของร้านเปิดสวิตช์ไว้ · เจ้าของเข้าได้ทุกหน้ายกเว้น "งานวันนี้" (ใช้แดชบอร์ดแทน)
function routeAllowed(route) {
  // ข่าวสารร้าน — พนักงานทุกคนเห็นได้เสมอ (เจ้าของโพสต์ · พี่เลี้ยงอ่าน) ไม่ต้องเปิดสวิตช์
  if (route === 'news') return true;
  return isStaff() ? staffCan(route) : route !== 'today';
}

// ซ่อน/แสดงเมนูตามสิทธิ์ + เด้งออกจากหน้าที่ไม่มีสิทธิ์ (เผื่อ settings มาทีหลัง)
function applyRoleUI() {
  document.querySelectorAll('.navlink').forEach(b =>
    b.classList.toggle('hidden', !routeAllowed(b.dataset.route)));
  syncNavGroups();
  applyMobileNav();
  const cur = location.hash.replace('#', '');
  if (cur && !appEl.classList.contains('hidden') && !routeAllowed(cur)) navigate(defaultRoute());
}

// ป้ายหัวกลุ่มในแถบข้าง (คอม) — ซ่อนกลุ่มที่ไม่มีเมนูให้เห็นเลย (เช่น พี่เลี้ยงไม่มีสิทธิ์รายงาน/ตั้งค่า)
function syncNavGroups() {
  document.querySelectorAll('#sidebar .nav-gl').forEach(gl => {
    let any = false;
    for (let n = gl.nextElementSibling; n && !n.classList.contains('nav-gl'); n = n.nextElementSibling) {
      if (n.classList.contains('navlink') && !n.classList.contains('hidden')) { any = true; break; }
    }
    gl.classList.toggle('hidden', !any);
  });
}

// ── แถบเมนูล่างบนมือถือ ──
// แถบล่างรับได้จำกัด ถ้ายัดครบ 11 เมนูจะเล็กจนกดพลาด จึงโชว์แค่เมนูที่ใช้ทุกวัน
// (เรียงตาม BOTTOM_PRIORITY เอาเฉพาะที่มีสิทธิ์) + ปุ่ม + ตรงกลาง
// ที่เหลือย้ายไปแผ่นเลื่อน "เพิ่มเติม" (รูปแบบมาตรฐานของแอปมือถือ)
const MOBILE_MQ = window.matchMedia('(max-width: 760px)');
const MAX_BOTTOM_TABS = 3;
const BOTTOM_PRIORITY = ['dashboard', 'today', 'bookings', 'appointments', 'calendar', 'registrations', 'customers'];

// ทางลัดในปุ่ม + — โชว์เฉพาะงานที่บัญชีนี้มีสิทธิ์เข้าหน้านั้นอยู่แล้ว
const CREATE_ACTIONS = [
  { route: 'bookings', icon: 'bookings', title: 'เพิ่มการจองห้องพัก', sub: 'เลือกห้อง วันที่ มัดจำ', run: () => openBookingForm() },
  { route: 'appointments', icon: 'calendar', title: 'เพิ่มคิวบริการ', sub: 'Grooming หรือ ออกกำลังกาย', run: () => openAppointmentForm() },
  { route: 'customers', icon: 'users', title: 'เพิ่มลูกค้าใหม่', sub: 'ข้อมูลเจ้าของ + สัตว์เลี้ยง', run: () => openCustomerForm() },
  { route: 'mileage', icon: 'car', title: 'บันทึกเลขไมล์', sub: 'เริ่มเที่ยว หรือใส่ไมล์หลังกลับ', run: () => loadMileage().then(m => m.openTripQuick()).catch(err => { console.error(err); toast('เปิดหน้าเลขไมล์ไม่สำเร็จ ลองโหลดแอปใหม่'); }) },
];
const createActions = () => CREATE_ACTIONS.filter(a => routeAllowed(a.route));
// สลับแนวจอ/ปรับขนาดหน้าต่าง → คำนวณเมนูหลัก-เมนูเพิ่มเติมใหม่
// ฟังทั้ง matchMedia และ resize เพราะบางเบราว์เซอร์/WebView ไม่ยิง change ของ matchMedia
MOBILE_MQ.addEventListener('change', applyMobileNav);
window.addEventListener('resize', applyMobileNav);

function applyMobileNav() {
  const links = [...document.querySelectorAll('.navlink')].filter(b => !b.classList.contains('hidden'));
  const moreBtn = document.getElementById('nav-more-btn');
  const fabBtn = document.getElementById('nav-fab-btn');
  if (!moreBtn) return;
  // ยังไม่รู้สิทธิ์ → ปุ่ม + / เพิ่มเติม กดไปก็ยังใช้ไม่ได้ ซ่อนไว้ก่อน
  if (!getSettings()) { moreBtn.classList.add('hidden'); fabBtn.classList.add('hidden'); return; }
  if (!MOBILE_MQ.matches) {
    links.forEach(b => { b.classList.remove('nav-secondary'); b.style.order = ''; });
    moreBtn.classList.add('hidden');
    fabBtn.classList.add('hidden');
    return;
  }
  // เมนูหลักเรียงตามความถี่ที่ใช้ ไม่ใช่ตามลำดับในแถบข้าง
  const rank = (b) => { const i = BOTTOM_PRIORITY.indexOf(b.dataset.route); return i < 0 ? 99 : i; };
  const primary = [...links].sort((a, b) => rank(a) - rank(b)).slice(0, MAX_BOTTOM_TABS);
  // เมนูพอดีแถบอยู่แล้ว ก็ไม่ต้องมีปุ่มเพิ่มเติมให้เกะกะ
  const fitsAll = links.length <= MAX_BOTTOM_TABS + 1;
  links.forEach(b => {
    const p = primary.indexOf(b);
    b.classList.toggle('nav-secondary', !fitsAll && p < 0);
    // ลำดับบนแถบ: แท็บ1 แท็บ2 [+] แท็บ3 … เพิ่มเติม
    b.style.order = p < 0 ? 50 : (p < 2 ? p + 1 : p + 2);
  });
  fabBtn.style.order = 3;
  moreBtn.style.order = 90;
  fabBtn.classList.toggle('hidden', createActions().length === 0);
  moreBtn.classList.toggle('hidden', fitsAll);
  syncMoreActive();
}

// ปุ่ม "เพิ่มเติม" ต้องดูเป็น active ด้วย ถ้าหน้าที่เปิดอยู่ถูกเก็บไว้ในแผ่นเลื่อน
function syncMoreActive() {
  const moreBtn = document.getElementById('nav-more-btn');
  if (!moreBtn) return;
  const cur = location.hash.replace('#', '');
  const hidden = [...document.querySelectorAll('.navlink.nav-secondary')].some(b => b.dataset.route === cur);
  moreBtn.classList.toggle('active', hidden);
}

// แผ่นเลื่อนจากล่างแบบใช้ร่วม (เพิ่มเติม / ปุ่ม +) — คืนฟังก์ชันปิด
function openSheet(children) {
  const bg = el('div', { class: 'sheet-bg' });
  const sheet = el('div', { class: 'nav-sheet' }, [el('div', { class: 'sheet-grab' }), ...children]);
  bg.appendChild(sheet);
  function close() {
    bg.classList.add('closing');
    document.removeEventListener('keydown', onKey);
    document.body.classList.remove('modal-open');
    setTimeout(() => bg.remove(), 180);
  }
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  bg.addEventListener('click', (e) => { if (e.target === bg) close(); });
  document.body.appendChild(bg);
  document.body.classList.add('modal-open');
  return close;
}

function openCreateSheet() {
  let close;
  const rows = createActions().map(a => {
    const row = el('button', { class: 'sheet-row' }, [
      el('span', { class: 'sheet-ico sheet-ico--tile', html: icons[a.icon] }),
      el('span', {}, [a.title, el('span', { class: 'sheet-sub', text: a.sub })]),
    ]);
    // ปิดแผ่นก่อนเปิดฟอร์ม ไม่ให้สองชั้นซ้อนกัน
    row.onclick = () => { close(); setTimeout(a.run, 120); };
    return row;
  });
  close = openSheet([el('div', { class: 'sheet-title', text: 'สร้างรายการใหม่' }), ...rows]);
}

function openNavSheet() {
  const secondary = [...document.querySelectorAll('.navlink.nav-secondary')];
  let close;
  const tiles = secondary.map(b => {
    const tile = el('button', { class: 'sheet-tile' + (b.classList.contains('active') ? ' active' : '') }, [
      el('span', { class: 'sheet-ico', html: b.querySelector('.ico')?.innerHTML || '' }),
      el('span', { text: b.querySelector('.txt')?.textContent || b.dataset.route }),
    ]);
    tile.onclick = () => { close(); navigate(b.dataset.route); };
    return tile;
  });

  const outBtn = el('button', { class: 'sheet-row sheet-row--danger' }, [
    el('span', { class: 'sheet-ico', html: icons.logout }),
    el('span', { text: 'ออกจากระบบ' }),
  ]);
  outBtn.onclick = async () => {
    close();
    logout();
  };

  close = openSheet([
    el('div', { class: 'sheet-user' }, [
      el('span', { class: 'sheet-avatar', html: brandLogo }),
      el('span', { class: 'sheet-email', text: getSettings() ? (currentUser()?.email || '') : '' }),
    ]),
    el('div', { class: 'sheet-tiles' }, tiles),
    el('div', { class: 'sheet-sep' }),
    el('div', { class: 'sheet-theme' }, [el('span', { text: 'โทนสี' }), themePicker()]),
    outBtn,
  ]);
}

function navigate(route) {
  if (!ROUTES[route]) route = defaultRoute();
  if (!routeAllowed(route)) route = defaultRoute(); // กันพิมพ์ URL ตรงเข้าหน้าต้องห้าม
  // เจ้าของร้านปิดสวิตช์ทุกเมนู → ไม่มีหน้าให้ไป บอกให้ชัดแทนที่จะจอขาว
  if (!route) {
    contentEl.innerHTML = '<div class="card"><p class="muted" style="text-align:center;padding:24px">'
      + 'ยังไม่ได้เปิดสิทธิ์ให้บัญชีนี้ใช้เมนูใดเลย — กรุณาแจ้งเจ้าของร้านให้เปิดสิทธิ์ในหน้า "ตั้งค่า"</p></div>';
    return;
  }
  location.hash = route;
  document.querySelectorAll('.navlink').forEach(b =>
    b.classList.toggle('active', b.dataset.route === route));
  syncMoreActive();
  contentEl.innerHTML = '';
  contentEl.dataset.route = route; // ให้ CSS ปรับเฉพาะบางหน้าได้ (เช่น จำกัดความกว้างหน้าฟอร์มตั้งค่า)
  document.getElementById('main')?.scrollTo?.({ top: 0 });
  try {
    ROUTES[route](contentEl);
  } catch (err) {
    console.error(err);
    contentEl.innerHTML = `<div class="card"><p class="pill red">เกิดข้อผิดพลาด: ${escapeHtml(err.message)}</p></div>`;
  }
}

// ── event: nav ──
document.querySelectorAll('.navlink').forEach(b =>
  b.addEventListener('click', () => navigate(b.dataset.route)));
window.addEventListener('hashchange', () => {
  const r = location.hash.replace('#', '');
  if (r && ROUTES[r] && !appEl.classList.contains('hidden')) navigate(r);
});

// ── event: login ──
document.getElementById('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = document.getElementById('login-email').value.trim();
  const pass = document.getElementById('login-pass').value;
  const errEl = document.getElementById('login-error');
  errEl.classList.add('hidden');
  try {
    await signIn(email, pass);
    // onAuthChanged จะพาไปหน้าแอปเอง (firestore) — mock ต้องเรียกเอง
    if (MODE === 'mock') showApp({ uid: 'mock_' + email, email });
  } catch (err) {
    errEl.textContent = mapAuthError(err);
    errEl.classList.remove('hidden');
  }
});

// ถามยืนยันก่อน — บนมือถือปุ่มนี้อยู่ติดแถบเมนู กดโดนตอนรับลูกค้าหน้าเคาน์เตอร์ได้ง่าย
async function logout() {
  if (await confirmDialog('ออกจากระบบใช่ไหม?', { okText: 'ออกจากระบบ' })) signOutUser().catch(e => toast(e.message, 5000));
}
document.getElementById('logout-btn').addEventListener('click', logout);

function mapAuthError(err) {
  const c = err.code || '';
  if (c.includes('invalid-credential') || c.includes('wrong-password') || c.includes('user-not-found'))
    return 'อีเมลหรือรหัสผ่านไม่ถูกต้อง';
  if (c.includes('invalid-email')) return 'อีเมลไม่ถูกต้อง';
  if (c.includes('too-many-requests')) return 'ลองผิดหลายครั้ง กรุณารอสักครู่';
  return err.message || 'เข้าสู่ระบบไม่สำเร็จ';
}

// เปิดให้หน้าอื่นสั่งเปลี่ยนหน้าได้
export function go(route) { navigate(route); }
window.__go = navigate;

boot().catch(err => {
  document.getElementById('login-hint').textContent = 'เริ่มระบบไม่สำเร็จ: ' + err.message;
  console.error(err);
});
