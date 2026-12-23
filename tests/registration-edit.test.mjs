// ทดสอบการรวมใบแก้ไขของลูกค้าเข้าใบเดิม — รัน: node tests/registration-edit.test.mjs
import assert from 'node:assert/strict';
const mem = {};
globalThis.localStorage = { getItem: k => mem[k] ?? null, setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };
globalThis.location = { search: '?mock=1' };
globalThis.window = { addEventListener() {} };
const { mergeEdit, applyCustomerEdits } = await import('../js/registration-edit.js');
const { getAll, getOne } = await import('../js/db.js');

const base = { ref: 'R1', owner: { fullname: 'ก', phone: '081', email: 'a@x.con', idcard: '123' }, stay: { checkin: '2027-01-01', specialRequest: 'x' }, pets: [{ name: 'A', age: '1' }] };
const clone = (o) => JSON.parse(JSON.stringify(o));

// แอดมินแก้เบอร์ไปแล้ว · ลูกค้าแก้อีเมลจากข้อมูลเก่า → ได้ทั้งคู่ เลขบัตรที่เว้นว่างไม่หาย ลบข้อความได้จริง
const cur = clone(base); cur.owner.phone = '089'; cur.pets[0].age = '2';
const next = clone(base); next.owner.email = 'a@x.com'; next.owner.idcard = ''; next.stay.specialRequest = '';
const got = mergeEdit(cur, base, next);
assert.deepEqual(got.owner, { fullname: 'ก', phone: '089', email: 'a@x.com', idcard: '123' });
assert.equal(got.stay.specialRequest, '');
assert.equal(got.pets[0].age, '2');
assert.equal(got.ref, 'R1');
// เพิ่มน้อง
assert.equal(mergeEdit(cur, base, { ...next, pets: [...next.pets, { name: 'B' }] }).pets.length, 2);

// ทั้งเส้นทาง: 2 ใบแก้ไขต่อกัน + รูปเก่ายังค้างในใบเดิม
mem.pph_checkin_forms = JSON.stringify([
  { id: 'e2', editOf: 'f1', submittedAt: '2', raw: JSON.stringify({ ...next, owner: { ...next.owner, phone: '080' } }) },
  { id: 'e1', editOf: 'f1', submittedAt: '1', raw: JSON.stringify(next), signOwner: 'new-sign', petPhotos: ['new'], signedOnlineAt: 'T' },
  { id: 'f1', raw: JSON.stringify(base), status: 'imported', bookingId: 'b1', petPhotos: ['old'], idPhoto: 'id' },
  { id: 'e3', editOf: 'ไม่มีแล้ว', submittedAt: '3', raw: JSON.stringify(next) },
]);
await applyCustomerEdits(await getAll('checkinForms'));
const forms = await getAll('checkinForms');
assert.deepEqual(forms.map(f => f.id).sort(), ['e3', 'f1']);
const f1 = forms.find(f => f.id === 'f1');
assert.equal(f1.phone, '080');
assert.equal(JSON.parse(f1.raw).owner.email, 'a@x.com');
assert.equal(JSON.parse(f1.raw).owner.idcard, '123');
assert.deepEqual([f1.status, f1.bookingId, f1.editedBy, f1.signedOnlineAt], ['new', 'b1', 'customer', 'T']);
assert.deepEqual([f1.idPhoto, f1.petPhotos], ['id', null]);
const ph = await getOne('checkinPhotos', 'f1');
assert.deepEqual([ph.petPhotos, ph.signOwner], [['new'], 'new-sign']);
assert.equal(forms.find(f => f.id === 'e3').editOf, '');
console.log('ผ่านทั้งหมด');
