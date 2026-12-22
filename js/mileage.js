// ═══════════════════════════════════════════════════════════════
// mileage.js — หน้า "เลขไมล์ & ค่าน้ำมัน"
//   • พนักงานบันทึกเที่ยว (ไมล์ก่อน-หลัง + รูป) และใบเสร็จของรถตัวเอง
//   • เจ้าของตรวจรูปแล้วอนุมัติทีละเที่ยว → ออกใบเบิกรายเดือน → PDF แนบใบสำคัญจ่าย
//   • รายการแบ่งกลุ่มตามเดือน ติ๊กเลือกวันที่จะเบิก · เดือนหนึ่งเบิกได้หลายใบ แต่รวมกันไม่เกินใบเสร็จของเดือนนั้น
//   • ออกใบเบิกแล้ว เที่ยว/ใบเสร็จในใบนั้นถูกล็อก (claimId) เบิกซ้ำไม่ได้ จนกว่าจะยกเลิกใบ
// ⚠️ ด่านสิทธิ์จริงอยู่ที่ firestore.rules (mileage*, fuel*) — ปุ่มที่ซ่อนไว้เป็นแค่ UX
// ═══════════════════════════════════════════════════════════════
import { listen, commit, getOne, newId, saveSettings } from './db.js';
import { el, toast, openModal, confirmDialog, isStaff, staffCan, currentUser, getSettings } from './ui.js';
import { todayISO } from './calc.js';
import { STAFF_PERM_ITEMS } from './config-shop.js';
import { compressImage } from './announcements.js';
import { printSheet } from './intake-form.js';
import { icons } from './icons.js';
import { canScan, scanPhoto } from './photo-scan.js';
import { buildClaimSheet, buildPolicySheet } from './mileage-doc.js';
import {
  calcClaim, tripKm, tripReady, tripClaimable, odoProblem, lastOdo, duplicateReceipt, nextClaimNo,
  monthShort, shortDate, monthLabel, tripDays, daysLabel, readNumber, commitMany, validTaxId,
  cleanOdo, cleanReceipt, sameName, samePlate,
} from './mileage-calc.js';

const DATA_COLS = ['mileageVehicles', 'mileageTrips', 'fuelReceipts', 'fuelClaims', 'mileageConfig'];
const VEHICLE_KEY = 'pph_mileage_vehicle';
const LONG_TRIP_KM = 500; // เกินนี้ถามยืนยัน — มักเป็นการพิมพ์เลขไมล์ผิดหลัก

let S = {};
let unsubs = [];
let root = null;
let quickPending = false;

const nf = (n, p = 0) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: p, maximumFractionDigits: p });
const lit = (n) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 3 });
const myEmail = () => (currentUser()?.email || '').trim().toLowerCase();
const canEditTrip = (t) => !t.claimId && (!isStaff() || !t.approved);

// ───────────────────────── โหลดข้อมูล ─────────────────────────
function stop() { unsubs.forEach(u => u()); unsubs = []; }

export function renderMileage(container) {
  stop();
  root = el('div', { class: 'ml' });
  container.appendChild(root);
  S = { tab: 'trips', open: S.open || {}, sel: new Set(), got: new Set(), error: null };
  const staff = isStaff();
  // พี่เลี้ยงเห็นเฉพาะของตัวเอง และไม่ต้องอ่านใบเบิก/ข้อมูลบริษัท
  const cols = staff ? DATA_COLS.slice(0, 3) : DATA_COLS;
  const mine = root;
  S.need = cols.length;
  cols.forEach(c => {
    let off = null, dead = false;
    off = listen(c, (rows) => {
      if (!mine.isConnected) { dead = true; off?.(); return; }
      S[c] = rows; S.got.add(c);
      draw();
    }, {
      orderBy: null,
      ...(staff ? { where: [['email', '==', myEmail()]] } : {}),
      onError: (err) => { if (!mine.isConnected) return; console.error(err); S.error = err; draw(); },
    });
    if (dead) off(); else unsubs.push(off);
  });
}

// ปุ่ม + ของมือถือ: ไปหน้าเลขไมล์แล้วเปิดฟอร์มให้ทันทีเมื่อข้อมูลพร้อม
export function openTripQuick() { quickPending = true; window.__go('mileage'); }

const byStart = (a, b) => (a.date === b.date ? a.start - b.start : a.date < b.date ? -1 : 1);
const vehicles = () => S.mileageVehicles.filter(v => v.active !== false).sort((a, b) => a.who.localeCompare(b.who, 'th'));
const vehicle = () => S.mileageVehicles.find(v => v.id === S.vehicleId) || null;
const carTrips = (vid = S.vehicleId) => S.mileageTrips.filter(t => t.vehicleId === vid);
const ymOf = (r) => r.date.slice(0, 7);
const carReceipts = () => S.fuelReceipts.filter(r => r.vehicleId === S.vehicleId);
const monthTrips = (ym) => carTrips().filter(t => ymOf(t) === ym).sort(byStart);
const monthReceipts = (ym) => carReceipts().filter(r => ymOf(r) === ym).sort((a, b) => (a.date < b.date ? -1 : 1));
const carClaims = () => (S.fuelClaims || []).filter(c => c.vehicleId === S.vehicleId);
const issuedClaims = (ym) => carClaims().filter(c => c.month === ym && c.status === 'issued').sort((a, b) => (a.id < b.id ? -1 : 1));
const canPick = (t) => tripClaimable(t) && !t.claimId;
const monthsOf = (rows, get = ymOf) => [...new Set(rows.map(get))].sort().reverse();
const openTrip = () => carTrips().find(t => !t.end && !t.claimId) || null;
const pendingAll = () => S.mileageTrips.filter(t => tripReady(t) && !t.approved && !t.note && !t.claimId).sort(byStart);
// สรุปหนึ่งเดือน: เบิกแล้วเท่าไร เหลือพร้อมเบิกเท่าไร (คิดจากใบเสร็จของเดือนนั้น หักใบที่ออกไปแล้ว)
function monthInfo(ym) {
  const trips = monthTrips(ym), recs = monthReceipts(ym), claims = issuedClaims(ym);
  const claimed = claims.reduce((a, c) => a + Math.round(c.calc.pay * 100), 0) / 100;
  const ready = trips.filter(canPick);
  const calcFor = (list) => calcClaim(list, recs, vehicle().kmpl, claimed);
  return { ym, trips, recs, claims, claimed, ready, calcFor, rest: calcFor(ready) };
}
const company = () => (S.mileageConfig || []).find(c => c.id === 'main') || {};
const companyReady = () => { const c = company(); return !!(c.name && c.addr && c.tax); };

function pickVehicle() {
  const list = vehicles();
  if (list.some(v => v.id === S.vehicleId)) return;
  let saved = null;
  try { saved = localStorage.getItem(VEHICLE_KEY); } catch { /* โหมดส่วนตัว */ }
  S.vehicleId = (list.find(v => v.id === saved) || list[0])?.id || null;
}
function setVehicle(id) {
  S.vehicleId = id;
  try { localStorage.setItem(VEHICLE_KEY, id); } catch { /* ไม่จำก็ไม่เป็นไร */ }
}

// ───────────────────────── ข้อผิดพลาด / ปุ่มกำลังทำงาน ─────────────────────────
function errText(e) {
  const c = e?.code || '';
  if (navigator.onLine === false || c === 'unavailable') return 'ไม่มีอินเทอร์เน็ต ยังไม่ได้บันทึก ต่อเน็ตแล้วกดอีกครั้ง';
  if (c === 'permission-denied') return 'บัญชีนี้ไม่มีสิทธิ์ทำรายการนี้ หรือรายการถูกอนุมัติ/ออกใบเบิกไปแล้ว';
  if (e?.name === 'QuotaExceededError') return 'พื้นที่เก็บของโหมดทดลองเต็ม ลบเที่ยวเก่าหรือใช้ระบบจริง';
  return e?.message || 'ทำรายการไม่สำเร็จ ลองอีกครั้ง';
}
function guarded(promise, ms = 30000) {
  if (navigator.onLine === false) return Promise.reject(Object.assign(new Error(), { code: 'unavailable' }));
  let timer;
  const late = new Promise((_, rej) => {
    timer = setTimeout(() => rej(new Error('เน็ตช้า ยังไม่ได้รับคำยืนยันว่าบันทึกแล้ว รอสักครู่แล้วกดอีกครั้ง')), ms);
  });
  return Promise.race([promise(), late]).finally(() => clearTimeout(timer));
}
// กันกดซ้ำ + แสดงผลผิดพลาดในฟอร์ม (คืน true ถ้าสำเร็จ)
async function busy(btn, label, fn, onError, ms) {
  if (btn.disabled) return false;
  const html = btn.innerHTML;
  btn.disabled = true; btn.textContent = label;
  try { await guarded(fn, ms); return true; }
  catch (e) { console.error(e); onError ? onError(errText(e)) : toast(errText(e), 5000); return false; }
  finally { btn.disabled = false; btn.innerHTML = html; }
}

// ───────────────────────── รูป ─────────────────────────
const photoCache = new Map(); // รูปที่โหลดแล้วในรอบนี้ (ไม่ต้องอ่านซ้ำตอนพิมพ์)
async function loadPhoto(id) {
  if (photoCache.has(id)) return photoCache.get(id);
  const p = await getOne('mileagePhotos', id);
  if (!p?.data) throw new Error('ไม่พบรูป');
  photoCache.set(id, p.data);
  return p.data;
}
function zoom(src) { openModal(el('img', { class: 'ml-zoom', src, alt: 'รูปขยาย' })); }

function photoView(id, alt, onReady) {
  const box = el('div', { class: 'ml-view' });
  const load = () => {
    box.innerHTML = ''; box.appendChild(el('span', { class: 'muted', text: 'กำลังโหลดรูป…' }));
    guarded(() => loadPhoto(id)).then(src => {
      box.innerHTML = '';
      box.appendChild(el('button', { type: 'button', class: 'ml-view-b', 'aria-label': `ขยาย${alt}`, onclick: () => zoom(src) }, [el('img', { src, alt })]));
      onReady?.();
    }).catch(e => {
      console.error(e);
      box.innerHTML = '';
      box.append(el('span', { text: 'โหลดรูปไม่สำเร็จ' }), el('button', { type: 'button', class: 'btn sm', text: 'ลองใหม่', onclick: load }));
    });
  };
  load();
  return box;
}

