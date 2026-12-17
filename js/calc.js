// ═══════════════════════════════════════════════════════════════
// calc.js — สูตรคำนวณทั้งหมด (pure functions ไม่ยุ่งกับ DB/หน้าจอ)
// อิงจากตารางจริง เช่น แถว 4: 790 × 2 × 3 − 600 = 4,140 · มัดจำ 2,070
// ═══════════════════════════════════════════════════════════════
import { capacityOf } from './config-shop.js';

// ปัดเป็นทศนิยม 2 ตำแหน่งแบบปลอดภัย (กัน floating point เพี้ยน)
export function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

// จำนวนคืนจากวันเข้า-ออก (ค.ศ. ISO 'YYYY-MM-DD') — คืน >= 0
export function nightsBetween(checkIn, checkOut) {
  if (!checkIn || !checkOut) return 0;
  const a = new Date(checkIn + 'T00:00:00');
  const b = new Date(checkOut + 'T00:00:00');
  const diff = Math.round((b - a) / 86400000);
  return diff > 0 ? diff : 0;
}

// ยอดส่วนลดของ 1 รายการ: รองรับทั้ง % และจำนวนเงิน
// discountType: 'percent' | 'amount' ; discountValue: ตัวเลข
export function lineDiscountAmount(gross, discountType, discountValue) {
  const v = Number(discountValue) || 0;
  if (v <= 0) return 0;
  if (discountType === 'percent') return round2(gross * v / 100);
  return round2(v); // amount
}

// คำนวณ 1 line item ให้ครบ → คืน object เดิม + subtotal/discountAmount/gross
export function computeLineItem(item) {
  const price = Number(item.pricePerNight) || 0;
  const rooms = Number(item.rooms) || 0;
  const nights = Number(item.nights) || 0;
  const gross = round2(price * rooms * nights);
  const discountAmount = lineDiscountAmount(gross, item.discountType, item.discountValue);
  const subtotal = round2(Math.max(0, gross - discountAmount));
  return { ...item, gross, discountAmount, subtotal };
}

// คำนวณบริการเสริม 1 รายการ — รองรับทั้งแบบใหม่ (qty × unitPrice)
// และแบบเก่า (price ก้อนเดียว) เพื่อไม่ให้ข้อมูลเดิมใน DB พัง
export function computeAddOn(a) {
  const qty = a.qty == null ? 1 : (Number(a.qty) || 0);
  const hasUnit = a.unitPrice != null;
  const unitPrice = hasUnit ? (Number(a.unitPrice) || 0) : (Number(a.price) || 0);
  const total = hasUnit ? round2(unitPrice * qty) : round2(Number(a.price) || 0);
  return { ...a, qty, unitPrice, total };
}

// ข้อความราคาบริการเสริม 1 รายการ (การ์ดสรุป/ข้อความ LINE/หน้าใบจอง)
// อาบน้ำ/ตัดขนที่ลูกค้าติ๊กมาจากเว็บ ราคาจริงรู้ตอนชั่งน้ำหนักหน้าร้าน → ไม่ขึ้นว่า "ฟรี"
// (ร้านเลิกให้อาบน้ำฟรีแล้ว · ใบเก่าที่บันทึก "อาบน้ำ/ตัดขน (Grooming)" ราคา 0 ก็แสดงแบบนี้ด้วย)
export const PRICE_AT_SHOP_TEXT = 'คิดตามน้ำหนักที่ชั่งหน้าร้าน';
export function addOnPriceText(a) {
  const c = computeAddOn(a);
  if (c.total > 0) return formatBaht(c.total);
  if (a.priceAtShop || /อาบน้ำ|ตัดขน|grooming/i.test(a.name || '')) return PRICE_AT_SHOP_TEXT;
  return 'ฟรี';
}

// ผลรวมบริการเสริม
export function addOnsTotal(addOns = []) {
  return round2(addOns.reduce((s, a) => s + computeAddOn(a).total, 0));
}

