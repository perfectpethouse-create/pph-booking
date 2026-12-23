// ═══════════════════════════════════════════════════════════════
// summary-card.js — การ์ด "สรุปการเข้าพัก" สำหรับส่งลูกค้า + ดาวน์โหลด PNG
// ═══════════════════════════════════════════════════════════════
import { el, toast, getSettings, currentUser } from './ui.js';
import { save } from './db.js';
import { computeBooking, computeAddOn, addOnPriceText, formatBaht, formatDateTH, nightsBetween } from './calc.js';
import {
  PET_TYPES, EXERCISE_SIZES, EXERCISE_LEVELS, exerciseZoneLabel, GROOMING_SIZES, COAT_TYPES,
  groomServiceOf, groomServiceLabel, petsOf, petCountOf, petPrice, petCourses, courseText,
  addonIsSet, addonHasBath, exerciseAddOnPrice, exerciseGroomTime,
  DAYCARE_SIZES, DAYCARE_PRICES, DAYCARE_FIRST3H, DAYCARE_EXTRA_HOUR, DAYCARE_AFTER_20, LATE_CHECKOUT_GRACE_MIN,
} from './config-shop.js';
import { longDate } from './mobile-kit.js';
import { icons, brandLogo } from './icons.js';

function petLabel(id) { return (PET_TYPES.find(p => p.id === id) || {}).label || id; }
function roomLabel(typeId) {
  const s = getSettings();
  return (s?.roomPrices?.[typeId]?.label) || typeId;
}

// อธิบายรายการห้อง 1 บรรทัด เช่น "Cozy Room · สุนัข × 2 ห้อง"
function describeLine(li) {
  return `${roomLabel(li.roomType)} · ${petLabel(li.petType)} × ${li.rooms || 1} ห้อง`;
}

// สร้าง element การ์ดจาก booking (raw) — คำนวณยอดให้เอง
export function buildCustomerCard(bookingRaw) {
  const b = computeBooking(bookingRaw);
  const s = getSettings();
  const nights = nightsBetween(b.checkIn, b.checkOut) || (b.lineItems[0]?.nights ?? 0);
  const inTime = b.checkInTime || '09:00';
  const outTime = b.checkOutTime || '14:00';

  const rows = [];
  const push = (k, v) => rows.push(el('div', { class: 'cc-row' }, [
    el('span', { class: 'k', text: k }), el('span', { class: 'v', text: v }),
  ]));

  const hasRooms = b.lineItems.length > 0;
  push('ชื่อลูกค้า', b.customerName || '-');
  if (b.phone) push('เบอร์โทร', b.phone); // เบอร์ลูกค้า — ไว้ยืนยันว่าจองถูกคน
  if (hasRooms) {
    push('Check-in', `${formatDateTH(b.checkIn)}  ${inTime} น.`);
    push('Check-out', `${formatDateTH(b.checkOut)}  ${outTime} น.`);
    push('จำนวนคืน', `${nights} คืน`);
    // รายการห้อง (อาจหลายบรรทัด)
    b.lineItems.forEach(li => push('ห้องพัก', describeLine(li)));
    const totalRooms = b.lineItems.reduce((n, li) => n + (Number(li.rooms) || 0), 0);
    push('จำนวนห้อง', `${totalRooms} ห้อง`);
  } else {
    // จองบริการรายวัน (เช่น Day Care) — วันเดียว ไม่มีห้อง/จำนวนคืน
    push('วันที่รับบริการ', `${formatDateTH(b.checkIn)}  ${inTime} น.`);
  }

  if (b.addOns?.length) {
    b.addOns.forEach(a => {
      const c = computeAddOn(a);
      const label = c.qty > 1 ? `${a.name} ×${c.qty}` : a.name;
      push('บริการเสริม', `${label} ${c.total > 0 ? '' : '— '}${addOnPriceText(a)}`);
    });
  } else {
    push('Add on', 'ไม่มี');
  }

  if (b.totalDiscount > 0) push('ยอดเต็ม (ก่อนส่วนลด)', formatBaht(b.grossTotal));
  if (b.billDiscountAmount > 0) {
    const pct = (b.billDiscountType || 'percent') === 'percent' ? ` ${Number(b.billDiscountValue) || 0}%` : '';
    push(`ส่วนลดทั้งบิล${pct}`, `− ${formatBaht(b.billDiscountAmount)}`);
  }
  if (b.totalDiscount > 0) push('ส่วนลดรวม', `− ${formatBaht(b.totalDiscount)}`);

  const card = el('div', { class: 'cust-card', id: 'customer-card-capture' }, [
    el('div', { class: 'cc-head' }, [
      el('div', { class: 'logo', html: brandLogo }),
      el('div', { class: 'cc-title', text: hasRooms ? 'สรุปการเข้าพัก' : 'สรุปการจองบริการ' }),
      el('div', { class: 'cc-sub', text: s?.shopInfo?.name || 'Perfect Pet House' }),
    ]),
    ...rows,
    el('div', { class: 'cc-total' }, [
      el('span', { text: 'ยอดทั้งหมด' }), el('span', { text: formatBaht(b.grandTotal) }),
    ]),
    el('div', { class: 'cc-deposit' }, [
      el('span', { text: `มัดจำ ${b.depositPct}%` }), el('span', { text: formatBaht(b.depositAmount) }),
    ]),
    el('div', { class: 'cc-row', style: 'border:none' }, [
      el('span', { class: 'k', text: hasRooms ? 'จ่ายเพิ่มวัน Check-in' : 'จ่ายเพิ่มวันรับบริการ' }),
      el('span', { class: 'v', text: formatBaht(b.balanceDue) }),
    ]),
    // เบอร์ร้าน — ลูกค้าจะได้โทรกลับได้ทันทีจากการ์ด (ตั้งเบอร์ที่หน้า "ตั้งค่า")
    ...(s?.shopInfo?.phone ? [el('div', { class: 'cc-contact' }, [
      el('span', { class: 'cc-contact-ico', html: icons.phone }),
      el('span', { text: `โทรสอบถาม ${s.shopInfo.phone}` }),
    ])] : []),
    el('div', { class: 'cc-foot', text: s?.shopInfo?.note || 'ขอบคุณที่ไว้วางใจ Perfect Pet House' }),
  ]);
  return card;
}

