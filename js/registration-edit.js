// ═══════════════════════════════════════════════════════════════
// registration-edit.js — แก้ไขใบลงทะเบียนเข้าพัก
//   • แอดมิน: openRegistrationEditor() แก้ได้ทุกช่องในแอป
//   • ลูกค้า: หน้า checkin.html ส่ง "ใบแก้ไข" เข้า checkinForms เป็นเอกสารใหม่ที่มี editOf = id ใบเดิม
//     แอปรวมเข้าใบเดิมให้เอง (applyCustomerEdits) — ลูกค้าจึงไม่ต้องมีสิทธิ์อ่าน/แก้ฐานข้อมูล
//     id ใบเดิมเป็นรหัสสุ่มที่มีแต่เครื่องลูกค้าคนนั้นรู้ จึงใช้เป็นกุญแจได้ในตัว
// ═══════════════════════════════════════════════════════════════
import { commit, getOne } from './db.js';
import { el, toast, openModal, currentUser } from './ui.js';
import { icons } from './icons.js';
import { parseRaw } from './registrations.js';

// ตัวเลือกต้องตรงกับ OPT ใน checkin.html ทุกตัวอักษร
const OPT = {
  species: ['สุนัข / Dog', 'แมว / Cat'],
  gender: ['ชาย / Male', 'หญิง / Female'],
  neutered: ['ทำแล้ว / Yes', 'ยังไม่ได้ทำ / No', 'ไม่แน่ใจ / Unsure'],
  health: ['ปกติสุขภาพดี / Healthy', 'มีโรคประจำตัว / Chronic Condition', 'อยู่ระหว่างการรักษา / Under Treatment'],
  vaccine: ['ทันสมัยครบถ้วน / Up-to-date', 'ฉีดบางส่วน / Partially', 'ยังไม่ได้ฉีด / Not Vaccinated', 'ไม่แน่ใจ / Unsure'],
  flea: ['ทำแล้ว / Done (ภายใน 30 วัน)', 'ยังไม่ได้ทำ / Not Done', 'ไม่แน่ใจ / Unsure'],
  temperament: ['เชื่องและเป็นมิตร / Friendly', 'ขี้อาย/ตกใจง่าย / Shy', 'ชอบเล่น / Playful', 'เฉื่อยชา / Calm', 'ก้าวร้าว / Aggressive', 'ไม่แน่นอน / Unpredictable'],
  socialize: ['เข้ากันได้ดี / Gets Along Well', 'พอทนได้ / Tolerates', 'ไม่ชอบสัตว์อื่น / Dislikes Others'],
  behaviors: ['เห่า/ร้องมาก / Excessive Barking', 'ชอบขุดคุ้ย / Digging', 'พยายามหนี / Escape Artist', 'กลัวเสียงดัง / Noise Phobia', 'แยกตัวไม่ได้ / Separation Anxiety', 'ชอบกินสิ่งของ / Chews Non-food'],
  meals: ['1 มื้อ / 1 Meal', '2 มื้อ / 2 Meals', '3 มื้อ / 3 Meals', 'ให้ตลอดวัน / Free Feeding'],
  allergyFlag: ['ไม่มี / None', 'มี (โปรดระบุ) / Yes'],
  room: ['ห้อง Cozy', 'ห้อง Deluxe', 'ห้อง VIP'],
  items: ['อาหาร / Food', 'ขนม / Treats', 'ยา / Medication', 'ของเล่น / Toys', 'ที่นอน / Bedding', 'เสื้อผ้า / Clothing', 'อุปกรณ์พิเศษ / Special Equipment'],
};
const MULTI = new Set(['temperament', 'behaviors', 'items']);
const OTHER = new Set(['species', 'room', 'behaviors']); // ช่องที่ฟอร์มลูกค้ามี "อื่นๆ"
const LONG = new Set(['address', 'specialRequest', 'disease', 'medication', 'stressTriggers', 'behaviorNote', 'allergyList', 'supplements', 'itemsDetail']);
const TYPES = { phone: 'tel', emgPhone: 'tel', email: 'email', checkin: 'date', checkout: 'date', vaccineDate: 'date', checkinTime: 'time', checkoutTime: 'time' };
const PHOTO_FIELDS = ['petPhotos', 'idPhoto', 'signOwner'];