// ช่องแนบรูป: แยกปุ่ม "ถ่ายรูป" กับ "เลือกรูป" เพราะ Android บางรุ่นไม่มีกล้องให้ในตัวเลือกไฟล์
let shrinking = 0; // รูปที่กำลังย่ออยู่ — ห้ามบันทึกก่อนเสร็จ ไม่งั้นเที่ยวถูกบันทึกแบบไม่มีรูป
const SHRINKING_MSG = 'กำลังย่อรูป รอสักครู่แล้วกดบันทึกอีกครั้ง';
// scan: { kind, fields: [[ช่อง, ชื่อที่คนอ่าน]], values: (ผลดิบ) => [ค่าตามลำดับช่อง] } — มีเมื่ออยากให้เติมฟอร์มจากรูป
function photoInput({ label, src, existingId, maxChars, onPick, scan }) {
  const prev = el('div', { class: 'ml-ph-prev' });
  const msg = el('div', { class: 'ml-ph-msg', role: 'status' });
  const say = (t, bad) => { msg.textContent = t; msg.classList.toggle('bad', !!bad); };
  const show = (s) => {
    prev.innerHTML = '';
    prev.appendChild(s ? el('button', { type: 'button', class: 'ml-view-b', 'aria-label': `ขยายรูป${label}`, onclick: () => zoom(s) }, [el('img', { src: s, alt: label })])
      : el('span', { html: icons.image }));
  };
  show(src);
  if (!src && existingId) loadPhoto(existingId).then(s => { if (!prev.dataset.new) show(s); }).catch(() => say('มีรูปเดิมอยู่แล้ว แต่โหลดมาแสดงไม่ได้', true));
  // แก้เลขแล้ว คำเตือนเดิมใช้ไม่ได้อีก
  scan?.fields.forEach(([i]) => i.addEventListener('input', () => { if (msg.classList.contains('bad')) say(''); }));
  let turn = 0;
  const take = async (inp) => {
    const f = inp.files[0];
    inp.value = '';
    if (!f) return;
    const mine = ++turn; // ถ่ายใหม่ซ้อนกัน → ใช้รูปล่าสุดเท่านั้น
    say('กำลังย่อรูป…');
    shrinking++;
    let data;
    try { data = await compressImage(f, { maxW: 1280, quality: 0.72, maxChars }); }
    catch (e) { if (mine === turn) say(`${e.message} ถ่ายใหม่หรือเลือกรูปอื่น`, true); }
    finally { shrinking--; }
    if (!data || mine !== turn) return;
    prev.dataset.new = '1'; show(data); say('');
    if (scan) clearScanned(scan.fields);
    onPick(data);
    if (!scan || !canScan()) return;
    say('Google AI กำลังอ่านรูป… กรอกเองไปก่อนได้');
    let raw = null;
    try { raw = await guarded(() => scanPhoto(scan.kind, data), 40000); } catch (e) { console.error(e); }
    if (mine !== turn || !prev.isConnected) return; // เปลี่ยนรูปหรือปิดฟอร์มไปแล้ว
    if (!raw) return say('อ่านข้อมูลจากรูปไม่ได้ กรอกเองได้เลย', true);
    const got = fillScanned(scan.fields, scan.values(raw));
    say(got.text, got.bad);
    onPick(data);
  };
  const btn = (icon, text, attrs) => {
    const inp = el('input', { type: 'file', accept: 'image/*', class: 'ml-file', 'aria-label': `${text} ${label}`, ...attrs });
    inp.onchange = () => take(inp);
    return el('label', { class: 'btn sm ml-pick' }, [el('span', { class: 'ml-ic', html: icons[icon] }), text, inp]);
  };
  return el('div', { class: 'ml-ph' }, [prev, el('div', { class: 'ml-ph-b' }, [btn('camera', 'ถ่ายรูป', { capture: 'environment' }), btn('image', 'เลือกรูป', {})]), msg]);
}

// ช่องที่ค่ามาจากระบบ มี data-auto: 'scan' = อ่านจากรูป · 'default' = ค่าตั้งต้น (วันนี้) — พิมพ์แก้เมื่อไรถือเป็นของคน ไม่ทับอีก
const isTick = (i) => i.type === 'checkbox';
const own = (i) => i.addEventListener('input', () => { delete i.dataset.auto; });
function clearScanned(fields) {
  fields.forEach(([i]) => {
    if (i.dataset.auto !== 'scan') return;
    if (isTick(i)) i.checked = false; else i.value = '';
    delete i.dataset.auto;
  });
}
function fillScanned(fields, values) {
  const filled = [], missed = [], differ = [];
  fields.forEach(([i, name], n) => {
    const v = values[n];
    if (isTick(i)) { if (v && !i.checked) { i.checked = true; i.dataset.auto = 'scan'; } return; }
    const now = i.value.trim();
    if (!v) { if (!now || i.dataset.auto) missed.push(name); }
    else if (!now || i.dataset.auto) { i.value = v; i.dataset.auto = 'scan'; filled.push(name); }
    else if (now !== v && readNumber(now) !== readNumber(v)) differ.push(`${name} (ในรูปคือ ${i.type === 'date' ? shortDate(v) : v})`);
  });
  const text = [
    filled.length ? 'เติมจากรูปแล้ว ตรวจช่องที่มีสีกับรูปก่อนบันทึก' : '',
    differ.length ? `ไม่ตรงกับที่กรอกไว้: ${differ.join(' ')}` : '',
    missed.length ? `อ่านไม่ออก: ${missed.join(' ')}` : '',
  ].filter(Boolean).join(' · ');
  return { text: text || 'ข้อมูลในรูปตรงกับที่กรอกไว้', bad: !!differ.length || !filled.length && !!missed.length };
}

// ───────────────────────── ร่างฟอร์ม (กันข้อมูลหายตอนปิดหน้าต่างหรือ iPhone โหลดหน้าใหม่หลังถ่ายรูป) ─────────────────────────
const DRAFT_DAYS = 3;
const draftKey = (kind) => `pph_mileage_draft_${kind}_${myEmail()}`;
function saveDraft(kind, d) {
  const put = (x) => localStorage.setItem(draftKey(kind), JSON.stringify({ ...x, at: Date.now() }));
  try { put(d); } catch { try { put({ ...d, photos: {} }); } catch { /* ที่เก็บเต็ม ไม่มีร่างก็ยังบันทึกได้ */ } }
}
function readDraft(kind, { id, baseline }) {
  try {
    const d = JSON.parse(localStorage.getItem(draftKey(kind)) || 'null');
    if (!d || Date.now() - d.at > DRAFT_DAYS * 864e5 || d.vehicleId !== S.vehicleId) return null;
    if (d.baseline !== (baseline || '') || (id ? d.id !== id : d.editing)) return null;
    return d;
  } catch { return null; }
}
function clearDraft(kind) { try { localStorage.removeItem(draftKey(kind)); } catch { /* ignore */ } }

// ───────────────────────── ชิ้นส่วนฟอร์ม ─────────────────────────
let fieldSeq = 0;
function field(label, input, hint) {
  input.id = `ml-f${++fieldSeq}`;
  return el('div', { class: 'field' }, [el('label', { for: input.id, text: label }), input, hint && el('small', { class: 'ml-hint', text: hint })]);
}
const text = (value, attrs = {}) => el('input', { type: 'text', value: value ?? '', maxlength: 120, autocomplete: 'off', ...attrs });
const check = (label, on) => {
  const input = el('input', { type: 'checkbox' }); input.checked = !!on;
  return { input, node: el('label', { class: 'ml-ck' }, [input, label]) };
};
function resultBox() {
  const node = el('div', { class: 'ml-res', role: 'status', 'aria-live': 'polite' });
  return { node, set: (msg, kind = '') => { node.className = 'ml-res ' + kind; node.textContent = msg; node.hidden = !msg; } };
}
const tag = (kind, label) => el('span', { class: `ml-tag ${kind}`, text: label });

// ───────────────────────── หน้าหลัก ─────────────────────────
function draw() {
  if (!root?.isConnected) return;
  const focus = root.contains(document.activeElement) ? document.activeElement.dataset.k : null;
  render();
  if (focus) root.querySelector(`[data-k="${focus}"]`)?.focus({ preventScroll: true });
}