// คำนวณยอดทั้งการจอง → grandTotal, deposit, balance, และ line items ที่คำนวณแล้ว
export function computeBooking(booking) {
  const lineItems = (booking.lineItems || []).map(computeLineItem);
  const itemsTotal = round2(lineItems.reduce((s, li) => s + li.subtotal, 0));
  const addonSum = addOnsTotal(booking.addOns);
  // ยอดเต็มก่อนหักส่วนลดใดๆ (ค่าห้องเต็ม + บริการเสริม)
  const grossTotal = round2(lineItems.reduce((s, li) => s + li.gross, 0) + addonSum);
  const beforeBillDiscount = round2(itemsTotal + addonSum);

  // ส่วนลดทั้งบิล (คิดจากยอดรวมค่าห้อง+บริการเสริม) — % หรือบาท
  const billDiscountAmount = lineDiscountAmount(
    beforeBillDiscount, booking.billDiscountType || 'percent', booking.billDiscountValue);
  const grandTotal = round2(Math.max(0, beforeBillDiscount - billDiscountAmount));

  // มัดจำแบบระบุบาท (depositFixed) ชนะ % — ใช้ตอนลูกค้าโอนมาแล้วแต่ยอดเปลี่ยน (เลื่อนวัน/เพิ่มคืน)
  // ยอดที่โอนแล้วต้องคงเดิม · เกินยอดทั้งหมดก็ตัดไว้ที่ยอดทั้งหมด (คงเหลือไม่ติดลบ)
  const fixed = booking.depositFixed === '' || booking.depositFixed == null ? null : Number(booking.depositFixed);
  // ปัดมัดจำเป็นบาทเต็ม (ร้านเก็บเงินจริงไม่มีเศษสตางค์) แล้วให้ยอดคงเหลือ
  // เป็นส่วนต่างที่เหลือ → มัดจำ + คงเหลือ = ยอดทั้งหมด เป๊ะเสมอ ไม่มีบาทหาย
  // เช่น ยอด 9,651 → มัดจำ 4,826 + คงเหลือ 4,825 (ไม่ใช่ 4,825.5 ทั้งคู่)
  const depositAmount = fixed != null && fixed >= 0
    ? Math.min(Math.round(fixed), Math.round(grandTotal))
    : Math.round(grandTotal * (booking.depositPct == null ? 50 : Number(booking.depositPct)) / 100);
  // ระบุบาท → % ที่แสดงบนการ์ด/ใบเสร็จคิดย้อนจากยอดจริง (ไม่งั้นการ์ดเขียน "มัดจำ 50%" แต่ยอดไม่ใช่ 50%)
  const depositPct = fixed != null && fixed >= 0
    ? (grandTotal ? Math.round(depositAmount / grandTotal * 100) : 0)
    : (booking.depositPct == null ? 50 : Number(booking.depositPct));
  const balanceDue = round2(grandTotal - depositAmount); // จ่ายเพิ่มวันเข้าพัก

  const lineDiscounts = round2(lineItems.reduce((s, li) => s + li.discountAmount, 0));
  const totalDiscount = round2(lineDiscounts + billDiscountAmount);

  return {
    ...booking,
    lineItems,
    itemsTotal,
    addOnsTotal: addonSum,
    grossTotal,
    beforeBillDiscount,
    billDiscountAmount,
    totalDiscount,
    grandTotal,
    depositPct,
    depositAmount,
    balanceDue,
  };
}

// ใบจอง Day Care ล้วน = ไม่มีห้องพัก + มี Day Care · ร้านเก็บเต็มจำนวน (Day Care ที่พ่วงการพักค้างคืนยังมัดจำตามปกติ)
export const DAYCARE_DEPOSIT_PCT = 100;
export function isDaycareOnly(b) {
  return !(b.lineItems || []).length && (b.addOns || []).some(a => a.kind === 'daycare');
}

// ยอดที่ร้าน "ยังต้องเก็บจริง" ของใบจอง (ต้องผ่าน computeBooking มาแล้ว)
// ⚠️ ห้ามใช้ balanceDue ตรงๆ แทน — balanceDue = ยอดรวม−มัดจำ เสมอ แม้ยังไม่โอนมัดจำ/จ่ายครบ/ยกเลิกแล้ว
//    ยังไม่มัดจำ = ค้างทั้งก้อน · มัดจำแล้ว = ค้างส่วนที่เหลือ · จ่ายครบ/ยกเลิก = 0
export function owedOf(b) {
  if (b.depositStatus === 'มัดจำแล้ว') return b.balanceDue;
  if (b.depositStatus === 'ยังไม่มัดจำ') return b.grandTotal;
  return 0;
}

