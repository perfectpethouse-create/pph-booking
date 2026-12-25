// ═══════════════════════════════════════════════════════════════
// studio.js — หน้าสตูดิโอคอนเทนต์: เลือกเรื่อง → เลือกฮุค → แก้เนื้อหา → ทำรูปและเลือกวันลง → ปฏิทินโพสต์
//   ข้อความ/กติกา = studio-text.js · ดึงบทความ = studio-source.js · AI = studio-ai.js · วาดรูป = studio-draw.js
//   ระบบไม่โพสต์ขึ้นเพจเอง คนตรวจแล้วคัดลอกไปลงเสมอ
//   เก็บ: contentPosts (ข้อความ + รูปเล็ก) · contentPhotos (รูปเต็ม id เดียวกัน โหลดเมื่อเปิดโพสต์)
// ═══════════════════════════════════════════════════════════════
import { listen, getOne, save, remove, commit, newId } from './db.js';
import { escapeHtml as esc, toast, openModal, confirmDialog, getSettings, currentUser } from './ui.js';
import { icons } from './icons.js';
import { GROOMING_PRICES } from './config-shop.js';
import { compressImage } from './announcements.js';
import { PEOPLE, PROMO, STYLES, KINDS, fitScores, rateHook, draftHooks, cleanDraft, postParts, checkPost, plainPicks } from './studio-text.js';
import { SITE, loadArticles, loadArticle, coverOk, shopTopics, ownTopic, pasteTopic, findStories, readStory } from './studio-source.js';
import { writer, writeError, finder } from './studio-ai.js';
import { PLAIN, drawPost, renderPost } from './studio-draw.js';

const KEEP_PHOTO_DAYS = 60;  // โพสต์แล้วเกินนี้ ลบรูปเต็ม เหลือรูปเล็ก (ไม่ให้ฐานข้อมูลฟรีและไฟล์สำรองบวม)
const SHOW_DAYS = 120;       // ปฏิทินโหลดย้อนหลังเท่านี้
const ic = (n) => icons[n] || '';
const PHOTOS = {
  'dog-cozy-main': 'น้องหมาในห้อง Cozy', 'dog-cozy-3': 'ห้อง Cozy น้องหมา', 'dog-deluxe-4': 'ห้อง Deluxe น้องหมา', 'cat-playroom': 'ห้องเล่นน้องแมว', 'cat-deluxe-main': 'ห้อง Deluxe น้องแมว',
  'vid-park-play': 'น้องหมาเล่นที่สนาม', 'vid-park-run': 'น้องหมาวิ่งที่สนาม', 'vid-park-pom': 'น้องปอมที่สนาม', 'vid-bath': 'น้องหมาอาบน้ำ', 'vid-groomed-pom': 'น้องปอมหลังตัดขน', 'vid-grooming-table': 'น้องหมาบนโต๊ะตัดขน', reception: 'หน้าร้าน',
};
const photoUrl = (k) => `${SITE}images/pph/${k}.jpg`;

const SOURCES = {
  web: { ic: 'globe', k: 'บทความของร้าน', t: 'บทความบน perfectbkk.com', s: 'นำบทความที่เคยลงเว็บมาทำเป็นโพสต์ พร้อมลิงก์กลับไปอ่านต่อ', p: 'จุดเด่น: พาคนเข้าเว็บของเรา' },
  vet: { ic: 'shield', k: 'แหล่งสัตวแพทย์', t: 'ให้ AI หาบทความจากเว็บหมอ', s: 'ค้นจาก VCA และ Cornell แล้วสรุปเป็นภาษาไทย หรือวางเนื้อหาเอง', p: 'จุดเด่น: อ้างอิงต้นฉบับได้' },
  shop: { ic: 'store', k: 'ข้อมูลของร้าน', t: 'เรื่องของร้านเรา', s: 'ตารางวัน บริการ ราคา และรอบสนาม จากข้อมูลจริงของร้าน', p: 'จุดเด่น: ชวนลูกค้ามาใช้บริการ' },
  hot: { ic: 'megaphone', k: 'ข่าวหมาแมว', t: 'ให้ AI หาข่าวมาเล่าใหม่', s: 'ค้นจากเว็บสัตว์เลี้ยงไทยและต่างประเทศ หรือวางข่าวที่เจอเอง', p: 'จุดเด่น: ชวนคนแชร์และคุยในคอมเมนต์' },
  own: { ic: 'studio', k: 'เขียนเอง', t: 'พิมพ์เรื่องที่อยากเล่า', s: 'ใส่หัวข้อกับประเด็นสั้น ๆ แล้วให้ระบบจัดเป็นโพสต์', p: 'จุดเด่น: เล่าเรื่องที่เพิ่งเกิดที่ร้านได้' },
};
const VET_SITES = [['VCA Animal Hospitals', 'https://vcahospitals.com/know-your-pet'], ['Cornell (แมว)', 'https://www.vet.cornell.edu/departments-centers-and-institutes/cornell-feline-health-center/health-information/feline-health-topics'], ['ASPCA', 'https://www.aspca.org/pet-care']];
// ผลค้นหาข่าว/บทความ แยกตามแหล่ง เก็บไว้ระหว่างเปิดหน้านี้ สลับแหล่งไปมาแล้วไม่หาย
const newFind = () => ({ q: '', where: 'all', items: null, loading: '', err: '', note: '' });
const found = { hot: newFind(), vet: newFind() };
const FIND = {
  hot: { h: 'ให้ AI หาข่าวให้', ph: 'เช่น อากาศร้อน พาหมาเที่ยว แมวเครียด', b: 'หาข่าวให้หน่อย', from: 'ค้นจาก Dogilike, บ้านและสวน Pets, Howl, Kapook Pet และเว็บต่างประเทศ ScienceDaily, ASPCA, dvm360, Modern Cat', tips: ['อากาศร้อน', 'พาน้องเที่ยว', 'พฤติกรรมแมว', 'งานวิจัยใหม่'] },
  vet: { h: 'ให้ AI หาบทความให้', ph: 'เช่น ฮีทสโตรก เห็บหมัด แมวไม่กินน้ำ', b: 'หาบทความให้หน่อย', from: 'ค้นจาก VCA Animal Hospitals และ Cornell University บทความต้นฉบับเป็นภาษาอังกฤษ AI สรุปเป็นไทยให้', tips: ['ฮีทสโตรก', 'เห็บหมัด', 'ฟันและช่องปาก', 'แมวเครียด'] },
};
const GROUPS = { all: ['ทั้งหมด'], dog: ['หมา', /หมา|สุนัข/], cat: ['แมว', /แมว/], groom: ['อาบน้ำ ดูแลขน', /อาบน้ำ|ตัดขน|แปรงขน|โกนขน|ขน|เล็บ|Groom/i], board: ['พฤติกรรม ฝากเลี้ยง', /ฝาก|โรงแรม|พฤติกรรม|เครียด|กังวล|เที่ยว|เดินทาง|อยู่บ้านตัวเดียว/] };

// ── วันที่ ──
const TH_M = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const TH_D = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
const addDay = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const thDate = (s, y) => { const [a, b, c] = s.split('-').map(Number); return `${c} ${TH_M[b - 1]}${y ? ' ' + (a + 543) : ''}`; };

// ── ค่าที่จำไว้ในเครื่องนี้ (ลิงก์ ช่องทางติดต่อ ชื่อ IG แนวฮุคที่เคยเลือก) ──
const PREF = 'pph_studio_prefs';
const prefs = { ig: 'perfectpethouse_bkk' }; // ชื่อ IG ร้าน (กายยืนยัน 24 ธ.ค. 2569) แก้ในหน้าจอได้
try { Object.assign(prefs, JSON.parse(localStorage.getItem(PREF))); } catch { /* ค่าที่จำไว้เสีย ใช้ค่าเริ่มต้น */ }
const setPref = (k, v) => { prefs[k] = v; try { localStorage.setItem(PREF, JSON.stringify(prefs)); } catch { /* จำไม่ได้ก็ใช้งานต่อได้ */ } };