// ── รวมการแก้ไขของลูกค้าเข้ากับใบปัจจุบัน ──
// เอาเฉพาะช่องที่ลูกค้าเปลี่ยนจริงเทียบกับที่เคยส่ง (base) → ช่องที่แอดมินแก้ให้แล้วไม่ถูกทับกลับ
const same = (a, b) => JSON.stringify(a ?? '') === JSON.stringify(b ?? '');
const mergeObj = (cur = {}, base = {}, next = {}) =>
  ({ ...cur, ...Object.fromEntries(Object.entries(next).filter(([k, v]) => !same(v, base[k]))) });

export function mergeEdit(cur, base, next) {
  const nextOwner = { ...next.owner };
  if (!nextOwner.idcard) delete nextOwner.idcard; // เครื่องลูกค้าไม่เก็บเลขบัตร · ว่าง = ใช้เลขเดิม
  const [c, b, n] = [cur.pets || [], base.pets || [], next.pets || []];
  return {
    ...cur,
    owner: mergeObj(cur.owner, base.owner, nextOwner),
    stay: mergeObj(cur.stay, base.stay, next.stay),
    // shortcut: จำนวนน้องเปลี่ยน = ใช้รายการน้องของลูกค้าทั้งชุด ถ้าต้องคงที่แอดมินแก้ไว้ด้วยต้องใส่รหัสประจำตัวน้อง
    pets: c.length === n.length && b.length === n.length ? n.map((p, i) => mergeObj(c[i], b[i], p)) : n.length ? n : c,
    consent: next.consent || cur.consent,
  };
}

// ช่องบนสุดของใบ (ใช้ค้นหา/จับคู่ใบจอง) ต้องตรงกับ raw เสมอ
const topFields = (d) => ({
  name: d.owner?.fullname || '', phone: d.owner?.phone || '',
  checkIn: d.stay?.checkin || '', checkOut: d.stay?.checkout || '', petCount: (d.pets || []).length,
});
const editedFields = (f, d, by) => ({
  raw: JSON.stringify(d), ...topFields(d), editedAt: new Date().toISOString(), editedBy: by,
  // นำเข้าโปรไฟล์ไปแล้ว → กลับเป็น "ยังไม่นำเข้า" ให้พนักงานเห็นว่าโปรไฟล์ยังเป็นข้อมูลเก่า
  ...(f.status === 'imported' ? { status: 'new' } : {}),
});

const filled = (v) => Array.isArray(v) ? v.some(Boolean) : !!v;

async function applyOne(edit) {
  const f = await getOne('checkinForms', String(edit.editOf));
  // ใบเดิมถูกลบไปแล้ว → เก็บใบแก้ไขเป็นใบปกติ ข้อมูลลูกค้าไม่หาย
  if (!f) return commit([{ col: 'checkinForms', id: edit.id, data: { editOf: '' }, expect: {} }]);
  const next = parseRaw(edit);
  const d = mergeEdit(parseRaw(f), parseRaw({ raw: f.rawCustomer || f.raw }), next);
  // แอปรุ่นเก่าบนเครื่องอื่นอาจย้ายรูปของใบแก้ไขไป checkinPhotos ก่อนแล้ว
  const src = { ...edit, ...((edit.photoKeys?.length && await getOne('checkinPhotos', edit.id)) || {}) };
  const keys = PHOTO_FIELDS.filter(k => filled(src[k]));
  await commit([
    { col: 'checkinForms', id: f.id, expect: { raw: f.raw }, data: {
      ...editedFields(f, d, 'customer'), rawCustomer: edit.raw,
      ...(edit.signedOnlineAt ? { signedOnlineAt: edit.signedOnlineAt } : {}),
      photoKeys: [...new Set([...(f.photoKeys || []), ...keys])],
      ...Object.fromEntries(keys.map(k => [k, null])), // กันรูปเก่าที่ยังค้างในใบถูกย้ายไปทับรูปใหม่
    } },
    ...(keys.length ? [{ col: 'checkinPhotos', id: f.id, data: Object.fromEntries(keys.map(k => [k, src[k]])) }] : []),
    { col: 'checkinForms', id: edit.id, del: true, expect: {} }, // เครื่องอื่นรวมไปแล้ว = ยกเลิกทั้งชุด
    { col: 'checkinPhotos', id: edit.id, del: true },
  ]);
}

