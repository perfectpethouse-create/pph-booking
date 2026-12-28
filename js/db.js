// ═══════════════════════════════════════════════════════════════
// db.js — ชั้นข้อมูล (data layer) สลับได้ 2 โหมด:
//   • firestore : ใช้ Firebase จริง ซิงค์หลายเครื่องเรียลไทม์ (ตอนตั้งค่าเสร็จ)
//   • mock      : เก็บใน localStorage เครื่องนี้ (สำหรับทดลอง/ทดสอบก่อนตั้ง Firebase)
// UI เรียกใช้ API ชุดเดียวกันทั้งสองโหมด → เปลี่ยน backend ไม่ต้องแก้หน้าจอ
// ═══════════════════════════════════════════════════════════════

import { firebaseConfig, isFirebaseConfigured } from './firebase-config.js';
import { defaultSettings } from './config-shop.js';

const FORCE_MOCK = new URLSearchParams(location.search).has('mock');
export const MODE = (!FORCE_MOCK && isFirebaseConfigured()) ? 'firestore' : 'mock';

// ─────────────────────────────────────────────────────────────
// ส่วน Firestore (โหลด SDK เมื่อจำเป็นเท่านั้น)
// ─────────────────────────────────────────────────────────────
let fb = null; // เก็บ handle ของ firebase (app, auth, db, ฟังก์ชัน)

async function initFirestore() {
  const [{ initializeApp }, authMod, fsMod] = await Promise.all([
    import('https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js'),
    import('https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js'),
    import('https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js'),
  ]);
  const app = initializeApp(firebaseConfig);
  const auth = authMod.getAuth(app);
  // จำข้อมูลไว้ในเครื่อง: หลุดแล้วต่อใหม่ภายใน 30 นาที นับโควตาอ่านเฉพาะที่เปลี่ยน (ไม่จำ = นับใหม่ทั้งหมดทุกครั้งที่สายหลุด)
  // จำได้ทีละแท็บ แท็บที่ 2 ทำงานแบบไม่จำ · ห้ามใช้ persistentMultipleTabManager: แท็บที่ 2 ได้ fromCache=true ตลอด เปิดไม่ขึ้น (ทดสอบแล้ว)
  const skip = sessionStorage.getItem(SKIP_CACHE);
  sessionStorage.removeItem(SKIP_CACHE);
  const store = fsMod.initializeFirestore(app, { localCache: !skip && await holdCacheLock()
    ? fsMod.persistentLocalCache() : fsMod.memoryLocalCache() });
  fb = { app, auth, store, authMod, fsMod };
}

// ถือล็อกไว้จนปิดแท็บ — กันแท็บใหม่แย่งที่เก็บจากแท็บที่เบราว์เซอร์พักไว้เบื้องหลัง (แท็บเดิมจะบันทึกไม่ได้)
function holdCacheLock() {
  return new Promise(res => {
    if (!navigator.locks) return res(false);
    navigator.locks.request('pph-cache', { ifAvailable: true }, (lock) => { res(!!lock); return lock && new Promise(() => {}); })
      .catch(() => res(false));
  });
}

// เปิดแอปครั้งถัดไปโดยไม่ใช้ข้อมูลในเครื่อง 1 ครั้ง — เผื่อที่เก็บในเครื่องเสีย (Safari) จะได้ไม่ค้างซ้ำ
const SKIP_CACHE = 'pph_skip_cache';
export function skipCacheOnce() { sessionStorage.setItem(SKIP_CACHE, '1'); }

// Firestore ตัวเล็กที่ไม่มีแคช — ใช้กับรูป (มีบัตรประชาชน) และไฟล์สำรอง ไม่ให้ค้างอยู่ในเครื่อง
function lite() {
  return fb.lite ??= import('https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore-lite.js')
    .then(m => ({ ...m, store: m.getFirestore(fb.app) }))
    .catch(e => { fb.lite = null; throw e; });
}

// ออกจากระบบแล้ว → ลบข้อมูลลูกค้าที่จำไว้ในเครื่อง · เปิดอยู่หลายแท็บ/ลบไม่ทัน = ลบอีกทีตอนเปิดหน้าล็อกอิน
async function wipeCache() {
  const { terminate, clearIndexedDbPersistence } = fb.fsMod;
  if (fb.used) await terminate(fb.store);
  await Promise.race([clearIndexedDbPersistence(fb.store), new Promise(r => setTimeout(r, 3000))]).catch(console.warn);
}

