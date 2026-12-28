// ทดสอบเลขแฟ้มใบยืนยันเข้าพัก — รัน: node tests/reg-file.test.mjs
import assert from 'node:assert/strict';
const mem = {};
globalThis.localStorage = { getItem: k => mem[k] ?? null, setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };
globalThis.location = { search: '?mock=1' };
globalThis.window = { addEventListener() {} };
const { fileNoText, printKey, printedStale, isNone } = await import('../js/reg-file.js');
const { issueFileNo, getOne, importAll } = await import('../js/db.js');

// ออกเลขเรียงกัน · ใบเดิมได้เลขเดิม · ใบที่ถูกลบ = null
mem.pph_checkin_forms = JSON.stringify([{ id: 'a' }, { id: 'b' }]);
assert.equal(fileNoText(await issueFileNo('b')), 'A-001');
assert.equal(fileNoText(await issueFileNo('a')), 'A-002');
assert.equal((await issueFileNo('b')).fileNo, 1);
assert.equal((await getOne('checkinForms', 'a')).fileNo, 2);
assert.equal(await issueFileNo('ไม่มี'), null);
assert.equal(fileNoText({}), '');
for (const [n, t] of [[99, 'A-099'], [100, 'A-100'], [101, 'B-001'], [200, 'B-100'], [2501, 'Z-001'], [2600, 'Z-100'], [2601, 'AA-001'], [5201, 'BA-001']]) assert.equal(fileNoText({ fileNo: n }), t);
// กู้ไฟล์สำรองแล้วเลขเดินต่อ ไม่ย้อนกลับ
await importAll({ customers: [], checkinForms: [{ id: 'c', fileNo: 40 }, { id: 'd' }] });
assert.equal((await issueFileNo('d')).fileNo, 41);
await importAll({ customers: [], checkinForms: [{ id: 'e', fileNo: 3 }, { id: 'g' }] });
assert.equal((await issueFileNo('g')).fileNo, 42);

// เปลี่ยนอาหาร/ยา/คำขอ = ต้องพิมพ์ใหม่ · เลื่อนวัน หรือแค่สลับลำดับฟิลด์/ช่องว่างเปล่า = ไม่ต้อง
const d = { owner: { phone: '1' }, stay: { checkin: '2027-01-01', specialRequest: '' }, pets: [{ name: 'A', feedTime: '08:00', behaviors: ['x', 'y'] }] };
const mk = (x) => ({ raw: JSON.stringify(x) });
const f = { ...mk(d), printedKey: printKey(mk(d)) };
const stale = (x) => printedStale({ ...f, ...mk(x) });
assert.equal(stale(d), false);
assert.equal(stale({ ...d, stay: { checkin: '2027-02-02', checkoutTime: '10:00' } }), false);
assert.equal(stale({ pets: [{ medication: '', behaviors: ['x', 'y'], feedTime: '08:00', name: 'A' }], stay: {}, owner: d.owner }), false);
assert.equal(stale({ ...d, pets: [{ ...d.pets[0], feedTime: '09:00' }] }), true);
assert.equal(stale({ ...d, pets: [{ ...d.pets[0], medication: 'ยาหัวใจ' }] }), true);
assert.equal(stale({ ...d, stay: { ...d.stay, specialRequest: 'โทรก่อน' } }), true);
assert.equal(printedStale(mk(d)), false); // ยังไม่เคยพิมพ์

for (const v of ['', '-', 'ไม่มี', 'ไม่มีค่ะ', 'ไม่มียาครับ', 'None', 'ไม่มี / None']) assert.equal(isNone(v), true, v);
for (const v of ['ยาหัวใจ', 'ไม่ทราบชื่อยา', 'ไม่มีชื่อ แต่ให้เช้าเย็น', 'มี (โปรดระบุ) / Yes', 'ไม่กินไก่']) assert.equal(isNone(v), false, v);
console.log('reg-file: ผ่านทั้งหมด');
