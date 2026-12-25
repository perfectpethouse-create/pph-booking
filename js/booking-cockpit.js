// ═══════════════════════════════════════════════════════════════
// booking-cockpit.js — การ์ด "รับลูกค้าเข้าพัก" (modal จบงานในจอเดียว)
// เปิดจากแดชบอร์ด (คลิกแถวโซนโรงแรม) → เห็นข้อมูลครบ + กดจบงาน + ลิงก์ข้ามหน้า
// ตอนลูกค้ายืนอยู่หน้าเคาน์เตอร์ จะได้ไม่ต้องเปิดหลายหน้า
//
// เนื้อในเรียงตาม "สิ่งที่ต้องเห็นตอนน้องเดินเข้าประตู":
//   หัว(ชื่อ/เบอร์/สถานะ) → เงินต้องเก็บ → การเข้าพัก → ใบลงทะเบียน → ข้อมูลน้อง → บริการเสริม → ลิงก์ → ปุ่มท้าย
// ═══════════════════════════════════════════════════════════════
import { listen } from './db.js';
import { el, openModal, getSettings, toast } from './ui.js';
import { computeBooking, computeAddOn, addOnPriceText, formatBaht, formatDateTH, nightsBetween, owedOf } from './calc.js';
import { PET_TYPES } from './config-shop.js';
import { matchCustomer, vaccineStatus, isLoyal, openCustomerForm } from './customers.js';
import { openBookingForm } from './bookings.js';
import { buildCustomerCard, shareCard } from './summary-card.js';
import { runCheckin, runCollectBalance, runCheckout } from './booking-actions.js';
import { importToCustomer, openGuestCheckin, printRegistration } from './registrations.js';
import { resolvePetInfo, regStateOf } from './pet-info.js';
import { icons } from './icons.js';

function petLabel(id) { return (PET_TYPES.find(p => p.id === id) || {}).label || id || ''; }
function fmtTime(ts) {
  return ts ? new Date(ts).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) : '';
}
function isPaid(b) { return owedOf(b) <= 0; }
function isCheckedIn(b) { return b.stayStatus === 'checked-in' || b.stayStatus === 'checked-out'; }

function roomsDesc(b) {
  const s = getSettings();
  return (b.lineItems || [])
    .map(li => `${li.rooms || 1}×${(s?.roomPrices?.[li.roomType]?.label || li.roomType)}`)
    .join(', ');
}

// แถวคีย์-ค่า ใช้คลาสเดียวกับการ์ดลูกค้าเดิม (.cc-row)
function kv(k, v) {
  return el('div', { class: 'cc-row' }, [
    el('span', { class: 'k', text: k }), el('span', { class: 'v', text: v }),
  ]);
}
// กล่องกลุ่ม 1 บล็อก (หัวข้อ + ไอคอน)
function block(title, ico, children, pill) {
  return el('div', { class: 'card section-card', style: 'margin:12px 0' }, [
    el('h2', { class: 'sec-title' }, [
      el('span', { class: 'sec-ico', html: ico || '' }),
      el('span', { text: title }),
      pill,
    ]),
    ...children.filter(Boolean),
  ]);
}