function render() {
  root.innerHTML = '';
  root.appendChild(el('div', { class: 'd-top' }, [el('h1', { text: 'เลขไมล์ & ค่าน้ำมัน' }), el('div', { class: 'd-date', text: 'บันทึกการใช้รถส่วนตัวไปทำงานให้ร้าน เพื่อเบิกค่าน้ำมันจากบริษัท' })]));
  if (S.error) {
    const denied = S.error.code === 'permission-denied';
    root.appendChild(el('div', { class: 'd-card ml-empty' }, [
      el('h2', { text: denied ? 'ฐานข้อมูลยังไม่เปิดสิทธิ์ให้หน้านี้' : 'โหลดข้อมูลไม่สำเร็จ' }),
      el('p', { text: denied ? 'เจ้าของร้านต้องนำไฟล์ firestore.rules ชุดล่าสุดไปกด Publish ใน Firebase Console ก่อน' : 'เช็กอินเทอร์เน็ตแล้วลองใหม่' }),
      el('button', { class: 'btn primary', text: 'ลองใหม่', onclick: () => window.__go('mileage') }),
    ]));
    return;
  }
  if (S.got.size < S.need) { root.appendChild(el('p', { class: 'muted ml-load', text: 'กำลังโหลด…' })); return; }
  pickVehicle();
  const staff = isStaff();
  if (navigator.onLine === false) root.appendChild(el('div', { class: 'ml-note', role: 'status', text: 'ไม่มีอินเทอร์เน็ต ข้อมูลที่เห็นอาจไม่ครบ และยังบันทึกไม่ได้' }));

  if (!S.vehicleId) {
    quickPending = false;
    root.appendChild(el('div', { class: 'd-card ml-empty' }, staff
      ? [el('h2', { text: 'ยังไม่มีรถผูกกับบัญชีนี้' }), el('p', { text: 'แจ้งเจ้าของร้านให้เพิ่มรถของคุณ และเลือกอีเมลที่คุณใช้ล็อกอิน' })]
      : [el('h2', { text: 'เริ่มจากเพิ่มรถคันแรก' }), el('p', { text: 'ใส่ชื่อผู้เบิก ทะเบียน และอัตรา กม./ลิตร แล้วเริ่มบันทึกเลขไมล์ได้ทันที' }),
        el('button', { class: 'btn primary', html: icons.plus + ' เพิ่มรถ', onclick: () => vehicleForm() })]));
    if (!staff) root.appendChild(viewSetup());
    return;
  }

  const going = openTrip();
  const infos = monthsOf(carTrips()).map(monthInfo);
  const sum = (f) => infos.reduce((a, m) => a + f(m), 0);
  const wait = carTrips().filter(t => tripReady(t) && !t.approved && !t.note && !t.claimId).length;
  const thisYm = todayISO().slice(0, 7);

  // เที่ยวที่ออกไปแล้วยังไม่ใส่ไมล์กลับ — งานที่คนลืมบ่อยสุด อยู่บนสุดเสมอไม่ว่าเปิดเดือนไหน
  if (going) root.appendChild(el('div', { class: 'ml-going' }, [
    el('span', { class: 'ml-going-i', html: icons.car }),
    el('div', {}, [el('b', { text: `กำลังเดินทาง: ${going.to}` }), el('span', { text: `ออกเมื่อ ${shortDate(going.date)} · ไมล์ ${nf(going.start)}` })]),
    el('button', { class: 'btn primary', text: 'ใส่ไมล์หลังกลับ', onclick: () => tripForm(going) }),
  ]));
  const queue = staff ? [] : pendingAll().filter(t => t.vehicleId !== S.vehicleId);
  if (queue.length) root.appendChild(el('button', { class: 'ml-queue', onclick: () => {
    setVehicle(queue[0].vehicleId); show(queue[0].date);
  } }, [`มีเที่ยวรออนุมัติของรถคันอื่นอีก ${queue.length} เที่ยว`, el('span', { html: icons.chevronRight })]));

  root.appendChild(el('div', { class: 'd-stats' }, [
    ['hero', 'car', `${nf(sum(m => m.rest.km))} กม.`, 'อนุมัติแล้ว ยังไม่ได้เบิก'],
    ['blue', 'check', `${sum(m => m.ready.length)} เที่ยว`, staff ? 'อนุมัติแล้ว รอเจ้าของเบิก' : 'พร้อมเบิก'],
    ['orange', 'inbox', `${wait} เที่ยว`, 'รออนุมัติ'],
    staff ? ['green', 'image', `${monthReceipts(thisYm).length} ใบ`, 'ใบเสร็จน้ำมันเดือนนี้'] : ['green', 'banknote', `฿${nf(sum(m => m.rest.pay), 2)}`, 'ยอดพร้อมเบิก'],
  ].map(([c, i, n, l]) => el('div', { class: `d-stat ${c}` }, [
    el('div', { class: 'd-stat-h' }, [el('span', { class: 'd-stat-i', html: icons[i] })]),
    el('div', { class: 'd-stat-n', text: n }), el('div', { class: 'd-stat-l', text: l }),
  ]))));

  root.appendChild(toolbar(staff));
  root.appendChild({ trips: () => viewTrips(infos, staff), fuel: viewFuel, claim: viewClaims, setup: viewSetup }[S.tab]());

  if (quickPending) { quickPending = false; tripForm(going); }
}

function toolbar(staff) {
  const tabs = [['trips', 'การเดินทาง'], ['fuel', 'ใบเสร็จ'], ...(staff ? [] : [['claim', 'ใบเบิก'], ['setup', 'รถ & บริษัท']])];
  const bar = el('div', { class: 'ml-bar' }, [
    el('div', { class: 'seg', role: 'group', 'aria-label': 'ส่วนของหน้า' }, tabs.map(([k, l]) => el('button', {
      class: 'seg-btn' + (S.tab === k ? ' active' : ''), 'aria-pressed': String(S.tab === k), text: l, 'data-k': `tab-${k}`, onclick: () => { S.tab = k; draw(); },
    }))),
  ]);
  if (S.tab === 'setup') return bar;
  const list = vehicles();
  if (list.length > 1) {
    const sel = el('select', { 'aria-label': 'เลือกรถ' }, list.map(x => {
      const n = staff ? 0 : pendingAll().filter(t => t.vehicleId === x.id).length;
      const o = el('option', { value: x.id, text: `${x.who} · ${x.plate}${n ? ` (รออนุมัติ ${n})` : ''}` });
      if (x.id === S.vehicleId) o.selected = true;
      return o;
    }));
    sel.onchange = () => { setVehicle(sel.value); S.sel.clear(); draw(); };
    bar.appendChild(sel);
  } else bar.appendChild(el('span', { class: 'ml-car', text: `${list[0]?.plate || ''} · ${list[0]?.kmpl || ''} กม./ลิตร` }));
  if (S.tab === 'trips') bar.appendChild(el('button', { class: 'btn primary', html: icons.plus + ' เริ่มเที่ยวใหม่', onclick: () => tripForm(null) }));
  if (S.tab === 'fuel') bar.appendChild(el('button', { class: 'btn primary', html: icons.plus + ' เพิ่มใบเสร็จ', onclick: () => receiptForm(null) }));
  return bar;
}

const emptyRow = (msg) => el('p', { class: 'muted ml-none', text: msg });
const dayCell = (iso) => el('div', { class: 'ml-dt' }, [el('b', { text: String(Number(iso.slice(8, 10))) }), ' ', el('span', { text: monthShort(iso) })]);
const cell = (area, kids) => el('div', { class: `ml-${area}` }, kids);
const cols = (kind, names) => el('div', { class: `ml-cols ${kind}`, 'aria-hidden': 'true' }, names.map(n => el('span', { text: n })));
function show(iso) { S.open[`trips-${iso.slice(0, 7)}`] = true; S.tab = 'trips'; draw(); }

// กล่องหนึ่งเดือน: หัว (ติ๊กทั้งเดือน · ชื่อเดือน · จำนวน · ยอดรวม · พับ/กาง) + รายการข้างใน
function monthBox({ ym, i, chip, total, tick, urgent, body }) {
  const key = `${S.tab}-${ym}`;
  const open = S.open[key] ?? (i < 3 || !!urgent); // 3 เดือนล่าสุด หรือเดือนที่ยังมีงานค้าง กางไว้ให้
  return el('section', { class: `d-card ml-g${open ? ' open' : ''}` }, [
    el('div', { class: 'ml-gh' }, [
      tick,
      el('button', { class: 'ml-gt', 'aria-expanded': String(open), 'data-k': key, onclick: () => { S.open[key] = !open; draw(); } }, [
        el('h2', { text: monthLabel(ym) }), el('span', { class: 'ml-chip', text: chip }), el('span', { class: 'sp' }),
        el('span', { class: 'ml-gsum', text: total }), el('span', { class: 'ml-chev', html: icons.chevronRight }),
      ]),
    ]),
    ...(open ? body() : []),
  ]);
}
function tickBox(label, key, { on, some, disabled, set }) {
  const input = el('input', { type: 'checkbox', 'aria-label': label, 'data-k': key });
  input.checked = !!on; input.indeterminate = !!some; input.disabled = !!disabled;
  input.onchange = () => { set(input.checked); draw(); };
  return el('label', { class: 'ml-tick', title: label }, [input]);
}

function tripStatus(t) {
  if (t.claimId) return ['g', 'เบิกแล้ว'];
  if (t.note) return ['r', 'ส่งกลับให้แก้'];
  if (!t.end) return ['o', 'กำลังเดินทาง'];
  if (!t.photoStart || !t.photoEnd) return ['r', 'ขาดรูปเลขไมล์'];
  return t.approved ? ['g', 'อนุมัติแล้ว'] : ['o', 'รออนุมัติ'];
}

function viewTrips(infos, staff) {
  if (!infos.length) return el('div', { class: 'd-card ml-empty' }, [el('h2', { text: 'ยังไม่มีเที่ยวเดินทาง' }), el('p', { text: 'กด เริ่มเที่ยวใหม่ แล้วใส่เลขไมล์ก่อนออก รายการจะแยกตามเดือนให้เอง' })]);
  const kind = staff ? 'staff' : 'own';
  return el('div', {}, infos.map((m, i) => {
    const { ym, trips, ready } = m, days = tripDays(trips).length;
    const picked = ready.filter(t => S.sel.has(t.id));
    const pickAll = (on) => ready.forEach(t => (on ? S.sel.add(t.id) : S.sel.delete(t.id)));
    const km = trips.reduce((a, t) => a + tripKm(t), 0);
    return monthBox({
      ym, i, chip: `${trips.length} เที่ยว · ${days} วัน`, urgent: trips.some(t => !t.claimId),
      total: staff ? `รวม ${nf(km)} กม.` : `ยอดรวม ฿${nf(m.claimed + m.rest.pay, 2)}`,
      tick: staff ? null : tickBox(`เลือกทุกวันที่พร้อมเบิกใน${monthLabel(ym)}`, `all-${ym}`, {
        on: ready.length && picked.length === ready.length, some: picked.length && picked.length < ready.length, disabled: !ready.length, set: pickAll,
      }),
      body: () => [
        cols(kind, [...(staff ? [] : ['']), 'วันที่', 'งานที่ไปทำ', 'เลขไมล์', 'ระยะทาง', 'สถานะ', ...(staff ? [] : ['ยอดประมาณ']), '']),
        ...[...trips].reverse().map(t => tripRow(t, m, staff, kind)),
        staff ? null : monthFoot(m, picked),
      ],
    });
  }));
}

function tripRow(t, m, staff, kind) {
  const editable = canEditTrip(t), incomplete = !t.end || !t.photoStart || !t.photoEnd;
  const btn = (label, fn, primary) => el('button', { class: `btn sm ${primary ? 'primary' : 'ghost'}`, text: label, onclick: fn });
  const act = editable && incomplete ? btn(t.end ? 'เพิ่มรูป' : 'ใส่ไมล์กลับ', () => tripForm(t), true)
    : editable && t.note && staff ? btn('แก้ไข', () => tripForm(t), true)
    : !staff && !t.approved && !t.note ? btn('ตรวจรูปและอนุมัติ', () => tripDetail(t), true)
    : btn('ดูรายละเอียด', () => tripDetail(t));
  // ยอดต่อเที่ยวเป็นค่าประมาณ (ปัดเศษแยกเที่ยว) — ยอดจริงคือยอดบนใบเบิก
  const claim = t.claimId && m.claims.find(c => c.id === t.claimId);
  const est = calcClaim([t], claim ? claim.receipts : m.recs, claim ? claim.vehicle.kmpl : vehicle().kmpl).raw;
  return el('div', { class: `ml-row ${kind}${S.sel.has(t.id) && canPick(t) ? ' on' : ''}` }, [
    staff ? null : cell('pk', [t.claimId ? null : tickBox(canPick(t) ? `เลือกเบิกวันที่ ${shortDate(t.date)} ${t.why}` : `ยังเบิกไม่ได้: ${tripStatus(t)[1]}`, `t-${t.id}`, {
      on: S.sel.has(t.id) && canPick(t), disabled: !canPick(t), set: (on) => (on ? S.sel.add(t.id) : S.sel.delete(t.id)),
    })]),
    dayCell(t.date),
    cell('mn', [el('button', { class: 'ml-title', text: t.why, onclick: () => tripDetail(t) }), el('span', { class: 'ml-sub', text: `${t.from} → ${t.to}` })]),
    cell('od', [`${nf(t.start)} → ${t.end ? nf(t.end) : '?'}`]),
    cell('km', [t.end ? `${nf(tripKm(t))} กม.` : '–']),
    cell('st', [tag(...tripStatus(t)), t.note && el('span', { class: 'ml-why', text: t.note })]),
    staff ? null : cell('am', [(claim || canPick(t)) && est ? `฿${nf(est, 2)}` : '–']),
    cell('ac', [act]),
  ]);
}

