// ทดสอบกติกาข้อความของสตูดิโอคอนเทนต์ — รัน: node tests/studio-text.test.mjs
import assert from 'node:assert/strict';
import { layout, cleanPicks, plainPicks, fillPrice, fitScores, rateHook, draftHooks, cleanDraft, strayNumbers, postParts, checkPost, SHOP, KINDS } from '../js/studio-text.js';

// ราคาเติมจากหน้าตั้งค่า ไม่มีราคาค้างเป็น {ชื่อ}
const price = { roomCat: 690, park: 700, pool: 1290, bathDog: 350, bathCat: 450 };
assert.equal(fillPrice('สนาม {park} สระ {pool} {ไม่รู้จัก}', price), 'สนาม 700 สระ 1,290 {ไม่รู้จัก}');
for (const s of SHOP) for (const x of [s.body, s.qa, s.story, ...s.hooks.map((h) => h[1])]) assert.doesNotMatch(fillPrice(x, price), /\{\w+\}/);

// ตัวเลขที่ AI แต่งเอง
const src = 'ปี 2010–2017 มีสุนัขป่วยราว 90 ตัว เสียชีวิต 15 ตัว ค่าใช้จ่าย 1,500 บาท';
assert.deepEqual(strayNumbers('สุนัขป่วย 90 ตัว เสียชีวิต ๑๕ ตัว จ่าย 1500 บาท', src), []);
assert.deepEqual(strayNumbers('ปี 2553 มีน้องป่วย', src), []); // พ.ศ. ของ 2010
assert.deepEqual(strayNumbers('พบมากถึง 80% ของบ้าน', src), ['80']);
assert.deepEqual(strayNumbers('1. ข้อแรก\n2. ข้อสอง\nขั้นที่ 3 ทำต่อ\n5 เรื่องที่ควรรู้', src), []);

// ผลจาก AI: ตัด markdown/แฮชแท็ก ทิ้งแบบที่ไม่รู้จัก ซ้ำ หรือยาวเกิน
const raw = { hooks: [...KINDS.slice(0, 3).map((k, i) => ({ kind: k, text: `**ฮุค** ที่ ${i} #แท็ก` })), { kind: 'มั่ว', text: 'x' }, { kind: KINDS[0], text: 'ซ้ำแบบ' }, { kind: KINDS[4], text: 'ก'.repeat(200) }], body: 'เนื้อหา '.repeat(20), headline: ['บรรทัดหนึ่ง', 'สอง', 'สาม', 'สี่'], question: 'น้องเป็นไหม' };
const d = cleanDraft(raw);
assert.deepEqual(d.hooks.map((h) => h.k), KINDS.slice(0, 3));
assert.equal(d.hooks[0].x, 'ฮุค ที่ 0');
assert.equal(d.img, 'บรรทัดหนึ่ง\nสอง\nสาม');
for (const bad of [null, {}, { hooks: 'x', body: 'y' }, { ...raw, body: 'สั้น' }]) assert.throws(() => cleanDraft(bad));

// จัดบรรทัด: ข้อที่มาติดกันต้องแยกบรรทัด เลขทศนิยมต้องไม่ถูกตัด
assert.equal(layout('เปิดเรื่อง 2.5 กก. ดังนี้ครับ 1. ข้อแรก 2. ข้อสอง'), 'เปิดเรื่อง 2.5 กก. ดังนี้ครับ\n\n1. ข้อแรก\n2. ข้อสอง');
assert.equal(layout('ถาม: ก ตอบ: ข\nถาม: ค ตอบ: ง'), 'ถาม: ก\nตอบ: ข\n\nถาม: ค\nตอบ: ง');
assert.equal(layout('ขั้นที่ 1 ก\nขั้นที่ 2 ข'), 'ขั้นที่ 1 ก\n\nขั้นที่ 2 ข');
assert.equal(cleanDraft({ ...raw, body: ['ย่อหน้าแรกของเนื้อหาที่ยาวพอสมควร', '□ ข้อหนึ่งที่ต้องเช็ก', '□ ข้อสองที่ต้องเช็ก'] }).body, 'ย่อหน้าแรกของเนื้อหาที่ยาวพอสมควร\n\n□ ข้อหนึ่งที่ต้องเช็ก\n□ ข้อสองที่ต้องเช็ก');