const fresh = (date) => ({
  step: 1, src: 'web', group: 'all', sort: 'new', q: '', more: 8, form: { t: '', pts: '', src: '', org: '', url: '', text: '' },
  topic: null, open: '', paste: false, person: 'all', style: 'news', hooks: null, hook: -1, hookText: '', body: '', gen: '', headline: '', genHead: '', notice: '',
  cta: 'chat', place: 'caption', linkAt: 'caption', links: prefs.links || ['book', 'art'], contact: (prefs.contact || ['line', 'ig']).filter((k) => k !== 'tel'), // เบอร์โทรกดใส่เป็นรายโพสต์ ไม่จำข้ามโพสต์ (กายสั่ง 24 ธ.ค. 2569)
 
  pic: 'shop', photo: 'dog-cozy-main', upload: '', plain: prefs.plain || 'cream', look: 'news', side: '', date: date || addDay(1), time: '08:00', loading: false,
});
let st = fresh(), tab = 'make', posts = [], postsErr = '', articles = null, artErr = '', root = null, off = null, purged = false;
const $ = (s) => root.querySelector(s);

const price = () => {
  const s = getSettings() || {};
  return { roomCat: s.roomPrices?.cozy?.cat, park: s.exerciseZonePrices?.field, pool: s.exerciseZonePrices?.pool, bathDog: GROOMING_PRICES.dog.xs.short, bathCat: GROOMING_PRICES.cat.xs.short };
};

// ── ลิงก์และช่องทางติดต่อ ──
const bookLink = (p) => (p === 'groom' || p === 'neu' ? ['จองอาบน้ำตัดขน', SITE + 'groom.html'] : p === 'run' ? ['ดูรอบสนามและสระ', SITE + 'exercise-zone.html'] : p === 'work' ? ['จอง Day Care', SITE + 'booking.html'] : ['จองห้องพัก', SITE + 'booking.html']);
const CONTACT = {
  line: { ic: 'chat', t: 'LINE', x: () => '@perfectbkk', o: () => 'LINE: @perfectbkk' },
  tel: { ic: 'phone', t: 'โทร', x: () => '082-320-2807', o: () => 'โทร: 082-320-2807' },
  ig: { ic: 'camera', t: 'Instagram', x: () => (prefs.ig ? '@' + prefs.ig : 'กดแล้วใส่ชื่อ IG'), o: () => prefs.ig && 'IG: @' + prefs.ig },
  map: { ic: 'pin', t: 'แผนที่ร้าน', x: () => 'Google Maps', o: () => 'แผนที่: https://maps.app.goo.gl/g4TQsjmqB1niFS6g8' },
};
const LINKS = {
  book: { ic: 'calendar', t: 'จองออนไลน์', x: () => bookLink(st.person)[1].slice(8), o: () => bookLink(st.person).join(': ') },
  site: { ic: 'globe', t: 'เข้าชมเว็บไซต์', x: () => 'perfectbkk.com', o: () => 'เข้าชมเว็บไซต์: ' + SITE },
  art: { ic: 'news', t: 'อ่านบทความเต็ม', x: () => (st.topic.url ? 'ลิงก์บทความนี้' : st.topic.ref ? 'ลิงก์ต้นฉบับ' : 'เรื่องนี้ไม่มีลิงก์'), o: () => (st.topic.url ? 'อ่านบทความเต็ม: ' + st.topic.url : st.topic.ref ? 'ต้นฉบับ: ' + st.topic.ref : '') },
};
const CTAS = {
  chat: ['ทักมาจองหรือถาม', () => (st.contact.length ? 'อยากถามรายละเอียดหรือจองคิว ติดต่อเราได้ตามช่องทางด้านล่างครับ' : 'อยากถามรายละเอียดหรือจองคิว ทัก LINE @perfectbkk ได้เลยครับ')],
  save: ['ชวนเซฟเก็บไว้', () => 'เซฟโพสต์นี้ไว้ เผื่อวันที่ต้องใช้ครับ'],
  talk: ['ชวนคุยในคอมเมนต์', () => st.topic?.ask || 'น้องที่บ้านเป็นแบบไหน เล่าให้ฟังในคอมเมนต์ได้นะครับ'],
  promo: ['โปรปัจจุบันของร้าน', () => PROMO[PEOPLE[st.person].promo] || ''],
};
const lines = (o, on) => Object.keys(o).filter((k) => on.includes(k)).map((k) => o[k].o()).filter(Boolean).join('\n');
const parts = () => postParts(st, st.topic ? { price: price(), links: lines(LINKS, st.links), contact: lines(CONTACT, st.contact), cta: CTAS[st.cta][1]() } : {});
const rate = (x, k) => rateHook(x, k, { topic: st.topic, person: st.person, style: st.style, liked: prefs.liked });
const picSrc = () => (st.photo === 'up' ? st.upload : st.photo === 'cover' ? st.topic.cover : photoUrl(st.photo));
const view = () => ({ ...st, src: picSrc() });

// ── ชิ้นส่วนหน้าจอ ──
const btn = (act, label, cls = '', extra = '') => `<button type="button" class="btn ${cls}" data-act="${act}" ${extra}>${label}</button>`;
const press = (on) => `aria-pressed="${!!on}"`;
const seg = (act, list, cur, label) => `<div class="seg" role="group" aria-label="${label}">${list.map(([v, t]) => `<button type="button" class="seg-btn ${v === cur ? 'active' : ''}" data-act="${act}" data-v="${v}" ${press(v === cur)}>${t}</button>`).join('')}</div>`;
const chips = (act, list, cur) => list.map(([v, t]) => `<button type="button" class="cs-opt cs-chip" data-act="${act}" data-v="${v}" ${press(v === cur)}>${t}</button>`).join('');
const field = (id, label, val, o = {}) => `<div class="field"><label for="${id}">${label}</label>${o.rows ? `<textarea id="${id}" rows="${o.rows}" placeholder="${o.ph || ''}">${esc(val)}</textarea>` : `<input id="${id}" value="${esc(val)}" placeholder="${o.ph || ''}" ${o.attr || ''}>`}</div>`;
const tgl = (act, k, l, on, dis) => `<button type="button" class="cs-opt cs-tgb" data-act="${act}" data-v="${k}" ${press(on && !dis)} ${dis ? 'disabled' : ''}><span class="bx">${on && !dis ? ic('check') : ''}</span>${ic(l.ic)}<span class="tx"><b>${l.t}</b><span>${esc(l.x())}</span></span></button>`;
const tone = (n) => (n >= 80 ? 'hi' : n >= 65 ? 'mid' : 'lo');
const liveHTML = () => { const n = rate(st.hookText, st.hooks?.[st.hook]?.k).n; return `<span class="cs-rate ${tone(n)}">${n}%</span>`; };
const checksHTML = () => [...(st.contact.includes('ig') && !prefs.ig ? [[0, 'เลือก Instagram ไว้ แต่ยังไม่ได้ใส่ชื่อ IG']] : []), ...checkPost(st, parts())].map(([ok, t]) => `<li class="${ok ? 'ok' : 'bad'}">${ic(ok ? 'check' : 'alert')}<span>${esc(t)}</span></li>`).join('');

