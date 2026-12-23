// ═══════════════════════════════════════════════════════════════
// studio-source.js — แหล่งเรื่องของสตูดิโอ: อ่านบทความสดจาก perfectbkk.com/blog แล้วแปลงเป็น "หัวข้อโพสต์"
//   บทความใหม่ขึ้นเว็บเมื่อไหร่ เห็นในแอปเลย ไม่ต้องอัปแอป
//   เว็บต้องส่งหัว Access-Control-Allow-Origin (ไฟล์ public/blog/.htaccess ในโปรเจกต์เว็บ)
//   ข่าว/บทความสัตวแพทย์จากเว็บอื่น อ่านผ่านเซิร์ฟเวอร์เว็บร้าน (pet-news.js ในโปรเจกต์เว็บ)
// หัวข้อโพสต์ = { id, t, sum, src:[], url, ref, full: ข้อความต้นทางทั้งหมด, img: ข้อความบนรูป, st: {สไตล์: ร่างสำรอง}, … }
// ═══════════════════════════════════════════════════════════════
import { SHOP, fillPrice, articleBodies, clip } from './studio-text.js';

export const SITE = 'https://perfectbkk.com/';
const BLOG = SITE + 'blog/';
const txt = (n) => (n?.textContent || '').replace(/\s+/g, ' ').trim();
const okUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : '');

async function page(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error('เปิดหน้าเว็บไม่ได้ ' + r.status);
  return new DOMParser().parseFromString(await r.text(), 'text/html');
}

let index = null;
// รายการบทความทั้งหมด เรียงใหม่ → เก่า
export function loadArticles() {
  return (index ??= page(BLOG + 'index.html').then((d) => {
    const l = [...d.querySelectorAll('a.card[href$=".html"]')].map((a) => ({
      id: a.getAttribute('href').replace(/\.html$/, ''), t: txt(a.querySelector('h2,h3')), sum: txt(a.querySelector('p')),
      cover: new URL(a.querySelector('img')?.getAttribute('src') || '', BLOG).href,
    })).filter((a) => /^\d{4}-\d{2}-\d{2}-[\w-]+$/.test(a.id) && a.t).map((a) => ({ ...a, d: a.id.slice(0, 10) }));
    if (!l.length) throw new Error('ไม่พบบทความในหน้ารวม');
    return l.sort((x, y) => y.d.localeCompare(x.d));
  }).catch((e) => { index = null; throw e; }));
}

const topics = {};
export function loadArticle(a) {
  return (topics[a.id] ??= page(`${BLOG}${a.id}.html`).then((d) => {
    const art = d.querySelector('article'); if (!art) throw new Error('อ่านบทความนี้ไม่ได้');
    // แบ่งเป็นช่วงตาม h2 · ตัดช่วงแหล่งอ้างอิงและช่วงโฆษณาร้านออกจากเนื้อหาที่จะเอาไปเขียน
    const parts = [{ h: '', nodes: [] }];
    for (const n of art.children) (n.tagName === 'H2' ? parts.push({ h: txt(n), nodes: [] }) : parts.at(-1).nodes.push(n));
    const ref = parts.find((p) => /แหล่งอ้างอิง/.test(p.h));
    const refs = (ref ? ref.nodes : []).flatMap((n) => [...n.querySelectorAll('a[href]')]).map((x) => [txt(x), okUrl(x.getAttribute('href'))]);
    const use = parts.filter((p) => p !== ref && !(p.h && /Perfect Pet House|ฝากน้อง|พาน้องมา/.test(p.h + p.nodes.map(txt).join(' '))));
    const secs = use.filter((p) => p.h).map((p) => [
      p.h.replace(/^\d+[.)]\s*/, '').replace(/\p{Extended_Pictographic}|\uFE0F/gu, '').trim(),
      p.nodes.filter((n) => n.tagName === 'P').map(txt).slice(0, 2),
      p.nodes.flatMap((n) => [...n.querySelectorAll('li')]).map(txt).slice(0, 6),
    ]);
    let pts = use.flatMap((p) => p.nodes).flatMap((n) => [...n.querySelectorAll('li > strong:first-child')]).map((x) => [txt(x).replace(/:$/, ''), '']).slice(0, 4);
    if (pts.length < 3) pts = secs.map((s) => [s[0].replace(/\s*\([^)]*\)/g, ''), '']).slice(0, 4);
    const crumb = txt(d.querySelector('.crumb')).split('›').pop().trim();
    const cr = txt(d.querySelector('.cover + p')).replace(/^ภาพประกอบ:\s*/, '');
    const body = { x: a.sum, p1: use[0].nodes.filter((n) => n.tagName === 'P').map(txt)[0] || '', pts, secs, health: !/Groom|ฝากเลี้ยง/.test(crumb) };
    const title = a.t.replace(/\s*[—–]\s*/g, ' ');
    return {
      id: a.id, t: title, sum: a.sum, tags: crumb, cover: a.cover, cr, url: `${BLOG}${a.id}.html`, a: body, st: articleBodies(body),
      src: [...new Set(refs.map((r) => r[0].split(/\s[—–|-]\s/).pop().trim()).filter(Boolean))], refs: refs.filter((r) => r[1]), img: clip(title, 46),
      full: use.map((p) => [p.h, ...p.nodes.map((n) => (n.querySelector('li') ? [...n.querySelectorAll('li')].map((x) => '- ' + txt(x)).join('\n') : txt(n)))].filter(Boolean).join('\n')).join('\n\n'),
    };
  }).catch((e) => { delete topics[a.id]; throw e; }));
}

