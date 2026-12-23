// ═══════════════════════════════════════════════════════════════
// auto-backup.js — สำรองข้อมูลอัตโนมัติลงโฟลเดอร์ในคอม (Chrome/Edge)
//   เปิดแอปค้างไว้หรือเปิดใหม่แล้วถึงรอบ → เขียนไฟล์ JSON ให้เอง (ไฟล์แบบเดียวกับปุ่มดาวน์โหลด นำเข้าได้)
// shortcut: ทำงานเฉพาะตอนมีคนเปิดแอป — ถ้าต้องสำรองแม้ไม่มีใครเปิด ต้องใช้ Firestore scheduled backups (Blaze)
// ═══════════════════════════════════════════════════════════════
import { exportAll, MODE } from './db.js';
import { isStaff, toast, confirmDialog } from './ui.js';
import { todayISO } from './calc.js';

export const LAST_BACKUP_KEY = 'pph_last_backup';
export const EVERY_DAYS = 7;
export const KEEP_FILES = 8;
const RW = { mode: 'readwrite' };

export const canAutoBackup = () => 'showDirectoryPicker' in window;
export const isDue = (last, today) => !last || (Date.parse(today) - Date.parse(last)) / 86400000 >= EVERY_DAYS;
// ไฟล์อัตโนมัติที่เก่าเกินจำนวนที่เก็บ — ไม่แตะไฟล์อื่นในโฟลเดอร์ รวมถึงไฟล์ที่กดดาวน์โหลดเอง (PPH-backup-…)
export const oldFiles = (names) =>
  names.filter(n => /^PPH-auto-\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort().slice(0, -KEEP_FILES);

// ที่อยู่โฟลเดอร์เก็บได้เฉพาะใน IndexedDB (localStorage เก็บไม่ได้) · แยกตามโหมด กันข้อมูลทดลองไปทับไฟล์จริง
async function store(mode, fn) {
  const db = await new Promise((ok, no) => {
    const r = indexedDB.open('pph-auto-backup', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('plan');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
  try {
    return await new Promise((ok, no) => {
      const tx = db.transaction('plan', mode), r = fn(tx.objectStore('plan'));
      tx.oncomplete = () => ok(r.result);
      tx.onerror = tx.onabort = () => no(tx.error);
    });
  } finally { db.close(); }
}
// { dir, last: 'YYYY-MM-DD', file, error, asked } หรือ undefined = ยังไม่เปิดใช้
export const getPlan = () => store('readonly', s => s.get(MODE));
const setPlan = (plan) => store('readwrite', s => s.put(plan, MODE));
const patchPlan = async (x) => { const p = await getPlan(); if (p) await setPlan({ ...p, ...x }); };
export const turnOff = () => store('readwrite', s => s.delete(MODE));

export async function chooseFolder() {
  const dir = await window.showDirectoryPicker({ id: 'pph-backup', startIn: 'documents', ...RW });
  await setPlan({ dir, last: '' });
  return backupNow();
}

// เรียกจากการกดปุ่มเท่านั้น — เบราว์เซอร์ยอมให้ขอสิทธิ์โฟลเดอร์เฉพาะตอนผู้ใช้กด
export async function backupNow() {
  const { dir } = await getPlan();
  if (await dir.requestPermission(RW) !== 'granted') throw new Error('ยังไม่ได้อนุญาตให้บันทึกลงโฟลเดอร์นี้');
  return write();
}

// ล็อกข้ามแท็บ: เปิดแอปไว้หลายแท็บก็สำรองทีละครั้ง
function write({ onlyIfDue = false } = {}) {
  return navigator.locks.request('pph-auto-backup', async () => {
    const plan = await getPlan();
    if (!plan || (onlyIfDue && !isDue(plan.last, todayISO()))) return null;
    try {
      const data = await exportAll();
      const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
      const file = `PPH-auto-${todayISO()}.json`;
      const fh = await plan.dir.getFileHandle(file, { create: true });
      try {
        const w = await fh.createWritable(); // เขียนลงไฟล์ชั่วคราวก่อน แล้วค่อยแทนที่ตอน close — ล้มกลางทางไฟล์เดิมไม่เสีย
        await w.write(blob);
        await w.close();
        if ((await fh.getFile()).size !== blob.size) throw new Error('ไฟล์สำรองเขียนไม่ครบ');
      } catch (e) {
        if (!(await fh.getFile().catch(() => null))?.size) await plan.dir.removeEntry(file).catch(() => {});
        throw e;
      }
      await patchPlan({ last: todayISO(), file, error: '' });
      localStorage.setItem(LAST_BACKUP_KEY, String(Date.now()));
      // ลบไฟล์เก่าหลังไฟล์ใหม่ครบแล้วเท่านั้น · ลบไม่ได้ก็ไม่ถือว่าสำรองล้มเหลว
      if (!data.skipped) {
        const names = [];
        for await (const n of plan.dir.keys()) names.push(n);
        for (const n of oldFiles(names)) await plan.dir.removeEntry(n).catch(console.error);
      }
      return { file, skipped: data.skipped };
    } catch (e) {
      await patchPlan({ error: errorText(e) }).catch(() => {});
      throw e;
    }
  });
}

export function errorText(e) {
  if (e?.name === 'NotFoundError') return 'ไม่พบโฟลเดอร์ที่เลือกไว้ อาจถูกย้ายหรือลบ ให้เลือกโฟลเดอร์ใหม่';
  if (e?.name === 'NotAllowedError') return 'เบราว์เซอร์ไม่อนุญาตให้บันทึกลงโฟลเดอร์นี้';
  if (e?.name === 'QuotaExceededError') return 'พื้นที่ในเครื่องไม่พอ';
  if (e?.code === 'unavailable') return 'เชื่อมต่ออินเทอร์เน็ตไม่ได้';
  return e?.message || String(e);
}

let warned = false;
export async function checkAutoBackup() {
  // ออกจากระบบอยู่ หรือเป็นบัญชีพี่เลี้ยง = ไม่สำรอง (ไฟล์มียอดเงินทั้งร้าน)
  if (!canAutoBackup() || isStaff() || document.getElementById('app').classList.contains('hidden')) return;
  try {
    const plan = await getPlan();
    if (!plan || !isDue(plan.last, todayISO())) return;
    if (await plan.dir.queryPermission(RW) !== 'granted') {
      if (plan.asked === todayISO()) return; // ถามวันละครั้งพอ
      await patchPlan({ asked: todayISO() });
      if (!await confirmDialog(`ถึงรอบสำรองข้อมูลแล้ว บันทึกลงโฟลเดอร์ "${plan.dir.name}" เลยไหม? ถ้าเบราว์เซอร์ถามสิทธิ์ ให้เลือกอนุญาตทุกครั้ง รอบหน้าจะไม่ต้องกดอีก`, { okText: 'สำรองเลย' })) return;
      if (await plan.dir.requestPermission(RW) !== 'granted') return;
    }
    const r = await write({ onlyIfDue: true });
    if (r) toast(r.skipped ? 'สำรองอัตโนมัติแล้ว แต่ไม่รวมเลขไมล์และค่าน้ำมัน' : 'สำรองข้อมูลอัตโนมัติแล้ว', 4000);
  } catch (e) {
    console.error(e);
    if (!warned) toast('สำรองอัตโนมัติไม่สำเร็จ: ' + errorText(e), 7000);
    warned = true;
  }
}

let started = false;
export function startAutoBackup() {
  if (started) return;
  started = true;
  setTimeout(checkAutoBackup, 5000); // ให้หน้าแรกโหลดเสร็จก่อน
  setInterval(checkAutoBackup, 3600000); // คอมร้านเปิดแอปค้างหลายวัน
}