// ── ขั้น 1: เลือกเรื่อง ──
const fitMemo = new Map();
const fitOf = (t) => { const k = t.id + '|' + t.t + '|' + (t.tags || '') + '|' + (t.sum || '').length; if (!fitMemo.has(k)) fitMemo.set(k, fitScores(t)); return fitMemo.get(k); };
const styleOk = (k) => (writer.ready() && !st.topic.shop) || !!st.topic.st[k];
function topicCard(t, img, meta) {
  const f = fitOf(t), on = st.open === t.id, p = PEOPLE[f.top], why = f.all[f.top].why;
  return `<div class="cs-it ${on ? 'on' : ''}"><button type="button" class="cs-topic" data-act="topic" data-v="${esc(t.id)}" aria-expanded="${on}"><img src="${esc(img)}" alt="" loading="lazy" crossorigin="anonymous"><div><span class="m">${esc(meta)}${posts.some((x) => x.tid === t.id) ? ' · ทำโพสต์แล้ว' : ''}</span><b>${esc(t.t)}</b><span class="cs-best">${ic(p.ic)}${p.t} ${f.n}</span>${why.length ? `<span class="m why">${why.join(', ')}</span>` : ''}</div><span class="chev">${ic('chevronRight')}</span></button>${on ? (st.topic?.id === t.id ? panelHTML() : '<div class="cs-panel"><p class="cs-note">กำลังเปิดบทความ…</p></div>') : ''}</div>`;
}
function panelHTML() {
  const t = st.topic, f = fitOf(t).all;
  return `<div class="cs-panel"><h3 id="lb-p">เขียนให้คนเลี้ยงสัตว์แบบไหนอ่าน</h3><div class="cs-people" role="group" aria-labelledby="lb-p">${Object.entries(PEOPLE).map(([k, p]) => `<button type="button" class="cs-opt cs-person" data-act="person" data-v="${k}" ${press(st.person === k)}><b>${ic(p.ic)}${p.t}</b><span class="d">${p.s}</span><span class="sc"><span class="cs-bar ${st.person === k ? 'on' : ''}"><i style="width:${f[k].n}%"></i></span><em>${f[k].n}</em></span></button>`).join('')}</div>
    <p class="cs-note">คะแนนเต็ม 100 ประเมินจากคำในเรื่องว่าตรงกับความสนใจของกลุ่มไหน ไม่ใช่ยอดจริงจากเพจ</p>
    <h3 id="lb-s">สไตล์การเขียน</h3><div class="cs-styles" role="group" aria-labelledby="lb-s">${Object.entries(STYLES).map(([k, s]) => `<button type="button" class="cs-opt cs-style" data-act="style" data-v="${k}" ${press(st.style === k)} ${styleOk(k) ? '' : 'disabled'}><b>${ic(s.ic)}${s.t}</b><span>${styleOk(k) ? s.s : s.no || 'ใช้กับเรื่องนี้ไม่ได้'}</span></button>`).join('')}</div>
    <div class="cs-gen">${btn('gen', ic('studio') + 'สร้างฮุค', 'primary')}<span>${PEOPLE[st.person].t} · ${STYLES[st.style].t}</span></div></div>`;
}
function webList() {
  if (artErr) return `<div class="cs-err"><p>${esc(artErr)}</p>${btn('reload', 'ลองใหม่', 'primary')}</div>`;
  if (!articles) return '<div class="cs-skel" style="height:100px"></div>'.repeat(4);
  const q = st.q.trim().toLowerCase(), re = GROUPS[st.group][1];
  let l = articles.filter((a) => (q ? (a.t + ' ' + a.sum).toLowerCase().includes(q) : !re || re.test(a.t)));
  if (!l.length) return `<p class="cs-sub">ไม่พบเรื่องที่มีคำว่า “${esc(st.q)}” ลองใช้คำสั้นลง เช่น เห็บ เล็บ หรือฝากเลี้ยง</p>`;
  if (st.sort === 'score') l = [...l].sort((a, b) => fitOf(b).n - fitOf(a).n);
  return l.slice(0, st.more).map((a) => topicCard(st.topic?.id === a.id ? st.topic : a, a.cover, `ลงเว็บ ${thDate(a.d, 1)}`)).join('') + (l.length > st.more ? btn('more', `ดูเพิ่ม (เหลืออีก ${l.length - st.more} เรื่อง)`, 'ghost') : '');
}
const SHOP_META = { 'shop-day': 'ตารางวันของน้องที่มาพัก', 'shop-groom': 'รายการบริการและราคา', 'shop-park': 'รอบเวลาและราคา' };
const isFind = () => st.src === 'hot' || st.src === 'vet';
function storyCard(x) {
  const on = st.open === x.url, meta = [x.org, x.d ? thDate(x.d, 1) : 'ไม่ระบุวันที่', x.th ? '' : 'ต่างประเทศ', posts.some((p) => p.tid === x.url) ? 'ทำโพสต์แล้ว' : ''].filter(Boolean).join(' · ');
  return `<div class="cs-it cs-story ${on ? 'on' : ''}"><button type="button" class="cs-topic" data-act="story" data-v="${esc(x.url)}" aria-expanded="${on}"><div><span class="m">${esc(meta)}</span><b>${esc(x.title)}</b>${x.why ? `<span class="m why">${esc(x.why)}</span>` : ''}</div><span class="chev">${ic('chevronRight')}</span></button>
    <a class="cs-orig" href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">อ่านต้นฉบับ</a>${on ? (st.topic?.id === x.url ? oldNote(st.topic) + panelHTML() : '<div class="cs-panel"><p class="cs-note">กำลังอ่านเนื้อหาจากต้นฉบับ…</p></div>') : ''}</div>`;
}
const oldNote = (t) => (t.isNews && !(t.d >= addDay(-60)) ? `<p class="cs-old">${ic('alert')}<span>${t.d ? `เรื่องนี้ลงไว้ตั้งแต่ ${thDate(t.d, 1)}` : 'ต้นฉบับไม่บอกวันที่ลง อาจเป็นเรื่องเก่า'} เช็กก่อนว่ายังเป็นปัจจุบัน และอย่าเล่าเหมือนเพิ่งเกิด</span></p>` : '');
function storyList() {
  const f = found[st.src];
  if (f.loading) return `<p class="cs-sub" role="status">${f.loading}</p>${'<div class="cs-skel" style="height:92px"></div>'.repeat(3)}`;
  if (f.err) return `<div class="cs-err"><p>${esc(f.err)}</p>${btn('find', 'ลองใหม่', 'primary')}</div>`;
  if (!f.items) return '';
  if (!f.items.length) return `<p class="cs-sub">ยังไม่เจอเรื่องที่ตรง ลองใช้คำอื่น หรือเว้นช่องค้นหาว่างให้ AI เลือกเรื่องเด่นให้</p>`;
  const l = f.items.filter((x) => f.where === 'all' || x.th === (f.where === 'th'));
  return `${f.note ? `<p class="cs-old">${ic('alert')}<span>${esc(f.note)}</span></p>` : ''}${st.src === 'hot' ? `<div class="cs-chips">${chips('where', [['all', `ทั้งหมด ${f.items.length}`], ['th', 'เว็บไทย'], ['en', 'ต่างประเทศ']], f.where)}</div>` : ''}${l.map(storyCard).join('') || '<p class="cs-sub">รอบนี้ไม่มีเรื่องจากกลุ่มนี้ ลองกดค้นหาอีกครั้ง</p>'}`;
}
function findHTML() {
  const f = found[st.src], c = FIND[st.src];
  return `<div class="d-card cs-ownbox"><div class="cs-ask">${field('f-find', 'อยากได้เรื่องอะไร (เว้นว่างได้)', f.q, { ph: c.ph, attr: 'type="search" enterkeyhint="search" maxlength="80"' })}${btn('find', ic('search') + c.b, 'primary', f.loading ? 'disabled' : '')}</div>
    <div class="cs-chips">${chips('tip', c.tips.map((t) => [t, t]), f.q)}</div><p class="cs-note">${c.from}</p></div>`;
}
function listHTML() {
  if (isFind()) return storyList();
  if (st.src === 'web') return webList();
  if (st.src === 'shop') return shopTopics(price()).map((t) => topicCard(t, photoUrl(t.photo), SHOP_META[t.id])).join('');
  return pastedHTML();
}
const pastedHTML = () => (st.topic && (st.topic.own || st.topic.id === 'paste') ? `<div class="cs-it on" id="pasted">${panelHTML()}</div>` : '');
const privacy = '<p class="cs-note">อย่าใส่ชื่อ เบอร์ หรือข้อมูลลูกค้า เพราะข้อความนี้ส่งให้ AI ของ Google อ่าน</p>';
function formHTML() {
  const f = st.form;
  if (st.src === 'own') return `<div class="d-card cs-ownbox">${field('f-t', 'หัวข้อ', f.t, { ph: 'เช่น น้องหมาไม่ยอมให้เช็ดเท้า' })}${field('f-pts', 'ประเด็นที่อยากบอก บรรทัดละ 1 ข้อ', f.pts, { rows: 4 })}${field('f-src', 'แหล่งอ้างอิง (ถ้ามี)', f.src, { ph: 'ชื่อแหล่งหรือลิงก์' })}${btn('use', 'ใช้เรื่องนี้', st.topic ? '' : 'primary')}${privacy}</div>`;
  if (st.src !== 'vet' && st.src !== 'hot') return '';
  const hot = st.src === 'hot';
  return `<details class="cs-past" id="paste" ${st.paste ? 'open' : ''}><summary>หรือวางเนื้อหาที่เจอมาเอง</summary>${hot ? '' : `<p class="cs-links"><span>เปิดหาเรื่อง:</span>${VET_SITES.map(([t, u]) => `<a href="${u}" target="_blank" rel="noopener">${t}</a>`).join('')}</p>`}<div class="d-card cs-ownbox"><p class="cs-sub">เปิดหน้า${hot ? 'ข่าว' : 'บทความ'} คัดลอกเนื้อหามาวาง แล้ว AI จะเรียบเรียงใหม่เป็นคำของเรา${hot ? ' เลี่ยงข่าวที่ยังกล่าวหากันอยู่และข่าวสัตว์บาดเจ็บ' : ''}</p>
    ${field('f-t', hot ? 'หัวข้อข่าว' : 'หัวข้อ', f.t)}<div class="row">${field('f-org', hot ? 'ชื่อสำนักข่าว' : 'ชื่อเว็บหรือโรงพยาบาล', f.org, { ph: hot ? 'เช่น Thai PBS' : 'เช่น VCA Animal Hospitals' })}${field('f-url', 'ลิงก์ต้นฉบับ', f.url, { ph: 'https://', attr: 'type="url" inputmode="url"' })}</div>
    ${field('f-text', 'วางเนื้อหาตรงนี้', f.text, { rows: 7 })}${btn('use', 'ใช้เรื่องนี้', st.topic ? '' : 'primary')}${privacy}</div>${pastedHTML()}</details>`;
}