// ภาพบทความใช้กับเพจร้านได้ไหม: ร้านเป็นธุรกิจ และเราวางตัวหนังสือทับ จึงตัดสัญญา NC (ห้ามใช้เชิงพาณิชย์) และ ND (ห้ามดัดแปลง)
export const coverOk = (t) => !!t.cr && !/\bN[CD]\b/.test(t.cr);

export const shopTopic = (s, price) => {
  const f = (x) => fillPrice(x, price), hooks = s.hooks.map(([k, x]) => [k, f(x)]);
  const st = { news: f(s.body), qa: f(s.qa), story: f(s.story) };
  return { id: s.id, t: s.t, sum: st.news, person: s.person, photo: s.photo, shop: 1, src: [], url: '', cr: '', img: s.img, hooks, st, full: [st.news, st.qa, st.story, ...hooks.map((h) => h[1])].join('\n\n') };
};
export const shopTopics = (price) => SHOP.map((s) => shopTopic(s, price));

export function ownTopic(o) {
  const lines = o.pts.split('\n').map((x) => x.trim()).filter(Boolean), t = o.t.trim(), many = lines.length > 1;
  return {
    id: 'own', t, sum: lines.join(' '), own: 1, src: o.src.trim() ? [o.src.trim()] : [], url: '', cr: '', img: clip(t, 46), full: t + '\n' + lines.join('\n'),
    a: { x: lines[0] || '', p1: lines[0] || '', pts: lines.map((x) => [x, '']), secs: [] },
    st: { howto: many && lines.map((x, i) => `ขั้นที่ ${i + 1} ${x}`).join('\n\n'), news: lines.map((x, i) => `${i + 1}. ${x}`).join('\n'), check: many && lines.map((x) => '□ ' + x).join('\n'), story: lines.join('\n\n') },
  };
}

// ข่าว/บทความสัตวแพทย์ที่วางมา · ไม่มีร่างสำรอง เพราะจะกลายเป็นคัดลอกต้นฉบับ (ต้องให้ AI เรียบเรียงเท่านั้น)
export function pasteTopic(o, isNews) {
  const t = o.t.trim();
  return { id: 'paste', t, sum: o.text.slice(0, 1500), paste: 1, isNews, src: [o.org.trim()], url: '', ref: okUrl(o.url.trim()), cr: '', img: clip(t, 46), full: o.text.trim(), st: { howto: 1, news: 1, check: 1, qa: 1, story: 1 } };
}

// ── หาข่าวและบทความจากเว็บอื่น ──
const NEWS = SITE + 'api/pet-news';
async function api(url) {
  const r = await fetch(url);
  const j = /json/.test(r.headers.get('content-type') || '') ? await r.json() : null; // เซิร์ฟเวอร์ยังไม่มีตัวหาข่าว จะได้หน้าแรกของเว็บกลับมาแทน
  if (!r.ok || !j) throw new Error('หาข่าวไม่สำเร็จ ' + r.status + ' ' + (j?.error || ''));
  return j;
}
// kind: 'news' | 'vet' → { items: [{ t, url, org, d, th, sum }], failed: [] }
export const findStories = (kind, q = '') => api(`${NEWS}?kind=${kind}&q=${encodeURIComponent(q)}`);
export const readStory = async (it) => { const p = await api(`${NEWS}/read?u=${encodeURIComponent(it.url)}`); return { ...readable(p.html), url: okUrl(p.url) || it.url }; };

