// ═══════════════════════════════════════════════════════════════
// registrations.js — กล่องรับ "ใบลงทะเบียนเข้าพัก" จาก perfectbkk.com/checkin.html
// ลูกค้ากรอกเองก่อนมาถึง → พนักงานเปิดดูรายละเอียด + กดนำเข้าเป็นลูกค้า/สัตว์เลี้ยง
// ═══════════════════════════════════════════════════════════════
import { listen, save, remove, getOne, issueFileNo } from './db.js';
import { fileNoText, printKey, printedStale, isNone } from './reg-file.js';
import { el, toast, openModal, confirmDialog, escapeHtml, getSettings } from './ui.js';
import { formatDateTH, todayISO, computeBooking, formatBaht, addDaysISO } from './calc.js';
import { icons, brandLogo } from './icons.js';
import { printSheet } from './intake-form.js';
import { INTAKE_TERMS, INTAKE_CONSENT } from './config-shop.js';
import { qrSVG } from './qrcode.js';
import { copyText } from './summary-card.js';

let _unsub = [];
let _forms = [];
let _customers = [];
let _bookings = [];
let _bookingsLoaded = false;

// ป้ายชื่อฟิลด์ของสัตว์ (จากฟอร์มบนเว็บ) — คีย์ไหนไม่รู้จักจะโชว์ชื่อคีย์ตรงๆ
const PET_LABELS = {
  name: 'ชื่อ', species: 'ชนิด', breed: 'พันธุ์', gender: 'เพศ', age: 'อายุ',
  weight: 'น้ำหนัก (กก.)', microchip: 'Microchip', neutered: 'ทำหมัน',
  health: 'สุขภาพโดยรวม', disease: 'โรคประจำตัว', medication: 'ยาที่ต้องกิน',
  vaccine: 'วัคซีน', vaccineDate: 'ฉีดวัคซีนล่าสุด', flea: 'ป้องกันเห็บหมัด',
  temperament: 'อุปนิสัย', socialize: 'เข้ากับสัตว์อื่น', behaviors: 'พฤติกรรมพิเศษ',
  stressTriggers: 'สิ่งที่ทำให้เครียด', behaviorNote: 'หมายเหตุพฤติกรรม',
  meals: 'มื้อ/วัน', feedTime: 'เวลาให้อาหาร', amount: 'ปริมาณต่อมื้อ',
  food: 'อาหาร', foodBrand: 'ยี่ห้ออาหาร', supplements: 'ยา & วิตามินเสริม',
  allergyFlag: 'มีอาหารที่แพ้/ห้ามกิน', allergyList: 'อาหารที่แพ้/ห้ามกิน',
  room: 'ห้องที่เลือก', items: 'สิ่งของที่นำมา', itemsDetail: 'รายละเอียดสิ่งของ',
};

// จัดกลุ่มฟิลด์สัตว์เป็นหมวด (ตามฟอร์มจริง) — พนักงานอ่านง่าย ไม่ตาลาย
const PET_SECTIONS = [
  { title: 'ข้อมูลตัว', color: 'blue', keys: ['species', 'breed', 'gender', 'age', 'weight', 'microchip', 'neutered'] },
  { title: 'สุขภาพ & วัคซีน', color: 'green', keys: ['health', 'disease', 'medication', 'vaccine', 'vaccineDate', 'flea'] },
  { title: 'อาหาร', color: 'orange', keys: ['meals', 'feedTime', 'amount', 'allergyFlag', 'allergyList', 'food', 'foodBrand', 'supplements'] },
  { title: 'พฤติกรรม & ข้อควรระวัง', color: 'purple', keys: ['temperament', 'socialize', 'behaviors', 'stressTriggers', 'behaviorNote'] },
  { title: 'ห้อง & สิ่งของ', color: 'grey', keys: ['room', 'items', 'itemsDetail'] },
];

// ฟิลด์ที่ "สำคัญต่อการดูแล" — เน้นสีให้พนักงานไม่พลาด (ถ้ามีข้อมูล)
const PET_CRITICAL = new Set(['disease', 'medication', 'allergyList', 'stressTriggers']);
const OWNER_LABELS = {
  fullname: 'ชื่อ-นามสกุล', nickname: 'ชื่อเล่น', phone: 'เบอร์โทร', line: 'Line',
  email: 'อีเมล', address: 'ที่อยู่', emgName: 'ผู้ติดต่อฉุกเฉิน', emgPhone: 'เบอร์ฉุกเฉิน',
  idcard: 'เลขบัตรประชาชน',
};

function isCat(species) { return /แมว|cat/i.test(species || ''); }
function fmtVal(v) { return Array.isArray(v) ? v.join(', ') : String(v ?? ''); }
export function parseRaw(f) {
  try { return JSON.parse(f.raw || '{}'); } catch { return {}; }
}

// แปลงสัตว์เลี้ยงในใบเช็คอิน → รูปแบบ pets ของโปรไฟล์ลูกค้า (healthNotes/vaccineNotes อ่านง่าย)
// แยกออกมาเพื่อให้การ์ดรับลูกค้า (booking-cockpit) เอาไปโชว์ข้อมูลน้องจากใบที่ "ยังไม่นำเข้า" ได้
// โดยไม่ต้องเขียนตรรกะประกอบโน้ตซ้ำ
export function mapFormToPets(d) {
  const pets = (d && d.pets) || [];
  return pets.map(p => ({
    name: p.name || '',
    species: isCat(p.species) ? 'cat' : 'dog',
    breed: p.breed || '',
    weight: p.weight || '',
    healthNotes: [
      p.health, p.disease && `โรค: ${p.disease}`, p.medication && `ยา: ${p.medication}`,
      p.allergyList && `แพ้: ${fmtVal(p.allergyList)}`,
      fmtVal(p.temperament) && `นิสัย: ${fmtVal(p.temperament)}`,
      fmtVal(p.behaviors) && `พฤติกรรม: ${fmtVal(p.behaviors)}`,
      p.stressTriggers && `เครียด: ${p.stressTriggers}`,
      p.feedTime && `อาหาร ${p.meals || ''} มื้อ เวลา ${p.feedTime}`,
      p.behaviorNote,
    ].filter(Boolean).join(' · '),
    vaccineNotes: [p.vaccine, p.vaccineDate && `ฉีดล่าสุด ${formatDateTH(p.vaccineDate)}`]
      .filter(Boolean).join(' · '),
    vaccineExpiry: '', // ให้พนักงานตรวจสมุดวัคซีนแล้วกรอกเอง
  }));
}

// รหัสการจองสำหรับค้นหา/พิมพ์บนหัวกระดาษ
// ใช้รหัสที่ฟอร์มส่งมา (f.ref) เป็นหลัก → ตรงกับอีเมล/Google Sheet/เอกสารพิมพ์ทุกที่
// ถ้าไม่มี (ใบเก่าก่อนอัปเดตฟอร์ม) จึง derive จากเวลาที่ส่ง — deterministic, เรียงตามเวลาได้
function bookingRef(f) {
  if (f.ref) return f.ref;
  const t = f.submittedAt ? new Date(f.submittedAt) : null;
  if (!t || isNaN(t)) return 'PPH-' + String(f.id || '').slice(-6).toUpperCase();
  const p = (n) => String(n).padStart(2, '0');
  return `PPH-${p(t.getFullYear() % 100)}${p(t.getMonth() + 1)}${p(t.getDate())}-${p(t.getHours())}${p(t.getMinutes())}`;
}

// เช็คลิสต์ "รับเข้า" — ช่องให้พนักงานกา/กรอกตอนลูกค้ามาถึงจริง (ไม่ใช่ข้อมูลจากฟอร์ม)
const INTAKE_CHECK_ITEMS = [
  'ปลอกคอ / สายจูง', 'ของเล่น', 'ที่นอน / ผ้าห่ม',
  'อาหารที่นำมาเอง', 'ยา / วิตามิน', 'ชามอาหาร / น้ำ', 'อื่นๆ',
];

// ── จัดกลุ่มใบเช็คอินตาม "สถานะการเข้าพัก" (คำนวณจากวันที่ ไม่แตะข้อมูล) ──
// ใช้ตรรกะวันเดียวกับ dashboard.js: checkIn <= today < checkOut = กำลังพัก
const regNorm = (t) => (t || '').replace(/\D/g, '');
function regDayDiff(fromISO, toISO) {
  if (!fromISO || !toISO) return null;
  const a = new Date(fromISO + 'T00:00:00'), b = new Date(toISO + 'T00:00:00');
  if (isNaN(a) || isNaN(b)) return null;
  return Math.round((b - a) / 86400000);
}
// คืน bucket: today | staying | upcoming | past | undated
function stayBucket(f, today) {
  const ci = f.checkIn, co = f.checkOut;
  if (!ci) return 'undated';
  if (ci === today || co === today) return 'today';
  if (ci > today) return 'upcoming';
  if (co && co < today) return 'past';
  return 'staying';
}
// กลุ่มเรียงตามความสำคัญต่อการปฏิบัติงาน (บนลงล่าง)
const REG_GROUPS = [
  { key: 'today', label: 'วันนี้', icon: 'calendar' },
  { key: 'staying', label: 'กำลังพักอยู่', icon: 'home' },
  { key: 'upcoming', label: 'รอเข้าพัก', icon: 'login' },
  { key: 'past', label: 'เช็คเอาท์แล้ว', icon: 'logout' },
  { key: 'cancelled', label: 'ยกเลิก', icon: 'trash' },
  { key: 'undated', label: 'ไม่ระบุวันเข้าพัก', icon: 'inbox' },
];
// ป้ายบอกจังหวะเวลาสั้นๆ บนการ์ด
function stayHint(f, today, bucket) {
  if (bucket === 'today') {
    const arrive = f.checkIn === today, leave = f.checkOut === today;
    if (arrive && leave) return { text: 'มา–ออกวันนี้', cls: 'green' };
    if (arrive) return { text: 'มาวันนี้', cls: 'green' };
    if (leave) return { text: 'เช็คเอาท์วันนี้', cls: 'gold' };
  }
  if (bucket === 'upcoming') {
    const n = regDayDiff(today, f.checkIn);
    if (n != null) return { text: n === 1 ? 'พรุ่งนี้' : `อีก ${n} วัน`, cls: 'grey' };
  }
  if (bucket === 'staying') {
    const n = regDayDiff(today, f.checkOut);
    if (n != null && n > 0) return { text: n === 1 ? 'เหลือคืนสุดท้าย' : `เหลือ ${n} คืน`, cls: 'grey' };
  }
  return null;
}