const whyHTML = (w) => `<ul class="cs-why">${w.map((y) => `<li class="${y.g ? '' : 'no'}">${ic(y.g ? 'check' : 'minus')}<span><b>${y.label}</b> ${y.d}</span><em>${y.g}/${y.w}</em></li>`).join('')}</ul>`;
const topWhy = (w) => [...w].filter((y) => y.g).sort((a, b) => b.g / b.w - a.g / a.w || b.g - a.g).slice(0, 2).map((y) => y.label).join(' + ');
const STEP = {
  1: () => `<h2>เลือกแหล่งที่มาของเนื้อหา</h2><p class="cs-sub">แต่ละแหล่งให้โพสต์คนละแบบ เลือกได้ใหม่ทุกครั้ง</p>
    <div class="cs-srcs" role="group" aria-label="แหล่งที่มา">${Object.entries(SOURCES).map(([k, s]) => `<button type="button" class="cs-opt cs-src" data-act="src" data-v="${k}" ${press(st.src === k)}><span class="tile">${ic(s.ic)}</span><span class="k">${s.k}${k === 'web' && articles ? ` · ${articles.length} เรื่อง` : ''}</span><b>${s.t}</b><span class="d">${s.s}</span><span class="p">${s.p}</span></button>`).join('')}</div>
    <h2 class="cs-h2b">${{ own: 'เล่าเรื่องที่อยากโพสต์', vet: FIND.vet.h, hot: FIND.hot.h }[st.src] || 'เลือกเรื่อง'}</h2>
    ${st.src === 'web' ? `<div class="cs-find">${field('f-q', 'ค้นหา', st.q, { ph: 'เช่น เห็บ ตัดเล็บ แมวเครียด', attr: 'type="search"' })}<div class="field"><label for="f-sort">เรียงตาม</label><select id="f-sort"><option value="new">ใหม่ล่าสุด</option><option value="score" ${st.sort === 'score' ? 'selected' : ''}>คะแนนมากสุด</option></select></div></div>
    <div class="cs-chips" id="groups">${chips('group', Object.entries(GROUPS).map(([k, g]) => [k, g[0]]), st.q ? '' : st.group)}</div>` : isFind() ? findHTML() : formHTML()}
    <div class="cs-topics" id="topics">${listHTML()}</div>${isFind() ? formHTML() : ''}`,

  2: () => `<div class="cs-hh"><div><h2>เลือกฮุค${st.hooks ? ` จาก ${st.hooks.length} แบบ` : ''}</h2><p class="cs-sub">${st.loading ? 'AI กำลังอ่านเรื่องและเขียนฮุคพร้อมเนื้อหา ใช้เวลาราวครึ่งนาที' : 'เรียงจากคะแนนความน่าสนใจมากไปน้อย คะแนนมาจากเกณฑ์ในการ์ด ไม่ใช่ยอดจริงจากเพจ'}</p></div><div class="cs-ctx"><span>${ic(PEOPLE[st.person].ic)}${PEOPLE[st.person].t}</span><span>${ic(STYLES[st.style].ic)}${STYLES[st.style].t}</span>${btn('go', 'เปลี่ยน', 'ghost sm', 'data-v="1"')}</div></div>
    ${st.notice ? `<div class="cs-warn" role="status"><span>${esc(st.notice)}</span>${writer.ready() && !st.loading ? btn('again', 'ให้ AI ลองใหม่', 'sm') : ''}</div>` : ''}
    <div class="cs-hooks" aria-live="polite">${st.loading ? '<div class="cs-skel"></div>'.repeat(8) : (st.hooks || []).map((h, i) => `<article class="cs-hook ${st.hook === i ? 'on' : ''}"><div class="in"><div class="top"><span class="k">${h.no} · ${h.k}</span><span class="cs-rate ${tone(h.n)}" aria-label="คะแนน ${h.n} เปอร์เซ็นต์">${h.n}%</span></div><p class="x">${esc(h.x)}</p><p class="r">${topWhy(h.why)}</p><p class="n">${[...h.x].length} ตัวอักษร</p>${btn('hook', st.hook === i ? ic('check') + 'เลือกแล้ว' : i ? 'เลือก' : ic('star') + 'เลือกฮุคคะแนนสูงสุด', i && st.hook !== i ? '' : 'primary', `data-v="${i}"`)}</div><details><summary>ทำไม ${h.n}%${ic('chevronRight')}</summary>${whyHTML(h.why)}</details></article>`).join('')}</div>
    <div class="cs-foot">${btn('go', 'ย้อนกลับ', 'ghost', 'data-v="1"')}${st.hooks && writer.ready() && !st.notice ? btn('again', ic('studio') + 'ให้ AI เขียนชุดใหม่') : ''}</div>`,

  3: () => `<h2>ตรวจและแก้เนื้อหา</h2><p class="cs-sub">อ่านให้ครบก่อนโพสต์ทุกครั้ง แก้คำได้ตรงนี้เลย ตัวอย่างโพสต์จะเปลี่ยนตาม</p>
    <div class="field"><div class="cs-lab"><label for="f-hook">ฮุค</label><span id="live">${liveHTML()}</span></div><textarea id="f-hook">${esc(st.hookText)}</textarea></div>
    ${field('f-body', 'เนื้อหา', st.body, { rows: 12 })}
    ${st.topic.url || st.topic.ref ? `<p class="cs-note">เทียบกับต้นฉบับ: <a href="${esc(st.topic.url || st.topic.ref)}" target="_blank" rel="noopener">${esc(st.topic.t)}</a></p>` : ''}
    <h3>วางเนื้อหาไว้ตรงไหน</h3>${seg('place', [['caption', 'อยู่ในแคปชั่น'], ['comment', 'อ่านสรุปต่อในคอมเมนต์']], st.place, 'ตำแหน่งเนื้อหา')}
    <h3>ปิดท้ายด้วย</h3><div class="cs-ctas">${Object.entries(CTAS).map(([k, [t, x]]) => `<button type="button" class="cs-opt cs-cta" data-act="cta" data-v="${k}" ${press(st.cta === k)} ${x() ? '' : 'disabled'}><b>${t}</b><span>${esc(x()) || 'กลุ่มนี้ยังไม่มีโปรในไฟล์ร้าน'}</span></button>`).join('')}</div>
    <h4 id="lb-l">เพิ่มลิงก์ <span>เลือกได้หลายข้อ</span></h4><div class="cs-tg" role="group" aria-labelledby="lb-l">${Object.entries(LINKS).map(([k, l]) => tgl('links', k, l, st.links.includes(k), k === 'art' && !st.topic.url && !st.topic.ref)).join('')}</div>
    ${st.links.length ? `<div class="cs-row cs-at"><span>วางลิงก์ไว้ใน</span>${seg('linkAt', [['caption', 'แคปชั่น'], ['comment', 'คอมเมนต์แรก']], st.linkAt, 'ตำแหน่งลิงก์')}</div>` : ''}
    <h4 id="lb-c">ช่องทางติดต่อ <span>เลือกได้หลายข้อ</span></h4><div class="cs-tg" role="group" aria-labelledby="lb-c">${Object.entries(CONTACT).map(([k, l]) => tgl('contact', k, l, st.contact.includes(k))).join('')}</div>
    ${st.contact.includes('ig') ? `<div class="cs-ig">${field('f-ig', 'ชื่อ Instagram ของร้าน', prefs.ig || '', { attr: 'autocapitalize="none" spellcheck="false"' })}</div>` : ''}
    <h3>ตรวจก่อนโพสต์</h3><ul class="cs-checks" id="checks" aria-live="polite">${checksHTML()}</ul>
    <div class="cs-foot">${btn('go', 'ย้อนกลับ', 'ghost', 'data-v="2"')}${btn('go', 'ทำรูป', 'primary', 'data-v="4"')}</div>`,

  4: () => {
    const t = st.topic, cover = t.cover && coverOk(t), tile = (k, src, label) => `<button type="button" class="cs-photo" data-act="photo" data-v="${k}" ${press(st.photo === k)} aria-label="${label}"><img src="${esc(src)}" alt="" loading="lazy" crossorigin="anonymous"></button>`;
    const order = [...new Set([...PEOPLE[st.person].photos.filter((k) => PHOTOS[k]), ...Object.keys(PHOTOS)])];
    return `<h2>ทำรูปและเลือกวันลง</h2><h3 id="lb-pic" class="cs-h3a">รูปภาพประกอบโพสต์</h3>
    <div class="cs-pics" role="group" aria-labelledby="lb-pic">${[['shop', 'camera', 'รูปถ่าย', 'รูปของร้านหรือรูปในเครื่อง'], ['plain', 'palette', 'พื้นสี + ตัวอักษร', 'ไม่ต้องใช้รูป']].map(([k, i, n, d]) => `<button type="button" class="cs-opt cs-pic" data-act="pic" data-v="${k}" ${press(st.pic === k)}>${ic(i)}<b>${n}</b><span>${d}</span></button>`).join('')}</div>
    ${t.isNews ? '<p class="cs-note">ข่าวใช้รูปของร้าน ระบบติดป้าย “ภาพประกอบ” ให้ คนอ่านจะได้ไม่เข้าใจว่าน้องในรูปคือน้องในข่าว อย่านำรูปจากเพจหรือสำนักข่าวอื่นมาใช้ถ้ายังไม่ได้ขออนุญาต</p>' : ''}
    <div class="cs-picbox">${st.pic === 'shop' ? `<div class="cs-photos"><label class="cs-photo cs-up">${ic('plus')}รูปในเครื่อง<input type="file" id="f-up" accept="image/*" aria-label="เลือกรูปจากเครื่อง"></label>${st.upload ? tile('up', st.upload, 'รูปที่เลือกจากเครื่อง') : ''}${cover ? tile('cover', t.cover, 'ภาพจากบทความ') : ''}${order.map((k) => tile(k, photoUrl(k), PHOTOS[k])).join('')}</div>
      <p class="cs-note">${st.photo === 'up' ? 'ถ้าเป็นน้องของลูกค้า ขออนุญาตเจ้าของก่อนโพสต์' : cover ? 'ถ้าเลือกภาพจากบทความ ระบบใส่เครดิตเจ้าของภาพให้เอง' : t.cover ? 'ภาพในบทความนี้มีสัญญาที่ไม่ให้ใช้เชิงพาณิชย์หรือดัดแปลง จึงไม่มีให้เลือก' : ''}</p>` : `<div class="cs-chips" role="group" aria-label="สีพื้น">${Object.entries(PLAIN).map(([k, [n, bg]]) => `<button type="button" class="cs-opt cs-chip cs-sw" data-act="plain" data-v="${k}" ${press(st.plain === k)}><i style="background:${bg}"></i>${n}</button>`).join('')}</div>`}</div>
    <div style="margin-top:18px">${field('f-head', 'ข้อความบนรูป', st.headline, { rows: 3 })}</div>
    ${st.pic === 'plain' ? '' : seg('look', [['news', 'พาดหัวข่าว'], ['band', 'แถบครีม'], ['full', 'เต็มภาพ'], ['frame', 'กรอบส้ม']], st.look, 'แบบรูป')}
    ${st.pic !== 'plain' && st.look === 'news' ? `<p class="cs-note">บรรทัดแรกเป็นสีขาว บรรทัดถัดไปเป็นสีทอง กด Enter เพื่อขึ้นบรรทัดใหม่</p><div style="margin-top:14px">${field('f-side', 'ข้อความเล็กข้างรูป (ถ้ามี)', st.side, { ph: 'เช่น คำบรรยายสั้น ๆ' })}</div>` : ''}
    <h3>ลงวันไหน</h3><div class="cs-chips">${chips('date', [[addDay(0), 'วันนี้'], [addDay(1), 'พรุ่งนี้'], [addDay(2), 'มะรืน']], st.date)}<input class="cs-date" id="f-date" type="date" aria-label="เลือกวันอื่น" min="${addDay(0)}" value="${st.date}"></div>
    <div class="cs-chips" style="margin-top:10px">${chips('time', ['08:00', '12:00', '19:00'].map((v) => [v, v + ' น.']), st.time)}</div>
    <div class="cs-foot">${btn('go', 'ย้อนกลับ', 'ghost', 'data-v="3"')}${btn('save', 'เก็บเข้าปฏิทิน', 'primary')}</div>`;
  },
};

