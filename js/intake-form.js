// ═══════════════════════════════════════════════════════════════
// intake-form.js — "ใบรับฝากสัตว์เลี้ยง" สำหรับพิมพ์/บันทึกเป็น PDF ให้ลูกค้าเซ็นตอนเช็คอิน
//
// ทำไมใช้ window.print() แทนไลบรารี PDF:
//   jsPDF/pdf-lib ไม่รองรับฟอนต์ไทยในตัว ต้อง embed ฟอนต์เป็น base64 (ไฟล์ใหญ่หลาย MB)
//   การพิมพ์ผ่านเบราว์เซอร์ใช้ฟอนต์ระบบ → ภาษาไทยสมบูรณ์ + ผู้ใช้เลือก "Save as PDF" ได้เอง
//
// ⚠️ ข้อตกลงในใบมาจาก INTAKE_TERMS (config-shop.js) ซึ่งคัดจากกฎระเบียบจริงของร้าน
//    ห้ามแก้ข้อความในไฟล์นี้ — ถ้าร้านเปลี่ยนนโยบายให้แก้ที่ต้นฉบับแล้วซิงก์
// ═══════════════════════════════════════════════════════════════
import { el, getSettings, isStaff } from './ui.js';
import { computeBooking, computeAddOn, formatBaht, formatDateTH, nightsBetween } from './calc.js';
import { PET_TYPES, INTAKE_TERMS, INTAKE_CONSENT } from './config-shop.js';
import { matchCustomer } from './customers.js';
import { icons, brandLogo } from './icons.js';
import { pauseNetwork, resumeNetwork } from './db.js';

function petLabel(id) { return (PET_TYPES.find(p => p.id === id) || {}).label || id || ''; }

function row(k, v) {
  return el('div', { class: 'intake-row' }, [
    el('span', { class: 'k', text: k }),
    el('span', { class: 'v', text: v || '-' }),
  ]);
}