// ── สถานะการเข้าพักที่พนักงานกดเอง (แยกแกนจาก f.status ที่แปลว่า "นำเข้าโปรไฟล์ลูกค้าแล้วหรือยัง") ──
const STAY_META = {
  waiting: { label: 'รอเข้าพัก', pill: 'grey' },
  checkedin: { label: 'เช็คอินแล้ว', pill: 'blue' },
  checkedout: { label: 'เช็คเอาท์แล้ว', pill: 'grey' },
  cancelled: { label: 'ยกเลิก', pill: 'red' },
};
function getStay(f) { return f.stayStatus || 'waiting'; }
// bucket ที่ "จริง" = สถานะที่พนักงานกดชนะการคำนวณจากวันที่ (เช่น เช็คเอาท์ก่อนกำหนด/ยกเลิก)
function effectiveBucket(f, today) {
  const s = getStay(f);
  if (s === 'cancelled') return 'cancelled';
  if (s === 'checkedout') return 'past';
  if (s === 'checkedin') {
    if (f.checkOut === today) return 'today';
    // เลยวันออกแล้ว = ถือว่าเช็คเอาท์แล้ว (ไม่ต้องรอพนักงานกด)
    return f.checkOut && f.checkOut < today ? 'past' : 'staying';
  }
  return stayBucket(f, today);
}
// ── จับคู่ใบเช็คอิน ↔ ใบจอง (bookings) ด้วย เบอร์โทร + วันเข้าพัก ──
// ref ใช้จับคู่ไม่ได้ (เป็น timestamp ตอนส่งฟอร์ม ไม่ใช่รหัสจองเดิม) จึงใช้กุญแจธรรมชาติ
// คืน { kind: linked|exact|near|none, booking?, candidates? }
function matchBooking(f) {
  if (f.bookingId) {
    const b = _bookings.find(b => b.id === f.bookingId);
    if (b) return { kind: 'linked', booking: b };
  }
  const ph = regNorm(f.phone);
  if (!ph || !f.checkIn) return { kind: 'none', candidates: [] };
  const active = _bookings.filter(b => b.depositStatus !== 'ยกเลิก' && regNorm(b.phone) === ph);
  const exact = active.filter(b => b.checkIn === f.checkIn);
  if (exact.length === 1) return { kind: 'exact', booking: exact[0] };
  if (exact.length > 1) return { kind: 'near', candidates: exact };
  const near = active.filter(b => { const d = regDayDiff(b.checkIn, f.checkIn); return d != null && Math.abs(d) <= 2; });
  return near.length ? { kind: 'near', candidates: near } : { kind: 'none', candidates: [] };
}
// ── กลับด้าน: ใบจอง → ใบลงทะเบียนของการเข้าพักครั้งนั้น ──
// ผูกไว้แล้ว (bookingId) ก่อน → ไม่งั้นเบอร์ตรง + วันเข้าพักคลาดไม่เกิน 2 วัน (เกณฑ์เดียวกับ matchBooking)
// เบอร์/วันเข้าพักของใบ: ฟิลด์บนสุดก่อน แล้วค่อยดูใน raw (บางใบมีแค่ใน raw.owner/raw.stay)
const formPhones = (f) => { const o = parseRaw(f).owner || {}; return [f.phone, o.phone].map(x => regNorm(String(x ?? ''))).filter(Boolean); };
const formCheckIn = (f) => f.checkIn || parseRaw(f).stay?.checkin || '';
export function formForBooking(b, forms) {
  const linked = forms.find(f => f.bookingId === b.id);
  if (linked) return linked;
  const ph = regNorm(String(b.phone ?? ''));
  if (!ph) return null;
  return forms
    .filter(f => !f.bookingId && formPhones(f).includes(ph))
    .map(f => ({ f, d: Math.abs(regDayDiff(b.checkIn, formCheckIn(f)) ?? 99) }))
    .filter(x => x.d <= 2)
    .sort((x, y) => x.d - y.d)[0]?.f || null;
}

// แตะชื่อแขก (ปฏิทินห้องว่าง) → ใบลงทะเบียน (รู้ว่าหมา/แมว สุขภาพ อาหาร)
// ยังไม่ลงทะเบียน → แผ่นส่งลิงก์ checkin.html ให้ลูกค้า (LINE/แชร์/คัดลอก) + ใบครั้งก่อนถ้ามี
// onOpenBooking: ปุ่ม "เปิดใบจอง" (ส่งมาเฉพาะเจ้าของร้าน)
// ใบลงทะเบียนล่าสุดของลูกค้ารายนี้ (ทุกการเข้าพัก) — ไว้ใช้ข้อมูลครั้งก่อนเมื่อรอบนี้ยังไม่กรอก
export function latestFormOf(b, forms) {
  const ph = regNorm(String(b.phone ?? ''));
  if (!ph) return null;
  return forms.filter(f => formPhones(f).includes(ph))
    .sort((x, y) => String(y.submittedAt || '').localeCompare(String(x.submittedAt || '')))[0] || null;
}

// เปิดรายละเอียดใบจากหน้าอื่น — หน้ารายละเอียดใช้ข้อมูลของโมดูลนี้ (ส่วน "ใบจองที่เชื่อมโยง" + ปุ่มนำเข้าโปรไฟล์)
// ถ้ายังไม่เคยเข้าหน้าลงทะเบียน ต้องส่งมาให้ — ไม่งั้นนำเข้าแล้วได้โปรไฟล์ลูกค้าซ้ำ
export function openFormDetail(f, { bookings, customers }) {
  if (!_bookingsLoaded) { _bookings = bookings; _bookingsLoaded = true; }
  if (!_customers.length) _customers = customers;
  openDetail(f);
}

