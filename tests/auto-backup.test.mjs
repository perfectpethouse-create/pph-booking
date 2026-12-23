// ทดสอบรอบสำรองและการเลือกไฟล์ที่ลบได้ — รัน: node tests/auto-backup.test.mjs
import assert from 'node:assert/strict';
globalThis.location = { search: '?mock=1' };
globalThis.window = { addEventListener() {} };
const { isDue, oldFiles, KEEP_FILES } = await import('../js/auto-backup.js');

assert.equal(isDue('', '2026-12-22'), true);
assert.equal(isDue('2026-12-16', '2026-12-22'), false);
assert.equal(isDue('2026-12-15', '2026-12-22'), true);
assert.equal(isDue('2026-12-28', '2027-01-04'), true); // ข้ามปี

const auto = Array.from({ length: KEEP_FILES + 2 }, (_, i) => `PPH-auto-2026-10-${String(i + 10)}.json`);
const others = ['PPH-backup-2020-01-01.json', 'PPH-auto-2020-01-01 copy.json', 'PPH-auto-2020-01-01.json.bak', 'สัญญา.pdf'];
assert.deepEqual(oldFiles([...others, ...auto].reverse()), auto.slice(0, 2));
assert.deepEqual(oldFiles([...others, ...auto.slice(0, KEEP_FILES)]), []);
console.log('ผ่านทั้งหมด');
