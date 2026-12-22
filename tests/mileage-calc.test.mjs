// ทดสอบสูตรเบิกค่าน้ำมัน — รัน: node tests/mileage-calc.test.mjs
import assert from 'node:assert/strict';
import { calcClaim, odoProblem, duplicateReceipt, nextClaimNo, readNumber, bahtText, daysLabel, tripClaimable, commitMany, validTaxId, cleanOdo, cleanReceipt, sameName, samePlate } from '../js/mileage-calc.js';

const trip = (id, date, start, end) => ({ id, date, start, end });

// ชุดเดียวกับตัวอย่างที่เจ้าของร้านพิจารณา: 123 ÷ 12 = 10.25 ลิตร × 35.48 = 363.67
const T = [trip(1, 'd', 45210, 45238), trip(2, 'd', 45301, 45335), trip(3, 'd', 45402, 45444), trip(4, 'd', 45520, 45539)];
const R = [{ liters: 30, amount: 1050 }, { liters: 28, amount: 1008 }];
assert.deepEqual(calcClaim(T, R, 12), { km: 123, liters: 58, paid: 2058, avg: 35.48, used: 10.25, raw: 363.67, claimed: 0, cap: 2058, pay: 363.67 });
// เพดาน: จ่ายจริง 30 บาท เบิกได้ไม่เกิน 30
assert.equal(calcClaim([trip(1, 'd', 0, 123)], [{ liters: 1, amount: 30 }], 12).pay, 30);
// เบิกหลายใบในเดือนเดียว: รวมทุกใบต้องไม่เกินใบเสร็จของเดือน
{
  const slip = [{ liters: 10, amount: 350 }]; // 35 บาท/ลิตร
  const a = calcClaim([trip(1, 'd', 0, 60)], slip, 10), b = calcClaim([trip(2, 'd', 60, 130)], slip, 10, a.pay);
  assert.equal(a.pay, 210); assert.equal(b.raw, 245); assert.equal(b.cap, 140); assert.equal(b.pay, 140);
  assert.equal(calcClaim([trip(3, 'd', 130, 140)], slip, 10, 350).pay, 0);
  assert.equal(calcClaim([trip(3, 'd', 130, 140)], slip, 10, 400).pay, 0); // ใบเสร็จถูกลดทีหลังก็ไม่ติดลบ
}
// ไม่มีใบเสร็จ / ไม่มีเที่ยว / อัตราเป็น 0 → 0 ไม่ใช่ NaN
for (const c of [calcClaim(T, [], 12), calcClaim([], R, 12), calcClaim(T, R, 0)]) assert.equal(c.pay, 0);
// ผลรวมทศนิยมลอย และลิตร 3 ตำแหน่ง
assert.equal(calcClaim([], [{ liters: 0.1, amount: 0.1 }, { liters: 0.2, amount: 0.2 }], 10).paid, 0.3);
assert.equal(calcClaim([], [{ liters: 28.571, amount: 1000 }], 10).avg, 35);
// ปัดครึ่งสตางค์ขึ้น: 1.50 ลิตร × 33.35 = 50.025 → 50.03
assert.equal(calcClaim([trip(1, 'd', 0, 15)], [{ liters: 100, amount: 3335 }], 10).raw, 50.03);

const O = [trip('a', '2026-12-02', 100, 130), trip('b', '2026-12-10', 200, 230)];
const bad = (t) => odoProblem(t, O) !== '';
assert.equal(bad(trip('n', '2026-12-05', 130, 200)), false); // ลงย้อนหลังระหว่างสองเที่ยวได้
assert.equal(bad(trip('n', '2026-12-12', 230, 240)), false);
assert.equal(bad(trip('n', '2026-12-05', 125, 150)), true); // ทับเที่ยวก่อน
assert.equal(bad(trip('n', '2026-12-05', 150, 205)), true); // ทับเที่ยวหลัง
assert.equal(bad(trip('n', '2026-12-05', 90, 240)), true); // คร่อม
assert.equal(bad(trip('n', '2026-12-12', 140, 150)), true); // วันหลังแต่ไมล์น้อยกว่า
assert.equal(bad(trip('n', '2026-12-01', 140, 150)), true); // วันก่อนแต่ไมล์มากกว่า
assert.equal(bad(trip('n', '2026-12-02', 100, null)), true); // เริ่มที่ไมล์ซ้ำเที่ยวเดิม
assert.equal(bad(trip('n', '2026-12-12', 240, 240)), true);
assert.equal(bad(trip('a', '2026-12-02', 100, 135)), false); // แก้เที่ยวตัวเองไม่ชนตัวเอง