function previewHTML() {
  const p = parts();
  return `<p class="cs-prev-t">ตัวอย่างโพสต์</p><div class="cs-post"><div class="cs-post-h"><img class="av" src="icons/logo.png" alt=""><div><b>Perfect Pet House</b><span>${st.step === 4 ? `${thDate(st.date)} เวลา ${st.time} น.` : 'ตัวอย่างบนเพจ'}</span></div></div>
    <div class="cs-cap cs-scroll s${st.step}" tabindex="0">${esc(p.cap)}</div><canvas id="cv" width="1080" height="1350" role="img" aria-label="ตัวอย่างรูปโพสต์"></canvas><div class="cs-ph" id="cv-err" hidden></div>
    ${p.cmt ? `<div class="cs-cmt" tabindex="0"><b>คอมเมนต์แรก</b>${esc(p.cmt)}</div>` : ''}</div>
    <div class="cs-acts">${btn('copy', ic('copy') + 'คัดลอกข้อความ')}${btn('dl', ic('download') + 'บันทึกรูป')}</div>`;
}
function drawPreview() {
  const cv = $('#cv'), er = $('#cv-err'); if (!cv || !st.topic) return;
  drawPost(cv, view()).then(() => { cv.hidden = false; er.hidden = true; }, () => { cv.hidden = true; er.hidden = false; er.innerHTML = `<div>${ic('image')}โหลดรูปนี้ไม่ได้<br>${btn('redraw', 'ลองใหม่', 'sm')}</div>`; });
}
function refreshPreview() {
  const y = $('.cs-cap')?.scrollTop || 0, p = $('#prev'); if (!p) return;
  p.innerHTML = previewHTML(); $('.cs-cap').scrollTop = y; drawPreview();
  if ($('#checks')) $('#checks').innerHTML = checksHTML(); if ($('#live')) $('#live').innerHTML = liveHTML();
}

function makeHTML() {
  const names = ['เลือกเรื่อง', 'เลือกฮุค', 'เนื้อหา', 'รูปและวันลง'], reach = st.hook >= 0 ? 4 : st.hooks || st.loading ? 2 : 1;
  return `<ol class="cs-steps">${names.map((n, i) => { const k = i + 1; return `<li><button type="button" data-act="go" data-v="${k}" class="${k < st.step ? 'done' : ''}" ${k === st.step ? 'aria-current="step"' : ''} ${k > reach ? 'disabled' : ''}><span class="n">${k < st.step ? ic('check') : k}</span>${n}</button></li>`; }).join('')}</ol>
    ${st.step < 3 ? `<section class="cs-main cs-wide">${STEP[st.step]()}</section>` : `<div class="cs-grid ${st.step === 4 ? 'pic' : ''}"><section class="d-card cs-main">${STEP[st.step]()}</section><aside class="cs-prev" id="prev">${previewHTML()}</aside></div>`}`;
}