// ผลคัดข่าวจาก AI: ลิงก์ต้องมาจากรายการจริงเสมอ เลขข้อมั่ว/ซ้ำต้องถูกทิ้ง
const news = [{ t: 'ก หมา', url: 'https://a/1', d: '2026-01-01', sum: '' }, { t: 'ข แมว', url: 'https://a/2', d: '', sum: '' }, { t: 'ค หมา', url: 'https://a/3', d: '2026-12-01', sum: '' }];
assert.deepEqual(cleanPicks([{ no: 2, title: 'ใหม่', why: 'x', url: 'javascript:1' }, { no: 2 }, { no: 9 }, { no: 0 }, null, { no: 1 }], news).map((x) => [x.url, x.title]), [['https://a/2', 'ใหม่'], ['https://a/1', 'ก หมา']]);
assert.deepEqual(cleanPicks('พัง', news), []);
assert.deepEqual(plainPicks(news, '').map((x) => x.url.at(-1)), ['3', '1', '2']);
assert.deepEqual(plainPicks(news, 'แมว').map((x) => x.title), ['ข แมว']);

// คะแนนกลุ่ม: เรื่องแมวต้องไม่แนะนำกลุ่มพาน้องหมาออกวิ่ง
const f = fitScores({ t: 'แมวเครียดจากเสียงดัง ดูแลยังไง', sum: '' });
assert.equal(f.all.run.n, 8);

// ประกอบโพสต์และตัวตรวจ
const topic = { id: 'a', t: 'ให้น้องแทะกระดูก', img: 'ให้น้องแทะ\nกระดูก', src: ['VCA'], cr: 'ผลงานโดย X (CC BY 2.0)', full: src, st: {}, a: { x: 'คำโปรยของบทความ', p1: 'ย่อหน้าแรก', pts: [['ฟันแตก', ''], ['ติดคอ', ''], ['ลำไส้', '']], secs: [] } };
const st = { step: 4, topic, person: 'neu', style: 'news', hookText: 'ฮุค', body: 'เนื้อหา', headline: '', place: 'comment', linkAt: 'comment', links: ['book'], contact: [], pic: 'shop', photo: 'cover' };
const p = postParts(st, { price, links: 'จอง: https://x', contact: '', cta: 'ทักมา' });
assert.match(p.cap, /คอมเมนต์แรก/); assert.match(p.cap, /ภาพประกอบ: ผลงานโดย X/); assert.doesNotMatch(p.cap, /https:/);
assert.match(p.cmt, /เนื้อหา[\s\S]*แหล่งอ้างอิง: VCA[\s\S]*https:\/\/x/);
const bad = (body) => checkPost({ ...st, body }, { cap: body, cmt: '' }).filter((x) => !x[0]).map((x) => x[1]).join('|');
assert.equal(bad('ดูแลน้องให้ดี'), '');
assert.match(bad('ลด 20% ทุกห้อง'), /ไม่ตรงกับโปร/);
assert.match(bad('ลด ๒๐% ทุกห้อง'), /ไม่ตรงกับโปร/);
assert.match(bad('การันตีหายขาด'), /เกินจริง/);
assert.match(bad('พบ 77 ตัว'), /77/);

const hooks = draftHooks(topic, 'neu');
assert.ok(hooks.length >= 9);
for (const h of hooks) { const r = rateHook(h.x, h.k, { topic, person: 'neu', style: 'news' }); assert.ok(r.n >= 0 && r.n <= 98); }
console.log('ผ่านทั้งหมด');