const rc = { id: 1, no: 'INV-0012', date: '2026-12-03', station: 'ปตท. ท่าแร้ง' };
assert.ok(duplicateReceipt({ ...rc, id: 2, no: 'inv 0012' }, [rc]));
assert.ok(!duplicateReceipt({ ...rc, id: 2, date: '2026-12-09', station: 'อื่น' }, [rc]));
assert.ok(!duplicateReceipt(rc, [rc]));

assert.equal(nextClaimNo('2026-12', []), 'FC-2569-12-001');
assert.equal(nextClaimNo('2026-12', [{ id: 'FC-2569-12-009' }, { id: 'FC-2569-11-050' }]), 'FC-2569-12-010');

assert.equal(readNumber('๔๕,๒๑๐'), 45210);
assert.equal(readNumber('35.48'), 35.48);
for (const x of ['', 'abc', '1e5', '-5', '1.2.3']) assert.ok(Number.isNaN(readNumber(x)), x);

for (const [n, t] of [[363.67, 'สามร้อยหกสิบสามบาทหกสิบเจ็ดสตางค์'], [21, 'ยี่สิบเอ็ดบาทถ้วน'], [0.5, 'ศูนย์บาทห้าสิบสตางค์'], [11, 'สิบเอ็ดบาทถ้วน'], [1000101.5, 'หนึ่งล้านหนึ่งร้อยเอ็ดบาทห้าสิบสตางค์']]) assert.equal(bahtText(n), t);

assert.equal(daysLabel('2026-12', [trip(1, '2026-12-22'), trip(2, '2026-12-05'), trip(3, '2026-12-22')]), '5, 22 ธันวาคม 2569 (2 วัน)');
assert.equal(tripClaimable({ start: 1, end: 2, photoStart: true, photoEnd: false, approved: true }), false);

assert.ok(validTaxId('1-2345-67890-12-1')); // เลขสมมติที่หลักตรวจสอบถูก
assert.ok(!validTaxId('1234567890122'));
assert.ok(!validTaxId('1324567890121'));
assert.ok(!validTaxId('123'));

// ผลอ่านรูป: ค่าที่เชื่อไม่ได้ต้องกลายเป็นช่องว่าง
assert.equal(cleanOdo({ odometer: 45238 }), '45238');
for (const x of [null, {}, { odometer: 45238.7 }, { odometer: 0 }, { odometer: -5 }, { odometer: 'abc' }, { odometer: 99999999 }]) assert.equal(cleanOdo(x), '');
assert.deepEqual(cleanReceipt({ date: '2026-12-04', no: ' A-1 ', station: 'ปั๊ม', liters: 28.1854, price: 35.48, amount: '1,000.00' }, '2026-12-22'),
  { date: '2026-12-04', no: 'A-1', station: 'ปั๊ม', liters: '28.185', price: '35.48', amount: '1000' });
assert.equal(cleanReceipt({ date: '2569-12-04' }, '2026-12-22').date, '2026-12-04');
for (const date of ['2026-12-23', '2026-02-30', '1969-12-04', '04/12/2026', '', null, 5]) assert.equal(cleanReceipt({ date }, '2026-12-22').date, '');
assert.deepEqual(cleanReceipt(null, '2026-12-22'), { date: '', no: '', station: '', liters: '', price: '', amount: '' });
assert.equal(cleanReceipt({ no: 'x'.repeat(99), liters: -1, price: 0 }, '2026-12-22').no.length, 40);
assert.ok(sameName('นาย สมชาย  ใจดี', 'สมชาย ใจดี')); assert.ok(!sameName('', '')); assert.ok(!sameName('สมชาย', 'สมชาย ใจดี'));
assert.ok(samePlate('1กก-1234 กรุงเทพมหานคร', '1กก 1234 กทม')); assert.ok(!samePlate('1กก 1234', 'กก 1234')); assert.ok(!samePlate('กก 1234', 'กก 123')); assert.ok(!samePlate('', ''));

// ชุดใหญ่โดนปฏิเสธ → แบ่งชุดละ 8 ครบทุกรายการตามลำดับ · ชุดเล็กโดนปฏิเสธจริง → ไม่ลองซ้ำ
const denied = () => Object.assign(new Error('x'), { code: 'permission-denied' });
const ops = Array.from({ length: 20 }, (_, i) => i);
let done = [];
await commitMany(async (o) => { if (o.length > 8) throw denied(); done.push(...o); }, ops);
assert.deepEqual(done, ops);
let calls = 0;
await assert.rejects(commitMany(async () => { calls++; throw denied(); }, [1, 2]), { code: 'permission-denied' });
assert.equal(calls, 1);
let n = 0;
await assert.rejects(commitMany(async (o) => { if (o.length > 8 || ++n === 2) throw denied(); }, ops), { code: 'partial' });
console.log('ผ่านทั้งหมด');