// known = รู้ข้อมูลน้องแล้วจากโปรไฟล์ (regStateOf 'previous') → ข้อความไม่เร่งให้ตามลูกค้า
export function openGuestCheckin(b, { forms, bookings, customers, known }, onOpenBooking) {
  const f = formForBooking(b, forms);
  if (f) return openFormDetail(f, { bookings, customers });
  if (!_bookingsLoaded) { _bookings = bookings; _bookingsLoaded = true; }
  if (!_customers.length) _customers = customers;

  const link = 'https://perfectbkk.com/checkin.html' + (b.id ? '?b=' + encodeURIComponent(b.id) : '');
  const msg = `สวัสดีค่ะ คุณ${String(b.customerName || '').replace(/^คุณ\s*/, '')} รบกวนกรอกใบลงทะเบียนเข้าพักของน้องก่อนวันเข้าพัก ${formatDateTH(b.checkIn)} นะคะ\n${link}`;
  const prev = latestFormOf(b, forms);

  const lineBtn = el('a', { class: 'btn block' + ((prev || known) ? '' : ' primary'), href: 'https://line.me/R/msg/text/?' + encodeURIComponent(msg), target: '_blank', rel: 'noopener', text: 'ส่งลิงก์ทาง LINE' });
  const copyBtn = el('button', { class: 'btn block', html: icons.copy + ' คัดลอกข้อความ + ลิงก์' });
  copyBtn.onclick = () => copyText(msg);
  const shareBtn = navigator.share ? el('button', { class: 'btn block', html: icons.share + ' แชร์ทางแอปอื่น' }) : null;
  if (shareBtn) shareBtn.onclick = () => navigator.share({ text: msg }).catch(() => {});
  const prevBtn = prev ? el('button', { class: 'btn primary block', text: `ดูใบลงทะเบียนครั้งก่อน (${formatDateTH(formCheckIn(prev)) || 'ไม่ระบุวัน'})` }) : null;
  const bookBtn = onOpenBooking ? el('button', { class: 'btn ghost block', text: 'เปิดใบจอง' }) : null;

  // เคยลงทะเบียนครั้งก่อน / มีในโปรไฟล์ → ข้อมูลน้องมีอยู่แล้ว ส่งลิงก์เป็นแค่ทางเลือก (ให้ลูกค้าอัปเดต)
  const m = openModal(el('div', { class: 'reg-missing' }, [
    el('h2', { text: (prev || known) ? 'ยังไม่ลงทะเบียนรอบนี้' : 'ยังไม่ลงทะเบียนเช็คอิน' }),
    el('p', { class: 'muted', style: 'margin-top:-6px', text: (prev || known)
      ? `${b.customerName || '-'} · เข้าพัก ${formatDateTH(b.checkIn)} — ${prev ? 'มีใบลงทะเบียนครั้งก่อนอยู่แล้ว ดูข้อมูลน้องจากใบเดิมได้' : 'มีข้อมูลน้องในโปรไฟล์ลูกค้าแล้ว (แสดงบนการ์ด)'} ถ้าข้อมูลน้องเปลี่ยน (สุขภาพ อาหาร วัคซีน) ค่อยส่งลิงก์ให้ลูกค้ากรอกใหม่`
      : `${b.customerName || '-'} · เข้าพัก ${formatDateTH(b.checkIn)} — ยังไม่มีใบลงทะเบียน จึงยังไม่รู้ข้อมูลน้อง (หมา/แมว สุขภาพ อาหาร) ส่งลิงก์ให้ลูกค้ากรอกก่อนวันเข้าพัก` }),
    el('div', { style: 'display:flex;flex-direction:column;gap:8px;margin-top:14px' }, (prev ? [prevBtn, lineBtn, copyBtn, shareBtn, bookBtn] : [lineBtn, copyBtn, shareBtn, bookBtn]).filter(Boolean)),
  ]));
  if (prevBtn) prevBtn.onclick = () => { m.close(); openDetail(prev); };
  if (bookBtn) bookBtn.onclick = () => { m.close(); onOpenBooking(); };
}
// ป้ายใบจองบนการ์ด (โชว์เมื่อโหลด bookings แล้วเท่านั้น กันกระพริบ "ไม่พบ")
function bookingChip(f) {
  if (!_bookingsLoaded) return null;
  const res = matchBooking(f);
  if (res.kind === 'exact' || res.kind === 'linked') {
    const dep = res.booking.depositStatus || '';
    return { text: 'ใบจอง · ' + dep, cls: dep === 'ยังไม่มัดจำ' ? 'yellow' : 'green' };
  }
  if (res.kind === 'near') return { text: 'อาจตรงกับใบจอง', cls: 'gold' };
  return { text: 'ยังไม่ผูกใบจอง', cls: 'grey' };
}
// ส่วน "ใบจองที่เชื่อมโยง" ในหน้ารายละเอียด (เติมหลังเปิด modal เพื่อให้ปุ่มปิด modal ได้)
function fillBookingSection(slot, f, m) {
  slot.innerHTML = '';
  const res = matchBooking(f);
  const box = el('div', { class: 'lineitem' }, [el('div', { class: 'li-head' }, [el('strong', { text: 'ใบจองที่เชื่อมโยง' })])]);
  const bkRow = (b, extra) => el('div', { class: 'cc-row' }, [
    el('span', { class: 'k', text: `${formatDateTH(b.checkIn)} → ${formatDateTH(b.checkOut)}` }),
    el('span', { class: 'v', style: 'white-space:normal', text: `${b.customerName || ''} · ${formatBaht(b.grandTotal)} · ${b.depositStatus || ''}` }),
    extra || null,
  ].filter(Boolean));
  const linkBtn = (b) => { const x = el('button', { class: 'btn sm primary', text: 'ผูกใบนี้' }); x.onclick = async () => { await save('checkinForms', { id: f.id, bookingId: b.id }); f.bookingId = b.id; toast('ผูกใบจองแล้ว'); m.close(); }; return x; };
  if (res.kind === 'exact' || res.kind === 'linked') {
    box.appendChild(el('p', { class: 'muted', style: 'font-size:12px;margin:0 0 6px', text: res.kind === 'linked' ? 'ผูกโดยพนักงาน' : 'จับคู่อัตโนมัติจากเบอร์ + วันเข้าพัก' }));
    box.appendChild(bkRow(res.booking));
    if (res.kind === 'linked') {
      const un = el('button', { class: 'btn sm ghost', style: 'margin-top:8px', text: 'ยกเลิกการผูก' });
      un.onclick = async () => { await save('checkinForms', { id: f.id, bookingId: null }); f.bookingId = null; toast('ยกเลิกการผูกแล้ว'); m.close(); };
      box.appendChild(un);
    }
  } else if (res.kind === 'near') {
    box.appendChild(el('p', { class: 'muted', style: 'font-size:12px;margin:0 0 6px', text: 'พบใบจองใกล้เคียง (เบอร์ตรง วันคลาด) — ยืนยันว่าใช่ใบไหน' }));
    res.candidates.slice(0, 4).forEach(b => box.appendChild(bkRow(b, linkBtn(b))));
  } else {
    box.appendChild(el('p', { class: 'muted', style: 'font-size:13px;margin:0', text: 'ไม่พบใบจองที่ตรง (จับคู่ด้วยเบอร์โทร + วันเข้าพัก) — อาจยังไม่ได้ทำใบจอง' }));
  }
  slot.appendChild(box);
}

export function renderRegistrations(container) {
  _unsub.forEach(u => u()); _unsub = [];
  let filter = 'all';

  const searchInput = el('input', { type: 'search', placeholder: 'ค้นหาเบอร์ / ชื่อ / เลขแฟ้ม / รหัส', style: 'max-width:260px' });
  const statGrid = el('div', { class: 'stat-grid', style: 'margin-bottom:14px' });
  const segWrap = el('div', { class: 'reg-seg', style: 'margin-bottom:14px' });
  const listWrap = el('div', {});
  // .reg-page = ตัวจับของ CSS มือถือ (แท็บเลื่อนได้ · การ์ดแบบแอป · ปุ่มใหญ่) — คอมหน้าตาเดิม
  const page = el('div', { class: 'reg-page' });
  container.appendChild(page);
  page.appendChild(el('div', { class: 'page-title' }, [
    el('h1', { text: 'ข้อมูลลงทะเบียนเช็คอิน' }),
    el('span', { class: 'muted reg-src', style: 'font-size:13px', text: 'จากฟอร์ม perfectbkk.com/checkin.html' }),
  ]));
  page.appendChild(statGrid);
  page.appendChild(el('div', { class: 'toolbar reg-tools', style: 'margin-bottom:10px' }, [
    el('span', { class: 'reg-search-ico', html: icons.search }), searchInput,
  ]));
  page.appendChild(segWrap);
  page.appendChild(listWrap);

  // นับใบซ้ำ: เบอร์เดียวกัน + วันเข้าพักเดียวกัน (เฉพาะที่กรอกเบอร์)
  const dupeKeyOf = (f) => (regNorm(f.phone) && f.checkIn) ? regNorm(f.phone) + '|' + f.checkIn : null;
  function computeDupes() {
    const count = {};
    _forms.forEach(f => { const k = dupeKeyOf(f); if (k) count[k] = (count[k] || 0) + 1; });
    return count;
  }

  function drawStats() {
    const today = todayISO();
    const count = computeDupes();
    const dupeGroups = Object.values(count).filter(n => n > 1).length;
    const arrToday = _forms.filter(f => f.checkIn === today && getStay(f) !== 'cancelled').length;
    const staying = _forms.filter(f => effectiveBucket(f, today) === 'staying').length;
    const upcoming = _forms.filter(f => effectiveBucket(f, today) === 'upcoming').length;
    statGrid.innerHTML = '';
    [
      ['มาวันนี้', arrToday, icons.login, 'green', 'today'],
      ['กำลังพักอยู่', staying, icons.home, 'blue', 'staying'],
      ['รอเข้าพัก', upcoming, icons.calendar, 'orange', 'upcoming'],
      ['ส่งซ้ำ', dupeGroups, icons.copy, 'red', 'all'],
    ].forEach(([l, n, ico, color, jump]) => {
      const s = el('div', { class: `stat stat--${color}`, style: 'cursor:pointer' }, [
        el('div', { class: 'stat-ico', html: ico }),
        el('div', {}, [el('div', { class: 'n', text: String(n) }), el('div', { class: 'l', text: l })]),
      ]);
      s.onclick = () => { filter = jump; drawSeg(); drawList(); };
      statGrid.appendChild(s);
    });
  }

  function drawSeg() {
    segWrap.innerHTML = '';
    const tabs = [
      ['all', 'ทั้งหมด'], ['today', 'วันนี้'], ['staying', 'กำลังพัก'],
      ['upcoming', 'รอเข้าพัก'], ['past', 'เช็คเอาท์แล้ว'], ['cancelled', 'ยกเลิก'],
    ];
    segWrap.appendChild(el('div', { class: 'seg', style: 'flex-wrap:wrap' }, tabs.map(([k, lb]) => {
      const b = el('button', { class: 'seg-btn' + (filter === k ? ' active' : ''), text: lb });
      b.onclick = () => { filter = k; drawSeg(); drawList(); };
      return b;
    })));
  }

  function regCard(f, today, dupeN) {
    const isNew = (f.status || 'new') === 'new';
    const stay = getStay(f);
    const bucket = effectiveBucket(f, today);
    // ป้ายมุมขวาบน: ยังไม่กด (waiting) โชว์จังหวะเวลา · กดแล้วโชว์สถานะที่กด
    let topPill = null;
    if (stay === 'waiting') {
      const hint = stayHint(f, today, bucket);
      if (hint) topPill = { text: hint.text, cls: hint.cls };
    } else {
      const shown = bucket === 'past' ? 'checkedout' : stay; // กดเช็คอินไว้แต่เลยวันออกแล้ว
      topPill = { text: STAY_META[shown].label, cls: STAY_META[shown].pill };
    }
    const no = fileNoText(f);
    const card = el('div', { class: 'card day-guest' + (dupeN ? ' reg-dupe' : '') + (stay === 'cancelled' ? ' reg-cancelled' : ''), style: 'padding:16px 18px' }, [
      el('div', { class: 'li-head' }, [
        el('div', {}, [
          el('div', { class: 'reg-fno' + (no ? '' : ' none'), text: no || 'ยังไม่มีเลขแฟ้ม' }),
          el('strong', { text: f.name || '-' }),
          el('span', { class: 'muted', style: 'font-size:13px;margin-left:8px', text: f.phone || '' }),
        ]),
        el('div', { style: 'display:flex;gap:6px;align-items:center;flex-wrap:wrap;justify-content:flex-end' }, [
          topPill ? el('span', { class: 'pill ' + topPill.cls, text: topPill.text }) : null,
        ].filter(Boolean)),
      ]),
      el('div', { style: 'margin-top:6px;display:flex;gap:8px;align-items:center;flex-wrap:wrap' }, [
        el('span', { class: 'reg-ref', text: bookingRef(f) }),
        (() => { const c = stay !== 'cancelled' ? bookingChip(f) : null; return c ? el('span', { class: 'pill ' + c.cls, style: 'font-size:11px', text: c.text }) : null; })(),
        el('span', { class: 'pill ' + (isNew ? 'yellow' : 'green'), style: 'font-size:11px', text: isNew ? 'ยังไม่นำเข้า' : 'นำเข้าแล้ว' }),
        dupeN ? el('span', { class: 'pill red', style: 'font-size:11px', text: `⚠ ส่งซ้ำ ${dupeN} ใบ` }) : null,
        f.signedAt ? el('span', { class: 'pill green', style: 'font-size:11px', text: '✓ เซ็นรับแล้ว' }) : null,
        f.editedBy === 'customer' ? el('span', { class: 'pill blue', style: 'font-size:11px', text: 'ลูกค้าแก้ไขข้อมูล' }) : null,
      ].filter(Boolean)),
      el('div', { class: 'muted', style: 'font-size:13px;margin-top:4px', text:
        `เข้าพัก ${formatDateTH(f.checkIn)} → ${formatDateTH(f.checkOut)} · สัตว์ ${f.petCount || '?'} ตัว · ส่งเมื่อ ${f.submittedAt ? new Date(f.submittedAt).toLocaleString('th-TH') : '-'}` }),
      staleNote(f, bucket),
    ].filter(Boolean));
    card.onclick = () => openDetail(f);
    return card;
  }

  function drawList() {
    listWrap.innerHTML = '';
    const today = todayISO();
    const count = computeDupes();
    const dupeN = (f) => { const k = dupeKeyOf(f); return (k && count[k] > 1) ? count[k] : 0; };
    const q = searchInput.value.trim().toLowerCase();
    let forms = [..._forms].filter(f =>
      !q || `${fileNoText(f)} ${fileNoText(f).replace('-', '')} ${bookingRef(f)} ${f.name || ''} ${f.phone || ''} ${regNorm(f.phone)}`.toLowerCase().includes(q));
    if (filter !== 'all') forms = forms.filter(f => effectiveBucket(f, today) === filter);

    if (!forms.length) {
      listWrap.appendChild(el('div', { class: 'card' }, [
        el('p', { class: 'muted', style: 'padding:16px;text-align:center', text:
          q ? 'ไม่พบใบลงทะเบียนที่ตรงกับคำค้น'
            : (filter === 'all'
              ? 'ยังไม่มีใบลงทะเบียนเข้ามา — ลูกค้ากรอกฟอร์มบนเว็บแล้วจะเด้งมาที่นี่อัตโนมัติ'
              : 'ไม่มีใบในกลุ่มนี้') }),
      ]));
      return;
    }

    const grouped = {};
    forms.forEach(f => { const b = effectiveBucket(f, today); (grouped[b] = grouped[b] || []).push(f); });
    REG_GROUPS.forEach(g => {
      const arr = grouped[g.key];
      if (!arr || !arr.length) return;
      // เรียงในกลุ่ม: อดีต = ออกล่าสุดก่อน · อื่นๆ = วันเข้าพักใกล้ก่อน แล้วส่งล่าสุดก่อน
      arr.sort((a, b) => g.key === 'past'
        ? (b.checkOut || '').localeCompare(a.checkOut || '')
        : ((a.checkIn || '').localeCompare(b.checkIn || '') || (b.submittedAt || '').localeCompare(a.submittedAt || '')));
      listWrap.appendChild(el('div', { class: 'reg-ghead' }, [
        el('span', { class: 'ic', html: icons[g.icon] || '' }),
        el('span', { text: g.label }),
        el('span', { class: 'c', text: `· ${arr.length}` }),
      ]));
      arr.forEach(f => listWrap.appendChild(regCard(f, today, dupeN(f))));
    });
  }

  const draw = () => { drawStats(); drawSeg(); drawList(); };
  searchInput.oninput = drawList;

  _unsub.push(listen('checkinForms', arr => { _forms = arr; draw(); }, { orderBy: null }));
  _unsub.push(listen('customers', arr => { _customers = arr; }));
  _unsub.push(listen('bookings', arr => { _bookings = arr.map(computeBooking); _bookingsLoaded = true; draw(); }));
}