// ท้ายเดือน: สรุปยอด + วันที่ติ๊กไว้ + ปุ่มออกใบเบิก
function monthFoot(m, picked) {
  const { ym, trips, recs, ready } = m;
  const notReady = trips.filter(t => !t.claimId && !canPick(t)).length;
  let gap = 0;
  trips.forEach((t, i) => { const p = trips[i - 1]; if (p?.end && t.start > p.end) gap += t.start - p.end; });
  const fig = (label, value) => el('div', {}, [el('dt', { text: label }), el('dd', { text: value })]);
  const pick = m.calcFor(picked);
  const go = el('button', { class: 'btn primary', text: 'ออกใบเบิก', 'data-k': `go-${ym}`, onclick: () => claimReview(m, picked) });
  go.disabled = !picked.length;
  return el('div', { class: 'ml-gf' }, [
    el('dl', { class: 'ml-figs' }, [
      fig('ระยะทางทั้งเดือน', `${nf(trips.reduce((a, t) => a + tripKm(t), 0))} กม.`),
      fig(`ใบเสร็จ ${recs.length} ใบ`, `฿${nf(recs.reduce((a, r) => a + Math.round(r.amount * 100), 0) / 100, 2)}`),
      fig('เบิกแล้ว', `฿${nf(m.claimed, 2)}`),
      fig('พร้อมเบิก', `฿${nf(m.rest.pay, 2)}`),
    ]),
    !recs.length && ready.length ? el('p', { class: 'ml-gn warn' }, ['เดือนนี้ยังไม่มีใบเสร็จน้ำมัน จึงคิดยอดเบิกไม่ได้ ', el('button', { class: 'btn sm ghost', text: 'เพิ่มใบเสร็จ', onclick: () => receiptForm(null) })]) : null,
    notReady ? el('p', { class: 'ml-gn', text: `มี ${notReady} เที่ยวที่ยังไม่อนุมัติหรือเอกสารไม่ครบ ยังไม่รวมในยอด` }) : null,
    gap ? el('p', { class: 'ml-gn', text: `ระหว่างเที่ยวมีการใช้รถส่วนตัว ${nf(gap)} กม. ไม่นำมาเบิก` }) : null,
    ready.length ? el('div', { class: 'ml-pick-bar' }, [
      el('div', { role: 'status' }, picked.length
        ? [el('b', { text: `เลือกเบิก ${tripDays(picked).length} วัน (${picked.length} เที่ยว)` }), el('span', { text: `${nf(pick.km)} กม. · ฿${nf(pick.pay, 2)}` })]
        : [el('b', { text: 'ติ๊กเลือกวันที่จะเบิก' }), el('span', { text: 'หรือติ๊กที่ชื่อเดือนเพื่อเลือกทั้งเดือน' })]),
      go,
    ]) : null,
  ]);
}

function viewFuel() {
  const all = carReceipts();
  if (!all.length) return el('div', { class: 'd-card ml-empty' }, [el('h2', { text: 'ยังไม่มีใบเสร็จน้ำมัน' }), el('p', { text: 'ทุกเดือนที่จะเบิกต้องมีใบเสร็จของเดือนนั้นอย่างน้อย 1 ใบ เพื่อคิดราคาเฉลี่ยและเพดานยอดเบิก' })]);
  return el('div', {}, monthsOf(all).map((ym, i) => {
    const recs = monthReceipts(ym);
    return monthBox({
      ym, i, chip: `${recs.length} ใบ`, urgent: recs.some(r => !r.photo),
      total: `ยอดรวม ฿${nf(recs.reduce((a, r) => a + Math.round(r.amount * 100), 0) / 100, 2)}`,
      body: () => [
        cols('list', ['วันที่', 'สถานี', 'ปริมาณ', 'สถานะ', 'จ่ายจริง', '']),
        ...[...recs].reverse().map(r => el('div', { class: 'ml-row list' }, [
          dayCell(r.date),
          cell('mn', [el('button', { class: 'ml-title', text: r.station, onclick: () => receiptDetail(r) }), el('span', { class: 'ml-sub', text: `เลขที่ ${r.no}` })]),
          cell('od', [`${lit(r.liters)} ลิตร × ${nf(r.price, 2)}`]),
          cell('st', [
            r.claimId ? tag('g', 'ใช้เบิกแล้ว') : null,
            r.photo ? null : tag('r', 'ขาดรูปใบเสร็จ'),
            r.nameOk && r.plateOk ? tag('g', 'มีชื่อและทะเบียน') : tag('r', !r.nameOk && !r.plateOk ? 'ไม่มีชื่อและทะเบียน' : r.nameOk ? 'ไม่มีทะเบียนรถ' : 'ไม่มีชื่อเจ้าของรถ'),
          ]),
          cell('am', [`฿${nf(r.amount, 2)}`]),
          cell('ac', [!r.claimId && !r.photo ? el('button', { class: 'btn sm primary', text: 'เพิ่มรูป', onclick: () => receiptForm(r) }) : el('button', { class: 'btn sm ghost', text: 'ดูรายละเอียด', onclick: () => receiptDetail(r) })]),
        ])),
      ],
    });
  }));
}