// ─────────────────────────────────────────────────────────────
// ส่วน MOCK (localStorage + pub/sub ในหน้าเดียว และข้ามแท็บ)
// ─────────────────────────────────────────────────────────────
const LS = {
  bookings: 'pph_bookings',
  customers: 'pph_customers',
  checkinForms: 'pph_checkin_forms', // ใบลงทะเบียนจากเว็บ perfectbkk.com/checkin.html
  checkinPhotos: 'pph_checkin_photos', // รูป/ลายเซ็นของใบลงทะเบียน (id เดียวกับใบ) แยกไว้ไม่ให้ใบหนัก
  bookingRequests: 'pph_booking_requests',
  roomHolds: 'pph_room_holds', // การกันห้องชั่วคราว 2 ชม. จากหน้าจองออนไลน์ // คำขอจองจากฟอร์มจองบนเว็บ (index/app/exercise-zone)
  appointments: 'pph_appointments', // นัดหมายรายรอบ: Grooming / โซนออกกำลังกาย
  announcements: 'pph_announcements', // ข่าวสารร้าน (ประกาศ/โปรโมชั่นภายในสำหรับพนักงาน)
  announcementReads: 'pph_announcement_reads', // สถานะ "ใครอ่านข่าวแล้ว" (พี่เลี้ยงเขียนของตัวเอง)
  checkoutNotices: 'pph_checkout_notices', // แจ้งลูกค้าเรื่องเช็คเอาท์พรุ่งนี้แล้ว (doc id = booking id)
  mileageVehicles: 'pph_mileage_vehicles', // รถส่วนตัวที่ใช้เบิกค่าน้ำมัน (หน้าเลขไมล์)
  mileageTrips: 'pph_mileage_trips', // เที่ยวเดินทาง: เลขไมล์ก่อน-หลัง
  fuelReceipts: 'pph_fuel_receipts', // ใบเสร็จน้ำมัน
  mileagePhotos: 'pph_mileage_photos', // รูปหน้าปัด/ใบเสร็จ แยกเอกสารละรูป (เอกสารละไม่เกิน 1 MB)
  fuelClaims: 'pph_fuel_claims', // ใบเบิกที่ออกแล้ว (doc id = เลขที่ใบเบิก)
  mileageConfig: 'pph_mileage_config', // ข้อมูลบริษัทบนหัวเอกสาร
  contentPosts: 'pph_content_posts', // ปฏิทินโพสต์ของสตูดิโอคอนเทนต์ (ข้อความ + รูปเล็ก)
  contentPhotos: 'pph_content_photos', // รูปโพสต์เต็ม id เดียวกับโพสต์ แยกไว้ไม่ให้ปฏิทินโหลดหนัก
  counters: 'pph_counters', // เลขรันล่าสุด (doc id 'checkinFile' = เลขแฟ้มใบยืนยันเข้าพัก)
  settings: 'pph_settings',
  user: 'pph_mock_user',
};
const listeners = {}; // collectionName -> Set(cb)

function mockRead(col) {
  try { return JSON.parse(localStorage.getItem(LS[col]) || '[]'); }
  catch { return []; }
}
function mockWrite(col, arr) {
  localStorage.setItem(LS[col], JSON.stringify(arr));
  emit(col, arr);
}
function emit(col, arr) {
  (listeners[col] || new Set()).forEach(cb => cb(structuredClone(arr)));
}
// ซิงค์ข้ามแท็บในเครื่องเดียวกัน
window.addEventListener('storage', (e) => {
  for (const col of ['bookings', 'customers', 'checkinForms', 'bookingRequests', 'appointments', 'announcements', 'announcementReads', 'settings',
    'mileageVehicles', 'mileageTrips', 'fuelReceipts', 'fuelClaims', 'mileageConfig', 'contentPosts']) {
    if (e.key === LS[col]) emit(col, mockRead(col));
  }
});