// ── ปฏิทิน ──
const PILL = { wait: ['yellow', 'รอโพสต์'], done: ['green', 'โพสต์แล้ว'], late: ['red', 'เลยวันแล้ว'] };
const pillOf = (p) => PILL[p.status === 'done' ? 'done' : p.date < addDay(0) ? 'late' : 'wait'];
const itemHTML = (p, d) => `<button type="button" class="cs-item" data-act="open" data-v="${esc(p.id)}"><img src="${esc(p.thumb)}" alt=""><div><b>${esc(p.title)}</b><span class="m">${d ? thDate(p.date) + ' ' : ''}${esc(p.time)} น. · ${esc(p.from)}</span></div><span class="pill ${pillOf(p)[0]}">${pillOf(p)[1]}</span></button>`;
const byTime = (a, b) => (a.date + a.time).localeCompare(b.date + b.time);
function calHTML() {
  if (postsErr) return `<div class="cs-err"><p>${esc(postsErr)}</p></div>`;
  const today = addDay(0), late = posts.filter((p) => p.date < today && p.status !== 'done').sort(byTime), past = posts.filter((p) => p.date < today && p.status === 'done').sort(byTime).reverse(), days = [];
  for (let i = 0; i < 7; i++) days.push(addDay(i));
  for (const d of [...new Set(posts.map((p) => p.date))].sort()) if (d > days[6]) days.push(d);
  return `<p class="cs-sub">ถึงเวลาแล้วเปิดโพสต์ คัดลอกข้อความ บันทึกรูป แล้วนำไปลงเพจ จากนั้นกด “โพสต์แล้ว”</p>
    ${late.length ? `<section class="d-card cs-week" style="margin-bottom:14px"><div class="cs-day"><div class="d"><b>ยังไม่ได้โพสต์</b><span>เลยวันมาแล้ว</span></div><div class="items">${late.map((p) => itemHTML(p, 1)).join('')}</div></div></section>` : ''}
    <section class="d-card cs-week">${days.map((d, i) => { const l = posts.filter((p) => p.date === d).sort(byTime); return `<div class="cs-day"><div class="d"><b>${i === 0 ? 'วันนี้' : i === 1 ? 'พรุ่งนี้' : TH_D[new Date(d + 'T12:00').getDay()]}</b><span>${thDate(d)}</span></div><div class="items">${l.map((p) => itemHTML(p)).join('')}${l.length ? '' : `<button type="button" class="cs-add" data-act="new" data-v="${d}">${ic('plus')}เพิ่มโพสต์</button>`}</div></div>`; }).join('')}</section>
    ${past.length ? `<details class="cs-past"><summary>โพสต์ไปแล้ว (${past.length})</summary><section class="d-card cs-week"><div class="cs-day" style="grid-template-columns:1fr"><div class="items">${past.map((p) => itemHTML(p, 1)).join('')}</div></div></section></details>` : ''}
    <p class="cs-note">โพสต์ที่ลงแล้วเกิน ${KEEP_PHOTO_DAYS} วัน ระบบลบรูปเต็มให้ เหลือข้อความกับรูปเล็ก</p>`;
}

function render(focus) {
  if (!root) return;
  const n = posts.filter((p) => p.status !== 'done').length;
  root.innerHTML = `<div class="cs-head"><div class="d-top"><h1>สตูดิโอคอนเทนต์</h1><div class="d-date">ทำโพสต์ Facebook และ Instagram ของร้าน</div></div>${seg('tab', [['make', 'สร้างโพสต์'], ['cal', `ปฏิทินโพสต์${n ? ` (${n})` : ''}`]], tab, 'มุมมอง')}</div>${tab === 'make' ? makeHTML() : calHTML()}`;
  if (tab === 'make') drawPreview();
  if (focus) { scrollTo({ top: 0 }); const h = $('.cs-main h2'); if (h) { h.tabIndex = -1; h.style.outline = 'none'; h.focus({ preventScroll: true }); } }
}
// วาดใหม่โดยปุ่มที่เพิ่งกดอยู่ที่เดิมและยังโฟกัสอยู่
function stay(act, v) {
  const sel = `[data-act="${act}"]${v == null ? '' : `[data-v="${CSS.escape(v)}"]`}`, y0 = $(sel)?.getBoundingClientRect().top;
  render(); const b = $(sel); if (!b) return;
  if (y0 != null) scrollBy(0, b.getBoundingClientRect().top - y0);
  b.focus({ preventScroll: true });
}
const reList = () => { if ($('#topics')) $('#topics').innerHTML = listHTML(); };

// ── เปลี่ยนสถานะ ──
function reset() { st.hooks = null; st.hook = -1; st.hookText = ''; st.notice = ''; st.job = null; st.loading = false; }
function setTopic(t) {
  st.topic = t; reset(); st.person = fitOf(t).top; st.style = Object.keys(STYLES).find((k) => t.st[k]) || 'news';
  st.links = t.isNews ? ['art'] : prefs.links || ['book', 'art']; // ข่าวไม่พ่วงขายของ
  if (t.isNews) st.style = 'news';
  st.headline = st.genHead = t.img; st.side = ''; st.cta = t.isNews ? 'talk' : 'chat'; st.pic = 'shop'; pickPhoto();
}
function pickPhoto() { if (st.photo !== 'up') st.photo = st.topic.photo || PEOPLE[st.person].photos.find((k) => PHOTOS[k]) || 'dog-cozy-main'; }
function useDraft({ hooks, body, img }) {
  st.hooks = hooks.map((h) => ({ ...h, no: KINDS.indexOf(h.k) + 1, ...rate(h.x, h.k) })).sort((a, b) => b.n - a.n);
  st.hook = -1; st.hookText = ''; st.body = st.gen = body;
  if (img && st.headline === st.genHead) st.headline = st.genHead = img;
}
function localDraft() {
  const t = st.topic, body = t.st[st.style] || Object.values(t.st).find((x) => typeof x === 'string');
  return { hooks: draftHooks(t, st.person), body: [!t.isNews && PEOPLE[st.person].lead, body].filter(Boolean).join('\n\n') };
}
async function generate(ai) {
  const s = st, t = s.topic; s.step = 2; s.notice = '';
  if (!ai) {
    if (t.paste) { s.step = 1; render(); return toast('แหล่งนี้ต้องใช้ AI ซึ่งใช้ได้เฉพาะในแอปจริง', 3500); }
    useDraft(localDraft()); return render(1);
  }
  const job = (s.job = {}); s.loading = true; s.hooks = null; s.hook = -1; render(1);
  let out = null, err = null;
  try { out = cleanDraft(await writer.write({ topic: t, person: s.person, style: s.style, src: s.src })); } catch (e) { console.error(e); err = e; }
  if (st !== s || s.job !== job) return; // เปลี่ยนเรื่องหรือสั่งใหม่ระหว่างรอ
  s.loading = false; s.job = null;
  if (out) { t.ask = out.ask; t.caution = out.caution; useDraft(out); }
  else if (t.paste) s.notice = writeError(err);
  else { useDraft(localDraft()); s.notice = `${writeError(err)} ระหว่างนี้ใช้ร่างที่ประกอบจากต้นทางไปก่อนได้`; }
  if (tab === 'make' && s.step === 2) render();
}
async function fetchList() {
  artErr = ''; articles = null;
  try { articles = await loadArticles(); } catch (e) { console.error(e); artErr = navigator.onLine === false ? 'อินเทอร์เน็ตหลุด ต่อเน็ตแล้วลองใหม่' : 'อ่านบทความจาก perfectbkk.com ไม่ได้ ลองใหม่อีกครั้ง ระหว่างนี้ใช้แหล่งอื่นด้านบนได้'; }
  if (root?.isConnected && tab === 'make' && st.step === 1 && st.src === 'web') { reList(); const k = $('.cs-src[data-v=web] .k'); if (k && articles) k.textContent = `${SOURCES.web.k} · ${articles.length} เรื่อง`; }
}