// ───────────────────────── ฟอร์มเที่ยวเดินทาง ─────────────────────────
function tripForm(t) {
  const v = vehicle();
  if (!t && openTrip()) {
    // รถคันเดียวออกสองเที่ยวพร้อมกันไม่ได้ — พาไปปิดเที่ยวที่ค้างก่อน
    toast('ยังมีเที่ยวที่ไม่ได้ใส่ไมล์หลังกลับ ใส่ให้ครบก่อนเริ่มเที่ยวใหม่', 4000);
    t = openTrip();
  }
  let d = readDraft('trip', { id: t?.id, baseline: t?.updatedAt });
  if (d && !t && S.mileageTrips.some(x => x.id === d.id)) { clearDraft('trip'); d = null; } // บันทึกไปแล้วจริงตอนเน็ตช้า
  const id = t?.id || d?.id || newId();
  const val = d?.values || {
    date: t?.date || todayISO(), from: t?.from ?? 'ร้าน Perfect Pet House', to: t?.to || '', why: t?.why || '',
    start: t ? String(t.start) : '', end: t?.end ? String(t.end) : '',
  };
  const photos = { ...(d?.photos || {}) };
  const others = carTrips().filter(x => x.id !== id), last = lastOdo(others);

  const inp = {
    date: el('input', { type: 'date', value: val.date, max: todayISO() }),
    from: text(val.from), to: text(val.to, { placeholder: 'ชื่อสถานที่ ไป-กลับ' }), why: text(val.why, { placeholder: 'เช่น ซื้อทรายแมว 10 ถุง' }),
    start: text(val.start, { inputmode: 'numeric', maxlength: 9, class: 'ml-num' }),
    end: text(val.end, { inputmode: 'numeric', maxlength: 9, class: 'ml-num' }),
  };
  const res = resultBox();
  const saveBtn = el('button', { type: 'submit', class: 'btn primary' });
  const read = () => Object.fromEntries(Object.entries(inp).map(([k, i]) => [k, i.value.trim()]));
  const has = (k) => !!(photos[k] || t?.[k === 'start' ? 'photoStart' : 'photoEnd']);

  // คืนข้อมูลพร้อมบันทึก หรือข้อความผิดพลาด
  function parse() {
    const x = read(), start = readNumber(x.start), end = x.end ? readNumber(x.end) : null;
    if (!x.date) return { err: 'เลือกวันที่เดินทาง' };
    if (x.date > todayISO()) return { err: 'วันที่เดินทางเป็นวันในอนาคต' };
    if (!x.start) return { err: '', hint: last ? `ไมล์ล่าสุดของรถคันนี้คือ ${nf(last)} กม.` : 'ใส่เลขไมล์ก่อนออกเดินทาง', todo: 'ใส่เลขไมล์ก่อนออก' };
    if (!Number.isInteger(start) || start <= 0) return { err: 'ไมล์ก่อนออกต้องเป็นเลขจำนวนเต็มตามหน้าปัด' };
    if (end !== null && (!Number.isInteger(end) || end <= 0)) return { err: 'ไมล์หลังกลับต้องเป็นเลขจำนวนเต็มตามหน้าปัด' };
    const p = odoProblem({ id, date: x.date, start, end }, others);
    if (p) return { err: p };
    const missing = [['from', 'ต้นทาง'], ['to', 'ปลายทาง'], ['why', 'งานที่ไปทำ']].filter(([k]) => !x[k]).map(m => m[1]);
    return { data: { ...x, start, end }, todo: missing.length ? `ยังไม่ได้กรอก ${missing.join(' ')}` : '' };
  }
  function live() {
    const p = parse();
    saveBtn.textContent = inp.end.value.trim() ? 'บันทึกเที่ยวนี้' : t ? 'บันทึก' : 'บันทึกและออกเดินทาง';
    if (p.err) return res.set(p.err, 'bad');
    if (p.hint) return res.set(p.hint);
    if (p.data.end) {
      const lack = [!has('start') && 'ก่อนออก', !has('end') && 'หลังกลับ'].filter(Boolean);
      return res.set(`ระยะทาง ${nf(p.data.end - p.data.start)} กม.${lack.length ? ` · ขาดรูปไมล์${lack.join('และ')} ยังอนุมัติไม่ได้จนกว่าจะแนบ` : ''}`, lack.length ? 'warn' : 'ok');
    }
    return res.set('บันทึกไว้ก่อนได้ กลับถึงแล้วค่อยมาใส่ไมล์หลังกลับ');
  }
  const keep = () => saveDraft('trip', { id, editing: !!t, vehicleId: v.id, baseline: t?.updatedAt || '', values: read(), photos });
  Object.values(inp).forEach(i => { own(i); i.addEventListener('input', () => { keep(); live(); }); });
  const ph = (k, label) => photoInput({
    label, src: photos[k], existingId: t?.[k === 'start' ? 'photoStart' : 'photoEnd'] ? `${id}_${k}` : null, maxChars: 500 * 1024,
    onPick: (data) => { photos[k] = data; keep(); live(); },
    scan: { kind: 'odo', fields: [[inp[k], 'เลขไมล์']], values: (x) => [cleanOdo(x)] },
  });

  const form = el('form', { class: 'ml-form', novalidate: true }, [
    el('h2', { text: t ? (t.end ? 'แก้ไขเที่ยวเดินทาง' : 'ใส่ไมล์หลังกลับ') : 'เริ่มเที่ยวใหม่' }),
    el('p', { class: 'ml-formsub', text: `${v.plate} · ${v.who}` }),
    t?.note && el('div', { class: 'ml-res bad', text: `เจ้าของส่งกลับ: ${t.note}` }),
    d && el('div', { class: 'ml-res ml-draft' }, ['กู้ข้อมูลที่กรอกค้างไว้ให้แล้ว ', el('button', { type: 'button', class: 'btn sm ghost', text: 'ล้างแล้วเริ่มใหม่', onclick: () => { clearDraft('trip'); m.close(); tripForm(t); } })]),
    el('div', { class: 'ml-odo' }, [
      el('div', { class: 'ml-obox' }, [field('ไมล์ก่อนออก', inp.start), ph('start', 'หน้าปัดก่อนออก')]),
      el('div', { class: 'ml-obox' }, [field('ไมล์หลังกลับ', inp.end), ph('end', 'หน้าปัดหลังกลับ')]),
    ]),
    field('ไปทำอะไรให้ร้าน', inp.why),
    el('div', { class: 'row' }, [field('ออกจาก', inp.from), field('ไปที่', inp.to)]),
    field('วันที่เดินทาง', inp.date),
    res.node,
    el('div', { class: 'ml-acts' }, [el('button', { type: 'button', class: 'btn', text: 'ปิด', onclick: () => m.close() }), saveBtn]),
  ]);
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (shrinking) return res.set(SHRINKING_MSG, 'warn');
    const p = parse();
    if (p.err || p.todo) return res.set(p.err || p.todo, 'bad');
    const { data } = p, km = data.end ? data.end - data.start : 0;
    if (km > LONG_TRIP_KM && !await confirmDialog(`เที่ยวนี้ ${nf(km)} กม. ตรวจเลขไมล์อีกครั้งว่าถูกต้อง`, { okText: 'ถูกต้อง บันทึกเลย' })) return;
    const email = t ? (t.email || '') : (v.email || '');
    const ops = [{
      col: 'mileageTrips', id, isNew: !t,
      data: {
        ...data, vehicleId: v.id, email, photoStart: has('start'), photoEnd: has('end'),
        approved: false, note: '', claimId: '', ...(t ? {} : { createdBy: myEmail() }), // แก้แล้วต้องให้เจ้าของตรวจใหม่เสมอ
      },
      ...(t ? { expect: { updatedAt: t.updatedAt, claimId: '', ...(isStaff() ? { approved: false } : {}) } } : {}),
    }, ...['start', 'end'].filter(k => photos[k]).map(k => ({
      col: 'mileagePhotos', id: `${id}_${k}`, data: { parent: id, kind: 'trip', email, data: photos[k] },
    }))];
    if (await busy(saveBtn, 'กำลังบันทึก…', () => commit(ops), (msg) => res.set(msg, 'bad'))) {
      ['start', 'end'].forEach(k => { if (photos[k]) photoCache.set(`${id}_${k}`, photos[k]); });
      clearDraft('trip'); m.close();
      show(data.date);
      toast(data.end ? 'บันทึกเที่ยวแล้ว' : 'บันทึกไมล์ก่อนออกแล้ว ขับขี่ปลอดภัย');
    }
  };
  const m = openModal(form);
  live();
}

function detailRows(rows) {
  return el('dl', { class: 'ml-dl' }, rows.flatMap(([k, x]) => [el('dt', { text: k }), el('dd', { text: x })]));
}

function tripDetail(t) {
  const owner = !isStaff(), canApprove = owner && tripReady(t) && !t.approved && !t.claimId;
  const res = resultBox(); res.set('');
  const approve = el('button', { class: 'btn primary', html: icons.check + ' อนุมัติเที่ยวนี้' });
  // ต้องเห็นรูปครบสองใบก่อน ปุ่มอนุมัติจึงกดได้
  let seen = 0;
  approve.disabled = true;
  const ready = () => { if (++seen === 2) { approve.disabled = false; res.set('เทียบเลขในรูปกับเลขที่กรอก ถ้าตรงกันให้อนุมัติ'); } };
  if (canApprove) res.set('รอโหลดรูปครบสองใบก่อนอนุมัติ');
  const expect = { updatedAt: t.updatedAt, claimId: '' };
  approve.onclick = async () => {
    const ok = await busy(approve, 'กำลังบันทึก…', () => commit([{
      col: 'mileageTrips', id: t.id, expect, data: { approved: true, note: '', approvedBy: myEmail(), approvedAt: new Date().toISOString() },
    }]), (msg) => res.set(msg, 'bad'));
    if (ok) { m.close(); toast('อนุมัติแล้ว'); }
  };
  const box = (k, label, num, on) => el('div', { class: 'ml-obox' }, [
    el('b', { text: `${label}: ${num ? nf(num) : 'ยังไม่ได้ใส่'}` }),
    on ? photoView(`${t.id}_${k}`, `รูป${label}`, ready) : el('div', { class: 'ml-view' }, [el('span', { class: 'muted', text: 'ยังไม่มีรูป' })]),
  ]);
  const back = el('button', { class: 'btn', text: 'ส่งกลับให้แก้' });
  back.onclick = () => rejectForm(t, expect, () => m.close());
  const m = openModal(el('div', { class: 'ml-form' }, [
    el('h2', { text: t.why }),
    el('div', { class: 'ml-tags' }, [tag(...tripStatus(t))]),
    t.note && el('div', { class: 'ml-res bad', text: `ส่งกลับเพราะ: ${t.note}` }),
    el('div', { class: 'ml-odo' }, [box('start', 'ไมล์ก่อนออก', t.start, t.photoStart), box('end', 'ไมล์หลังกลับ', t.end, t.photoEnd)]),
    detailRows([['วันที่', shortDate(t.date)], ['เส้นทาง', `${t.from} → ${t.to}`], ['ระยะทาง', t.end ? `${nf(tripKm(t))} กม.` : 'ยังไม่กลับ'], ...(t.claimId ? [['ใบเบิก', t.claimId]] : [])]),
    res.node,
    el('div', { class: 'ml-acts' }, [
      canEditTrip(t) && el('button', { class: 'btn ghost ml-del', text: 'ลบ', onclick: async () => {
        if (!await confirmDialog('ลบเที่ยวนี้พร้อมรูป? กู้คืนไม่ได้', { danger: true, okText: 'ลบเที่ยวนี้' })) return;
        try {
          await guarded(() => commit([
            ...['start', 'end'].filter(k => t[k === 'start' ? 'photoStart' : 'photoEnd']).map(k => ({ col: 'mileagePhotos', id: `${t.id}_${k}`, del: true })),
            { col: 'mileageTrips', id: t.id, del: true, expect },
          ]));
          m.close(); toast('ลบเที่ยวแล้ว');
        } catch (e) { console.error(e); res.set(errText(e), 'bad'); }
      } }),
      canEditTrip(t) && el('button', { class: 'btn', text: 'แก้ไข', onclick: async () => {
        if (t.approved && !await confirmDialog('เที่ยวนี้อนุมัติแล้ว ถ้าแก้ไขต้องตรวจและอนุมัติใหม่', { okText: 'แก้ไข' })) return;
        m.close(); tripForm(t);
      } }),
      canApprove && t.email && back,
      canApprove && approve,
    ]),
  ]));
}

function rejectForm(t, expect, done) {
  const why = text('', { placeholder: 'เช่น เลขในรูปไม่ตรงกับที่กรอก' });
  const res = resultBox(); res.set('');
  const btn = el('button', { type: 'submit', class: 'btn primary', text: 'ส่งกลับให้แก้' });
  const form = el('form', { class: 'ml-form', novalidate: true }, [
    el('h2', { text: 'ส่งกลับให้แก้' }), field('บอกพนักงานว่าต้องแก้อะไร', why), res.node,
    el('div', { class: 'ml-acts' }, [el('button', { type: 'button', class: 'btn', text: 'ยกเลิก', onclick: () => m.close() }), btn]),
  ]);
  form.onsubmit = async (e) => {
    e.preventDefault();
    const note = why.value.trim();
    if (!note) return res.set('ใส่เหตุผลก่อน พนักงานจะได้แก้ถูกจุด', 'bad');
    if (await busy(btn, 'กำลังส่ง…', () => commit([{ col: 'mileageTrips', id: t.id, expect, data: { note, approved: false } }]), (msg) => res.set(msg, 'bad'))) {
      m.close(); done(); toast('ส่งกลับให้แก้แล้ว');
    }
  };
  const m = openModal(form);
  why.focus();
}