// กระดาษในแฟ้มไม่ตรงกับข้อมูลล่าสุดแล้ว (อาหาร/ยาอาจเปลี่ยน) → เตือนให้พิมพ์แทนใบเดิม · เช็คเอาท์/ยกเลิกแล้วไม่ต้องเตือน
function staleNote(f, bucket = effectiveBucket(f, todayISO())) {
  if (!printedStale(f) || bucket === 'past' || bucket === 'cancelled') return null;
  const btn = el('button', { class: 'btn', text: 'พิมพ์ใหม่ เลขเดิม' });
  btn.onclick = (e) => { e.stopPropagation(); printRegistration(f); };
  return el('div', { class: 'reg-stale' }, [
    el('span', {}, [el('b', { text: 'ข้อมูลเปลี่ยนหลังพิมพ์' }), document.createTextNode(' ใบในแฟ้มเป็นข้อมูลเก่า')]), btn,
  ]);
}

const editedText = (f, withWho) => {
  const who = f.editedBy === 'customer' ? 'ลูกค้า' : 'ร้าน' + (withWho && f.editedBy?.includes('@') ? ` (${f.editedBy})` : '');
  return `แก้ไขล่าสุดโดย${who} เมื่อ ${new Date(f.editedAt).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' })}`;
};

// ── รายละเอียดใบลงทะเบียน ──
function openDetail(f) {
  const d = parseRaw(f);
  const owner = d.owner || {};
  const stay = d.stay || {};
  const pets = d.pets || [];

  const wrap = el('div', {});
  wrap.appendChild(el('h2', { text: `ใบลงทะเบียน — ${owner.fullname || f.name || '-'}` }));
  if (f.fileNo) wrap.appendChild(el('p', { class: 'reg-fno', text: `เลขแฟ้ม ${fileNoText(f)}` }));
  const stale = staleNote(f);
  if (stale) wrap.appendChild(stale);
  const editBtn = el('button', { class: 'btn', text: 'แก้ไขข้อมูล' });
  wrap.appendChild(el('div', { class: 'row', style: 'align-items:center;margin-bottom:12px' }, [
    editBtn,
    f.editedAt ? el('span', { class: 'muted', style: 'font-size:12px;flex:1', text: editedText(f, true)
      + (f.importedAt && f.status !== 'imported' ? ' · โปรไฟล์ลูกค้ายังเป็นข้อมูลเดิม กด "นำเข้าลูกค้า & สัตว์เลี้ยง" เพื่ออัปเดต' : '') }) : null,
  ]));

  // เจ้าของ
  const ownerBox = el('div', { class: 'lineitem' }, [
    el('div', { class: 'li-head' }, [el('strong', { text: 'ข้อมูลเจ้าของ' })]),
  ]);
  Object.entries(OWNER_LABELS).forEach(([k, label]) => {
    if (!owner[k]) return;
    ownerBox.appendChild(el('div', { class: 'cc-row' }, [
      el('span', { class: 'k', text: label }), el('span', { class: 'v', text: fmtVal(owner[k]) }),
    ]));
  });
  wrap.appendChild(ownerBox);

  // ใบจองที่เชื่อมโยง (เติมเนื้อหาหลังเปิด modal — ปุ่มผูก/ยกเลิกต้องอ้าง m)
  const bookingSlot = el('div', {});
  wrap.appendChild(bookingSlot);

  // การเข้าพัก
  wrap.appendChild(el('div', { class: 'lineitem' }, [
    el('div', { class: 'li-head' }, [el('strong', { text: 'การเข้าพัก' })]),
    el('div', { class: 'cc-row' }, [el('span', { class: 'k', text: 'Check-in' }), el('span', { class: 'v', text: `${formatDateTH(stay.checkin)} ${stay.checkinTime || ''}` })]),
    el('div', { class: 'cc-row' }, [el('span', { class: 'k', text: 'Check-out' }), el('span', { class: 'v', text: `${formatDateTH(stay.checkout)} ${stay.checkoutTime || ''}` })]),
    stay.specialRequest ? el('div', { class: 'cc-row' }, [el('span', { class: 'k', text: 'คำขอพิเศษ' }), el('span', { class: 'v', text: stay.specialRequest })]) : null,
  ].filter(Boolean)));

  // สัตว์แต่ละตัว — จัดกลุ่มเป็นหมวด + เน้นจุดสำคัญ
  const hasVal = (v) => !(v == null || v === '' || (Array.isArray(v) && !v.length));
  pets.forEach((p, i) => {
    const cat = isCat(p.species);
    const box = el('div', { class: 'lineitem pet-detail' }, [
      el('div', { class: 'li-head' }, [
        el('span', { class: `pet-chip pet-${cat ? 'cat' : 'dog'} pet-chip-lg`, html: `${cat ? icons.cat : icons.dog} ${escapeHtml(p.name || `ตัวที่ ${i + 1}`)}` }),
      ]),
    ]);

    const shown = new Set(['name']);
    const rowFor = (k) => {
      const v = p[k];
      if (!hasVal(v)) return null;
      shown.add(k);
      const val = k === 'vaccineDate' ? formatDateTH(v) : fmtVal(v);
      const critical = PET_CRITICAL.has(k);
      return el('div', { class: 'cc-row' + (critical ? ' cc-row-critical' : '') }, [
        el('span', { class: 'k', text: PET_LABELS[k] || k }),
        el('span', { class: 'v', style: 'white-space:normal;max-width:60%', text: val }),
      ]);
    };

    PET_SECTIONS.forEach(sec => {
      const rows = sec.keys.map(rowFor).filter(Boolean);
      if (!rows.length) return;
      box.appendChild(el('div', { class: `reg-sec reg-sec-${sec.color}`, text: sec.title }));
      rows.forEach(r => box.appendChild(r));
    });
    // ฟิลด์อื่นที่ไม่อยู่ในหมวด (กันข้อมูลตกหล่นเมื่อฟอร์มเพิ่มฟิลด์ใหม่)
    const extra = Object.keys(p).filter(k => !shown.has(k)).map(rowFor).filter(Boolean);
    if (extra.length) {
      box.appendChild(el('div', { class: 'reg-sec reg-sec-grey', text: 'อื่นๆ' }));
      extra.forEach(r => box.appendChild(r));
    }
    wrap.appendChild(box);
  });

  // เอกสาร & ลายเซ็นที่ลูกค้าแนบมาจากลิงก์ (checkin.html) — รูปเก็บแยก โหลดตอนเปิดใบ
  const docsSlot = el('div', {});
  wrap.appendChild(docsSlot);
  withPhotos(f).then(fp => { const docs = onlineDocsBox(fp); if (docs) docsSlot.replaceWith(docs); })
    .catch(e => { console.error(e); docsSlot.textContent = 'โหลดรูปไม่สำเร็จ'; });

  if (d.consent?.agreed) {
    wrap.appendChild(el('p', { class: 'muted', style: 'font-size:12px', text: `ยอมรับเงื่อนไขแล้ว · ลงชื่อ: ${d.consent.signName || '-'} · ส่งเมื่อ ${d.submittedAt || '-'}` }));
  }

  // สถานะเซ็นรับ (ถ้าเซ็นบนจอมาแล้ว)
  if (f.signedAt) {
    wrap.appendChild(el('p', { class: 'muted', style: 'font-size:12px;margin-top:8px', text:
      `✓ เซ็นรับทราบบนจอแล้ว เมื่อ ${new Date(f.signedAt).toLocaleString('th-TH')}` }));
  }

  // ปุ่ม
  const signBtn = el('button', { class: 'btn', html: icons.check + (f.signedOnlineAt ? ' เซ็นฝั่งพี่เลี้ยง' : ' เซ็นบนจอ') });
  const pdfBtn = el('button', { class: 'btn', html: icons.download + ' บันทึก PDF' });
  const printBtn = el('button', { class: 'btn', html: icons.print + ' พิมพ์ใบยืนยัน' });
  const importBtn = el('button', { class: 'btn primary', html: icons.users + ' นำเข้าลูกค้า & สัตว์เลี้ยง' });
  const delBtn = el('button', { class: 'btn danger', html: icons.trash + ' ลบใบนี้' });
  wrap.appendChild(el('div', { class: 'row', style: 'justify-content:flex-end;margin-top:14px;gap:8px;flex-wrap:wrap' }, [delBtn, signBtn, pdfBtn, printBtn, importBtn]));

  const m = openModal(wrap);
  fillBookingSection(bookingSlot, f, m);

  editBtn.onclick = async () => {
    const { openRegistrationEditor } = await import('./registration-edit.js');
    m.close();
    openRegistrationEditor(f, { OWNER_LABELS, PET_LABELS, PET_SECTIONS }, openDetail);
  };
  printBtn.onclick = () => printRegistration(f);
  pdfBtn.onclick = () => {
    toast('เลือกปลายทาง "บันทึกเป็น PDF" ในหน้าต่างที่เปิดขึ้น');
    printRegistration(f);
  };
  signBtn.onclick = async () => { m.close(); openSignPad(await withPhotos(f), d); };
  importBtn.onclick = async () => {
    await importToCustomer(f, d);
    m.close();
  };
  delBtn.onclick = async () => {
    if (!await confirmDialog('ลบใบลงทะเบียนนี้?', { danger: true, okText: 'ลบ' })) return;
    await remove('checkinForms', f.id); m.close(); toast('ลบแล้ว');
  };
}