// สร้างใบรับฝาก 1 ใบจากการจอง + ข้อมูลสัตว์ของลูกค้า (ถ้าจับคู่ได้)
export function buildIntakeSheet(bookingRaw, customers = []) {
  const b = computeBooking(bookingRaw);
  const s = getSettings();
  // ใบนี้ลูกค้าเซ็น จึงต้องมีค่าบริการเสมอ ไม่ขึ้นกับว่าใครกดพิมพ์
  const nights = nightsBetween(b.checkIn, b.checkOut) || (b.lineItems[0]?.nights ?? 0);
  const cust = customers.find(c => matchCustomer(b, c));

  const sheet = el('div', { class: 'intake-sheet', id: 'intake-print' });

  // ── หัวกระดาษ ──
  sheet.appendChild(el('div', { class: 'intake-head' }, [
    el('div', { class: 'intake-brand' }, [
      el('span', { class: 'intake-logo', html: brandLogo }),
      el('div', {}, [
        el('div', { class: 'intake-shop', text: s?.shopInfo?.name || 'Perfect Pet House' }),
        el('div', { class: 'intake-sub', text: 'ใบรับฝากสัตว์เลี้ยง · Pet Boarding Intake Form' }),
      ]),
    ]),
    el('div', { class: 'intake-meta' }, [
      el('div', { text: `วันที่ออกใบ: ${formatDateTH(new Date().toISOString().slice(0, 10))}` }),
      el('div', { text: `เลขที่: ${(bookingRaw.id || '-').toString().slice(-8).toUpperCase()}` }),
    ]),
  ]));

  // ── ผู้ฝาก + การเข้าพัก ──
  const grid = el('div', { class: 'intake-grid' });
  const left = el('div', { class: 'intake-box' }, [el('h3', { text: 'ข้อมูลผู้ฝาก' })]);
  left.appendChild(row('ชื่อ-นามสกุล', b.customerName));
  left.appendChild(row('เบอร์โทร', b.phone));
  if (cust?.notes) left.appendChild(row('หมายเหตุ', cust.notes.split('\n')[0]));
  grid.appendChild(left);

  const right = el('div', { class: 'intake-box' }, [el('h3', { text: 'การเข้าพัก' })]);
  right.appendChild(row('Check-in', `${formatDateTH(b.checkIn)}  ${b.checkInTime || '09:00'} น.`));
  right.appendChild(row('Check-out', `${formatDateTH(b.checkOut)}  ${b.checkOutTime || '14:00'} น.`));
  right.appendChild(row('จำนวนคืน', `${nights} คืน`));
  grid.appendChild(right);
  sheet.appendChild(grid);

  // ── ห้องพัก + สัตว์ที่ฝาก ──
  const roomsBox = el('div', { class: 'intake-box' }, [el('h3', { text: 'ห้องพักที่ฝาก' })]);
  b.lineItems.forEach(li => {
    roomsBox.appendChild(row(
      `${s?.roomPrices?.[li.roomType]?.label || li.roomType} · ${petLabel(li.petType)}`,
      `${li.rooms || 1} ห้อง × ${li.nights || nights} คืน`));
  });
  (b.addOns || []).forEach(a => {
    const c = computeAddOn(a);
    roomsBox.appendChild(row(`บริการเสริม: ${a.name}`, c.qty > 1 ? `× ${c.qty}` : 'มี'));
  });
  sheet.appendChild(roomsBox);

  // ── ข้อมูลสัตว์ (สำคัญต่อการดูแล) ──
  if (cust?.pets?.length) {
    const petsBox = el('div', { class: 'intake-box' }, [el('h3', { text: 'ข้อมูลสัตว์เลี้ยงที่รับฝาก' })]);
    cust.pets.forEach(p => {
      const line = el('div', { class: 'intake-pet' }, [
        el('div', { class: 'intake-pet-name', text: `${petLabel(p.species)} · ${p.name || '-'}${p.breed ? ` (${p.breed})` : ''}${p.weight ? ` · ${p.weight} กก.` : ''}` }),
      ]);
      if (p.healthNotes) line.appendChild(el('div', { class: 'intake-pet-note', text: `สุขภาพ/ข้อควรระวัง: ${p.healthNotes}` }));
      if (p.vaccineNotes) line.appendChild(el('div', { class: 'intake-pet-note', text: `วัคซีน: ${p.vaccineNotes}` }));
      petsBox.appendChild(line);
    });
    sheet.appendChild(petsBox);
  }

  // ── ยอดเงิน (พี่เลี้ยงไม่เห็น) ──
  {
    const payBox = el('div', { class: 'intake-box' }, [el('h3', { text: 'ค่าบริการ' })]);
    if (b.totalDiscount > 0) payBox.appendChild(row('ยอดเต็ม (ก่อนส่วนลด)', formatBaht(b.grossTotal)));
    if (b.totalDiscount > 0) payBox.appendChild(row('ส่วนลดรวม', `− ${formatBaht(b.totalDiscount)}`));
    payBox.appendChild(row('ยอดทั้งหมด', formatBaht(b.grandTotal)));
    payBox.appendChild(row(`มัดจำ ${b.depositPct}% (ชำระแล้ว)`, `${formatBaht(b.depositAmount)}${b.depositMethod ? ` · ${b.depositMethod}` : ''}`));
    payBox.appendChild(row('ยอดชำระวันเช็คอิน', formatBaht(b.balanceDue)));
    sheet.appendChild(payBox);
  }

  // ── ข้อตกลง (verbatim จากกฎระเบียบร้าน) ──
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

  // ── ลงชื่อ 2 ฝ่าย ──
  sheet.appendChild(el('div', { class: 'intake-signs' }, [
    el('div', { class: 'intake-sign' }, [
      el('div', { class: 'sign-line' }),
      el('div', { class: 'sign-label', text: 'ลงชื่อเจ้าของสัตว์เลี้ยง' }),
      el('div', { class: 'sign-date', text: 'วันที่ ......... / ......... / .........' }),
    ]),
    el('div', { class: 'intake-sign' }, [
      el('div', { class: 'sign-line' }),
      el('div', { class: 'sign-label', text: 'ลงชื่อเจ้าหน้าที่ผู้รับฝาก' }),
      el('div', { class: 'sign-date', text: 'วันที่ ......... / ......... / .........' }),
    ]),
  ]));

  sheet.appendChild(el('div', { class: 'intake-foot', text:
    `${s?.shopInfo?.name || 'Perfect Pet House'}${s?.shopInfo?.phone ? ` · โทร ${s.shopInfo.phone}` : ''} · ${s?.shopInfo?.note || 'Check-in 9:00–18:00 · Check-out 14:00'}` }));

  return sheet;
}