// เรียกทุกครั้งที่ checkinForms เปลี่ยน — ทำทีละใบตามลำดับที่ลูกค้าส่ง
let _queue = Promise.resolve();
const _busy = new Set();
export function applyCustomerEdits(forms) {
  forms.filter(f => f.editOf && !_busy.has(f.id))
    .sort((a, b) => String(a.submittedAt || '').localeCompare(String(b.submittedAt || '')))
    .forEach(edit => {
      _busy.add(edit.id);
      _queue = _queue.then(() => applyOne(edit))
        .catch(e => { if (e.code !== 'changed') console.warn('รวมใบแก้ไขของลูกค้าไม่สำเร็จ', edit.id, e); })
        .finally(() => _busy.delete(edit.id));
    });
  return _queue;
}

// ── ฟอร์มแก้ไขของแอดมิน ──
let _n = 0;
function fieldFor(obj, key, label) {
  const id = `re-${++_n}`;
  const set = (v) => { obj[key] = v; };
  const wrap = (node, forId) => el('div', { class: 'field' }, [el('label', { ...(forId ? { for: forId } : {}), text: label }), node]);

  if (MULTI.has(key)) {
    const cur = new Set(Array.isArray(obj[key]) ? obj[key] : obj[key] ? [obj[key]] : []);
    const chips = el('div', { class: 'bf-chips', role: 'group', 'aria-label': label });
    const custom = [...cur].filter(v => !OPT[key].includes(v)).join(', ');
    const other = OTHER.has(key) || custom ? el('input', { value: custom, placeholder: 'อื่นๆ (พิมพ์เอง)', 'aria-label': `${label} อื่นๆ`, style: 'margin-top:8px' }) : null;
    const sync = () => set([...OPT[key].filter(v => cur.has(v)), ...(other?.value.trim() ? [other.value.trim()] : [])]);
    OPT[key].forEach(v => {
      const b = el('button', { type: 'button', class: 'bf-chip' + (cur.has(v) ? ' on' : ''), 'aria-pressed': String(cur.has(v)), text: v });
      b.onclick = () => {
        cur.has(v) ? cur.delete(v) : cur.add(v);
        b.classList.toggle('on', cur.has(v)); b.setAttribute('aria-pressed', String(cur.has(v)));
        sync();
      };
      chips.appendChild(b);
    });
    if (other) other.oninput = sync;
    return wrap(el('div', {}, [chips, other]));
  }

  if (OPT[key]) {
    const custom = obj[key] && !OPT[key].includes(obj[key]) ? obj[key] : '';
    const sel = el('select', { id }, [
      el('option', { value: '', text: 'ไม่ระบุ' }),
      ...OPT[key].map(v => el('option', { value: v, text: v })),
      ...(OTHER.has(key) || custom ? [el('option', { value: '__other', text: 'อื่นๆ (พิมพ์เอง)' })] : []),
    ]);
    const other = el('input', { value: custom, placeholder: 'ระบุ', 'aria-label': `${label} อื่นๆ`, style: 'margin-top:8px' });
    sel.value = custom ? '__other' : (obj[key] || '');
    other.hidden = !custom;
    sel.onchange = () => {
      other.hidden = sel.value !== '__other';
      set(other.hidden ? sel.value : other.value.trim());
      if (!other.hidden) other.focus();
    };
    other.oninput = () => set(other.value.trim());
    return wrap(el('div', {}, [sel, other]), id);
  }

  const inp = LONG.has(key) ? el('textarea', { id, rows: '2' }) : el('input', { id, type: TYPES[key] || 'text' });
  inp.value = Array.isArray(obj[key]) ? obj[key].join(', ') : (obj[key] ?? '');
  inp.oninput = () => set(inp.value.trim());
  return wrap(inp, id);
}