// ── รูปบัตร/รูปน้อง/ลายเซ็นจากลิงก์ลงทะเบียน ──
const petPhotosOf = (f) => Array.isArray(f.petPhotos) ? f.petPhotos.filter(Boolean) : [];
const signedOnlineText = (f) => f.signedOnlineAt ? new Date(f.signedOnlineAt).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' }) : '';

// กล่องในหน้ารายละเอียด — แตะรูปเพื่อดูเต็มจอ
function onlineDocsBox(f) {
  const pets = petPhotosOf(f);
  if (!f.idPhoto && !pets.length && !f.signOwner && !f.idPhotoPurgedAt) return null;
  const zoom = (src, alt) => { const b = el('button', { type: 'button', class: 'reg-thumb', 'aria-label': `ดู${alt}เต็มจอ` }, [el('img', { src, alt })]);
    b.onclick = () => openModal(el('img', { src, alt, class: 'reg-full' })); return b; };
  const box = el('div', { class: 'lineitem' }, [
    el('div', { class: 'li-head' }, [el('strong', { text: 'เอกสาร & ลายเซ็น (ลูกค้าแนบทางออนไลน์)' }),
      f.signedOnlineAt ? el('span', { class: 'pill green', text: 'เซ็นออนไลน์แล้ว' }) : null].filter(Boolean)),
  ]);
  const thumbs = [
    f.idPhoto ? zoom(f.idPhoto, 'รูปบัตรประชาชน') : null,
    ...pets.map((src, i) => zoom(src, `รูปน้องรูปที่ ${i + 1}`)),
  ].filter(Boolean);
  if (thumbs.length) box.appendChild(el('div', { class: 'reg-thumbs' }, thumbs));
  if (f.idPhotoPurgedAt) box.appendChild(el('div', { class: 'muted', style: 'font-size:12px;margin-top:6px', text: 'ลบสำเนาบัตรประชาชนแล้ว (ครบ 90 วันหลังเช็คเอาท์)' }));
  if (f.signOwner) box.appendChild(el('div', { class: 'reg-sig' }, [
    el('img', { src: f.signOwner, alt: 'ลายเซ็นเจ้าของ' }),
    el('small', { text: f.signedOnlineAt ? `เซ็นเมื่อ ${signedOnlineText(f)}` : '' }),
  ]));
  return box;
}

// ลบเฉพาะรูปบัตรของใบที่เช็คเอาท์เกิน 90 วัน (PDPA) — ลายเซ็น/รูปน้อง/ข้อมูลเก็บเป็นประวัติ
// ทำงานเบื้องหลังเมื่อมีคนเปิดแอป (แบบเดียวกับการเก็บกวาด roomHolds ใน public-availability.js)
export const ID_PHOTO_KEEP_DAYS = 90;
const hasIdPhoto = (f) => !!(f.idPhoto || f.photoKeys?.includes('idPhoto'));
export function idPhotoExpired(f, today = todayISO()) {
  const out = f.checkOut || parseRaw(f).stay?.checkout || '';
  return !!(hasIdPhoto(f) && out && addDaysISO(out, ID_PHOTO_KEEP_DAYS) < today);
}

// ── รูป/ลายเซ็นเก็บแยกที่ checkinPhotos/{id เดียวกับใบ} ──
// ใบเช็คอินถูกโหลดทั้งหมดทุกครั้งที่ล็อกอิน · รูปฝังในใบ = หลาย MB → มือถือช้า/ค้าง
// ฟอร์มบนเว็บยังส่งรูปมากับใบ → แอปย้ายออกให้เอง · ใบเก็บแค่ photoKeys (มีรูปอะไรบ้าง)
const PHOTO_FIELDS = ['petPhotos', 'idPhoto', 'signOwner', 'signStaff', 'intakePhoto'];
const filled = (v) => Array.isArray(v) ? v.some(Boolean) : !!v;
export const hasInlinePhotos = (f) => PHOTO_FIELDS.some(k => filled(f[k]));
// ใบ + รูป (สำหรับหน้ารายละเอียด/พิมพ์/เซ็น) — ไม่แก้ f เดิม กันรูปถูกเซฟกลับเข้าใบ
export async function withPhotos(f) {
  if (!f.photoKeys?.length) return f;
  const p = await getOne('checkinPhotos', f.id);
  return { ...f, ...(p || {}), id: f.id };
}
// เขียนรูปลงที่ใหม่ให้สำเร็จก่อน แล้วค่อยล้างออกจากใบ → ไม่มีรูปหายแม้หลุดกลางทาง
export async function storePhotos(f, photos) {
  const keys = PHOTO_FIELDS.filter(k => filled(photos[k]));
  if (!keys.length) return;
  await save('checkinPhotos', { id: f.id, ...Object.fromEntries(keys.map(k => [k, photos[k]])) });
  const photoKeys = [...new Set([...(f.photoKeys || []), ...keys])];
  await save('checkinForms', { id: f.id, photoKeys, ...Object.fromEntries(keys.map(k => [k, null])) });
}
const _moving = new Set();
let _cleanupStarted = false;
export function startIdPhotoCleanup() {
  if (_cleanupStarted) return;
  _cleanupStarted = true;
  listen('checkinForms', async arr => {
    // ใบแก้ไขที่ลูกค้าส่งมา → รวมเข้าใบเดิม (รูปไปพร้อมกัน จึงไม่ผ่านการย้ายรูปข้างล่าง)
    if (arr.some(f => f.editOf)) import('./registration-edit.js').then(m => m.applyCustomerEdits(arr)).catch(console.error);
    for (const f of arr.filter(f => !f.editOf && hasInlinePhotos(f) && !_moving.has(f.id))) {
      _moving.add(f.id);
      try { await storePhotos(f, f); } catch (e) { console.warn('ย้ายรูปออกจากใบไม่สำเร็จ', f.id, e); }
      finally { _moving.delete(f.id); }
    }
    // ลบรูปบัตรที่ครบ 90 วัน (เฉพาะใบที่ย้ายรูปแล้ว — ใบที่ยังไม่ย้ายรอรอบหน้า)
    for (const f of arr.filter(f => !hasInlinePhotos(f) && idPhotoExpired(f))) {
      try {
        await save('checkinPhotos', { id: f.id, idPhoto: null });
        await save('checkinForms', { id: f.id, photoKeys: f.photoKeys.filter(k => k !== 'idPhoto'), idPhotoPurgedAt: Date.now() });
      } catch (e) { console.warn('ลบรูปบัตรไม่สำเร็จ', e); }
    }
  }, { orderBy: null, synced: true });
}