// แสดง "แผ่นเอกสาร" ใดๆ ที่ใช้คลาส .intake-sheet เต็มจอ + ปุ่มสั่งพิมพ์/บันทึก PDF
// (ใบรับฝากจาก booking และใบยืนยันจากใบลงทะเบียน ใช้กลไกเดียวกัน)
//
// ⚠️ ทำไม "โชว์ใบก่อน แล้วให้ผู้ใช้กดปุ่มพิมพ์เอง" (ไม่ auto-print):
//   บน iOS การเรียก window.print() อัตโนมัติมีปัญหา 2 ทาง —
//   • ผ่าน setTimeout → หลุด user gesture → เด้ง "เว็บไซต์นี้ถูกปิดกั้นไม่ให้พิมพ์"
//   • เรียก sync ทันทีหลังสร้างใบใหญ่ → iOS ไม่ทันเพนต์/ยีลด์ → หน้าต่างพิมพ์ช้ามาก/ไม่ขึ้น
//   วิธีที่ชัวร์: เรนเดอร์ใบให้เห็นก่อน แล้วผู้ใช้ "แตะปุ่มพิมพ์" = gesture สด บนใบที่เพนต์แล้ว
//   → iOS เปิดหน้าต่างพิมพ์/บันทึก PDF ได้เมื่อเปิดใน Safari
//   ⚠️ นอก Safari (เช่นไอคอนบนหน้าโฮม) ยังพิมพ์ไม่ได้ ไม่ทราบสาเหตุ (ทดสอบบน iPhone จริง) → ร้านใช้ Safari ตอนพิมพ์
//
// ⚠️ ทำไมต้องตัด Firestore ระหว่างเปิดใบ:
//   Safari บน iOS ไม่เปิดหน้าต่างพิมพ์ถ้ามี request ค้าง (รอจนหมดก่อน และไม่แจ้ง error — ทดสอบบน iPhone จริง)
//   onSnapshot เปิดการเชื่อมต่อค้างไว้ตลอด กดพิมพ์จึงเงียบ → ตัดตั้งแต่เปิดใบ ต่อกลับตอนปิดใบ
//   ต้องตัดก่อนแตะปุ่ม ไม่ใช่ในจังหวะแตะ เพราะการตัดเป็น async แล้ว print() ต้องอยู่ใน gesture
// filename: ตั้งชื่อเอกสารชั่วคราว → เบราว์เซอร์ใช้เป็นชื่อไฟล์แนะนำตอน "บันทึกเป็น PDF"
// ทางออกปิดใบมี 4 ทาง: ปุ่มปิด · ปุ่ม "กลับ" ท้ายใบ · ปุ่ม Esc · ปุ่มย้อนกลับของเครื่อง
// onPrint: เรียกเมื่อผู้ใช้กดสั่งพิมพ์จริง (เปิดดูเฉย ๆ ไม่เรียก)
export function printSheet(sheetEl, { filename, onPrint } = {}) {
  const printBtn = el('button', { class: 'btn primary', html: icons.print + ' สั่งพิมพ์ / บันทึก PDF' });
  const closeBtn = el('button', { class: 'btn ghost', html: icons.x + ' ปิด' });
  const backBtn = el('button', { class: 'btn', text: 'กลับ' });
  const bar = el('div', { class: 'intake-bar' }, [closeBtn, el('div', { class: 'intake-bar-sp' }), printBtn]);
  const host = el('div', { id: 'intake-host' }, [
    bar,
    sheetEl,
    el('div', { class: 'intake-exit' }, [backBtn]),
  ]);
  document.body.appendChild(host);
  document.body.classList.add('printing-intake');
  const prevTitle = document.title;
  if (filename) document.title = filename;

  // ปุ่มพิมพ์กดได้เมื่อตัดการเชื่อมต่อเสร็จ · ตัดไม่สำเร็จก็ยังให้ลองพิมพ์ ไม่ล็อกปุ่มค้าง
  printBtn.disabled = true;
  pauseNetwork().catch(console.error).finally(() => { printBtn.disabled = false; });

  // ดัน history 1 ชั้น เพื่อให้ปุ่มย้อนกลับ/ปัดกลับ ปิดใบแทนที่จะออกจากแอป
  // (ไม่เปลี่ยน URL จึงไม่ไปกวน router ที่ฟัง hashchange อยู่)
  let pushedState = false;
  try { history.pushState({ intakeSheet: true }, ''); pushedState = true; } catch { /* ไม่รองรับก็ข้าม */ }

  let done = false;
  const cleanup = (fromPopstate) => {
    if (done) return; // กันเรียกซ้ำ (Esc + back + ผู้ใช้กดปิด อาจยิงพร้อมกัน)
    done = true;
    document.body.classList.remove('printing-intake');
    host.remove();
    if (filename) document.title = prevTitle;
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('popstate', onPop);
    resumeNetwork().catch(console.error);
    if (pushedState && !fromPopstate) history.back();
  };

  const onKey = (e) => { if (e.key === 'Escape') cleanup(); };
  const onPop = () => cleanup(true);

  document.addEventListener('keydown', onKey);
  window.addEventListener('popstate', onPop);
  closeBtn.onclick = () => cleanup();
  backBtn.onclick = () => cleanup();
  // สั่งพิมพ์เมื่อผู้ใช้แตะปุ่ม — gesture สดบนใบที่เรนเดอร์+เพนต์เสร็จแล้ว ไม่ปิดใบอัตโนมัติ
  // (เผื่ออยากพิมพ์และบันทึก PDF ต่อเนื่อง — ปิดเองเมื่อเสร็จ)
  printBtn.onclick = () => { window.print(); onPrint?.(); };
}

// เปิดใบรับฝากในหน้าต่างพิมพ์ (ผู้ใช้กด "Save as PDF" หรือสั่งพิมพ์ได้)
export function openIntakeForm(bookingRaw, customers = []) {
  printSheet(buildIntakeSheet(bookingRaw, customers));
}