// สร้าง "ข้อความสรุป" สำหรับก็อปวางส่งทาง Line (คู่กับการ์ดรูป)
export function buildSummaryText(bookingRaw) {
  const b = computeBooking(bookingRaw);
  const s = getSettings();
  const hasRooms = b.lineItems.length > 0;
  const nights = nightsBetween(b.checkIn, b.checkOut) || (b.lineItems[0]?.nights ?? 0);
  const totalRooms = b.lineItems.reduce((n, li) => n + (Number(li.rooms) || 0), 0);
  const L = [];
  L.push(`🐾 ${hasRooms ? 'สรุปการเข้าพัก' : 'สรุปการจองบริการ'} — ${s?.shopInfo?.name || 'Perfect Pet House'}`);
  L.push(`ชื่อลูกค้า: ${b.customerName || '-'}`);
  if (b.phone) L.push(`เบอร์โทร: ${b.phone}`);
  if (hasRooms) {
    L.push(`Check-in: ${formatDateTH(b.checkIn)} เวลา ${b.checkInTime || '09:00'} น.`);
    L.push(`Check-out: ${formatDateTH(b.checkOut)} เวลา ${b.checkOutTime || '14:00'} น.`);
    L.push(`จำนวนคืน: ${nights} คืน · จำนวนห้อง: ${totalRooms} ห้อง`);
    b.lineItems.forEach(li => L.push(`ห้องพัก: ${describeLine(li)}`));
  } else {
    L.push(`วันที่รับบริการ: ${formatDateTH(b.checkIn)} เวลา ${b.checkInTime || '09:00'} น.`);
  }
  (b.addOns || []).forEach(a => {
    const c = computeAddOn(a);
    const label = c.qty > 1 ? `${a.name} ×${c.qty}` : a.name;
    L.push(`บริการเสริม: ${label} ${c.total > 0 ? '' : '— '}${addOnPriceText(a)}`);
  });
  if (b.totalDiscount > 0) {
    L.push(`ยอดเต็ม (ก่อนส่วนลด): ${formatBaht(b.grossTotal)}`);
    L.push(`ส่วนลดรวม: −${formatBaht(b.totalDiscount)}`);
  }
  L.push(`ยอดทั้งหมด: ${formatBaht(b.grandTotal)}`);
  L.push(`มัดจำ ${b.depositPct}%: ${formatBaht(b.depositAmount)}`);
  L.push(`${hasRooms ? 'จ่ายเพิ่มวัน Check-in' : 'จ่ายเพิ่มวันรับบริการ'}: ${formatBaht(b.balanceDue)}`);
  if (s?.shopInfo?.phone) L.push(`📞 โทรสอบถาม ${s.shopInfo.phone}`);
  if (s?.shopInfo?.note) L.push(s.shopInfo.note);
  return L.join('\n');
}