// พิมพ์ใบยืนยันเข้าพัก (ให้ลูกค้าเซ็นรับทราบ) — ทุกปุ่มพิมพ์ต้องผ่านตรงนี้ เพราะเป็นจุดออกเลขแฟ้ม
let _printing = false;
export async function printRegistration(form) {
  if (_printing) return; // กดซ้ำระหว่างรอเน็ต = เปิดใบซ้อน
  _printing = true;
  try {
    let latest = form;
    try {
      const wait = new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 8000));
      latest = await Promise.race([issueFileNo(form.id), wait]) || form; // ได้ใบล่าสุดจากเซิร์ฟเวอร์มาพิมพ์ด้วย
    } catch (e) { // ออกเลขไม่ได้ต้องยังพิมพ์รับน้องเข้าพักได้
      console.error(e);
      if (!form.fileNo) toast('ออกเลขแฟ้มไม่ได้ ใบนี้จะเว้นช่องเลขไว้ · ต่อเน็ตแล้วพิมพ์ใหม่เพื่อรับเลข', 5000);
    }
    const f = await withPhotos(latest);
    const revised = !!f.printedRev || printedStale(f);
    const opts = { signOwner: f.signOwner, signStaff: f.signStaff, intakePhoto: f.intakePhoto, signedAt: f.signedAt, revised };
    printSheet(buildRegSheet(f, parseRaw(f), opts), {
      filename: `ใบยืนยันเข้าพัก-${bookingRef(f)}`,
      // จำว่ากระดาษใบล่าสุดพิมพ์จากข้อมูลชุดไหน — ไม่ await เพราะเน็ตถูกตัดอยู่ ส่งเองตอนปิดใบ
      onPrint: () => { save('checkinForms', { id: f.id, printedKey: printKey(f), printedRev: revised }).catch(console.error); },
    });
  } finally { _printing = false; }
}

// ── ใบยืนยันข้อมูลการเข้าพัก (พิมพ์ให้ลูกค้า + พี่เลี้ยงเซ็นตอนรับเข้า) ──
// ใช้คลาส .intake-* ร่วมกับใบรับฝาก → พิมพ์ผ่าน @media print เดิมได้เลย
// opts.signOwner / opts.signStaff / opts.intakePhoto = data-URL รูป (โหมดเซ็นดิจิทัล) ถ้ามี
// กรอบการดูแลของน้อง 1 ตัวบนสุดของใบ → คืน keys ที่แสดงแล้ว ใบส่วนล่างจะได้ไม่ซ้ำ
const CARE_RISK = /ไม่ชอบสัตว์อื่น|ก้าวร้าว|โรคประจำตัว|การรักษา/; // ตัวเลือกในฟอร์มที่พี่เลี้ยงต้องระวัง
function careBox(p, i) {
  const keys = ['meals', 'feedTime', 'amount', 'food', 'foodBrand', 'medication', 'supplements', 'allergyFlag', 'allergyList',
    'disease', 'stressTriggers', 'behaviors', 'behaviorNote'];
  const big = (label, v) => el('div', {}, [el('small', { text: label }), el('div', { class: 'big', text: v || 'ลูกค้าไม่ได้ระบุ' })]);
  const line = (label, v) => el('div', { class: 'care-l' + (isNone(v) ? '' : ' warn') }, [el('b', { text: label }), el('span', { text: v })]);
  const med = (k, tag) => {
    const v = fmtVal(p[k]).trim();
    return v && !isNone(v) ? el('div', { class: 'care-med' }, [el('b', { text: tag }), el('span', { class: 'big', text: v })])
      : el('div', { class: 'care-none', text: `${PET_LABELS[k]}: ${v || 'ลูกค้าไม่ได้ระบุ'}` });
  };
  const foods = [p.food, p.foodBrand].map(fmtVal).filter(Boolean).join(' · ');
  const risky = ['health', 'temperament', 'socialize'].filter(k => CARE_RISK.test(fmtVal(p[k])));
  const allergy = fmtVal(p.allergyList).trim() || fmtVal(p.allergyFlag);
  const box = el('div', { class: 'care' }, [
    el('h3', { html: `${isCat(p.species) ? icons.cat : icons.dog} ${escapeHtml(p.name || `สัตว์ตัวที่ ${i + 1}`)}` }),
    el('div', { class: 'care-b' }, [
      el('div', { class: 'care-f' }, [
        big(`เวลาให้อาหาร${p.meals ? ` (${fmtVal(p.meals)})` : ''}`, fmtVal(p.feedTime)),
        big('ปริมาณต่อมื้อ', fmtVal(p.amount)),
      ]),
      foods ? el('div', { class: 'care-l' }, [el('b', { text: 'อาหาร' }), el('span', { text: foods })]) : null,
      med('medication', 'มียา'),
      med('supplements', 'ยา/วิตามิน'),
      line('แพ้/ห้ามกิน', allergy || 'ลูกค้าไม่ได้ระบุ'),
      ...[...risky, 'disease', 'stressTriggers', 'behaviors', 'behaviorNote'].filter(k => fmtVal(p[k]).trim())
        .map(k => line(PET_LABELS[k], fmtVal(p[k]))),
    ].filter(Boolean)),
  ]);
  return { box, keys: [...keys, ...risky] };
}