// เปิดการ์ดรับลูกค้า — booking อาจเป็น raw หรือ computed ก็ได้ (computeBooking ซ้ำได้)
export function openBookingCockpit(booking) {
  const body = el('div', { class: 'booking-cockpit' });
  let cur = computeBooking(booking);   // ใบจองล่าสุด (คำนวณยอดแล้ว)
  let customers = [];                  // เพื่อจับคู่ข้อมูลน้อง
  let allBookings = [];                // เพื่อดูว่าเป็นลูกค้าประจำไหม
  let checkinForms = [];               // ใบเช็คอินจากเว็บ (เผื่อยังไม่นำเข้าเป็นโปรไฟล์)
  let formsLoaded = false;             // ยังโหลดไม่เสร็จ = ยังไม่รู้ว่าลงทะเบียนหรือยัง ห้ามขึ้น "ยังไม่ลงทะเบียน"

  const unsubs = [
    // ฟังใบจอง เพื่อให้การ์ดอัปเดตสดหลังกดเช็คอิน/รับเงินจากในการ์ดเอง
    listen('bookings', arr => {
      const found = arr.find(x => x.id === cur.id);
      if (found) cur = computeBooking(found);
      allBookings = arr.map(computeBooking);
      render();
    }),
    // ฟังลูกค้า เพื่อให้ข้อมูลน้องอัปเดตสดหลังกดสร้าง/แก้โปรไฟล์
    listen('customers', arr => { customers = arr; render(); }),
    // ฟังใบเช็คอิน เพื่อดึงข้อมูลน้องจากใบที่ "ยังไม่นำเข้า" มาโชว์ + ปุ่มนำเข้า
    listen('checkinForms', arr => { checkinForms = arr; formsLoaded = true; render(); }, { orderBy: null }),
  ];

  const m = openModal(body, { onClose: () => unsubs.forEach(u => u()) });

  function render() {
    const b = cur;
    const c = customers.find(x => matchCustomer(b, x)) || null;
    body.innerHTML = '';
    // กรอง null ก่อน (addonBlock คืน null เมื่อไม่มีบริการเสริม) — native append(null) จะพิมพ์คำว่า "null"
    [
      header(b, c),
      moneyBlock(b),
      stayBlock(b),
      regBlock(b),
      petBlock(b),
      addonBlock(b),
      linksRow(b, c),
      footer(b),
    ].filter(Boolean).forEach(n => body.appendChild(n));
  }

  // ── หัวการ์ด: ชื่อ + ป้ายลูกค้าประจำ + เบอร์กดโทร + สถานะ ──
  function statusPill(b) {
    if (b.stayStatus === 'checked-out') return el('span', { class: 'pill grey', text: `เช็คเอาท์แล้ว ${fmtTime(b.checkedOutAt)}` });
    if (b.stayStatus === 'checked-in') return el('span', { class: 'pill green', text: `เช็คอินแล้ว ${fmtTime(b.checkedInAt)}` });
    return el('span', { class: 'pill yellow', text: 'ยังไม่เช็คอิน' });
  }
  function header(b, c) {
    return el('div', {}, [
      el('div', { class: 'row', style: 'align-items:center;gap:8px;flex-wrap:wrap' }, [
        el('h2', { style: 'margin:0', text: b.customerName || '-' }),
        (c && isLoyal(c, allBookings)) ? el('span', { class: 'pill gold', text: 'ลูกค้าประจำ' }) : null,
        el('span', { style: 'margin-left:auto' }, [statusPill(b)]),
      ]),
      b.phone ? el('a', {
        class: 'muted', href: `tel:${b.phone}`,
        style: 'display:inline-flex;align-items:center;gap:6px;font-size:14px;margin-top:4px;text-decoration:none',
      }, [el('span', { class: 'sec-ico', html: icons.phone }), b.phone]) : null,
    ]);
  }

  // ── บล็อกเงิน (เด่นสุด): จ่ายครบ = เขียว · ค้าง = แดง + ปุ่มรับเงิน/เช็คอิน ──
  function moneyBlock(b) {
    if (isPaid(b)) {
      return el('div', { class: 'summary-box', style: 'border-left:4px solid #16a34a;margin:12px 0' }, [
        el('div', { class: 'line grand' }, [el('span', { text: 'จ่ายครบแล้ว' }), el('span', { text: formatBaht(b.grandTotal) })]),
      ]);
    }
    const box = el('div', { class: 'summary-box', style: 'border-left:4px solid #dc2626;margin:12px 0' }, [
      el('div', { class: 'line' }, [el('span', { text: 'ยอดทั้งหมด' }), el('span', { text: formatBaht(b.grandTotal) })]),
      b.depositStatus === 'มัดจำแล้ว'
        ? el('div', { class: 'line' }, [el('span', { text: `มัดจำแล้ว ${b.depositPct}%` }), el('span', { text: formatBaht(b.depositAmount) })])
        : el('div', { class: 'line' }, [el('span', { text: 'มัดจำ' }), el('span', { text: 'ยังไม่ได้รับ' })]),
      el('div', { class: 'line grand' }, [el('span', { text: 'ต้องเก็บวันนี้' }), el('span', { text: formatBaht(owedOf(b)) })]),
    ]);
    // ยังไม่เช็คอิน → ปุ่มเดียวจบ (รับเงิน+เช็คอิน) · เช็คอินไปแล้วแต่ค้าง → รับเงินอย่างเดียว
    const notIn = !isCheckedIn(b);
    const btn = el('button', {
      class: 'btn primary block', style: 'margin-top:8px',
      text: notIn ? `รับเงิน ${formatBaht(owedOf(b))} + เช็คอิน` : `รับเงิน ${formatBaht(owedOf(b))}`,
    });
    btn.onclick = () => (notIn ? runCheckin(b) : runCollectBalance(b));
    box.appendChild(btn);
    return box;
  }

  // ── บล็อกการเข้าพัก ──
  function stayBlock(b) {
    const nights = nightsBetween(b.checkIn, b.checkOut) || (b.lineItems[0]?.nights ?? 0);
    return block('การเข้าพัก', icons.home, [
      kv('เข้าพัก', `${formatDateTH(b.checkIn)}  ${b.checkInTime || '09:00'} น.`),
      kv('ออก', `${formatDateTH(b.checkOut)}  ${b.checkOutTime || '14:00'} น.`),
      kv('จำนวนคืน', `${nights} คืน`),
      kv('ห้อง', roomsDesc(b) || '-'),
    ]);
  }

  // ── ใบลงทะเบียนเข้าพัก: ดู/พิมพ์ใบของรอบนี้ · ยังไม่มี → ใบครั้งก่อน + ส่งลิงก์ ──
  function regBlock(b) {
    if (!formsLoaded) return null;
    const { state, form, prev } = regStateOf(b, customers, checkinForms);
    const open = () => openGuestCheckin(b, { forms: checkinForms, bookings: allBookings, customers, known: state === 'previous' });
    const pill = (cls, text) => el('span', { class: 'pill ' + cls, style: 'margin-left:auto', text });
    if (state !== 'this') {
      return block('ใบลงทะเบียนเข้าพัก', icons.inbox, [
        el('button', { class: 'btn primary block', text: prev ? 'ดูใบครั้งก่อน / ส่งลิงก์ใหม่' : 'ส่งลิงก์ให้ลูกค้ากรอก', onclick: open }),
      ], state === 'previous' ? pill('green', 'มีข้อมูลจากครั้งก่อน') : pill('yellow', 'ยังไม่ลงทะเบียน'));
    }
    const printBtn = el('button', { class: 'btn', html: icons.print + ' พิมพ์เอกสาร' });
    printBtn.onclick = async () => {
      printBtn.disabled = true; // รอโหลดรูป/ลายเซ็น กันกดซ้ำแล้วเปิดซ้อน
      try { await printRegistration(form); }
      catch (e) { console.error(e); toast('โหลดใบลงทะเบียนไม่สำเร็จ · เช็กอินเทอร์เน็ตแล้วลองใหม่'); }
      finally { printBtn.disabled = false; }
    };
    return block('ใบลงทะเบียนเข้าพัก', icons.inbox, [
      el('div', { style: 'display:grid;grid-template-columns:1fr 1fr;gap:8px' }, [
        el('button', { class: 'btn primary', text: 'ดูข้อมูล', onclick: open }), printBtn,
      ]),
    ], pill('green', 'ลงทะเบียนแล้ว'));
  }

  // แถวข้อมูลน้อง 1 ตัว — ใช้ทั้งจากโปรไฟล์ลูกค้าและจากใบเช็คอิน (รูปแบบ pets เดียวกัน)
  function petRow(p) {
    const vs = vaccineStatus(p);
    const head = el('div', { class: 'li-head' }, [
      el('strong', { text: `${petLabel(p.species)} ${p.name || ''}`.trim() }),
      vs === 'expired' ? el('span', { class: 'pill red', text: 'วัคซีนหมดอายุ' })
        : vs === 'soon' ? el('span', { class: 'pill yellow', text: 'วัคซีนใกล้หมด' })
          : (p.vaccineExpiry ? el('span', { class: 'pill green', text: 'วัคซีนปกติ' }) : null),
    ]);
    const detail = [p.breed, p.weight ? `${p.weight} กก.` : ''].filter(Boolean).join(' · ');
    return el('div', { class: 'lineitem' }, [
      head,
      detail ? el('div', { class: 'muted', style: 'font-size:13px', text: detail }) : null,
      p.healthNotes ? kv('สุขภาพ', p.healthNotes) : null,
      p.vaccineNotes ? kv('วัคซีน', p.vaccineNotes) : null,
      p.vaccineExpiry ? kv('วัคซีนหมดอายุ', formatDateTH(p.vaccineExpiry)) : null,
    ].filter(Boolean));
  }

  // ── บล็อกน้อง: ใช้ resolvePetInfo (แหล่งข้อมูลร่วมกับหน้าพนักงาน) เลือกแหล่งที่ครบสุด ──
  //   profile → form(ใบเช็คอิน) → profile-sparse → profile-empty → none
  function petBlock(b) {
    const children = [];
    const info = resolvePetInfo(b, customers, checkinForms);

    if (info.source === 'profile' || info.source === 'profile-sparse') {
      // มีน้องในโปรไฟล์ → โชว์ · ถ้ายังบางๆ (ไม่มีสุขภาพ/วัคซีน) เพิ่มปุ่มเติมข้อมูล
      info.pets.forEach(p => children.push(petRow(p)));
      if (info.source === 'profile-sparse') {
        children.push(el('p', { class: 'muted', style: 'font-size:12px;margin:6px 0 0', text: 'ยังไม่มีข้อมูลสุขภาพ/วัคซีนของน้อง — เติมได้ในโปรไฟล์' }));
        const editBtn = el('button', { class: 'btn sm ghost', style: 'margin-top:6px', html: icons.plus + ' เติมข้อมูลสุขภาพ/วัคซีน' });
        editBtn.onclick = () => openCustomerForm(info.customer);
        children.push(editBtn);
      }
    } else if (info.source === 'form') {
      // ดึงจากใบเช็คอิน (ครบกว่าโปรไฟล์บางๆ หรือยังไม่มีโปรไฟล์) + ปุ่มนำเข้าเข้าโปรไฟล์ถาวร
      if (!info.imported) children.push(el('div', {
        class: 'pill yellow', style: 'align-self:flex-start;margin-bottom:2px',
        text: 'จากใบเช็คอิน — ยังไม่นำเข้าเป็นโปรไฟล์',
      }));
      info.pets.forEach(p => children.push(petRow(p)));
      const impBtn = el('button', {
        class: 'btn sm primary', style: 'margin-top:6px',
        html: icons.download + ' นำเข้าประวัติเข้าโปรไฟล์',
      });
      impBtn.onclick = async () => { impBtn.disabled = true; await importToCustomer(info.form, info.formData, customers); };
      children.push(impBtn);
    } else {
      // ไม่มีน้องให้โชว์ → ชนิดสัตว์จากใบจอง (เห็นเสมอ) + ปุ่มเพิ่ม/สร้างโปรไฟล์
      const species = [...new Set((b.lineItems || []).map(li => petLabel(li.petType)).filter(Boolean))].join(', ');
      children.push(el('div', { class: 'muted', text: species ? `ชนิดสัตว์ (จากใบจอง): ${species}` : 'ยังไม่มีข้อมูลสัตว์ในใบจอง' }));
      if (info.source === 'profile-empty') {
        children.push(el('p', { class: 'muted', style: 'font-size:12px;margin:6px 0 0', text: 'มีโปรไฟล์ลูกค้าแล้ว แต่ยังไม่มีข้อมูลน้อง — กดเพิ่มได้เลย' }));
        const editBtn = el('button', { class: 'btn sm ghost', style: 'margin-top:6px', html: icons.plus + ' เพิ่มข้อมูลน้องในโปรไฟล์' });
        editBtn.onclick = () => openCustomerForm(info.customer);
        children.push(editBtn);
      } else {
        children.push(el('p', { class: 'muted', style: 'font-size:12px;margin:6px 0 0', text: 'ยังไม่มีโปรไฟล์ลูกค้าในระบบ — สร้างไว้เพื่อเก็บวัคซีน/โน้ตสุขภาพ' }));
        const addBtn = el('button', { class: 'btn sm ghost', style: 'margin-top:6px', html: icons.plus + ' สร้างโปรไฟล์ลูกค้า' });
        addBtn.onclick = () => openCustomerForm(null, { name: b.customerName, phone: b.phone });
        children.push(addBtn);
      }
    }
    // โน้ตอิสระจากใบจอง (พันธุ์/สุขภาพ/เงื่อนไขพิเศษ) — สำคัญตอนรับน้อง
    if (b.notes) children.push(el('div', { class: 'summary-box', style: 'margin-top:8px' }, [
      el('div', { class: 'cc-row', style: 'border:none' }, [
        el('span', { class: 'k', text: 'โน้ตใบจอง' }), el('span', { class: 'v', text: b.notes }),
      ]),
    ]));
    return block('ข้อมูลน้อง', icons.paw, children);
  }

  // ── บริการเสริม (ถ้ามี) ──
  function addonBlock(b) {
    if (!(b.addOns || []).length) return null;
    return block('บริการเสริม', icons.star, b.addOns.map(a => {
      const cc = computeAddOn(a);
      const label = cc.qty > 1 ? `${a.name} ×${cc.qty}` : a.name;
      return kv(label, addOnPriceText(a));
    }));
  }

  // ── แถวลิงก์ข้ามหน้า ──
  function linksRow(b, c) {
    const wrap = el('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;margin:12px 0' });
    if (c) {
      const btn = el('button', { class: 'btn sm ghost', html: icons.users + ' โปรไฟล์ลูกค้า' });
      btn.onclick = () => openCustomerForm(c);
      wrap.appendChild(btn);
    }
    const bkBtn = el('button', { class: 'btn sm ghost', html: icons.bookings + ' แก้ใบจองเต็ม' });
    bkBtn.onclick = () => openBookingForm(b);
    wrap.appendChild(bkBtn);

    const cardBtn = el('button', { class: 'btn sm ghost', html: icons.share + ' ส่งการ์ดให้ลูกค้า' });
    cardBtn.onclick = () => shareCustomerCard(b);
    wrap.appendChild(cardBtn);
    return wrap;
  }

  // สร้างการ์ดสรุปให้ลูกค้าแล้วแชร์ (reuse ของเดิม) — ต้องอยู่ใน DOM ให้จับภาพได้
  async function shareCustomerCard(b) {
    const cardEl = buildCustomerCard(b);
    cardEl.style.position = 'fixed';
    cardEl.style.left = '-9999px';
    cardEl.style.top = '0';
    document.body.appendChild(cardEl);
    try { await shareCard(cardEl, b); } finally { cardEl.remove(); }
  }

  // ── ปุ่มท้ายการ์ด: เช็คอิน/เช็คเอาท์ ตามสถานะ ──
  // (กรณีค้างยอด+ยังไม่เช็คอิน ปุ่มรับเงินอยู่บนบล็อกเงินแล้ว จึงไม่ซ้ำตรงนี้)
  function footer(b) {
    const wrap = el('div', { class: 'row', style: 'gap:8px;justify-content:flex-end;margin-top:8px' });
    if (b.stayStatus === 'checked-out') {
      wrap.appendChild(el('span', { class: 'pill grey', text: `เช็คเอาท์แล้ว ${fmtTime(b.checkedOutAt)}` }));
    } else if (b.stayStatus === 'checked-in') {
      const out = el('button', { class: 'btn primary', text: 'เช็คเอาท์' });
      out.onclick = () => runCheckout(b);
      wrap.appendChild(out);
    } else if (isPaid(b)) {
      const inn = el('button', { class: 'btn primary', text: 'เช็คอิน' });
      inn.onclick = () => runCheckin(b);
      wrap.appendChild(inn);
    }
    return wrap;
  }

  render();
  return m;
}