// labels = ป้ายชื่อช่องชุดเดียวกับหน้ารายละเอียด · onSaved(ใบหลังแก้)
export function openRegistrationEditor(f, { OWNER_LABELS, PET_LABELS, PET_SECTIONS }, onSaved) {
  const d = parseRaw(f);
  d.owner = d.owner || {}; d.stay = d.stay || {}; d.pets = d.pets || [];
  const before = JSON.stringify(d);
  const box = (title, nodes) => el('div', { class: 'lineitem' }, [el('div', { class: 'li-head' }, [el('strong', { text: title })]), ...nodes]);
  const pair = (...nodes) => el('div', { class: 'row' }, nodes);

  const saveBtn = el('button', { class: 'btn primary', html: icons.save + ' บันทึกการแก้ไข' });
  const cancelBtn = el('button', { class: 'btn ghost', text: 'ยกเลิก' });
  const m = openModal(el('div', {}, [
    el('h2', { text: `แก้ไขใบลงทะเบียน — ${d.owner.fullname || f.name || '-'}` }),
    f.signedOnlineAt || f.signedAt ? el('p', { class: 'muted', style: 'font-size:13px;margin-top:-6px', text:
      'ใบนี้เซ็นแล้ว ลายเซ็นเดิมยังอยู่ และใบพิมพ์จะระบุว่าร้านแก้ไขข้อมูลหลังเซ็น ควรยืนยันข้อมูลที่แก้กับลูกค้าก่อน' }) : null,
    box('ข้อมูลเจ้าของ', Object.entries(OWNER_LABELS).map(([k, label]) => fieldFor(d.owner, k, label))),
    box('การเข้าพัก', [
      pair(fieldFor(d.stay, 'checkin', 'วันเข้าพัก'), fieldFor(d.stay, 'checkinTime', 'เวลาเข้า')),
      pair(fieldFor(d.stay, 'checkout', 'วันออก'), fieldFor(d.stay, 'checkoutTime', 'เวลาออก')),
      fieldFor(d.stay, 'specialRequest', 'คำขอพิเศษ'),
      el('p', { class: 'muted', style: 'font-size:12px;margin:0', text: 'แก้วันที่ตรงนี้ไม่เปลี่ยนวันในใบจอง' }),
    ]),
    ...d.pets.map((p, i) => box(p.name || `สัตว์ตัวที่ ${i + 1}`, [
      fieldFor(p, 'name', PET_LABELS.name),
      ...PET_SECTIONS.flatMap(sec => [
        el('div', { class: `reg-sec reg-sec-${sec.color}`, style: 'margin-bottom:10px', text: sec.title }),
        // food/foodBrand มีเฉพาะใบรุ่นเก่า — ไม่มีในใบก็ไม่ต้องโชว์ช่องว่าง
        ...sec.keys.filter(k => k in p || !['food', 'foodBrand'].includes(k)).map(k => fieldFor(p, k, PET_LABELS[k] || k)),
      ]),
    ])),
    el('div', { class: 'row', style: 'justify-content:flex-end;margin-top:14px;gap:8px' }, [cancelBtn, saveBtn]),
  ]));

  cancelBtn.onclick = () => m.close();
  saveBtn.onclick = async () => {
    if (!d.owner.fullname || !d.owner.phone) return toast('กรุณากรอกชื่อและเบอร์โทรเจ้าของ');
    if (d.stay.checkin && d.stay.checkout && d.stay.checkout < d.stay.checkin) return toast('วันออกต้องไม่ก่อนวันเข้าพัก');
    if (JSON.stringify(d) === before) { m.close(); return toast('ไม่มีข้อมูลที่เปลี่ยน'); }
    saveBtn.disabled = true;
    const data = { ...editedFields(f, d, currentUser()?.email || 'ร้าน'), rawCustomer: f.rawCustomer || f.raw || '' };
    try {
      await commit([{ col: 'checkinForms', id: f.id, data, expect: { raw: f.raw } }]);
    } catch (e) {
      console.error(e);
      saveBtn.disabled = false;
      return toast(e.code === 'changed' ? 'ใบนี้เพิ่งถูกแก้จากเครื่องอื่น ปิดแล้วเปิดใบใหม่อีกครั้ง' : 'บันทึกไม่สำเร็จ ตรวจอินเทอร์เน็ตแล้วลองใหม่', 4000);
    }
    m.close();
    toast('บันทึกการแก้ไขแล้ว');
    onSaved({ ...f, ...data });
  };
}