// ── ให้ AI หาข่าว: เซิร์ฟเวอร์เว็บรวบรวมหัวข้อจริง → AI คัด (AI ล่มก็ยังเห็นรายการล่าสุด) ──
async function findNow() {
  const src = st.src, f = found[src], kind = src === 'hot' ? 'news' : 'vet', q = f.q.trim(); if (f.loading) return;
  const say = (t) => { f.loading = t; if (root?.isConnected && tab === 'make' && st.step === 1 && st.src === src) { reList(); const b = $('.cs-ask [data-act=find]'); if (b) b.disabled = !!t; } };
  if (st.open) { st.open = ''; st.topic = null; reset(); }
  Object.assign(f, { items: null, err: '', note: '', where: 'all' }); say('กำลังเปิดดูเว็บต้นทาง…');
  try {
    let ai = finder.ready(), words = q, why = '';
    if (kind === 'vet' && /[ก-๙]/.test(q)) {
      try { if (!ai) throw new Error('ไม่มี AI'); words = (await finder.terms(q)).join(','); } catch (e) { console.error(e); f.err = `เว็บสัตวแพทย์เป็นภาษาอังกฤษ ต้องให้ AI แปลคำค้นก่อน แต่${ai ? writeError(e) : 'AI ใช้ได้เฉพาะในแอปจริง'} หรือพิมพ์คำอังกฤษเอง เช่น heat stroke`; return; }
    }
    const got = await findStories(kind, words);
    if (ai && got.items.length) {
      say(`เจอ ${got.items.length} หัวข้อ AI กำลังคัดเรื่องที่เหมาะกับเพจร้าน ใช้เวลาราวครึ่งนาที`);
      try { f.items = await finder.pick({ items: got.items, q, kind, today: addDay(0) }); } catch (e) { console.error(e); why = writeError(e); }
    } else if (!ai) why = 'AI ใช้ได้เฉพาะในแอปจริง';
    if (!f.items) { f.items = plainPicks(got.items, kind === 'vet' ? '' : q); f.note = `${why} ระหว่างนี้แสดงหัวข้อล่าสุดที่ยังไม่ผ่านการคัด`; }
    else if (got.failed.length) f.note = `รอบนี้เปิดไม่ได้: ${got.failed.join(', ')}`;
  } catch (e) { console.error(e); f.err = navigator.onLine === false ? 'อินเทอร์เน็ตหลุด ต่อเน็ตแล้วลองใหม่' : 'หาข่าวไม่สำเร็จ ลองใหม่อีกครั้ง หรือวางเนื้อหาเองด้านล่าง'; }
  finally { say(''); }
}
async function openStory(url) {
  const s = st, x = found[s.src].items.find((i) => i.url === url);
  if (s.open === url) { s.open = ''; s.topic = null; reset(); return stay('story', url); }
  s.open = url; s.topic = null; reset(); stay('story', url);
  let p = null; try { p = await readStory(x); } catch (e) { console.error(e); }
  if (st !== s || s.open !== url) return;
  if (!p || p.text.length < 200) { // อ่านอัตโนมัติไม่ได้ → เติมหัวข้อกับลิงก์ให้ เหลือวางเนื้อหา
    s.open = ''; s.paste = true; s.form = { ...s.form, t: x.title, org: x.org, url: x.url, text: '' };
    if (tab !== 'make' || s.step !== 1) return;
    render(); toast('อ่านเนื้อหาหน้านี้อัตโนมัติไม่ได้ กด “อ่านต้นฉบับ” แล้วคัดลอกเนื้อหามาวาง', 4500); return $('#f-text').focus();
  }
  const d = x.d || p.d;
  setTopic({ ...pasteTopic({ t: x.title, org: x.org, url: p.url, text: (d ? `วันที่เผยแพร่: ${d}\n` : '') + p.text }, s.src === 'hot'), id: url, d });
  if (tab === 'make' && s.step === 1) stay('story', url);
}

async function copyText(p) {
  const s = p.cap + (p.cmt ? '\n\n--- คอมเมนต์แรก ---\n\n' + p.cmt : '');
  try { await navigator.clipboard.writeText(s); toast('คัดลอกข้อความแล้ว'); } catch { toast('คัดลอกไม่สำเร็จ ลองเลือกข้อความเอง'); }
}
function download(url, date) { const a = document.createElement('a'); a.href = url; a.download = `PPH-โพสต์-${date}.jpg`; a.click(); toast('บันทึกรูปแล้ว'); }
async function savePost() {
  const s = st; if (s.saving) return; s.saving = true;
  try {
    const p = parts(), jpg = await renderPost(view()), id = newId(), k = s.hooks[s.hook].k;
    await commit([
      { col: 'contentPhotos', id, isNew: true, data: { id, img: jpg.full } },
      { col: 'contentPosts', id, isNew: true, data: { id, tid: s.topic.id, title: s.hookText.trim(), from: SOURCES[s.src].k, ...p, date: s.date, time: s.time, status: 'wait', thumb: jpg.thumb, by: currentUser()?.email || '' } },
    ]);
    setPref('liked', { ...prefs.liked, [k]: (prefs.liked?.[k] || 0) + 1 });
    if (st === s) { st = fresh(); tab = 'cal'; render(); scrollTo(0, 0); }
    toast(`เก็บไว้ลงวันที่ ${thDate(s.date)} แล้ว`);
  } catch (e) { console.error(e); toast('เก็บโพสต์ไม่สำเร็จ เช็กอินเทอร์เน็ตแล้วลองใหม่', 4000); } finally { s.saving = false; }
}

// ── หน้าต่างโพสต์ในปฏิทิน ──
let dlg = null, full = null;
const postOf = (id) => posts.find((p) => p.id === id);
function postHTML(p) {
  return `<div><img src="${esc(full || p.thumb)}" alt="รูปโพสต์">${p.noPhoto ? '<p class="cs-note">รูปเต็มถูกลบตามรอบแล้ว</p>' : ''}</div><div><h2>${thDate(p.date, 1)} เวลา ${esc(p.time)} น.</h2><span class="pill ${pillOf(p)[0]}">${pillOf(p)[1]}</span>
    ${p.status === 'done' ? '' : `<div class="cs-when"><input type="date" id="p-date" aria-label="เปลี่ยนวันลง" value="${esc(p.date)}"><input type="time" id="p-time" aria-label="เปลี่ยนเวลาลง" value="${esc(p.time)}"></div>`}
    <div class="txt" tabindex="0">${esc(p.cap + (p.cmt ? '\n\nคอมเมนต์แรก\n' + p.cmt : ''))}</div>
    <div class="acts">${btn('pcopy', ic('copy') + 'คัดลอกข้อความ', 'primary')}${p.noPhoto ? '' : btn('pdl', ic('download') + 'บันทึกรูป', '', full ? '' : 'disabled')}${btn('pdone', p.status === 'done' ? 'ย้อนเป็นรอโพสต์' : ic('check') + 'โพสต์แล้ว')}${btn('pdel', ic('trash') + 'ลบ', 'danger')}</div></div>`;
}
const drawDlg = () => { const p = dlg && postOf(dlg.id); if (p) dlg.box.innerHTML = postHTML(p); };
function openPost(id) {
  const p = postOf(id); if (!p) return;
  const box = document.createElement('div'); box.className = 'cs-dlg'; full = null;
  const me = (dlg = { id, box }); drawDlg(); listenTo(box);
  me.close = openModal(box, { onClose: () => { if (dlg === me) dlg = null; } }).close;
  if (!p.noPhoto) getOne('contentPhotos', id).then((x) => { if (dlg === me && x?.img) { full = x.img; drawDlg(); } }).catch((e) => { console.error(e); if (dlg === me) toast('โหลดรูปเต็มไม่สำเร็จ ปิดแล้วเปิดใหม่'); });
}
const patch = (id, data) => save('contentPosts', { id, ...data }).catch((e) => { console.error(e); toast('บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง'); });

