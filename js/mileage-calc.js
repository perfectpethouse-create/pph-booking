// ═══════════════════════════════════════════════════════════════
// mileage-calc.js — สูตรเบิกค่าน้ำมัน (pure functions ไม่ยุ่งกับ DB/หน้าจอ)
// ยอดเบิก = ระยะทางงาน ÷ กม./ลิตร × ราคาเฉลี่ยตามใบเสร็จ แต่ไม่เกินยอดจ่ายจริง
// ปัดทศนิยมทีละขั้นให้ตรงกับเลขที่พิมพ์บนใบเบิก — ผู้ตรวจกดเครื่องคิดเลขตามแล้วต้องได้เท่ากัน
// ทดสอบ: node tests/mileage-calc.test.mjs
// ═══════════════════════════════════════════════════════════════

// คิดเป็นจำนวนเต็ม (สตางค์ / 1 ใน 1,000 ลิตร) ก่อนปัด กันเศษทศนิยมลอยของ JS
const cents = (n) => Math.round((Number(n) || 0) * 100);
const milli = (n) => Math.round((Number(n) || 0) * 1000);

export const tripKm = (t) => (t.end ? t.end - t.start : 0);
// เบิกได้เฉพาะเที่ยวที่กลับมาแล้ว รูปครบสองใบ และเจ้าของอนุมัติ
export const tripReady = (t) => !!(t.end && t.photoStart && t.photoEnd);
export const tripClaimable = (t) => tripReady(t) && t.approved === true;

// claimed = ยอดที่เบิกไปแล้วในใบอื่นของเดือนเดียวกัน — ใบเสร็จชุดเดียวใช้ร่วมกันทุกใบ รวมทุกใบจึงห้ามเกินยอดจ่ายจริง
export function calcClaim(trips, receipts, kmpl, claimed = 0) {
  const km = trips.reduce((a, t) => a + tripKm(t), 0);
  const litersM = receipts.reduce((a, r) => a + milli(r.liters), 0);
  const paidC = receipts.reduce((a, r) => a + cents(r.amount), 0);
  const avgC = litersM ? Math.round(paidC * 1000 / litersM) : 0;
  const usedC = cents(kmpl) ? Math.round(km * 10000 / cents(kmpl)) : 0;
  const rawC = Math.round(usedC * avgC / 100);
  const capC = Math.max(0, paidC - cents(claimed));
  return {
    km, liters: litersM / 1000, paid: paidC / 100,
    avg: avgC / 100, used: usedC / 100, raw: rawC / 100,
    claimed: cents(claimed) / 100, cap: capC / 100,
    pay: Math.min(rawC, capC) / 100,
  };
}

// ตรวจเลขไมล์เทียบกับเที่ยวอื่นของรถคันเดียวกัน (ลงย้อนหลังได้ แต่ช่วงไมล์ห้ามทับและต้องเรียงตามวันที่)
// คืนข้อความผิดพลาด หรือ '' ถ้าใช้ได้
export function odoProblem({ id, date, start, end }, others) {
  const nf = (n) => Number(n).toLocaleString('en-US');
  if (end && end <= start) return 'ไมล์หลังกลับต้องมากกว่าไมล์ก่อนออก';
  const hi = end || start;
  for (const o of others) {
    if (o.id === id) continue;
    const oHi = o.end || o.start;
    const label = `${nf(o.start)}–${o.end ? nf(o.end) : '?'}`;
    if ((start < oHi && hi > o.start) || (start === o.start && o.end)) return `เลขไมล์ทับกับเที่ยววันที่ ${shortDate(o.date)} (${label})`;
    if (o.date < date && start < oHi) return `ไมล์ก่อนออกน้อยกว่าเที่ยววันที่ ${shortDate(o.date)} (${label})`;
    if (o.date > date && hi > o.start) return `เลขไมล์มากกว่าเที่ยวถัดไปวันที่ ${shortDate(o.date)} (${label})`;
  }
  return '';
}

export function lastOdo(trips) {
  return trips.reduce((m, t) => Math.max(m, t.end || t.start || 0), 0);
}

export const receiptKey = (r) => String(r.no || '').toLowerCase().replace(/[\s\-/]/g, '');
// ใบเสร็จซ้ำ = เลขที่เดียวกัน และ (วันเดียวกัน หรือสถานีเดียวกัน)
export function duplicateReceipt(r, all) {
  const st = (x) => String(x.station || '').replace(/\s/g, '').toLowerCase();
  return all.find(o => o.id !== r.id && receiptKey(o) === receiptKey(r) && (o.date === r.date || st(o) === st(r)));
}

export function nextClaimNo(month, claims) {
  const [y, m] = month.split('-');
  const head = `FC-${Number(y) + 543}-${m}-`;
  const max = claims.reduce((a, c) => (c.id.startsWith(head) ? Math.max(a, Number(c.id.slice(head.length)) || 0) : a), 0);
  return head + String(max + 1).padStart(3, '0');
}

