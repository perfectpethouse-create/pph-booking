// ═══════════════════════════════════════════════════════════════
// studio-source.js — แหล่งเรื่องของสตูดิโอ: อ่านบทความสดจาก perfectbkk.com/blog แล้วแปลงเป็น "หัวข้อโพสต์"
//   บทความใหม่ขึ้นเว็บเมื่อไหร่ เห็นในแอปเลย ไม่ต้องอัปแอป
//   เว็บต้องส่งหัว Access-Control-Allow-Origin (ไฟล์ public/blog/.htaccess ในโปรเจกต์เว็บ)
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