// คัดลอกข้อความเข้าคลิปบอร์ด (มี fallback สำหรับเบราว์เซอร์เก่า)
export async function copySummaryText(bookingRaw) {
  return copyText(buildSummaryText(bookingRaw));
}

// คัดลอกข้อความใดๆ เข้าคลิปบอร์ด (ใช้ร่วมกับการ์ดนัดหมาย)
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = el('textarea', { style: 'position:fixed;opacity:0' });
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
  toast('คัดลอกข้อความแล้ว — วางส่งใน Line ได้เลย');
}

// ดาวน์โหลดการ์ดเป็น PNG
export async function downloadCardPNG(cardEl, filename = 'สรุปการเข้าพัก.png') {
  if (typeof html2canvas === 'undefined') {
    toast('กำลังโหลดตัวสร้างรูป… ลองใหม่อีกครั้งในอีกสักครู่');
    return;
  }
  const canvas = await html2canvas(cardEl, { scale: 2, backgroundColor: null, useCORS: true });
  const link = el('a', { download: filename, href: canvas.toDataURL('image/png') });
  link.click();
  toast('ดาวน์โหลดรูปแล้ว');
}

// แชร์การ์ดเป็นรูปตรงเข้า Line/แอปอื่น (มือถือ) — ลดขั้นตอนจาก ดาวน์โหลด→เปิด Line→แนบรูป
// เหลือกดปุ่มเดียว · ถ้าเบราว์เซอร์ไม่รองรับแชร์ไฟล์ → ถอยไปแชร์เป็นข้อความผ่าน Line
// opts.text / opts.filename: ให้หน้าอื่น (เช่น นัดหมาย Grooming) ส่งข้อความของตัวเองมาได้
// โดยไม่ต้องเขียนกลไกแชร์/แปลงรูปซ้ำ
export async function shareCard(cardEl, bookingRaw, opts = {}) {
  const filename = opts.filename || `สรุป-${bookingRaw.customerName || 'ลูกค้า'}.png`;
  const text = opts.text || buildSummaryText(bookingRaw);

  // 1) พยายามแชร์เป็นรูปก่อน (สวยที่สุด ลูกค้าเห็นการ์ดเต็มใบ)
  if (typeof html2canvas !== 'undefined' && navigator.canShare) {
    try {
      const canvas = await html2canvas(cardEl, { scale: 2, backgroundColor: '#ffffff', useCORS: true });
      const blob = await new Promise(res => canvas.toBlob(res, 'image/png'));
      if (blob) {
        const file = new File([blob], filename, { type: 'image/png' });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: 'สรุปการเข้าพัก', text });
          return;
        }
      }
    } catch (e) {
      if (e?.name === 'AbortError') return; // ผู้ใช้กดยกเลิกเอง ไม่ต้องเด้ง fallback
    }
  }

  // 2) แชร์เป็นข้อความ (Web Share ทั่วไป)
  if (navigator.share) {
    try {
      await navigator.share({ title: 'สรุปการเข้าพัก', text });
      return;
    } catch (e) {
      if (e?.name === 'AbortError') return;
    }
  }

  // 3) เปิด Line share บนเดสก์ท็อป
  window.open(`https://line.me/R/share?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
  toast('เปิดหน้าต่างแชร์ Line แล้ว');
}

// ═══════════ การ์ดสรุป "คิวบริการ" (Grooming / โซนออกกำลังกาย) ═══════════
// แยกจากการ์ดห้องพักเพราะข้อมูลคนละชุด: อันนี้เป็นรอบเวลา ไม่มีมัดจำ/จำนวนคืน
// ใช้คลาส .cust-card ร่วมกัน จึงได้หน้าตาและกลไกแชร์/ดาวน์โหลดเดิมทั้งหมด

// บรรยายบริการของน้อง 1 ตัว เป็นข้อความเดียว ใช้ทั้งบนการ์ดและในข้อความคัดลอก
function describePet(pet, type) {
  if (type === 'exercise') {
    const size = (EXERCISE_SIZES.find(x => x.id === pet.exSize) || {}).label || pet.exSize || '';
    // ใบใหม่: ชื่อโซนเป็นหัวข้อ · ไซส์เป็นรายละเอียด (ราคาเดียวทุกไซส์)
    if (pet.zone) return { title: exerciseZoneLabel(pet.zone), detail: size };
    // ใบเก่า: ยังโชว์ "ระดับ" เดิมให้ตรงกับที่เคยคิดเงิน
    const lvl = (EXERCISE_LEVELS.find(x => x.id === String(pet.level)) || {}).label || `ระดับ ${pet.level}`;
    return { title: 'โซนออกกำลังกาย', detail: `${size} · ${lvl}` };
  }
  const service = groomServiceOf(pet);
  const sizes = GROOMING_SIZES[pet.petType] || [];
  const size = (sizes.find(x => x.id === pet.size) || {}).label || pet.size || '-';
  // ตัดขนอย่างเดียวคิดราคาจากไซส์อย่างเดียว ไม่เกี่ยวกับชนิดขน — ไม่ต้องโชว์ให้ลูกค้าสับสน
  const coats = COAT_TYPES[pet.petType] || [];
  const coat = service === 'cut' ? '' : ((coats.find(x => x.id === pet.coatType) || {}).label || '');
  return {
    title: groomServiceLabel(service),
    detail: [petLabel(pet.petType), size, coat, ...petCourses(pet).map(courseText)].filter(Boolean).join(' · '),
  };
}
// บรรยายบริการเสริม (add-on อาบน้ำ/ตัดขน) ของน้องออกกำลังกาย 1 ตัว — คืน null ถ้าไม่มี
function describeAddOn(pet) {
  if (!addonIsSet(pet.addOn)) return null;
  const size = (GROOMING_SIZES.dog.find(x => x.id === pet.gSize) || {}).label || pet.gSize || '-';
  const coat = addonHasBath(pet.addOn) ? ((COAT_TYPES.dog.find(x => x.id === pet.coatType) || {}).label || '') : '';
  return { label: groomServiceLabel(pet.addOn), price: exerciseAddOnPrice(pet), detail: [size, coat].filter(Boolean).join(' · ') };
}
// ยอดรวมค่าเสริมทั้งใบ (โซนออกกำลังกายเท่านั้น)
function addOnTotalOf(a) {
  return a.type === 'exercise' ? petsOf(a).reduce((sum, p) => sum + exerciseAddOnPrice(p), 0) : 0;
}

// (คงไว้เพื่อ backward-compat) อธิบายทั้งนัดจากน้องตัวแรก
export function describeAppointment(a) {
  return describePet(petsOf(a)[0], a.type);
}

function durationText(a) {
  const m = Number(a.durationMin) || 60;
  return m % 60 === 0 ? `ประมาณ ${m / 60} ชั่วโมง` : `ประมาณ ${m} นาที`;
}

export function buildAppointmentCard(a) {
  const s = getSettings();
  const pets = petsOf(a);
  const multi = pets.length > 1;
  const rows = [];
  const push = (k, v) => rows.push(el('div', { class: 'cc-row' }, [
    el('span', { class: 'k', text: k }), el('span', { class: 'v', text: v }),
  ]));

  const addOnTotal = addOnTotalOf(a);
  if (a.customerName) push('ชื่อลูกค้า', a.customerName);
  if (a.phone) push('เบอร์โทร', a.phone);
  if (multi) {
    // แจกแจงรายตัว: ชื่อน้อง → บริการ + ราคาต่อตัว · รายละเอียดไซส์/ขน · บริการเสริม (ถ้ามี)
    pets.forEach((pet, i) => {
      const d = describePet(pet, a.type);
      push(`น้อง ${pet.petName || (i + 1)}`, `${d.title} · ${formatBaht(petPrice(pet, a.type, s))}`);
      if (d.detail) push('รายละเอียด', d.detail);
      const ad = describeAddOn(pet);
      if (ad) {
        push('+ เพิ่มบริการ', `${ad.label} · ${formatBaht(ad.price)}`);
        if (ad.detail) push('รายละเอียดเสริม', ad.detail);
      }
    });
  } else {
    const pet = pets[0];
    const d = describePet(pet, a.type);
    if (pet.petName) push('ชื่อน้อง', pet.petName);
    push('บริการ', d.title);
    if (d.detail) push('รายละเอียด', d.detail);
    const ad = describeAddOn(pet);
    if (ad) {
      push('+ เพิ่มบริการ', `${ad.label} · ${formatBaht(ad.price)}`);
      if (ad.detail) push('รายละเอียดเสริม', ad.detail);
    }
  }
  push('วันที่', formatDateTH(a.date));
  push('เวลา', `${a.time || '-'} น. · ${durationText(a)}`);
  // งานกรูมของ add-on เริ่มต่อจากรอบเล่น — บอกลูกค้าให้ชัด
  if (addOnTotal > 0 && a.time) push('รอบอาบน้ำ/ตัดขน', `${exerciseGroomTime(a.time)} น. (ต่อจากออกกำลังกาย)`);

  return el('div', { class: `cust-card cust-card--${a.type}`, id: 'appointment-card-capture' }, [
    el('div', { class: 'cc-head' }, [
      el('div', { class: 'logo', html: brandLogo }),
      el('div', { class: 'cc-title', text: 'ยืนยันการจองคิว' }),
      el('div', { class: 'cc-sub', text: s?.shopInfo?.name || 'Perfect Pet House' }),
    ]),
    ...rows,
    ...(addOnTotal > 0 ? [
      el('div', { class: 'cc-row' }, [el('span', { class: 'k', text: 'ค่าออกกำลังกาย' }), el('span', { class: 'v', text: formatBaht(a.price) })]),
      el('div', { class: 'cc-row' }, [el('span', { class: 'k', text: 'ค่าอาบน้ำ/ตัดขน (เสริม)' }), el('span', { class: 'v', text: formatBaht(addOnTotal) })]),
    ] : []),
    el('div', { class: 'cc-total' }, [
      el('span', { text: addOnTotal > 0 ? 'ยอดรวมทั้งสิ้น' : (multi ? `ค่าบริการรวม (${pets.length} ตัว)` : 'ค่าบริการ') }),
      el('span', { text: formatBaht((Number(a.price) || 0) + addOnTotal) }),
    ]),
    // เตือนเรื่องน้ำหนัก: ราคาผูกกับขนาดตัว ถ้าชั่งจริงแล้วคนละไซส์ ราคาจะขยับ
    el('div', { class: 'cc-note', text: 'ราคาคิดตามขนาดตัวจริงที่ชั่งหน้าร้าน หากต่างจากที่แจ้งไว้ ราคาอาจปรับตามจริง' }),
    ...(s?.shopInfo?.phone ? [el('div', { class: 'cc-contact' }, [
      el('span', { class: 'cc-contact-ico', html: icons.phone }),
      el('span', { text: `โทรสอบถาม ${s.shopInfo.phone}` }),
    ])] : []),
    el('div', { class: 'cc-foot', text: s?.shopInfo?.note || 'ขอบคุณที่ไว้วางใจ Perfect Pet House' }),
  ]);
}

export function buildAppointmentText(a) {
  const s = getSettings();
  const pets = petsOf(a);
  const multi = pets.length > 1;
  const L = [];
  L.push(`🐾 ยืนยันการจองคิว — ${s?.shopInfo?.name || 'Perfect Pet House'}`);
  if (a.customerName) L.push(`ชื่อลูกค้า: ${a.customerName}`);
  if (a.phone) L.push(`เบอร์โทร: ${a.phone}`);
  const addOnTotal = addOnTotalOf(a);
  const addOnLine = (pet) => {
    const ad = describeAddOn(pet);
    return ad ? `   + เพิ่มบริการ: ${ad.label}${ad.detail ? ` (${ad.detail})` : ''} · ${formatBaht(ad.price)}` : null;
  };
  if (multi) {
    pets.forEach((pet, i) => {
      const d = describePet(pet, a.type);
      L.push(`น้อง ${pet.petName || (i + 1)}: ${d.title}${d.detail ? ` (${d.detail})` : ''} · ${formatBaht(petPrice(pet, a.type, s))}`);
      const al = addOnLine(pet); if (al) L.push(al);
    });
  } else {
    const pet = pets[0];
    const d = describePet(pet, a.type);
    if (pet.petName) L.push(`ชื่อน้อง: ${pet.petName}`);
    L.push(`บริการ: ${d.title}${d.detail ? ` (${d.detail})` : ''}`);
    const al = addOnLine(pet); if (al) L.push(al);
  }
  L.push(`วันที่: ${formatDateTH(a.date)}`);
  L.push(`เวลา: ${a.time || '-'} น. · ${durationText(a)}`);
  if (addOnTotal > 0 && a.time) L.push(`รอบอาบน้ำ/ตัดขน: ${exerciseGroomTime(a.time)} น. (ต่อจากออกกำลังกาย)`);
  if (addOnTotal > 0) {
    L.push(`ค่าออกกำลังกาย: ${formatBaht(a.price)}`);
    L.push(`ค่าอาบน้ำ/ตัดขน (เสริม): ${formatBaht(addOnTotal)}`);
    L.push(`ยอดรวมทั้งสิ้น: ${formatBaht((Number(a.price) || 0) + addOnTotal)}`);
  } else {
    L.push(`${multi ? `ค่าบริการรวม (${pets.length} ตัว)` : 'ค่าบริการ'}: ${formatBaht(a.price)}`);
  }
  L.push('หมายเหตุ: ราคาคิดตามขนาดตัวจริงที่ชั่งหน้าร้าน หากต่างจากที่แจ้งไว้ ราคาอาจปรับตามจริง');
  if (s?.shopInfo?.phone) L.push(`📞 โทรสอบถาม ${s.shopInfo.phone}`);
  return L.join('\n');
}

// ── ข้อความแจ้งเช็คเอาท์พรุ่งนี้ (พี่เลี้ยงคัดลอกไปวางใน LINE หลังส่งรายงานช่วงสุดท้ายของวัน) ──
// ลูกค้ามักไม่ได้อ่านเวลาเช็คเอาท์ มารับเกินแล้วโดนคิด Day care → แจ้งเงื่อนไข+ราคาล่วงหน้าให้แฟร์
// แสดงเฉพาะตารางของชนิดสัตว์ที่บ้านนั้นพัก · ราคาอ่านจาก config (ไม่พิมพ์ตัวเลขซ้ำ)
// pets = [{ name, species }] จาก resolvePetInfo — ชนิดสัตว์รวมจากห้องที่จองและโปรไฟล์น้อง (กันใบจองระบุชนิดผิด)
export function buildCheckoutNoticeText(b, pets = []) {
  const s = getSettings();
  const time = b.checkOutTime || '14:00';
  const m = +time.slice(0, 2) * 60 + +time.slice(3, 5) + LATE_CHECKOUT_GRACE_MIN;
  const grace = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const kinds = [...new Set([...(b.lineItems || []).map(li => li.petType || 'dog'), ...pets.map(p => p.species)])]
    .filter(k => DAYCARE_SIZES[k]).sort((x, y) => (x === 'dog' ? -1 : 1) - (y === 'dog' ? -1 : 1));
  const L = [`🐾 แจ้งเตือนเช็คเอาท์พรุ่งนี้ — ${s?.shopInfo?.name || 'Perfect Pet House'}`];
  const names = pets.map(p => p.name).filter(Boolean);
  L.push(`${b.customerName || 'คุณลูกค้า'}${names.length ? ` · น้อง${names.join(', ')}` : ''}`);
  L.push(`📅 เช็คเอาท์ ${longDate(b.checkOut)} เวลา ${time} น. (ผ่อนผันได้ถึง ${grace} น.)`);
  L.push('');
  L.push(`หากมารับหลัง ${grace} น. จะมีค่าบริการ Day care นับตั้งแต่ ${time} น. (คิดต่อตัว)`);
  (kinds.length ? kinds : ['dog']).forEach(k => {
    L.push(`${k === 'cat' ? '🐱 แมว' : '🐶 สุนัข'}  3 ชม.แรก / เหมาเต็มวัน`);
    DAYCARE_SIZES[k].forEach(z => L.push(` ${z.label} ${DAYCARE_FIRST3H[k][z.id]} / ${DAYCARE_PRICES[k][z.id]} บาท`));
  });
  L.push(`• ชั่วโมงถัดไป +${DAYCARE_EXTRA_HOUR} บาท (เศษของชั่วโมงคิดเป็น 1 ชั่วโมง)`);
  L.push(`• รับกลับ 19:00–20:00 น. คิด Day care รายชั่วโมง (นับจาก ${time} น.) + ชั่วโมงละ ${DAYCARE_AFTER_20} บาท/ตัว · ไม่มีเช็คเอาท์หลัง 20:00 น. กรุณารับวันถัดไป`);
  L.push('');
  L.push('สะดวกมารับน้องกี่โมงคะ? แจ้งเวลาไว้ได้เลย ทีมงานจะเตรียมน้องให้พร้อมค่ะ 🙏');
  return L.join('\n');
}

// ปุ่มคัดลอกข้อความแจ้งเช็คเอาท์ + ป้าย "แจ้งแล้ว" — กดคัดลอก = บันทึกว่าแจ้งแล้วในตัว (กันลืม/กันส่งซ้ำ)
// เก็บแยกใน checkoutNotices เพราะพี่เลี้ยงแก้ใบจอง (bookings) ไม่ได้ตาม firestore.rules
export function checkoutNoticeControl(b, pets, notice) {
  const hm = notice?.sentAt ? new Date(notice.sentAt).toTimeString().slice(0, 5) : '';
  const who = String(notice?.sentBy || '').split('@')[0];
  const btn = el('button', { class: 'btn ghost sm', type: 'button', html: icons.copy });
  btn.append(notice ? 'คัดลอกอีกครั้ง' : 'คัดลอกข้อความแจ้งเช็คเอาท์');
  btn.onclick = async (e) => {
    e.stopPropagation();
    await copyText(buildCheckoutNoticeText(b, pets));
    if (!notice) save('checkoutNotices', { id: b.id, bookingId: b.id, sentAt: Date.now(), sentBy: currentUser()?.email || '' })
      .catch(() => toast('บันทึกสถานะ "แจ้งแล้ว" ไม่สำเร็จ — ข้อความคัดลอกแล้ว'));
  };
  return el('div', { class: 'co-notice' }, [
    notice ? el('span', { class: 'pill green', text: `แจ้งแล้ว ${hm}${who ? ' · ' + who : ''}` })
      : el('span', { class: 'pill yellow', text: 'ยังไม่แจ้งเวลาเช็คเอาท์' }),
    btn,
  ]);
}

// ฟัง checkoutNotices แบบไม่เรียง (doc ที่ save ด้วย id ไม่มี createdAt → query orderBy จะมองไม่เห็น)
export const noticeMapOf = arr => Object.fromEntries(arr.map(n => [n.bookingId || n.id, n]));
