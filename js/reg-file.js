// ═══ เลขแฟ้มใบยืนยันเข้าพัก (กระดาษ) + เช็กว่าใบที่พิมพ์ไปแล้วยังตรงกับข้อมูลล่าสุดไหม ═══
// เลขออกตอนเปิดหน้าพิมพ์ครั้งแรก (ดู issueFileNo ใน db.js) แล้วใช้เลขเดิมตลอด
// เก็บเป็นเลขรันธรรมดา แสดงเป็น A-001 … A-100, B-001 … Z-100 (2,600 ใบ) แล้วต่อด้วย AA-001
export function fileNoText(f) {
  if (!f.fileNo) return '';
  const n = f.fileNo - 1;
  let letters = '';
  for (let k = Math.floor(n / 100); k >= 0; k = Math.floor(k / 26) - 1) letters = String.fromCharCode(65 + (k % 26)) + letters;
  return `${letters}-${String((n % 100) + 1).padStart(3, '0')}`;
}

const parse = (f) => { try { return JSON.parse(f.raw || '{}'); } catch { return {}; } };
// ตัดช่องว่างเปล่าและเรียงชื่อฟิลด์ → ข้อมูลเท่าเดิมได้ค่าเดิมเสมอ แม้ลำดับในใบเปลี่ยน
const flat = (v, path = '') => (v && typeof v === 'object'
  ? Object.keys(v).sort().map(k => flat(v[k], `${path}/${k}`)).join('')
  : (v == null || v === '' ? '' : `${path}=${v}\n`));

// ลายนิ้วมือของข้อมูลบนใบ — ไม่รวมวัน/เวลาเข้าออก (เลื่อนวันไม่ต้องพิมพ์ใหม่)
export function printKey(f) {
  const d = parse(f);
  const s = flat({ owner: d.owner, pets: d.pets, req: d.stay?.specialRequest });
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}
export const printedStale = (f) => !!f.printedKey && f.printedKey !== printKey(f);

// ลูกค้าพิมพ์ว่า "ไม่มี" / "-" ในช่องยา โรค ฯลฯ → ไม่ต้องขึ้นตัวแดง · ข้อความอื่นทั้งหมดถือว่ามี
export const isNone = (v) => /^([-–.\s]*|(ไม่มี|ไม่|no|none|n\/a)(ยา|โรค)?(ค่ะ|คะ|ครับ)?[.\s]*|ไม่มี \/ none)$/i.test(String(v ?? '').trim());