function uid() {
  return 'id_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

// ═════════════════ API สาธารณะ ═════════════════

export async function initDb() {
  if (MODE === 'firestore') await initFirestore();
  return { mode: MODE };
}

// ตัด/ต่อการเชื่อมต่อ Firestore ชั่วคราว — ใช้ตอนเปิดใบพิมพ์ (เหตุผลดู printSheet ใน intake-form.js)
// ระหว่างตัด ข้อมูลใหม่ยังไม่เข้า + การเขียนจะรอในคิว แล้วส่งเองเมื่อต่อกลับ · โหมด mock ไม่มีอะไรให้ตัด
export async function pauseNetwork() {
  if (MODE === 'firestore' && fb) await fb.fsMod.disableNetwork(fb.store);
}

export async function resumeNetwork() {
  if (MODE === 'firestore' && fb) await fb.fsMod.enableNetwork(fb.store);
}

// ต่อสายใหม่ทันที — เน็ตมือถือหลุดแล้วกลับมา Firestore อาจรอเกือบนาทีกว่าจะลองเอง
export async function reconnect() {
  await pauseNetwork();
  await resumeNetwork();
}

// ─── นับชุดข้อมูลที่ยังโหลดรอบแรกไม่เสร็จ ───
// ⚠️ Firestore ส่งข้อมูลให้แอปเมื่อ "ทุกชุดที่ขอค้างไว้" มาครบพร้อมกัน — ขอชุดใหญ่พ่วงไป ชุดเล็กต้องรอด้วย
//    (เคยทำให้เปิดแอปแล้วค้าง "กำลังโหลด…": ตั้งค่า 1 KB ต้องรอการจอง/ลูกค้า/ใบเช็คอินราว 800 KB)
//    งานเบื้องหลังและข้อมูลหนักจึงต้องเริ่มผ่าน whenLoaded() ไม่ใช่ขอพร้อมข้อมูลของหน้าจอ
let _loading = 0;
const _loadSubs = new Set();
function trackLoad() {
  _loading++; _loadSubs.forEach(f => f(_loading));
  let open = true;
  return () => { if (!open) return; open = false; _loading--; _loadSubs.forEach(f => f(_loading)); };
}
export function onLoading(cb) { _loadSubs.add(cb); cb(_loading); return () => _loadSubs.delete(cb); }
// เสร็จเมื่อข้อมูลของหน้าจอมาครบ · รอ 1 จังหวะก่อนเช็ก เผื่อหน้าที่เพิ่งเปิดกำลังขอข้อมูล
export function whenLoaded() {
  return new Promise(res => setTimeout(() => {
    const off = onLoading(n => { if (!n) { setTimeout(() => off()); res(); } });
  }));
}

// ─── Auth ───
export function onAuthChanged(cb) {
  if (MODE === 'firestore') {
    return fb.authMod.onAuthStateChanged(fb.auth, async (u) => {
      if (u) { fb.used = true; return cb({ uid: u.uid, email: u.email }); }
      await wipeCache();
      if (fb.used) location.reload(); // ฐานข้อมูลถูกปิดไปแล้ว ต้องเริ่มใหม่
      else cb(null);
    });
  }
  // mock: อ่านจาก localStorage แล้วแจ้งครั้งแรก
  const raw = localStorage.getItem(LS.user);
  cb(raw ? JSON.parse(raw) : null);
  return () => {};
}

export async function signIn(email, password) {
  if (MODE === 'firestore') {
    const { signInWithEmailAndPassword } = fb.authMod;
    const cred = await signInWithEmailAndPassword(fb.auth, email, password);
    return { uid: cred.user.uid, email: cred.user.email };
  }
  // mock: ยอมรับอีเมล+รหัสใดก็ได้ (โหมดทดลอง) แต่ต้องกรอกครบ
  if (!email || !password) throw new Error('กรุณากรอกอีเมลและรหัสผ่าน');
  const user = { uid: 'mock_' + email, email };
  localStorage.setItem(LS.user, JSON.stringify(user));
  return user;
}

export async function signOutUser() {
  if (MODE === 'firestore') {
    // ออกจากระบบ = ล้างเครื่อง · ของที่ยังส่งไม่ถึงเซิร์ฟเวอร์จะหาย จึงต้องส่งให้หมดก่อน
    const sent = await Promise.race([fb.fsMod.waitForPendingWrites(fb.store).then(() => true), new Promise(r => setTimeout(r, 5000))]);
    if (!sent) throw new Error('ยังออกจากระบบไม่ได้ · มีข้อมูลที่ยังส่งขึ้นระบบไม่เสร็จ ต่อเน็ตแล้วลองใหม่');
    return fb.authMod.signOut(fb.auth);
  }
  localStorage.removeItem(LS.user);
  location.reload();
}

// ─── Realtime listener ต่อ collection ───
// คืนค่า unsubscribe()
// opts.orderBy: ฟิลด์สำหรับเรียงลำดับ (ดีฟอลต์ 'createdAt')
//   ส่ง null = ไม่ orderBy → ดึงทุกเอกสารแม้ไม่มีฟิลด์ createdAt
//   (จำเป็นสำหรับ checkinForms ที่เขียนจากเว็บภายนอกผ่าน REST ซึ่งไม่มี createdAt)
// opts.where: [[ฟิลด์, '==', ค่า], …] — พี่เลี้ยงต้องกรองเฉพาะของตัวเอง ไม่งั้นกฎปฏิเสธทั้งชุด
// opts.onError: แจ้งเมื่ออ่านไม่ได้ (เช่น ยังไม่ Publish กฎ) แทนที่จะเงียบ
// opts.synced: รอข้อมูลจากเซิร์ฟเวอร์เท่านั้น (งานที่เอาไปคำนวณแล้วเขียนกลับ ห้ามใช้ข้อมูลไม่ครบจากแคช)
export function listen(col, cb, opts = {}) {
  if (MODE === 'firestore') {
    const { collection, onSnapshot, query, orderBy, where } = fb.fsMod;
    const orderField = opts.orderBy === undefined ? 'createdAt' : opts.orderBy;
    const q = query(collection(fb.store, col),
      ...(opts.where || []).map(w => where(...w)),
      ...(orderField ? [orderBy(orderField, 'desc')] : []));
    const loaded = trackLoad();
    let synced = false, shown = false;
    const off = onSnapshot(q, { includeMetadataChanges: true }, (snap) => {
      if (!snap.metadata.fromCache) { synced = true; loaded(); }
      // ต่อเน็ตไม่ติด: แคชว่าง ≠ "ไม่มีข้อมูล" · ถ้าส่งต่อ หน้าจอจะขึ้นว่าไม่มีคิว ทั้งที่ยังโหลดไม่ได้
      if (!synced && (snap.empty || opts.synced)) return;
      if (shown && !snap.docChanges().length) return; // เปลี่ยนแค่สถานะการซิงก์
      shown = true;
      cb(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    }, (err) => { loaded(); (opts.onError || console.error)(err); });
    return () => { loaded(); off(); };
  }
  const fn = opts.where
    ? (arr) => cb(arr.filter(x => opts.where.every(([f, op, v]) => (op === '>=' ? x[f] >= v : x[f] === v))))
    : cb;
  listeners[col] = listeners[col] || new Set();
  listeners[col].add(fn);
  fn(mockRead(col)); // แจ้งค่าปัจจุบันทันที
  return () => listeners[col].delete(fn);
}

export async function getAll(col) {
  if (MODE === 'firestore') {
    const { collection, getDocs } = fb.fsMod;
    const snap = await getDocs(collection(fb.store, col));
    return snap.docs.map(d => ({ id: d.id, ...d.data() }));
  }
  return mockRead(col);
}

// อ่านเอกสารเดียว (ไม่มี = null)
export async function getOne(col, id) {
  if (MODE === 'firestore') {
    const { doc, getDoc, store } = await lite();
    const snap = await getDoc(doc(store, col, id));
    return snap.exists() ? { id: snap.id, ...snap.data() } : null;
  }
  return mockRead(col).find(x => x.id === id) || null;
}

// สร้าง/แก้ไข เอกสาร (ถ้ามี obj.id = แก้ไข ไม่มี = สร้างใหม่)
export async function save(col, obj) {
  const now = new Date().toISOString();
  if (MODE === 'firestore') {
    const { collection, doc, setDoc, addDoc } = fb.fsMod;
    if (col === 'checkinPhotos') {
      const { id, ...rest } = obj, l = await lite();
      await l.setDoc(l.doc(l.store, col, id), { ...rest, updatedAt: now }, { merge: true });
      return id;
    }
    if (obj.id) {
      const { id, ...rest } = obj;
      await setDoc(doc(fb.store, col, id), { ...rest, updatedAt: now }, { merge: true });
      return id;
    }
    const ref = await addDoc(collection(fb.store, col), { ...obj, createdAt: now, updatedAt: now });
    return ref.id;
  }
  // mock
  const arr = mockRead(col);
  if (obj.id) {
    const i = arr.findIndex(x => x.id === obj.id);
    if (i >= 0) arr[i] = { ...arr[i], ...obj, updatedAt: now };
    else arr.unshift({ ...obj, updatedAt: now });
    mockWrite(col, arr);
    return obj.id;
  }
  const rec = { ...obj, id: uid(), createdAt: now, updatedAt: now };
  arr.unshift(rec);
  mockWrite(col, arr);
  return rec.id;
}

export async function remove(col, id) {
  if (MODE === 'firestore') {
    const { doc, deleteDoc } = fb.fsMod;
    return deleteDoc(doc(fb.store, col, id));
  }
  mockWrite(col, mockRead(col).filter(x => x.id !== id));
}

// id ใหม่ที่ฝั่งแอปกำหนดเอง — บันทึกซ้ำด้วย id เดิมได้โดยไม่เกิดรายการซ้ำ (เน็ตหลุดแล้วกดใหม่)
export function newId() { return uid(); }

// บันทึกหลายเอกสารพร้อมกันแบบ "สำเร็จทั้งหมดหรือไม่บันทึกเลย"
// ops: [{ col, id, data?, del?, isNew?, expect? }]
//   expect: { ฟิลด์: ค่า } = ต้องยังเป็นค่านี้อยู่ · null = ต้องยังไม่มีเอกสาร → ไม่ตรงโยน error code 'changed'
// ใช้ transaction เพราะออฟไลน์แล้ว "ล้มเหลวทันที" ไม่ค้างในคิวแบบ setDoc (ผู้ใช้จะรู้ว่ายังไม่บันทึก)
export async function commit(ops) {
  const now = new Date().toISOString();
  const check = (op, cur) => {
    if (op.expect === undefined) return;
    const ok = op.expect === null ? !cur
      : !!cur && Object.entries(op.expect).every(([k, v]) => (cur[k] ?? '') === (v ?? ''));
    if (!ok) throw Object.assign(new Error('ข้อมูลถูกแก้จากเครื่องอื่นแล้ว ปิดหน้าต่างนี้แล้วเปิดใหม่'), { code: 'changed', col: op.col });
  };
  const stamp = (op) => ({ ...op.data, ...(op.isNew ? { createdAt: now } : {}), updatedAt: now });
  if (MODE === 'firestore') {
    const { doc, runTransaction } = fb.fsMod;
    const ref = (op) => doc(fb.store, op.col, op.id);
    await runTransaction(fb.store, async (tx) => {
      const guarded = ops.filter(o => o.expect !== undefined);
      const snaps = await Promise.all(guarded.map(o => tx.get(ref(o))));
      guarded.forEach((o, i) => check(o, snaps[i].exists() ? snaps[i].data() : null));
      ops.forEach(o => (o.del ? tx.delete(ref(o)) : tx.set(ref(o), stamp(o), { merge: true })));
    });
    return;
  }
  // mock: เขียนไม่ครบ (localStorage เต็ม) ต้องย้อนกลับทุกชุด
  const cols = [...new Set(ops.map(o => o.col))];
  const before = Object.fromEntries(cols.map(c => [c, localStorage.getItem(LS[c])]));
  const next = Object.fromEntries(cols.map(c => [c, mockRead(c)]));
  ops.forEach(o => check(o, next[o.col].find(x => x.id === o.id)));
  for (const o of ops) {
    const arr = next[o.col], i = arr.findIndex(x => x.id === o.id);
    if (o.del) { if (i >= 0) arr.splice(i, 1); }
    else if (i >= 0) arr[i] = { ...arr[i], ...stamp(o) };
    else arr.unshift({ ...stamp(o), id: o.id });
  }
  try { cols.forEach(c => localStorage.setItem(LS[c], JSON.stringify(next[c]))); }
  catch (e) {
    cols.forEach(c => (before[c] === null ? localStorage.removeItem(LS[c]) : localStorage.setItem(LS[c], before[c])));
    throw e;
  }
  cols.forEach(c => emit(c, next[c]));
}

// ออกเลขแฟ้มให้ใบลงทะเบียน (มีเลขแล้วใช้เลขเดิม) → คืนใบล่าสุดจากเซิร์ฟเวอร์ · null = ใบถูกลบไปแล้ว
// อ่านเลขล่าสุดกับบันทึกใน transaction เดียว สองเครื่องกดพร้อมกันจึงไม่ได้เลขซ้ำ · ออฟไลน์ = โยน error
export async function issueFileNo(id) {
  const now = new Date().toISOString();
  if (MODE === 'firestore') {
    const { doc, runTransaction } = fb.fsMod;
    const formRef = doc(fb.store, 'checkinForms', id), cntRef = doc(fb.store, 'counters', 'checkinFile');
    return runTransaction(fb.store, async (tx) => {
      const [form, cnt] = await Promise.all([tx.get(formRef), tx.get(cntRef)]);
      if (!form.exists()) return null;
      const f = { id, ...form.data() };
      if (f.fileNo) return f;
      const fileNo = (cnt.data()?.last || 0) + 1;
      tx.set(cntRef, { last: fileNo, updatedAt: now });
      tx.set(formRef, { fileNo, updatedAt: now }, { merge: true });
      return { ...f, fileNo };
    });
  }
  const f = await getOne('checkinForms', id);
  if (!f || f.fileNo) return f;
  const fileNo = ((await getOne('counters', 'checkinFile'))?.last || 0) + 1;
  await commit([
    { col: 'counters', id: 'checkinFile', data: { last: fileNo } },
    { col: 'checkinForms', id, data: { fileNo } },
  ]);
  return { ...f, fileNo };
}

// ─── Settings (เอกสารเดียว) ───
export async function getSettings() {
  const def = defaultSettings();
  if (MODE === 'firestore') {
    const { doc, getDoc } = fb.fsMod;
    const snap = await getDoc(doc(fb.store, 'settings', 'app'));
    return snap.exists() ? { ...def, ...snap.data() } : def;
  }
  const raw = localStorage.getItem(LS.settings);
  return raw ? { ...def, ...JSON.parse(raw) } : def;
}

export async function saveSettings(obj) {
  if (MODE === 'firestore') {
    const { doc, setDoc } = fb.fsMod;
    await setDoc(doc(fb.store, 'settings', 'app'), obj, { merge: true });
  } else {
    // รวมกับของเดิมเหมือน merge ฝั่ง Firestore — ไม่งั้นบันทึกแค่บางฟิลด์แล้วค่าที่เหลือหาย
    const merged = { ...JSON.parse(localStorage.getItem(LS.settings) || '{}'), ...obj };
    localStorage.setItem(LS.settings, JSON.stringify(merged));
    emit('settings', merged);
  }
}

export function listenSettings(cb, onError) {
  if (MODE === 'firestore') {
    const { doc, onSnapshot } = fb.fsMod;
    return onSnapshot(doc(fb.store, 'settings', 'app'), { includeMetadataChanges: true }, (snap) => {
      // ใช้ค่าจากเซิร์ฟเวอร์เท่านั้น — แคชว่าง/เก่า อาจทำให้พี่เลี้ยงกลายเป็นเจ้าของ หรือหน้าตั้งค่าบันทึกราคาเก่าทับ
      if (snap.metadata.fromCache) return;
      cb({ ...defaultSettings(), ...(snap.exists() ? snap.data() : {}) });
    }, onError);
  }
  listeners.settings = listeners.settings || new Set();
  const wrapped = async () => cb(await getSettings());
  listeners.settings.add(wrapped);
  wrapped();
  return () => listeners.settings.delete(wrapped);
}

// ─── สำรอง/นำเข้าข้อมูล ───
// ─── ราคากลางสำหรับหน้าเว็บสาธารณะ ───
// เว็บ perfectbkk.com/exercise-zone.html อ่านเอกสารนี้ตอนโหลด เพื่อให้ราคาบนเว็บ
// ตรงกับที่เจ้าของร้านตั้งไว้ในแอปเสมอ (แก้ที่เดียว เปลี่ยนทั้งสองที่)
// เก็บเป็นสตริง JSON ก้อนเดียวโดยตั้งใจ — ฝั่งเว็บอ่านผ่าน REST ซึ่งคืนค่าเป็น
// รูปแบบ typed ของ Firestore ถ้าเก็บเป็น map ซ้อนกันจะต้องเขียนโค้ดแกะยาวมาก
export async function savePublicPrices(settings) {
  if (MODE !== 'firestore') return; // โหมดทดลองไม่มีที่ให้เว็บอ่าน
  const { doc, setDoc } = fb.fsMod;
  await setDoc(doc(fb.store, 'publicInfo', 'prices'), {
    // ราคาโซนใหม่ (ราคาเดียวทุกไซส์) — เว็บ hardcode ราคาไว้แล้ว เอกสารนี้ไว้เป็นค่าอ้างอิงกลาง
    exerciseZoneJson: JSON.stringify(settings?.exerciseZonePrices || {}),
    exerciseJson: JSON.stringify(settings?.exercisePrices || {}), // [LEGACY] คีย์เดิม
    updatedAt: new Date().toISOString(),
  }, { merge: true });
}

// ─── ห้องว่างสำหรับหน้าจองออนไลน์ → publicAvailability/main ───
// มีแค่ "จำนวนห้องที่ใช้ต่อวัน" + ราคา/ความจุ — ไม่มีชื่อ/เบอร์ลูกค้า (เอกสารนี้ใครก็อ่านได้)
// เก็บเป็นสตริง JSON ก้อนเดียว ตามหลักเดียวกับ savePublicPrices
export async function savePublicAvailability(json) {
  if (MODE !== 'firestore') return;
  const { doc, setDoc } = fb.fsMod;
  await setDoc(doc(fb.store, 'publicAvailability', 'main'), {
    json, updatedAt: new Date().toISOString(),
  });
}

// ─── ข่าวที่ติดธง "แสดงบนเว็บลูกค้า" → publicInfo/announcements ───
// หลักการเดียวกับ savePublicPrices: เก็บเป็นสตริง JSON ก้อนเดียว ฝั่งเว็บอ่านผ่าน REST ได้ง่าย
// (เก็บแค่หัวข้อ/รายละเอียด/หมวด/วันที่ — ไม่รวมรูป เพื่อคุมขนาดเอกสารสาธารณะ)
export async function savePublicAnnouncements(items) {
  if (MODE !== 'firestore') return; // โหมดทดลองไม่มีที่ให้เว็บอ่าน
  const { doc, setDoc } = fb.fsMod;
  await setDoc(doc(fb.store, 'publicInfo', 'announcements'), {
    json: JSON.stringify(items || []),
    updatedAt: new Date().toISOString(),
  }, { merge: true });
}

// ─── ยอดสมาชิก (จำนวนลูกค้าในระบบ) → publicAvailability/stats ───
// หน้าเว็บ perfectbkk.com โชว์เป็นกล่องตัวเลข "สมาชิกที่ไว้ใจให้เราดูแลน้อง" (fw.js อ่านผ่าน REST)
// เก็บแค่ตัวเลขรวม ไม่มีชื่อ/เบอร์ลูกค้า · อยู่ใน publicAvailability เพราะพนักงานทุกคนที่ล็อกอินเขียนได้
// (publicInfo เขียนได้เฉพาะเจ้าของ — ลูกค้าที่พี่เลี้ยงเพิ่มจะไม่ขึ้นเว็บจนกว่าเจ้าของเปิดแอป)
export async function savePublicStats(memberCount) {
  if (MODE !== 'firestore') return; // โหมดทดลองไม่มีที่ให้เว็บอ่าน
  const { doc, setDoc } = fb.fsMod;
  await setDoc(doc(fb.store, 'publicAvailability', 'stats'), {
    memberCount,
    updatedAt: new Date().toISOString(),
  }, { merge: true });
}

// ⚠️ เพิ่ม collection ใหม่ในระบบเมื่อไหร่ ต้องเพิ่มที่นี่ทั้ง exportAll และ importAll ด้วย
//    (ยกเว้น roomHolds / publicAvailability — เป็นข้อมูลชั่วคราว/คำนวณใหม่ได้ ไม่ต้องสำรอง)
//    ไม่งั้นเจ้าของร้านสำรองแล้วกู้คืน ข้อมูลชุดนั้นจะหายเงียบๆ โดยไม่มีคำเตือน
const MILEAGE_COLS = ['mileageConfig', 'mileageVehicles', 'mileageTrips', 'fuelReceipts', 'mileagePhotos', 'fuelClaims'];
const CONTENT_COLS = ['contentPosts', 'contentPhotos']; // สตูดิโอคอนเทนต์

// อ่านจากเซิร์ฟเวอร์เท่านั้น — getDocs ตัวเต็มตอนออฟไลน์คืนข้อมูลว่าง/ไม่ครบจากแคชโดยไม่แจ้งอะไร จะได้ไฟล์สำรองเปล่า
async function readAll(col) {
  if (MODE !== 'firestore') return mockRead(col);
  const { collection, getDocs, store } = await lite();
  const snap = await getDocs(collection(store, col));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

export async function exportAll() {
  const [bookings, customers, checkinForms, checkinPhotos, bookingRequests, appointments, announcements, announcementReads, settings] = await Promise.all([
    readAll('bookings'), readAll('customers'), readAll('checkinForms'), readAll('checkinPhotos'), readAll('bookingRequests'),
    readAll('appointments'), readAll('announcements'), readAll('announcementReads'), getSettings(),
  ]);
  // เลขไมล์/ค่าน้ำมัน/คอนเทนต์: ถ้ากฎฐานข้อมูลยังไม่เปิด ให้สำรองส่วนอื่นได้ตามปกติ แล้วแจ้งว่าขาดชุดไหน
  const extra = {}, skipped = [];
  await Promise.all([...MILEAGE_COLS, ...CONTENT_COLS].map(async (c) => {
    try { extra[c] = await readAll(c); }
    catch (e) { if (e.code !== 'permission-denied') throw e; skipped.push(c); }
  }));
  return { exportedAt: new Date().toISOString(), bookings, customers, checkinForms, checkinPhotos, bookingRequests, appointments, announcements, announcementReads, ...extra, settings, ...(skipped.length ? { skipped } : {}) };
}

export async function importAll(data) {
  if (!data || (!data.bookings && !data.customers)) throw new Error('ไฟล์ไม่ถูกต้อง');
  for (const b of (data.bookings || [])) await save('bookings', b);
  for (const c of (data.customers || [])) await save('customers', c);
  for (const f of (data.checkinForms || [])) await save('checkinForms', f);
  // เลขแฟ้มต้องเดินต่อจากเลขสูงสุดในไฟล์สำรอง ไม่งั้นใบใหม่จะได้เลขซ้ำกับกระดาษเดิม
  const last = Math.max(0, ...(data.checkinForms || []).map(f => f.fileNo || 0));
  if (last > ((await getOne('counters', 'checkinFile'))?.last || 0)) await save('counters', { id: 'checkinFile', last });
  for (const f of (data.checkinPhotos || [])) await save('checkinPhotos', f);
  for (const r of (data.bookingRequests || [])) await save('bookingRequests', r);
  // ไฟล์สำรองเก่า (ก่อนมีระบบนัดหมาย) จะไม่มีคีย์นี้ — ข้ามไปเฉยๆ ไม่ใช่ error
  for (const a of (data.appointments || [])) await save('appointments', a);
  // ข่าวสารร้าน — ไฟล์สำรองเก่า (ก่อนมีฟีเจอร์นี้) จะไม่มีคีย์นี้ ข้ามไปเฉยๆ
  for (const n of (data.announcements || [])) await save('announcements', n);
  for (const r of (data.announcementReads || [])) await save('announcementReads', r);
  // เลขไมล์/ค่าน้ำมัน/คอนเทนต์ — ไฟล์สำรองเก่าไม่มีคีย์เหล่านี้ ข้ามไปเฉยๆ
  for (const c of [...MILEAGE_COLS, ...CONTENT_COLS]) for (const x of (data[c] || [])) await save(c, x);
  if (data.settings) await saveSettings(data.settings);
}