function buildRegSheet(f, d, opts = {}) {
  const owner = d.owner || {};
  const stay = d.stay || {};
  const pets = d.pets || [];
  const s = getSettings();
  const ref = bookingRef(f);
  const hasVal = (v) => !(v == null || v === '' || (Array.isArray(v) && !v.length));
  const irow = (k, v, crit) => el('div', { class: 'intake-row' + (crit ? ' crit' : '') }, [
    el('span', { class: 'k', text: k }),
    el('span', { class: 'v', text: hasVal(v) ? fmtVal(v) : '-' }),
  ]);

  const sheet = el('div', { class: 'intake-sheet', id: 'intake-print' });

  // ── หัวกระดาษ + รหัสจอง + QR (สแกนค้นหาเร็ว) ──
  let qrHtml = '';
  try { qrHtml = qrSVG(ref, { size: 96, margin: 1 }); } catch (e) { qrHtml = ''; }
  sheet.appendChild(el('div', { class: 'intake-head' }, [
    el('div', { class: 'intake-brand' }, [
      el('span', { class: 'intake-logo', html: brandLogo }),
      el('div', {}, [
        el('div', { class: 'intake-shop', text: s?.shopInfo?.name || 'Perfect Pet House' }),
        el('div', { class: 'intake-sub', text: 'ใบยืนยันข้อมูลการเข้าพัก · Check-in Confirmation' }),
      ]),
    ]),
    el('div', { class: 'intake-meta intake-meta-qr' }, [
      qrHtml ? el('div', { class: 'reg-qr', html: qrHtml }) : null,
      el('div', {}, [
        el('div', { class: 'reg-no', text: fileNoText(f) || 'เลขแฟ้ม ..........' }),
        el('div', { class: 'reg-no-ref', text: ref }),
        el('div', { class: 'reg-no-stay', text: `เข้าพัก ${formatDateTH(stay.checkin)} – ${formatDateTH(stay.checkout)}` }),
        el('div', { text: `วันที่พิมพ์: ${formatDateTH(new Date().toISOString().slice(0, 10))}` }),
      ]),
    ].filter(Boolean)),
  ]));

  if (opts.revised) sheet.appendChild(el('div', { class: 'reg-rev' }, [
    el('b', { text: 'ฉบับแก้ไข' }),
    el('span', { text: `${f.editedAt ? `${f.editedBy === 'customer' ? 'ลูกค้า' : 'ร้าน'}แก้ข้อมูลเมื่อ ${new Date(f.editedAt).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' }).replace(',', '')} น. ` : ''}ใช้ใบนี้แทนใบเดิม${f.fileNo ? `เลข ${fileNoText(f)}` : ''}` }),
  ]));

  // ── สิ่งที่พี่เลี้ยงต้องรู้ก่อน: อาหาร ยา ข้อควรระวัง ของน้องแต่ละตัว + คำขอพิเศษ ──
  const caredKeys = pets.map((p, i) => {
    const { box, keys } = careBox(p, i);
    sheet.appendChild(box);
    return keys;
  });
  if (hasVal(stay.specialRequest)) sheet.appendChild(el('div', { class: 'care-req' }, [
    el('b', { text: 'คำขอพิเศษจากลูกค้า' }), el('span', { text: stay.specialRequest }),
  ]));

  // ── ข้อมูลเจ้าของ ──
  const ownerBox = el('div', { class: 'intake-box' }, [el('h3', { text: 'ข้อมูลเจ้าของ' })]);
  Object.entries(OWNER_LABELS).forEach(([k, label]) => {
    if (hasVal(owner[k])) ownerBox.appendChild(irow(label, owner[k]));
  });
  sheet.appendChild(ownerBox);

  // ── การเข้าพัก ──
  const stayBox = el('div', { class: 'intake-box' }, [el('h3', { text: 'การเข้าพัก' })]);
  stayBox.appendChild(irow('Check-in', `${formatDateTH(stay.checkin)} ${stay.checkinTime || ''}`.trim()));
  stayBox.appendChild(irow('Check-out', `${formatDateTH(stay.checkout)} ${stay.checkoutTime || ''}`.trim()));
  sheet.appendChild(stayBox);

  // ── ข้อมูลสัตว์แต่ละตัว ส่วนที่ไม่ได้อยู่ในกรอบบนสุด ──
  pets.forEach((p, i) => {
    const cat = isCat(p.species);
    const box = el('div', { class: 'intake-box reg-rest' }, [
      el('h3', { html: `${cat ? icons.cat : icons.dog} ${escapeHtml(p.name || `สัตว์ตัวที่ ${i + 1}`)}` }),
    ]);
    const shown = new Set(['name', ...caredKeys[i]]);
    PET_SECTIONS.forEach(sec => {
      const rows = sec.keys.filter(k => hasVal(p[k]) && !shown.has(k)).map(k => {
        shown.add(k);
        const val = k === 'vaccineDate' ? formatDateTH(p[k]) : fmtVal(p[k]);
        return irow(PET_LABELS[k] || k, val, PET_CRITICAL.has(k));
      });
      if (!rows.length) return;
      box.appendChild(el('div', { class: `reg-sec reg-sec-${sec.color}`, text: sec.title }));
      rows.forEach(r => box.appendChild(r));
    });
    const extra = Object.keys(p).filter(k => !shown.has(k) && hasVal(p[k]));
    if (extra.length) {
      box.appendChild(el('div', { class: 'reg-sec reg-sec-grey', text: 'อื่นๆ' }));
      extra.forEach(k => box.appendChild(irow(PET_LABELS[k] || k, fmtVal(p[k]))));
    }
    sheet.appendChild(box);
  });

  // ── รูปน้อง & บัตรประชาชน (ลูกค้าแนบจากลิงก์) · บัตรมีลายน้ำกันนำสำเนาไปใช้ที่อื่น ──
  const onlinePets = petPhotosOf(f);
  if (f.idPhoto || onlinePets.length || f.idPhotoPurgedAt) {
    const cell = (src, cap, wm) => el('div', { class: 'reg-print-ph' + (wm ? ' id' : '') }, [
      el('img', { src, alt: cap }),
      wm ? el('div', { class: 'reg-wm' }, [el('span', { html: `ใช้เพื่อการเข้าพักครั้งนี้เท่านั้น<br>${escapeHtml(ref)}` })]) : null,
      el('div', { class: 'cap', text: cap }),
    ].filter(Boolean));
    const firstPet = pets.length === 1 ? (pets[0].name || 'รูปน้อง') : 'รูปน้อง';
    sheet.appendChild(el('div', { class: 'intake-box' }, [
      el('h3', { class: 'reg-print-h' }, [el('span', { text: 'รูปน้อง & บัตรประชาชน' }), el('small', { text: 'แนบโดยลูกค้าทางออนไลน์' })]),
      el('div', { class: 'reg-print-photos' }, [
        f.idPhoto ? cell(f.idPhoto, 'บัตรประชาชนผู้ฝาก', true)
          : f.idPhotoPurgedAt ? el('div', { class: 'intake-photo-blank', text: 'ลบสำเนาบัตรแล้ว (ครบ 90 วัน)' }) : null,
        ...onlinePets.slice(0, 3).map(src => cell(src, firstPet)),
      ].filter(Boolean)),
    ]));
  }

  // ── เช็คลิสต์รับเข้า (พนักงานกรอกตอนลูกค้ามาถึงจริง) ──
  const checkBox = el('div', { class: 'intake-box' }, [el('h3', { text: 'บันทึกตอนรับเข้า (เจ้าหน้าที่กรอก)' })]);
  checkBox.appendChild(el('div', { class: 'intake-check-fill' }, [
    el('span', { text: 'น้ำหนักจริง' }), el('span', { class: 'blank' }), el('span', { text: 'กก.' }),
    el('span', { text: 'สภาพร่างกายโดยรวม' }), el('span', { class: 'blank grow' }),
  ]));
  checkBox.appendChild(el('div', { class: 'intake-check-note', text: 'ของที่ลูกค้าฝากมาด้วย:' }));
  const grid = el('div', { class: 'intake-check-grid' });
  INTAKE_CHECK_ITEMS.forEach(it => grid.appendChild(el('div', { class: 'intake-check-line' }, [
    el('span', { class: 'box', text: '☐' }), el('span', { text: it }),
  ])));
  checkBox.appendChild(grid);
  sheet.appendChild(checkBox);

  // ── ภาพสัตว์ตอนรับเข้า (แสดงเฉพาะใบที่แนบรูปตอนเซ็นบนจอ · ไม่มีรูปไม่ต้องเว้นช่องว่าง) ──
  if (opts.intakePhoto) {
    sheet.appendChild(el('div', { class: 'intake-box' }, [
      el('h3', { text: 'ภาพสัตว์ตอนรับเข้า' }),
      el('div', { class: 'intake-photo' }, [
        el('img', { src: opts.intakePhoto, alt: 'ภาพสัตว์ตอนรับเข้า' }),
      ]),
    ]));
  }

  // ── กฎระเบียบ/ข้อตกลง (verbatim จาก config-shop.js) ──
  const termsBox = el('div', { class: 'intake-box intake-terms' }, [
    el('h3', { text: 'กฎระเบียบและนโยบายการเข้าพัก' }),
  ]);
  INTAKE_TERMS.forEach(sec => {
    termsBox.appendChild(el('h4', { text: sec.title }));
    termsBox.appendChild(el('ul', {}, sec.items.map(t => el('li', { text: t }))));
  });
  termsBox.appendChild(el('h4', { text: 'ข้าพเจ้ายืนยันและยินยอมว่า' }));
  termsBox.appendChild(el('ul', {}, INTAKE_CONSENT.map(t => el('li', { text: t }))));
  sheet.appendChild(termsBox);

  if (f.signedOnlineAt) {
    sheet.appendChild(el('div', { class: 'reg-print-accept', text:
      `ลูกค้ายอมรับกฎระเบียบและนโยบายการเข้าพักทางออนไลน์แล้ว เมื่อ ${signedOnlineText(f)}${f.consentPdpa ? ' · ยินยอมให้เก็บสำเนาบัตร (ลบอัตโนมัติ 90 วันหลังเช็คเอาท์)' : ''}` }));
  }

  // ลูกค้าแก้เอง = เซ็นใหม่แล้ว · ร้านแก้ = ลายเซ็นเดิมเซ็นกับข้อมูลก่อนแก้ ต้องบอกไว้ในเอกสาร
  if (f.editedAt && f.editedBy !== 'customer') sheet.appendChild(el('div', { class: 'reg-print-accept', text: editedText(f) }));

  // ── ข้อความยืนยันเหนือช่องเซ็น ──
  sheet.appendChild(el('p', { class: 'intake-confirm', text:
    'ข้าพเจ้าได้ตรวจสอบข้อมูลข้างต้นแล้ว และยืนยันว่าข้อมูลทั้งหมดถูกต้องตรงตามความเป็นจริง' }));

  // ── ช่องเซ็น 2 ฝ่าย (ฝังภาพลายเซ็นถ้าเซ็นบนจอมาแล้ว) ──
  const signedDate = opts.signedAt ? formatDateTH(new Date(opts.signedAt).toISOString().slice(0, 10)) : null;
  // ลูกค้าเซ็นออนไลน์ → วันที่ฝั่งเจ้าของคือเวลาที่เซ็นในลิงก์ ไม่ใช่เวลาที่พี่เลี้ยงเซ็น
  const signBlock = (img, label, date, badge) => el('div', { class: 'intake-sign' }, [
    img
      ? el('div', { class: 'sign-line has-img' }, [el('img', { class: 'sign-img', src: img, alt: label })])
      : el('div', { class: 'sign-line' }),
    el('div', { class: 'sign-label', text: label }),
    badge ? el('div', { class: 'reg-sign-badge', text: badge })
      : el('div', { class: 'sign-date', text: date ? `วันที่ ${date}` : 'วันที่ ......... / ......... / .........' }),
  ]);
  const ownerOnline = !!(f.signedOnlineAt && opts.signOwner === f.signOwner);
  sheet.appendChild(el('div', { class: 'intake-signs' }, [
    signBlock(opts.signOwner, `ลงชื่อเจ้าของสัตว์เลี้ยง${owner.fullname ? ` (${owner.fullname})` : ''}`,
      ownerOnline ? null : (opts.signOwner ? signedDate : null), ownerOnline ? `เซ็นออนไลน์ ${signedOnlineText(f)}` : null),
    signBlock(opts.signStaff, 'ลงชื่อพี่เลี้ยง / เจ้าหน้าที่ผู้รับเข้า', opts.signStaff ? signedDate : null),
  ]));

  sheet.appendChild(el('div', { class: 'intake-foot', text:
    `${s?.shopInfo?.name || 'Perfect Pet House'}${s?.shopInfo?.phone ? ` · โทร ${s.shopInfo.phone}` : ''} · ${s?.shopInfo?.note || 'Check-in 9:00–18:00 · Check-out 14:00'}` }));

  return sheet;
}

// ── แผ่นเซ็นบนจอ (canvas) — คืน object ควบคุม 1 ช่อง ──
function attachSignaturePad(canvas) {
  const ctx = canvas.getContext('2d');
  let drawing = false, dirty = false, last = null;
  const initSize = () => {
    const rect = canvas.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.floor((rect.width || 300) * ratio));
    canvas.height = Math.max(1, Math.floor((rect.height || 120) * ratio));
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.lineWidth = 2.2; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#111';
  };
  const pos = (e) => {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  const start = (e) => { e.preventDefault(); drawing = true; last = pos(e); if (canvas.setPointerCapture && e.pointerId != null) try { canvas.setPointerCapture(e.pointerId); } catch (x) {} };
  const move = (e) => { if (!drawing) return; e.preventDefault(); const p = pos(e); ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke(); last = p; dirty = true; };
  const end = () => { drawing = false; };
  canvas.addEventListener('pointerdown', start);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointerleave', end);
  return {
    initSize,
    isEmpty: () => !dirty,
    clear: () => { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.restore(); dirty = false; },
    dataURL: () => dirty ? canvas.toDataURL('image/png') : null,
  };
}

// ย่อรูปก่อนเก็บ (กันไฟล์ใหญ่เกินขีดจำกัด Firestore) → data-URL JPEG
function readPhotoScaled(file, cb) {
  const rd = new FileReader();
  rd.onload = () => {
    const img = new Image();
    img.onload = () => {
      const max = 900; let w = img.width, h = img.height;
      if (Math.max(w, h) > max) { const sc = max / Math.max(w, h); w = Math.round(w * sc); h = Math.round(h * sc); }
      const cv = el('canvas'); cv.width = w; cv.height = h;
      cv.getContext('2d').drawImage(img, 0, 0, w, h);
      cb(cv.toDataURL('image/jpeg', 0.7));
    };
    img.src = rd.result;
  };
  rd.readAsDataURL(file);
}

// ── เซ็นรับทราบบนจอ (แท็บเล็ต): ลายเซ็น 2 ฝ่าย + รูปตอนรับเข้า → เก็บไฟล์ + พิมพ์ ──
function openSignPad(f, d) {
  const wrap = el('div', {});
  wrap.appendChild(el('h2', { text: `เซ็นรับทราบ — ${(d.owner && d.owner.fullname) || f.name || '-'}` }));
  wrap.appendChild(el('p', { class: 'muted', style: 'font-size:12px', text: `รหัสจอง ${bookingRef(f)} · เซ็นเพื่อยืนยันว่าข้อมูลถูกต้อง` }));

  // แนบรูปสัตว์ตอนรับเข้า (ไม่บังคับ)
  let photoData = f.intakePhoto || null;
  const photoPreview = el('div', { class: 'sign-photo-preview' });
  const renderPhoto = () => { photoPreview.innerHTML = ''; if (photoData) photoPreview.appendChild(el('img', { src: photoData, alt: 'ภาพสัตว์' })); };
  renderPhoto();
  const photoInput = el('input', { type: 'file', accept: 'image/*', capture: 'environment', style: 'display:none' });
  const photoBtn = el('button', { class: 'btn', type: 'button', html: icons.image + ' แนบรูปสัตว์ตอนรับเข้า' });
  photoBtn.onclick = () => photoInput.click();
  photoInput.onchange = () => { const file = photoInput.files[0]; if (file) readPhotoScaled(file, url => { photoData = url; renderPhoto(); }); };
  wrap.appendChild(el('div', { style: 'margin-top:12px' }, [photoBtn, photoInput, photoPreview]));

  // ลายเซ็น 2 ช่อง
  // ลูกค้าเซ็นออนไลน์มาแล้ว → แสดงลายเซ็นเดิม ไม่ให้เซ็นทับ เหลือช่องพี่เลี้ยงช่องเดียว
  const ownerOnline = !!(f.signOwner && f.signedOnlineAt);
  const ownerCanvas = el('canvas', { class: 'sign-pad' });
  const staffCanvas = el('canvas', { class: 'sign-pad' });
  const ownerPad = ownerOnline ? { initSize() {}, dataURL: () => null, clear() {} } : attachSignaturePad(ownerCanvas);
  const staffPad = attachSignaturePad(staffCanvas);
  const clearBtn = (pad) => { const b = el('button', { class: 'btn', type: 'button', style: 'padding:3px 10px;font-size:12px', text: 'ล้าง' }); b.onclick = () => pad.clear(); return b; };
  wrap.appendChild(el('div', { class: 'sign-pad-grid' }, [
    ownerOnline
      ? el('div', { class: 'sign-pad-col' }, [
          el('div', { class: 'sign-pad-head' }, [el('span', { text: 'ลายเซ็นเจ้าของสัตว์เลี้ยง' }), el('span', { class: 'pill green', text: 'เซ็นออนไลน์แล้ว' })]),
          el('div', { class: 'sign-pad-wrap sign-pad-done' }, [el('img', { src: f.signOwner, alt: 'ลายเซ็นเจ้าของ (ออนไลน์)' })]),
          el('small', { class: 'muted', text: `เซ็นเมื่อ ${signedOnlineText(f)}` }),
        ])
      : el('div', { class: 'sign-pad-col' }, [
          el('div', { class: 'sign-pad-head' }, [el('span', { text: 'ลายเซ็นเจ้าของสัตว์เลี้ยง' }), clearBtn(ownerPad)]),
          el('div', { class: 'sign-pad-wrap' }, [ownerCanvas]),
        ]),
    el('div', { class: 'sign-pad-col' }, [
      el('div', { class: 'sign-pad-head' }, [el('span', { text: 'ลายเซ็นพี่เลี้ยง / เจ้าหน้าที่' }), clearBtn(staffPad)]),
      el('div', { class: 'sign-pad-wrap' }, [staffCanvas]),
    ]),
  ]));

  const saveBtn = el('button', { class: 'btn primary', html: icons.save + ' บันทึก & พิมพ์' });
  wrap.appendChild(el('div', { class: 'row', style: 'justify-content:flex-end;margin-top:14px;gap:8px' }, [saveBtn]));

  const m = openModal(wrap);
  requestAnimationFrame(() => { ownerPad.initSize(); staffPad.initSize(); });

  saveBtn.onclick = async () => {
    const signOwner = ownerPad.dataURL() || f.signOwner || null;
    const signStaff = staffPad.dataURL() || f.signStaff || null;
    if (!signOwner && !signStaff && !photoData) { toast('กรุณาเซ็นอย่างน้อย 1 ฝ่าย หรือแนบรูป'); return; }
    const opts = { signOwner, signStaff, intakePhoto: photoData, signedAt: Date.now() };
    saveBtn.disabled = true;
    // f ตรงนี้คือสำเนาที่รวมรูปแล้ว (withPhotos) → เซฟเฉพาะฟิลด์ใบ รูปไปที่ checkinPhotos
    await storePhotos(f, opts);
    await save('checkinForms', { id: f.id, signedAt: opts.signedAt });
    Object.assign(f, opts);
    m.close();
    toast('บันทึกลายเซ็นแล้ว');
    await printRegistration(f);
  };
}

// ── นำเข้าเป็นลูกค้า + สัตว์เลี้ยง (จับคู่ด้วยเบอร์โทรก่อน) ──
// customersList: ส่งลิสต์ลูกค้าปัจจุบันเข้ามาได้ (เช่นจากการ์ด cockpit ที่ไม่ได้เปิดหน้านี้)
// เพื่อหา "ลูกค้าเดิม" ให้เจอ ไม่งั้นอาจสร้างโปรไฟล์ซ้ำ · ค่าเริ่มต้นใช้ _customers ของหน้านี้
export async function importToCustomer(f, d, customersList = _customers) {
  const owner = d.owner || {};
  const norm = (t) => (t || '').replace(/\D/g, '');

  // ใบที่เคยนำเข้าแล้วแก้ชื่อ/เบอร์ทีหลัง ต้องกลับไปที่โปรไฟล์เดิม ไม่สร้างซ้ำ
  const existing = customersList.find(c => f.customerId && c.id === f.customerId) || customersList.find(c =>
    (owner.phone && c.phone && norm(c.phone) === norm(owner.phone)) ||
    (c.name && c.name === owner.fullname));

  // รวมข้อมูลสุขภาพเป็นโน้ตอ่านง่าย — วันหมดอายุวัคซีนให้พนักงานกรอกเอง
  // (ฟอร์มเก็บ "วันที่ฉีดล่าสุด" ระยะคุ้มกันแต่ละเข็มไม่เท่ากัน เดาไม่ได้)
  const oldPets = existing?.pets || [];
  const mappedPets = mapFormToPets(d).map(p =>
    ({ ...p, vaccineExpiry: oldPets.find(o => o.name && o.name === p.name)?.vaccineExpiry || '' }));
  const oldNotes = String(existing?.notes || '').split('\n');

  const rec = {
    ...(existing || {}),
    name: owner.fullname || existing?.name || '',
    phone: owner.phone || existing?.phone || '',
    pets: mappedPets.length ? mappedPets : (existing?.pets || []),
    notes: [
      existing?.notes,
      owner.line && `Line: ${owner.line}`,
      owner.email && `อีเมล: ${owner.email}`,
      owner.emgName && `ฉุกเฉิน: ${owner.emgName} ${owner.emgPhone || ''}`,
      d.stay?.specialRequest && `คำขอพิเศษ: ${d.stay.specialRequest}`,
    ].filter((n, i) => n && (i === 0 || !oldNotes.includes(n))).join('\n'),
  };
  const customerId = await save('customers', rec);
  await save('checkinForms', { id: f.id, status: 'imported', importedAt: Date.now(), customerId });
  toast(existing
    ? `อัปเดตข้อมูล ${rec.name} + สัตว์เลี้ยง ${mappedPets.length} ตัวแล้ว`
    : `สร้างลูกค้าใหม่ ${rec.name} + สัตว์เลี้ยง ${mappedPets.length} ตัวแล้ว — อย่าลืมกรอกวันหมดอายุวัคซีน`);
}