const TH_MONTH = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
// แกะเฉพาะเนื้อบทความออกจากหน้าเว็บ → { text, d: วันที่เผยแพร่ หรือ '' }
export function readable(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  let d = doc.querySelector('meta[property="article:published_time"]')?.content || html.match(/"datePublished"\s*:\s*"([^"]+)"/)?.[1] || '';
  // Dogilike: วันที่ของเรื่องนี้อยู่หน้า "·" วันที่อื่นในหน้าเป็นของเรื่องแนะนำ
  const th = !d && doc.body.textContent.match(new RegExp(`(\\d{1,2})\\s+(${TH_MONTH.join('|')})\\s+(25\\d\\d)\\s*·`));
  if (th) d = `${th[3] - 543}-${String(TH_MONTH.indexOf(th[2]) + 1).padStart(2, '0')}-${th[1].padStart(2, '0')}`;
  doc.querySelectorAll('script,nav,header,footer,aside,form,button,select,figcaption,[role=navigation],[aria-hidden=true]').forEach((n) => n.remove());
  doc.querySelectorAll('br').forEach((n) => n.replaceWith('\n'));
  const linky = (n) => { const all = txt(n).length; return all && [...n.querySelectorAll('a')].reduce((s, a) => s + txt(a).length, 0) / all > 0.5; };
  // ให้คะแนนกล่องจากข้อความย่อหน้าที่อยู่ข้างใน กล่องแม่ได้ครึ่งหนึ่ง ปู่ได้หนึ่งในสี่ แล้วเลือกกล่องคะแนนสูงสุด
  const score = new Map(), add = (n, v) => n && score.set(n, (score.get(n) || 0) + v);
  for (const n of doc.body.querySelectorAll('p,li,h2,h3,div,td')) {
    const own = n.matches('div,td') ? [...n.childNodes].filter((c) => c.nodeType === 3 || /^(SPAN|B|STRONG|EM|I|FONT)$/.test(c.nodeName)).map(txt).join(' ') : txt(n);
    if (own.length < 40 || linky(n)) continue;
    let up = n.matches('div,td') ? n : n.parentElement; for (let v = own.length; up && up !== doc.documentElement && v > 9; v /= 2, up = up.parentElement) add(up, v);
  }
  let box = [...score].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!box) return { text: '', d: d.slice(0, 10) };
  // เนื้อหาถูกหั่นเป็นหลายกล่องหน้าตาเดียวกัน (มีโฆษณาคั่น) → ใช้กล่องที่ครอบทั้งหมด · กล่องข้าง ๆ ที่หน้าตาต่างกันมักเป็นข่าวอื่น ไม่เอา
  if (box.className && [...box.parentElement.children].some((n) => n !== box && n.className === box.className && !linky(n) && txt(n).length > 200)) box = box.parentElement;
  // ย่อหน้านำกับคำโปรยมักอยู่นอกกล่องเนื้อหา → เก็บมาไว้ข้างหน้า
  const lead = [doc.querySelector('meta[name=description]')?.content || ''];
  for (let n = box.previousElementSibling; n; n = n.previousElementSibling) if (!linky(n)) lead.splice(1, 0, ...(n.matches('p') ? [n] : [...n.querySelectorAll('p')]).map(txt).filter((x) => x.length > 60));
  box.querySelectorAll('ul,ol,div,section').forEach((n) => { if (n.isConnected && linky(n)) n.remove(); });
  box.querySelectorAll('p,li,h1,h2,h3,h4,div,tr,section').forEach((n) => { n.prepend('\n'); n.append('\n'); });
  const lines = [...lead, ...box.textContent.split('\n')].map((x) => x.replace(/\s+/g, ' ').trim()).filter((x) => x.length > 1);
  return { text: [...new Set(lines)].join('\n').slice(0, 14000), d: /^\d{4}-\d\d-\d\d/.test(d) ? d.slice(0, 10) : '' };
}