const TM = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const TML = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
export const monthShort = (iso) => TM[Number(iso.slice(5, 7)) - 1] || '';
export const shortDate = (iso) => (iso ? `${Number(iso.slice(8, 10))} ${monthShort(iso)} ${Number(iso.slice(0, 4)) + 543}` : '-');
export const monthLabel = (ym) => `${TML[Number(ym.slice(5, 7)) - 1]} ${Number(ym.slice(0, 4)) + 543}`;
// วันที่ใช้รถแบบไม่ซ้ำ เรียงน้อยไปมาก → "5, 12, 22 ธันวาคม 2569 (3 วัน)"
export const tripDays = (trips) => [...new Set(trips.map(t => t.date))].sort();
export function daysLabel(ym, trips) {
  const d = tripDays(trips);
  return `${d.map(x => Number(x.slice(8, 10))).join(', ')} ${monthLabel(ym)} (${d.length} วัน)`;
}

// เลขผู้เสียภาษี 13 หลัก — หลักสุดท้ายเป็นเลขตรวจสอบ จับได้เมื่อพิมพ์ผิดหนึ่งตัวหรือสลับสองตัวติดกัน
export function validTaxId(s) {
  const d = String(s ?? '').replace(/\D/g, '');
  if (d.length !== 13) return false;
  const sum = [...d.slice(0, 12)].reduce((a, c, i) => a + Number(c) * (13 - i), 0);
  return (11 - (sum % 11)) % 10 === Number(d[12]);
}

// อ่านตัวเลขที่คนพิมพ์: เลขไทย คอมมา เว้นวรรค → number (ใช้ไม่ได้ = NaN)
export function readNumber(s) {
  const t = String(s ?? '').replace(/[๐-๙]/g, (c) => '๐๑๒๓๔๕๖๗๘๙'.indexOf(c)).replace(/[,\s]/g, '');
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
}

// ผลอ่านรูปจาก AI → ค่าที่ลงฟอร์มได้ ('' = อ่านไม่ได้หรือเชื่อไม่ได้ ให้คนกรอกเอง)
export function cleanOdo(x) {
  const n = Number(x?.odometer);
  return Number.isInteger(n) && n > 0 && n < 1e7 ? String(n) : '';
}
export function cleanReceipt(x, today) {
  const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const num = (v, digits) => { const n = readNumber(v); return n > 0 && n < 1e6 ? String(Number(n.toFixed(digits))) : ''; };
  let date = str(x?.date, 10);
  if (date > '2400') date = `${Number(date.slice(0, 4)) - 543}${date.slice(4)}`; // เผื่อส่งปี พ.ศ. มา
  const d = new Date(`${date}T00:00:00Z`);
  const real = !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === date;
  return {
    date: real && date >= '2015' && date <= today ? date : '',
    no: str(x?.no, 40), station: str(x?.station, 120),
    liters: num(x?.liters, 3), price: num(x?.price, 2), amount: num(x?.amount, 2),
  };
}
// ชื่อ/ทะเบียนบนใบเสร็จตรงกับรถคันนี้ไหม — ไม่แน่ใจ = false ให้คนดูแล้วติ๊กเอง
export function sameName(a, b) {
  const key = (s) => String(s || '').trim().replace(/^(นางสาว|นาย|นาง|น\.ส\.|คุณ)/, '').replace(/\s/g, '');
  return !!key(b) && key(a) === key(b);
}
export function samePlate(a, b) {
  const key = (s) => String(s || '').replace(/[\s-]/g, '').match(/^\d?[ก-ฮ]{1,3}\d{1,4}/)?.[0];
  return !!key(b) && key(a) === key(b);
}

// จำนวนเงิน → ตัวหนังสือไทย
export function bahtText(n) {
  const D = ['', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'];
  const U = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน'];
  const read = (x) => {
    if (x >= 1e6) return read(Math.floor(x / 1e6)) + 'ล้าน' + (x % 1e6 ? read(x % 1e6) : '');
    const s = String(x);
    let out = '';
    [...s].forEach((c, i) => {
      const p = s.length - 1 - i, d = Number(c);
      if (!d) return;
      if (p === 1) out += (d === 1 ? '' : d === 2 ? 'ยี่' : D[d]) + 'สิบ';
      else out += p === 0 && d === 1 && s.length > 1 ? 'เอ็ด' : D[d] + U[p];
    });
    return out;
  };
  const c = cents(n), b = Math.floor(c / 100), st = c % 100;
  return (b ? read(b) : 'ศูนย์') + 'บาท' + (st ? read(st) + 'สตางค์' : 'ถ้วน');
}

// เขียนหลายรายการในครั้งเดียว ถ้าฐานข้อมูลปฏิเสธเพราะรายการเยอะ ให้แบ่งเป็นชุดเล็กตามลำดับเดิม
// (กฎ Firestore อ่านเอกสารอื่นได้ 20 ครั้งต่อคำสั่ง · เช็กสิทธิ์เจ้าของใช้ 2 ครั้งต่อรายการ → ชุดละ 8)
// ผู้เรียกต้องเรียง ops ให้หยุดกลางทางแล้วทำต่อได้: ออกใบ = ใบเบิกก่อน · ยกเลิกใบ = ใบเบิกท้ายสุด
export async function commitMany(run, ops, size = 8) {
  try { return await run(ops); }
  catch (e) { if (e?.code !== 'permission-denied' || ops.length <= size) throw e; }
  for (let i = 0; i < ops.length; i += size) {
    try { await run(ops.slice(i, i + size)); }
    catch (e) {
      if (i === 0) throw e;
      throw Object.assign(new Error('บันทึกได้ไม่ครบทุกรายการ กดยกเลิกใบเบิกนี้ แล้วออกใหม่อีกครั้ง'), { code: 'partial' });
    }
  }
}