// ───────────────────────── ใบเสร็จน้ำมัน ─────────────────────────
function receiptForm(r) {
  const v = vehicle();
  let d = readDraft('receipt', { id: r?.id, baseline: r?.updatedAt });
  if (d && !r && S.fuelReceipts.some(x => x.id === d.id)) { clearDraft('receipt'); d = null; }
  const id = r?.id || d?.id || newId();
  const val = d?.values || {
    date: r?.date || todayISO(), no: r?.no || '', station: r?.station || '', liters: r ? String(r.liters) : '', price: r ? String(r.price) : '', amount: r ? String(r.amount) : '',
    nameOk: !!r?.nameOk, plateOk: !!r?.plateOk,
  };
  const photos = { ...(d?.photos || {}) };
  const inp = {
    date: el('input', { type: 'date', value: val.date, max: todayISO() }), no: text(val.no, { maxlength: 40 }), station: text(val.station),
    liters: text(val.liters, { inputmode: 'decimal', maxlength: 9 }), price: text(val.price, { inputmode: 'decimal', maxlength: 9 }), amount: text(val.amount, { inputmode: 'decimal', maxlength: 12 }),
  };
  if (!r && val.date === todayISO()) inp.date.dataset.auto = 'default';
  const nameOk = check(`มีชื่อเจ้าของรถ (${v.carOwner || v.who})`, val.nameOk), plateOk = check(`มีเลขทะเบียน ${v.plate}`, val.plateOk);
  const res = resultBox();
  const saveBtn = el('button', { type: 'submit', class: 'btn primary', text: 'บันทึกใบเสร็จ' });
  const read = () => ({ ...Object.fromEntries(Object.entries(inp).map(([k, i]) => [k, i.value.trim()])), nameOk: nameOk.input.checked, plateOk: plateOk.input.checked });
  function parse() {
    const x = read(), liters = readNumber(x.liters), price = readNumber(x.price), amount = readNumber(x.amount);
    if (!x.date) return { err: 'เลือกวันที่เติมน้ำมัน' };
    if (x.date > todayISO()) return { err: 'วันที่บนใบเสร็จเป็นวันในอนาคต' };
    if (!x.no || !x.station) return { todo: 'กรอกเลขที่ใบเสร็จและชื่อสถานี' };
    const dup = duplicateReceipt({ id, ...x }, S.fuelReceipts);
    if (dup) return { err: `ใบเสร็จเลขที่นี้บันทึกไว้แล้ว (${shortDate(dup.date)} ${nf(dup.amount, 2)} บาท)` };
    if (!x.liters || !x.price || !x.amount) return { todo: 'กรอกจำนวนลิตร ราคาต่อลิตร และยอดที่จ่ายตามใบเสร็จ' };
    if (![liters, price, amount].every(n => n > 0)) return { err: 'ลิตร ราคา และยอดจ่ายต้องเป็นตัวเลขมากกว่า 0' };
    const full = liters * price;
    if (amount > full + 1) return { err: `ยอดจ่ายมากกว่า ลิตร × ราคา (${nf(full, 2)} บาท) ตรวจตัวเลขอีกครั้ง` };
    return { data: { ...x, liters: Math.round(liters * 1000) / 1000, price: Math.round(price * 100) / 100, amount: Math.round(amount * 100) / 100 }, full };
  }
  function live() {
    const p = parse();
    if (p.err) return res.set(p.err, 'bad');
    if (p.todo) return res.set(p.todo);
    if (p.data.amount < p.full - 1) return res.set(`ยอดจ่ายน้อยกว่า ลิตร × ราคา ${nf(p.full - p.data.amount, 2)} บาท ถ้าเป็นส่วนลดบันทึกได้เลย`, 'warn');
    if (!(photos.slip || r?.photo)) return res.set('ขาดรูปใบเสร็จ ออกใบเบิกไม่ได้จนกว่าจะแนบ', 'warn');
    if (!p.data.nameOk || !p.data.plateOk) return res.set('ใบเสร็จควรมีทั้งชื่อเจ้าของรถและทะเบียน ขอให้ปั๊มออกใบใหม่ถ้าทำได้', 'warn');
    return res.set('ข้อมูลครบ', 'ok');
  }
  const keep = () => saveDraft('receipt', { id, editing: !!r, vehicleId: v.id, baseline: r?.updatedAt || '', values: read(), photos });
  [...Object.values(inp), nameOk.input, plateOk.input].forEach(i => { own(i); i.addEventListener('input', () => { keep(); live(); }); });
  const scan = {
    kind: 'receipt',
    fields: [[inp.date, 'วันที่'], [inp.no, 'เลขที่ใบเสร็จ'], [inp.station, 'ชื่อสถานี'], [inp.liters, 'ลิตร'], [inp.price, 'บาท/ลิตร'], [inp.amount, 'จ่ายจริง'], [nameOk.input], [plateOk.input]],
    values: (x) => {
      const c = cleanReceipt(x, todayISO());
      return [c.date, c.no, c.station, c.liters, c.price, c.amount, sameName(x?.buyer, v.carOwner || v.who), samePlate(x?.plate, v.plate)];
    },
  };

  const form = el('form', { class: 'ml-form', novalidate: true }, [
    el('h2', { text: r ? 'แก้ไขใบเสร็จน้ำมัน' : 'เพิ่มใบเสร็จน้ำมัน' }),
    el('p', { class: 'ml-formsub', text: `${v.plate} · ${v.who}` }),
    d && el('div', { class: 'ml-res ml-draft' }, ['กู้ข้อมูลที่กรอกค้างไว้ให้แล้ว ', el('button', { type: 'button', class: 'btn sm ghost', text: 'ล้างแล้วเริ่มใหม่', onclick: () => { clearDraft('receipt'); m.close(); receiptForm(r); } })]),
    el('div', { class: 'ml-obox ml-slip' }, [photoInput({ label: 'ใบเสร็จ', src: photos.slip, existingId: r?.photo ? `${id}_slip` : null, maxChars: 850 * 1024, onPick: (x) => { photos.slip = x; keep(); live(); }, scan })]),
    el('div', { class: 'row' }, [field('วันที่เติม', inp.date), field('เลขที่ใบเสร็จ', inp.no)]),
    field('ชื่อสถานีบริการ', inp.station),
    el('div', { class: 'ml-three' }, [field('ลิตร', inp.liters), field('บาท/ลิตร', inp.price), field('จ่ายจริง (บาท)', inp.amount)]),
    el('fieldset', { class: 'ml-set' }, [el('legend', { text: 'บนใบเสร็จระบุไว้' }), nameOk.node, plateOk.node]),
    res.node,
    el('div', { class: 'ml-acts' }, [el('button', { type: 'button', class: 'btn', text: 'ปิด', onclick: () => m.close() }), saveBtn]),
  ]);
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (shrinking) return res.set(SHRINKING_MSG, 'warn');
    const p = parse();
    if (!p.data) return res.set(p.err || p.todo, 'bad');
    const email = r ? (r.email || '') : (v.email || '');
    const ops = [{
      col: 'fuelReceipts', id, isNew: !r,
      data: { ...p.data, vehicleId: v.id, email, photo: !!(photos.slip || r?.photo), claimId: '', ...(r ? {} : { createdBy: myEmail() }) },
      ...(r ? { expect: { updatedAt: r.updatedAt, claimId: '' } } : {}),
    }, ...(photos.slip ? [{ col: 'mileagePhotos', id: `${id}_slip`, data: { parent: id, kind: 'receipt', email, data: photos.slip } }] : [])];
    if (await busy(saveBtn, 'กำลังบันทึก…', () => commit(ops), (msg) => res.set(msg, 'bad'))) {
      if (photos.slip) photoCache.set(`${id}_slip`, photos.slip);
      clearDraft('receipt'); m.close();
      S.tab = 'fuel'; S.open[`fuel-${ymOf(p.data)}`] = true; draw();
      toast('บันทึกใบเสร็จแล้ว');
    }
  };
  const m = openModal(form);
  live();
}

function receiptDetail(r) {
  const res = resultBox(); res.set('');
  const m = openModal(el('div', { class: 'ml-form' }, [
    el('h2', { text: r.station }),
    r.claimId && el('div', { class: 'ml-tags' }, [tag('g', `เบิกแล้ว ${r.claimId}`)]),
    r.photo ? photoView(`${r.id}_slip`, 'รูปใบเสร็จ') : el('div', { class: 'ml-view' }, [el('span', { class: 'muted', text: 'ยังไม่มีรูปใบเสร็จ' })]),
    detailRows([['วันที่', shortDate(r.date)], ['เลขที่', r.no], ['ปริมาณ', `${lit(r.liters)} ลิตร × ${nf(r.price, 2)} บาท`], ['จ่ายจริง', `${nf(r.amount, 2)} บาท`],
      ['ชื่อเจ้าของรถ', r.nameOk ? 'มี' : 'ไม่มี'], ['เลขทะเบียน', r.plateOk ? 'มี' : 'ไม่มี']]),
    res.node,
    !r.claimId && el('div', { class: 'ml-acts' }, [
      el('button', { class: 'btn ghost ml-del', text: 'ลบ', onclick: async () => {
        if (!await confirmDialog('ลบใบเสร็จนี้พร้อมรูป? กู้คืนไม่ได้', { danger: true, okText: 'ลบใบเสร็จ' })) return;
        try {
          await guarded(() => commit([...(r.photo ? [{ col: 'mileagePhotos', id: `${r.id}_slip`, del: true }] : []),
            { col: 'fuelReceipts', id: r.id, del: true, expect: { updatedAt: r.updatedAt, claimId: '' } }]));
          m.close(); toast('ลบใบเสร็จแล้ว');
        } catch (e) { console.error(e); res.set(errText(e), 'bad'); }
      } }),
      el('button', { class: 'btn', text: 'แก้ไข', onclick: () => { m.close(); receiptForm(r); } }),
    ]),
  ]));
}

// ───────────────────────── ใบเบิก ─────────────────────────
function viewClaims() {
  const all = carClaims();
  if (!all.length) return el('div', { class: 'd-card ml-empty' }, [el('h2', { text: 'ยังไม่มีใบเบิก' }), el('p', { text: 'ไปที่แท็บ การเดินทาง ติ๊กเลือกวันที่จะเบิก แล้วกด ออกใบเบิก' })]);
  return el('div', {}, monthsOf(all, c => c.month).map((ym, i) => {
    const list = all.filter(c => c.month === ym).sort((a, b) => (a.id < b.id ? 1 : -1)), live = issuedClaims(ym);
    return monthBox({
      ym, i, chip: `${live.length} ใบ`, total: `ยอดรวม ฿${nf(live.reduce((a, c) => a + Math.round(c.calc.pay * 100), 0) / 100, 2)}`,
      body: () => [
        cols('list', ['ออกเมื่อ', 'เลขที่', 'ระยะทาง', 'สถานะ', 'ยอดเบิก', '']),
        ...list.map(c => {
          const off = c.status === 'void';
          const voidBtn = el('button', { class: 'btn sm ghost ml-del', text: 'ยกเลิกใบ' });
          voidBtn.onclick = () => voidClaim(c, voidBtn);
          return el('div', { class: `ml-row list${off ? ' off' : ''}` }, [
            dayCell(c.issuedDate),
            cell('mn', [el('b', { text: c.id }), el('span', { class: 'ml-sub', text: `วันที่ใช้รถ ${daysLabel(c.month, c.trips)}` })]),
            cell('od', [`${nf(c.calc.km)} กม.`]),
            cell('st', [off ? tag('r', 'ยกเลิกแล้ว') : tag('g', 'ออกแล้ว')]),
            cell('am', [`฿${nf(c.calc.pay, 2)}`]),
            cell('ac', [pdfButton('PDF', () => ({ claim: c }), !off, false, true), off ? null : voidBtn]),
          ]);
        }),
      ],
    });
  }));
}