const set = (k, act = k) => (v) => { st[k] = v; stay(act, v); };
const flip = (k) => (v) => { st[k] = st[k].includes(v) ? st[k].filter((x) => x !== v) : [...st[k], v]; if (!st.topic.isNews) setPref(k, st[k]); stay(k, v); };
const ACT = {
  tab: (v) => { tab = v; render(); },
  src: (v) => { const form = st.form; st = { ...fresh(st.date), form, src: v }; stay('src', v); if (v === 'web' && !articles) fetchList(); },
  find: findNow, story: openStory, where: (v) => { found[st.src].where = v; stay('where', v); }, tip: (v) => { found[st.src].q = v; stay('tip', v); findNow(); },
  more: () => { st.more += 10; reList(); }, reload: () => { fetchList(); reList(); },
  group: (v) => { st.group = v; st.q = ''; st.more = 8; stay('group', v); },
  topic: async (v) => {
    if (st.open === v) { st.open = ''; st.topic = null; reset(); return stay('topic', v); }
    st.open = v; st.topic = null; reset();
    if (st.src === 'shop') { setTopic(shopTopics(price()).find((t) => t.id === v)); return stay('topic', v); }
    stay('topic', v); const s = st;
    try { const t = await loadArticle(articles.find((a) => a.id === v)); if (st !== s || s.open !== v) return; setTopic({ ...t }); } catch (e) { console.error(e); if (st !== s || s.open !== v) return; s.open = ''; toast('เปิดบทความนี้ไม่ได้ ลองใหม่อีกครั้ง'); }
    if (tab === 'make' && s.step === 1) stay('topic', v);
  },
  person: (v) => { st.person = v; if (st.cta === 'promo') st.cta = 'chat'; pickPhoto(); reset(); stay('person', v); },
  style: (v) => { st.style = v; reset(); stay('style', v); },
  use: () => {
    const f = st.form, own = st.src === 'own', need = own ? [['t', 'หัวข้อ'], ['pts', 'ประเด็นอย่างน้อย 1 ข้อ']] : [['t', 'หัวข้อ'], ['org', 'ชื่อแหล่งที่มา'], ['text', 'เนื้อหา']];
    const miss = need.find(([k]) => !f[k].trim()); if (miss) { toast(`ใส่${miss[1]}ก่อน`); return $('#f-' + miss[0]).focus(); }
    if (!own && f.text.trim().length < 200) { toast('เนื้อหาสั้นเกินไป วางมาทั้งเรื่องเพื่อให้ AI สรุปได้ถูก', 3500); return $('#f-text').focus(); }
    st.open = ''; st.paste = !own; setTopic(own ? ownTopic(f) : pasteTopic(f, st.src === 'hot')); render(); $('#pasted').scrollIntoView({ block: 'start', behavior: 'smooth' });
  },
  gen: () => { if (st.hooks || st.loading) { st.step = 2; return render(1); } generate(writer.ready() && !st.topic.shop); },
  again: async () => { if (st.body !== st.gen && !(await confirmDialog('เนื้อหาที่แก้ไว้จะถูกแทนด้วยชุดใหม่ เขียนใหม่เลยไหม?', { okText: 'เขียนใหม่' }))) return; generate(true); },
  go: (v) => { st.step = +v; render(1); },
  hook: (v) => { st.hook = +v; st.hookText = st.hooks[v].x; st.step = 3; render(1); },
  links: flip('links'), contact: flip('contact'), linkAt: set('linkAt'), place: set('place'), cta: set('cta'),
  photo: set('photo'), look: set('look'), pic: set('pic'), plain: (v) => { setPref('plain', v); set('plain')(v); }, date: set('date'), time: set('time'), redraw: drawPreview,
  copy: () => copyText(parts()),
  dl: () => { const d = st.date; renderPost(view()).then((j) => download(j.full, d), () => toast('ทำรูปไม่สำเร็จ ลองเลือกรูปอื่น')); },
  save: savePost, new: (v) => { st = fresh(v); tab = 'make'; render(1); }, open: openPost,
  pcopy: () => copyText(postOf(dlg.id)), pdl: () => full && download(full, postOf(dlg.id).date),
  pdone: () => patch(dlg.id, { status: postOf(dlg.id).status === 'done' ? 'wait' : 'done' }),
  pdel: async () => {
    const { id, close } = dlg; if (!(await confirmDialog('ลบโพสต์นี้ออกจากปฏิทินใช่ไหม? ลบแล้วกู้คืนไม่ได้', { okText: 'ลบ', danger: true }))) return;
    try { await commit([{ col: 'contentPosts', id, del: true }, { col: 'contentPhotos', id, del: true }]); close(); toast('ลบโพสต์แล้ว'); } catch (e) { console.error(e); toast('ลบไม่สำเร็จ ลองใหม่อีกครั้ง'); }
  },
};
const FORM = ['t', 'pts', 'src', 'org', 'url', 'text'];
const INPUT = {
  'f-find': (v) => { found[st.src].q = v; root.querySelectorAll('[data-act=tip]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.v === v)); },
  'f-q': (v) => { st.q = v; st.more = 8; reList(); root.querySelectorAll('[data-act=group]').forEach((b) => b.setAttribute('aria-pressed', !v && b.dataset.v === st.group)); },
  'f-hook': (v) => { st.hookText = v; refreshPreview(); }, 'f-body': (v) => { st.body = v; refreshPreview(); },
  'f-head': (v) => { st.headline = v; drawPreview(); }, 'f-side': (v) => { st.side = v; drawPreview(); },
  'f-ig': (v) => { setPref('ig', v.trim().replace(/^@/, '')); const b = $('[data-act=contact][data-v=ig] .tx span'); if (b) b.textContent = CONTACT.ig.x(); refreshPreview(); },
  ...Object.fromEntries(FORM.map((k) => ['f-' + k, (v) => { st.form[k] = v; }])),
};
const CHANGE = {
  'f-date': (e) => e.value && set('date')(e.value), 'f-sort': (e) => { st.sort = e.value; reList(); },
  'p-date': (e) => e.value && patch(dlg.id, { date: e.value }), 'p-time': (e) => e.value && patch(dlg.id, { time: e.value }),
  'f-up': async (e) => { const f = e.files[0], s = st; if (!f) return; try { const url = await compressImage(f, { maxW: 1600, quality: 0.85, maxChars: 3e6 }); if (st !== s) return; s.upload = url; s.photo = 'up'; stay('photo', 'up'); } catch (err) { toast(err.message, 3500); } },
};
function listenTo(node) {
  node.addEventListener('click', (e) => { const b = e.target.closest('[data-act]'); if (b && !b.disabled) ACT[b.dataset.act](b.dataset.v); });
  node.addEventListener('input', (e) => INPUT[e.target.id]?.(e.target.value));
  node.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.id === 'f-find' && !e.isComposing) { e.preventDefault(); findNow(); } });
  node.addEventListener('toggle', (e) => { if (e.target.id === 'paste') st.paste = e.target.open; }, true);
  node.addEventListener('change', (e) => CHANGE[e.target.id]?.(e.target));
}

// ลบรูปเต็มของโพสต์ที่ลงไปนานแล้ว ครั้งเดียวต่อการเปิดแอป
async function purge() {
  if (purged) return; purged = true; const cut = addDay(-KEEP_PHOTO_DAYS);
  for (const p of posts.filter((x) => x.status === 'done' && !x.noPhoto && x.date < cut)) {
    try { await remove('contentPhotos', p.id); await save('contentPosts', { id: p.id, noPhoto: true }); } catch (e) { console.error(e); return; }
  }
}

const css = (href) => new Promise((ok) => {
  if (document.querySelector(`link[href="${href}"]`)) return ok();
  const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = href; l.onload = l.onerror = ok; document.head.append(l);
});
let ready = null;
export function renderStudio(container) {
  off?.(); off = null;
  const mine = (root = document.createElement('div')); container.append(mine); listenTo(mine);
  // Mitr = ฟอนต์พาดหัวบนรูป ใช้เฉพาะหน้านี้ · โหลดไม่ได้ก็ใช้ Noto Sans Thai แทน
  css('https://fonts.googleapis.com/css2?family=Mitr:wght@500;600&display=swap').then(() => { if (mine.isConnected) drawPreview(); });
  (ready ??= css('css/studio.css')).then(() => {
    if (!mine.isConnected) return;
    render(); if (!articles) fetchList();
    off = listen('contentPosts', (rows) => {
      posts = rows; postsErr = ''; if (!mine.isConnected) { off?.(); return; }
      drawDlg(); purge();
      if (tab === 'cal') render(); else { const b = $('[data-act=tab][data-v=cal]'), n = posts.filter((p) => p.status !== 'done').length; if (b) b.textContent = `ปฏิทินโพสต์${n ? ` (${n})` : ''}`; }
    }, { orderBy: null, synced: true, where: [['date', '>=', addDay(-SHOW_DAYS)]], onError: (e) => { console.error(e); postsErr = 'เปิดปฏิทินไม่ได้ เช็กอินเทอร์เน็ตแล้วเปิดหน้านี้ใหม่'; if (mine.isConnected && tab === 'cal') render(); } });
  });
}