// ─── ฟอร์แมตแสดงผล ───

export function formatBaht(n, withSymbol = true) {
  const num = Number(n) || 0;
  const s = num.toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  return withSymbol ? `฿${s}` : s;
}

// วันที่ ISO → รูปแบบไทยอ่านง่าย เช่น 13/07/2026
export function formatDateTH(iso) {
  if (!iso) return '-';
  const d = new Date(iso + (iso.length === 10 ? 'T00:00:00' : ''));
  if (isNaN(d)) return iso;
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

// ─── ตัววนวันที่ (ใช้ร่วมกันระหว่างปฏิทินและรายงาน) ───
// ประกอบ ISO จากปี/เดือน/วัน แบบเวลาท้องถิ่น (ไม่ใช้ toISOString ที่เป็น UTC — กัน off-by-one)
export function isoOf(y, m, d) {
  return `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

// วนทุกวันในช่วง [start, end) — end ไม่รวม (วันเช็คเอาท์ห้องว่างแล้ว)
export function eachDate(startISO, endISO, cb) {
  if (!startISO || !endISO) return;
  let d = new Date(startISO + 'T00:00:00');
  const end = new Date(endISO + 'T00:00:00');
  let guard = 0;
  while (d < end && guard++ < 400) {
    cb(isoOf(d.getFullYear(), d.getMonth(), d.getDate()));
    d.setDate(d.getDate() + 1);
  }
}

// วันนี้เป็น ISO 'YYYY-MM-DD' (โซนเวลาเครื่อง)
export function todayISO() {
  const d = new Date();
  const off = d.getTimezoneOffset() * 60000;
  return new Date(d - off).toISOString().slice(0, 10);
}

// บวก/ลบวันจาก ISO 'YYYY-MM-DD' → คืน ISO ใหม่ (ใช้เวลาท้องถิ่น กัน off-by-one)
export function addDaysISO(iso, n) {
  if (!iso) return '';
  const d = new Date(iso + 'T00:00:00');
  if (isNaN(d)) return '';
  d.setDate(d.getDate() + n);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

// คืนที่ "ห้องประเภทนี้ของสุนัข/แมว" จะเกินความจุถ้าบันทึกใบนี้ (นับแบบเดียวกับปฏิทินห้องว่าง)
// ใบยกเลิก/ใบตัวเอง (กำลังแก้) ไม่นับ · ประเภทห้องที่ยังไม่ตั้งความจุ = ไม่เช็ก
// คืนค่า [{ roomType, pet, cap, dates: [{ iso, used }] }] — used = รวมใบนี้แล้ว
export function overbookedNights(draft, bookings, capacity = {}) {
  const key = li => `${li.roomType}|${li.petType || 'dog'}`;
  const mine = {};
  (draft.lineItems || []).forEach(li => { mine[key(li)] = (mine[key(li)] || 0) + (Number(li.rooms) || 0); });
  const others = (bookings || []).filter(b => b.id !== draft.id && b.depositStatus !== 'ยกเลิก' && b.checkIn && b.checkOut);
  const out = [];
  for (const [k, n] of Object.entries(mine)) {
    const [roomType, pet] = k.split('|');
    if (!n || capacity?.[roomType] == null) continue;
    const cap = capacityOf(capacity, roomType, pet);
    const dates = [];
    eachDate(draft.checkIn, draft.checkOut, iso => {
      const used = n + others.filter(b => b.checkIn <= iso && iso < b.checkOut)
        .reduce((s, b) => s + (b.lineItems || []).filter(li => key(li) === k).reduce((t, li) => t + (Number(li.rooms) || 0), 0), 0);
      if (used > cap) dates.push({ iso, used });
    });
    if (dates.length) out.push({ roomType, pet, cap, dates });
  }
  return out;
}
