// รอบ Grooming: node tests/grooming-slots.test.mjs
import assert from 'node:assert/strict';
import { GROOMING_SLOTS, GROOMING_CUT_LAST_SLOT, groomCoveredSlots, groomFreeAt, addonGroomIssue } from '../js/config-shop.js';

assert.equal(GROOMING_SLOTS[0], '09:00');
assert.equal(GROOMING_SLOTS.at(-1), '18:00');
assert.equal(GROOMING_SLOTS.length, 17);
assert.ok(!GROOMING_SLOTS.some(t => t.startsWith('12')));
assert.ok(GROOMING_SLOTS.includes(GROOMING_CUT_LAST_SLOT));
// คิวรอบสุดท้ายยังกันเวลาเต็ม ไม่ถูกตัดที่ 18:30
assert.deepEqual(groomCoveredSlots('18:00', 60), ['18:00', '18:30']);
assert.equal(groomCoveredSlots('18:00', 120).at(-1), '19:30');
assert.deepEqual(groomCoveredSlots('11:30', 60), ['11:30', '13:00']); // ข้ามพักเที่ยง
assert.deepEqual(groomCoveredSlots('19:00', 60), ['19:00', '19:30']); // ใบเก่ารอบดึกยังเปิดดูได้
// "ว่างอีกที" ต้องเป็นรอบที่จองได้จริง
assert.equal(groomFreeAt('10:00', 60), '11:00');
assert.equal(groomFreeAt('17:00', 60), '18:00');
assert.equal(groomFreeAt('17:30', 60), '');
assert.equal(groomFreeAt('12:00', 60), '');
// เล่นรอบ 17:00 ต่ออาบน้ำ 18:00 ได้ · รอบ 18:00 ต่อไม่ได้แล้ว
assert.equal(addonGroomIssue('17:00', 'bath'), null);
assert.ok(addonGroomIssue('18:00', 'bath'));
console.log('ผ่านทั้งหมด');