// ตรวจก่อนออกใบ: วันที่เลือก วิธีคิดยอด และสิ่งที่ยังขาด
function claimReview(m, picked) {
  const v = vehicle(), { ym, recs, ready } = m, calc = m.calcFor(picked);
  const line = (a, b, sub) => el('div', { class: 'ml-line' }, [el('span', {}, [a, sub && el('small', { text: sub })]), el('span', { text: b })]);
  const dup = recs.find(r => duplicateReceipt(r, S.fuelReceipts));
  const block = [
    companyReady() ? '' : 'ยังไม่ได้กรอกข้อมูลบริษัท ไปที่แท็บ รถ & บริษัท',
    recs.length ? '' : 'เดือนนี้ยังไม่มีใบเสร็จน้ำมัน จึงคิดราคาเฉลี่ยไม่ได้',
    recs.every(r => r.photo) ? '' : 'มีใบเสร็จของเดือนนี้ที่ยังไม่แนบรูป',
    dup ? `ใบเสร็จเลขที่ ${dup.no} ซ้ำกับอีกใบ ลบออกหนึ่งใบก่อน` : '',
    recs.length && !calc.cap ? 'เบิกครบตามยอดใบเสร็จของเดือนนี้แล้ว ถ้ามีใบเสร็จเพิ่มให้บันทึกก่อน' : '',
  ].filter(Boolean);
  const left = ready.length - picked.length;
  const warn = [
    calc.cap && calc.raw > calc.cap ? 'ยอดคำนวณเกินเพดานใบเสร็จ จึงเบิกได้เท่าเพดาน' : '',
    left ? `ยังมีเที่ยวพร้อมเบิกที่ไม่ได้เลือกอีก ${left} เที่ยว ออกเป็นใบถัดไปได้` : '',
    recs.every(r => r.nameOk && r.plateOk) ? '' : 'มีใบเสร็จที่ไม่มีชื่อเจ้าของรถหรือทะเบียน บริษัทอาจลงเป็นค่าใช้จ่ายไม่ได้',
    ym === todayISO().slice(0, 7) ? 'เดือนนี้ยังไม่จบ ถ้าเติมน้ำมันเพิ่ม ราคาเฉลี่ยของใบถัดไปอาจไม่เท่าใบนี้' : '',
    v.permitSigned ? '' : 'ยังไม่ได้ลงนามระเบียบบริษัทและหนังสืออนุญาตใช้รถ (ทำครั้งเดียว)',
  ].filter(Boolean);
  const res = resultBox(); res.set('');
  const issue = el('button', { class: 'btn primary', text: `ออกใบเบิก ฿${nf(calc.pay, 2)}` });
  issue.disabled = block.length > 0;
  issue.onclick = async () => {
    if (!await busy(issue, 'กำลังออกใบเบิก…', () => issueClaim(m, v, picked, calc), (msg) => res.set(msg, 'bad'), 90000)) return;
    picked.forEach(t => S.sel.delete(t.id));
    modal.close(); S.tab = 'claim'; S.open[`claim-${ym}`] = true; draw();
  };
  const modal = openModal(el('div', { class: 'ml-form' }, [
    el('h2', { text: `ใบเบิก ${monthLabel(ym)}` }),
    el('p', { class: 'ml-formsub', text: `${v.who} · ${v.plate} · วันที่ ${daysLabel(ym, picked)}` }),
    line('ระยะทางงาน', `${nf(calc.km)} กม.`, `${picked.length} เที่ยวที่เลือก`),
    line('น้ำมันที่ใช้กับงาน', `${nf(calc.used, 2)} ลิตร`, `${nf(calc.km)} กม. ÷ ${v.kmpl} กม./ลิตร`),
    line('ราคาน้ำมันเฉลี่ย', `${nf(calc.avg, 2)} บาท/ลิตร`, `${nf(calc.paid, 2)} บาท ÷ ${lit(calc.liters)} ลิตร จากใบเสร็จทั้งเดือน`),
    line('คำนวณได้', `${nf(calc.raw, 2)} บาท`),
    line('เพดานตามใบเสร็จ', `${nf(calc.cap, 2)} บาท`, calc.claimed ? `${nf(calc.paid, 2)} − เบิกไปแล้ว ${nf(calc.claimed, 2)} บาท` : 'เบิกเกินยอดที่จ่ายจริงไม่ได้'),
    el('div', { class: 'ml-line tot' }, [el('span', { text: 'ยอดเบิก' }), el('span', { text: `฿${nf(calc.pay, 2)}` })]),
    ...block.map(t => checkRow('no', t)), ...warn.map(t => checkRow('warn', t)),
    res.node,
    el('div', { class: 'ml-acts' }, [pdfButton('ดูร่าง PDF', () => ({ claim: snapshot('', m, v, picked, calc), draft: true }), false, block.length > 0), issue]),
  ]));
}

function checkRow(kind, label) {
  return el('div', { class: `ml-chk ${kind}` }, [el('span', { class: 'ml-ic', html: icons[kind === 'ok' ? 'check' : 'alert'] }), el('span', { text: label })]);
}

function snapshot(no, m, v, trips, calc) {
  const co = company();
  return {
    id: no, status: 'issued', month: m.ym, prior: m.claims.map(c => c.id), vehicleId: v.id, issuedDate: todayISO(), issuedBy: myEmail(),
    company: { name: co.name || '', addr: co.addr || '', tax: co.tax || '', tel: co.tel || '' },
    vehicle: { who: v.who, pos: v.pos || '', carOwner: v.carOwner || v.who, plate: v.plate, model: v.model || '', kmpl: v.kmpl },
    trips: trips.map(({ id, date, from, to, why, start, end }) => ({ id, date, from, to, why, start, end })),
    receipts: m.recs.map(({ id, date, no: n, station, liters, price, amount }) => ({ id, date, no: n, station, liters, price, amount })),
    calc,
  };
}

async function issueClaim(m, v, trips, calc) {
  const taken = [];
  for (let i = 0; i < 5; i++) {
    const no = nextClaimNo(m.ym, [...S.fuelClaims, ...taken]);
    const { id, ...data } = snapshot(no, m, v, trips, calc);
    try {
      await commitMany(commit, [
        { col: 'fuelClaims', id, data, isNew: true, expect: null },
        // เขียนใบเสร็จซ้ำทุกครั้งแม้ถูกใช้ในใบก่อนแล้ว: ถ้าสองเครื่องออกใบของเดือนเดียวกันพร้อมกัน เครื่องหลังจะถูกปฏิเสธ ยอดรวมจึงไม่เกินเพดาน
        ...m.recs.map(r => ({ col: 'fuelReceipts', id: r.id, data: { claimId: no }, expect: { claimId: r.claimId || '', updatedAt: r.updatedAt } })),
        ...trips.map(t => ({ col: 'mileageTrips', id: t.id, data: { claimId: no }, expect: { approved: true, claimId: '', updatedAt: t.updatedAt } })),
      ]);
      toast(`ออกใบเบิก ${no} แล้ว`);
      return;
    } catch (e) {
      if (e.code !== 'changed' || e.col !== 'fuelClaims') throw e;
      taken.push({ id: no }); // เลขนี้ถูกใช้จากอีกเครื่องพอดี → ลองเลขถัดไป
    }
  }
  throw new Error('ออกเลขใบเบิกไม่สำเร็จ ลองอีกครั้ง');
}

async function voidClaim(claim, btn) {
  if (!await confirmDialog(`ยกเลิก ${claim.id}? เที่ยวและใบเสร็จจะกลับมาแก้และเบิกใหม่ได้ ถ้าบริษัทจ่ายเงินตามใบนี้ไปแล้ว อย่ายกเลิก`, { danger: true, okText: 'ยกเลิกใบเบิก' })) return;
  await busy(btn, 'กำลังยกเลิก…', async () => {
    await commitMany(commit, [
      ...S.mileageTrips.filter(t => t.claimId === claim.id).map(t => ({ col: 'mileageTrips', id: t.id, data: { claimId: '' } })),
      // ใบเสร็จที่ใบอื่นของเดือนนี้ยังใช้อยู่ ต้องล็อกต่อ
      ...S.fuelReceipts.filter(r => r.claimId === claim.id).map(r => ({
        col: 'fuelReceipts', id: r.id, data: { claimId: S.fuelClaims.find(c => c.id !== claim.id && c.status === 'issued' && c.receipts.some(x => x.id === r.id))?.id || '' },
      })),
      { col: 'fuelClaims', id: claim.id, data: { status: 'void', voidedAt: new Date().toISOString(), voidedBy: myEmail() }, expect: { status: 'issued' } },
    ]);
    toast(`ยกเลิก ${claim.id} แล้ว`);
  }, null, 90000);
}

function pdfButton(label, get, primary, disabled, small) {
  const btn = el('button', { class: `btn${primary ? ' primary' : ''}${small ? ' sm' : ''}`, html: `${icons.print} ${label}` });
  btn.disabled = !!disabled;
  btn.onclick = () => busy(btn, 'กำลังโหลดรูป…', async () => {
    const { claim, draft } = get();
    const ids = [...claim.trips.flatMap(t => [`${t.id}_start`, `${t.id}_end`]), ...claim.receipts.map(r => `${r.id}_slip`)];
    const photos = new Map();
    let lost = 0;
    // ทีละ 6 รูป — เดือนที่มีหลายสิบเที่ยวจะได้ไม่ดึงพร้อมกันจนมือถือค้าง
    for (let i = 0; i < ids.length; i += 6) {
      await Promise.all(ids.slice(i, i + 6).map(id => loadPhoto(id).then(s => photos.set(id, s), (e) => { console.error(id, e); lost++; })));
    }
    const sheet = buildClaimSheet(claim, photos, { draft });
    // รอถอดรหัสรูปให้ครบก่อน ไม่งั้น PDF บางเครื่องออกมาเป็นช่องว่าง
    await Promise.all([...sheet.querySelectorAll('img')].map(i => i.decode?.().catch(() => {})));
    if (lost) toast(`โหลดรูปไม่ได้ ${lost} รูป เอกสารยังไม่ครบ ปิดแล้วลองใหม่ก่อนพิมพ์`, 6000);
    printSheet(sheet, { filename: draft ? `ร่างใบเบิกค่าน้ำมัน ${monthLabel(claim.month)}` : `${claim.id} ${claim.vehicle.plate}` });
  }, null, 180000);
  return btn;
}

// ───────────────────────── รถ & บริษัท (เจ้าของเท่านั้น) ─────────────────────────
function viewSetup() {
  const co = company();
  const list = [...S.mileageVehicles].sort((a, b) => a.who.localeCompare(b.who, 'th'));
  return el('div', { class: 'd-grid' }, [
    el('div', { class: 'd-card' }, [
      el('div', { class: 'd-card-h' }, [el('h2', { text: 'รถที่ใช้เบิก' }), el('span', { class: 'sp' }), el('button', { class: 'btn sm', html: icons.plus + ' เพิ่มรถ', onclick: () => vehicleForm() })]),
      list.length ? null : emptyRow('ยังไม่มีรถ'),
      ...list.map(v => el('div', { class: 'ml-hrow' }, [
        el('div', {}, [el('b', { text: `${v.plate} · ${v.who}` }), el('span', { class: 'ml-sub', text: `${v.kmpl} กม./ลิตร · ${v.email || 'เจ้าของบันทึกเอง'}` })]),
        v.active === false ? tag('o', 'เลิกใช้') : v.permitSigned ? tag('g', 'ลงนามแล้ว') : tag('o', 'ยังไม่ลงนาม'),
        el('button', { class: 'btn sm ghost', text: 'หนังสืออนุญาต', onclick: () => {
          if (!companyReady()) return toast('กรอกข้อมูลบริษัทก่อน', 4000);
          printSheet(buildPolicySheet(company(), { ...v, carOwner: v.carOwner || v.who }), { filename: `ร่างระเบียบและหนังสืออนุญาต ${v.plate}` });
        } }),
        el('button', { class: 'btn sm', text: 'แก้ไข', onclick: () => vehicleForm(v) }),
      ])),
    ]),
    el('div', { class: 'd-card' }, [
      el('div', { class: 'd-card-h' }, [el('h2', { text: 'หัวเอกสารบริษัท' })]),
      companyReady() ? el('div', { class: 'ml-co' }, [detailRows([['ชื่อ', co.name], ['ที่อยู่', co.addr], ['เลขผู้เสียภาษี', co.tax], ['โทร', co.tel || '-']])])
        : emptyRow('ยังไม่ได้กรอก ใช้ชื่อและที่อยู่ให้ตรงกับใบสำคัญจ่ายของบริษัท'),
      el('div', { class: 'ml-cta' }, [el('button', { class: 'btn', text: companyReady() ? 'แก้ไข' : 'กรอกข้อมูลบริษัท', onclick: companyForm })]),
    ]),
  ]);
}

function companyForm() {
  const co = company();
  const name = text(co.name, { maxlength: 160 }), addr = text(co.addr, { maxlength: 240 }), tax = text(co.tax, { inputmode: 'numeric', maxlength: 17 }), tel = text(co.tel, { inputmode: 'tel', maxlength: 30 });
  const res = resultBox(); res.set('');
  const btn = el('button', { type: 'submit', class: 'btn primary', text: 'บันทึก' });
  const form = el('form', { class: 'ml-form', novalidate: true }, [
    el('h2', { text: 'หัวเอกสารบริษัท' }), field('ชื่อบริษัท', name, 'พิมพ์ให้ตรงกับหนังสือรับรอง รวมคำว่า สำนักงานใหญ่'), field('ที่อยู่', addr), field('เลขประจำตัวผู้เสียภาษี 13 หลัก', tax), field('โทร', tel), res.node,
    el('div', { class: 'ml-acts' }, [el('button', { type: 'button', class: 'btn', text: 'ปิด', onclick: () => m.close() }), btn]),
  ]);
  form.onsubmit = async (e) => {
    e.preventDefault();
    const t = tax.value.replace(/\D/g, '');
    if (!name.value.trim() || !addr.value.trim()) return res.set('กรอกชื่อและที่อยู่บริษัท', 'bad');
    if (t.length !== 13) return res.set('เลขผู้เสียภาษีต้องมี 13 หลัก', 'bad');
    if (!validTaxId(t)) return res.set('เลขผู้เสียภาษีไม่ถูกต้อง น่าจะพิมพ์ผิดหนึ่งตัว ตรวจกับใบสำคัญจ่ายอีกครั้ง', 'bad');
    if (await busy(btn, 'กำลังบันทึก…', () => commit([{ col: 'mileageConfig', id: 'main', data: { name: name.value.trim(), addr: addr.value.trim(), tax: t, tel: tel.value.trim() } }]), (msg) => res.set(msg, 'bad'))) {
      m.close(); toast('บันทึกข้อมูลบริษัทแล้ว');
    }
  };
  const m = openModal(form);
}

function vehicleForm(v) {
  const staffList = [...new Set((getSettings()?.staffEmails || []).map(e => String(e).trim().toLowerCase()).filter(Boolean))];
  if (v?.email && !staffList.includes(v.email)) staffList.push(v.email);
  const inp = {
    who: text(v?.who), pos: text(v?.pos, { placeholder: 'เช่น กรรมการ หรือ พนักงานร้าน' }), carOwner: text(v?.carOwner, { placeholder: 'เว้นว่างถ้าเป็นคนเดียวกับผู้เบิก' }),
    plate: text(v?.plate, { maxlength: 40, placeholder: 'รวมจังหวัด' }), model: text(v?.model), kmpl: text(v ? String(v.kmpl) : '', { inputmode: 'decimal', maxlength: 6 }),
    kmplSrc: text(v?.kmplSrc, { placeholder: 'เช่น ป้าย ECO Sticker หรือผลเติมเต็มถัง' }),
  };
  const email = el('select', {}, [['', 'เจ้าของร้านบันทึกเอง'], ...staffList.map(e => [e, e])].map(([val, l]) => {
    const o = el('option', { value: val, text: l }); if (val === (v?.email || '')) o.selected = true; return o;
  }));
  const signed = check('ลงนามระเบียบและหนังสืออนุญาตแล้ว', v?.permitSigned), active = check('ยังใช้รถคันนี้เบิกอยู่', v ? v.active !== false : true);
  const used = v && [...S.mileageTrips, ...S.fuelReceipts].some(x => x.vehicleId === v.id);
  const res = resultBox(); res.set('');
  const btn = el('button', { type: 'submit', class: 'btn primary', text: 'บันทึกรถ' });
  const id = v?.id || newId();
  const form = el('form', { class: 'ml-form', novalidate: true }, [
    el('h2', { text: v ? 'แก้ไขรถ' : 'เพิ่มรถ' }),
    el('div', { class: 'row' }, [field('ชื่อ-สกุลผู้เบิก', inp.who), field('ตำแหน่ง', inp.pos)]),
    field('ชื่อเจ้าของรถตามเล่มทะเบียน', inp.carOwner),
    el('div', { class: 'row' }, [field('ทะเบียนรถ', inp.plate), field('ยี่ห้อ / รุ่น', inp.model)]),
    el('div', { class: 'row' }, [field('อัตรา กม./ลิตร', inp.kmpl), field('ที่มาของตัวเลข', inp.kmplSrc)]),
    field('บัญชีที่บันทึกรถคันนี้', email, 'พนักงานจะเห็นเฉพาะรถและเที่ยวของตัวเอง'),
    signed.node, v && active.node, res.node,
    el('div', { class: 'ml-acts' }, [
      v && !used && el('button', { type: 'button', class: 'btn ghost ml-del', text: 'ลบ', onclick: async () => {
        if (!await confirmDialog(`ลบรถ ${v.plate}?`, { danger: true, okText: 'ลบรถ' })) return;
        try { await guarded(() => commit([{ col: 'mileageVehicles', id: v.id, del: true }])); m.close(); toast('ลบรถแล้ว'); } catch (e) { res.set(errText(e), 'bad'); }
      } }),
      el('button', { type: 'button', class: 'btn', text: 'ปิด', onclick: () => m.close() }), btn,
    ]),
  ]);
  form.onsubmit = async (e) => {
    e.preventDefault();
    const x = Object.fromEntries(Object.entries(inp).map(([k, i]) => [k, i.value.trim()])), kmpl = readNumber(x.kmpl);
    const plateKey = (p) => String(p).replace(/\s/g, '');
    if (!x.who || !x.pos || !x.plate) return res.set('กรอกชื่อผู้เบิก ตำแหน่ง และทะเบียนรถ', 'bad');
    if (S.mileageVehicles.some(o => o.id !== id && plateKey(o.plate) === plateKey(x.plate))) return res.set('มีรถทะเบียนนี้อยู่แล้ว', 'bad');
    if (!(kmpl >= 2 && kmpl <= 80)) return res.set('อัตรา กม./ลิตร ต้องเป็นตัวเลขระหว่าง 2 ถึง 80', 'bad');
    const mail = email.value;
    if (!await busy(btn, 'กำลังบันทึก…', () => commit([{
      col: 'mileageVehicles', id, isNew: !v,
      data: { ...x, kmpl: Math.round(kmpl * 100) / 100, email: mail, permitSigned: signed.input.checked, active: v ? active.input.checked : true },
    }]), (msg) => res.set(msg, 'bad'))) return;
    if (!v) setVehicle(id);
    m.close(); draw(); toast('บันทึกรถแล้ว');
    if (mail && !staffCan('mileage') && await confirmDialog('พนักงานยังไม่เห็นเมนูเลขไมล์ เปิดเมนูนี้ให้พนักงานเลยไหม? (มีผลกับพนักงานทุกคน)', { okText: 'เปิดเมนูให้' })) {
      // เขียนครบทุกสวิตช์ตามที่ใช้อยู่จริง — ร้านที่ไม่เคยบันทึกสวิตช์มาก่อนจะได้ไม่ถูกปิดเมนูอื่น
      const staffPerms = { ...Object.fromEntries(STAFF_PERM_ITEMS.map(i => [i.route, staffCan(i.route)])), mileage: true };
      try { await guarded(() => saveSettings({ staffPerms })); toast('เปิดเมนูให้พนักงานแล้ว'); } catch (err) { toast(errText(err), 5000); }
    }
  };
  const m = openModal(form);
}
