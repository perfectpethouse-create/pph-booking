// ═══════════════════════════════════════════════════════════════
// studio-draw.js — วาดรูปโพสต์ 1080×1350 ลง canvas (สตูดิโอคอนเทนต์)
//   รูปจาก perfectbkk.com ต้องโหลดแบบ crossOrigin ไม่งั้นบันทึก canvas เป็นไฟล์ไม่ได้
// ═══════════════════════════════════════════════════════════════
import { isStock } from './studio-text.js';

const LOGO = 'icons/logo.png';
// จุดกลางภาพแนวตั้งตอนครอป (0 = บนสุด, 1 = ล่างสุด) สำหรับรูปที่น้องไม่ได้อยู่กลางภาพ
const FOCUS = { 'dog-cozy-main': 1, 'dog-cozy-3': 0.75, 'dog-deluxe-4': 1 };
// [ชื่อ, พื้น, ตัวอักษร, ลายเท้า]
export const PLAIN = { cream: ['ครีม', '#FFF1DF', '#2B2320', '#F8DDBB'], orange: ['ส้ม', '#C94D07', '#FFFFFF', '#B54404'], green: ['เขียว', '#1F5B45', '#FFFFFF', '#1A4E3B'], blue: ['ฟ้า', '#D9E9F5', '#1D3346', '#BFD8EA'] };

const cache = {};
export const load = (src) => (cache[src] ??= new Promise((ok, no) => {
  const i = new Image(); i.crossOrigin = 'anonymous';
  i.onload = () => ok(i); i.onerror = () => { delete cache[src]; no(new Error('โหลดรูปไม่สำเร็จ')); };
  i.src = src;
}));

function wrap(c, text, max) {
  const lines = [];
  for (const raw of text.split('\n')) {
    let cur = '';
    const seg = window.Intl?.Segmenter ? [...new Intl.Segmenter('th', { granularity: 'word' }).segment(raw)].map((x) => x.segment) : [...raw];
    for (const w of seg) { if (cur && c.measureText(cur + w).width > max) { lines.push(cur.trim()); cur = w.trimStart(); } else cur += w; }
    if (cur.trim()) lines.push(cur.trim());
  }
  return lines;
}
export async function drawPost(cv, s) {
  const key = (cv._k = Symbol()), [im, logo] = await Promise.all([load(s.pic === 'plain' ? LOGO : s.src), load(LOGO)]);
  await Promise.all([document.fonts.load('700 80px "Noto Sans Thai"', 'กA'), document.fonts.load('600 30px "Noto Sans Thai"', 'กA'), document.fonts.load('600 80px "Mitr"', 'กA'), document.fonts.load('500 32px "Mitr"', 'กA')]).catch(() => {});
  if (cv._k !== key) return;
  const W = 1080, H = 1350, c = cv.getContext('2d'), F = '"Noto Sans Thai", -apple-system, sans-serif';
  cv.width = W; cv.height = H;
  const cover = (x, y, w, h, fy = FOCUS[s.photo] ?? 0.42) => { const k = Math.max(w / im.width, h / im.height), sw = w / k, sh = h / k; c.drawImage(im, (im.width - sw) / 2, (im.height - sh) * fy, sw, sh, x, y, w, h); };
  const fit = (max, maxLines, size) => { let L; do { c.font = `700 ${size}px ${F}`; L = wrap(c, s.headline || ' ', max); size -= 4; } while ((L.length > maxLines) && size > 44); return { L, size: size + 4 }; };
  const text = (L, size, x, y) => L.forEach((t, i) => c.fillText(t, x, y + i * size * 1.36));
  const sign = (x, y, color) => { const lh = 74, lw = lh * logo.width / logo.height; c.drawImage(logo, x, y - lh / 2, lw, lh); c.fillStyle = color; c.textBaseline = 'middle'; c.font = `700 32px ${F}`; c.fillText('Perfect Pet House', x + lw + 18, y - 17); c.font = `500 26px ${F}`; c.fillText('วัชรพล รามอินทรา', x + lw + 18, y + 23); };
  c.textBaseline = 'alphabetic';
  if (s.pic === 'plain') {
    const [bg, ink, soft] = PLAIN[s.plain].slice(1), { L, size } = fit(W - 160, 6, 128), th = L.length * size * 1.36; c.fillStyle = bg; c.fillRect(0, 0, W, H);
    c.save(); c.translate(W - 190, H - 330); c.rotate(-0.32); c.fillStyle = soft; for (const [x, y, rx, ry] of [[0, 70, 150, 122], [-178, -62, 58, 80], [-66, -150, 62, 86], [66, -150, 62, 86], [178, -62, 58, 80]]) { c.beginPath(); c.ellipse(x, y, rx, ry, x / 520, 0, 7); c.fill(); } c.restore();
    c.fillStyle = ink; text(L, size, 80, Math.max(96, (H - 250 - th) * 0.42) + size * 0.92); c.fillStyle = '#FFF8F0'; c.beginPath(); c.roundRect(60, H - 156, 452, 106, 53); c.fill(); sign(88, H - 103, '#2B2320');
    if (s.topic.isNews && s.topic.src[0]) { c.font = `500 27px ${F}`; c.fillStyle = ink; c.textAlign = 'right'; c.fillText('ที่มา: ' + s.topic.src[0], W - 60, H - 103); c.textAlign = 'left'; }
  } else if (s.look === 'news') {
    const N = `"Mitr", ${F}`, dark = '#1D0D05', foot = 92, L = [], rows = (s.headline || ' ').split('\n').filter((x) => x.trim());
    const size = (t, max, min) => { let z = max; do { c.font = `600 ${z}px ${N}`; z -= 2; } while (c.measureText(t).width > W - 96 && z > min); return z + 2; };
    if (rows.length) { const z = size(rows[0], 92, 58); c.font = `600 ${z}px ${N}`; wrap(c, rows[0], W - 96).forEach((t) => L.push([t, z, '#FFFFFF'])); }
    if (rows.length > 1) { const z = Math.min(L[0][1], ...rows.slice(1).map((t) => size(t, 78, 50))); c.font = `600 ${z}px ${N}`; rows.slice(1).forEach((row) => wrap(c, row, W - 96).forEach((t) => L.push([t, z, '#FFC773']))); }
    const th = L.reduce((n, x) => n + x[1] * 1.42, 0), tag = s.topic.isNews ? 78 : 0, top = H - foot - th - tag, ph = Math.min(H, top + 170);
    c.fillStyle = dark; c.fillRect(0, 0, W, H); cover(0, 0, W, ph); const g = c.createLinearGradient(0, top - 250, 0, ph); g.addColorStop(0, 'rgba(29,13,5,0)'); g.addColorStop(0.62, 'rgba(29,13,5,.86)'); g.addColorStop(1, dark); c.fillStyle = g; c.fillRect(0, top - 250, W, ph - top + 251);
    c.textAlign = 'center'; if (tag) { c.font = `500 32px ${N}`; const w = c.measureText('ข่าวหมาแมว').width + 52; c.fillStyle = '#D95F1E'; c.beginPath(); c.roundRect((W - w) / 2, top - 6, w, 58, 29); c.fill(); c.fillStyle = '#fff'; c.textBaseline = 'middle'; c.fillText('ข่าวหมาแมว', W / 2, top + 24); c.textBaseline = 'alphabetic'; }
    let y = top + tag; for (const [t, z, col] of L) { c.font = `600 ${z}px ${N}`; c.fillStyle = col; c.fillText(t, W / 2, y + z * 1.06); y += z * 1.42; }
    c.font = `500 27px ${F}`; c.fillStyle = 'rgba(255,248,240,.82)'; c.fillText(s.topic.isNews && s.topic.src[0] ? 'ที่มา: ' + s.topic.src[0] : 'Perfect Pet House · วัชรพล รามอินทรา', W / 2, H - 36);
    if (s.side.trim()) { c.font = `500 36px ${N}`; c.shadowColor = 'rgba(0,0,0,.75)'; c.shadowBlur = 16; c.fillStyle = '#fff'; wrap(c, s.side, 310).slice(0, 4).forEach((t, i) => c.fillText(t, W - 190, 430 + i * 52)); c.shadowBlur = 0; c.shadowColor = 'transparent'; }
    c.textAlign = 'left'; c.fillStyle = '#FFF8F0'; c.beginPath(); c.roundRect(70, -10, 176, 196, [0, 0, 88, 88]); c.fill(); const lh = 118, lw = lh * logo.width / logo.height; c.drawImage(logo, 158 - lw / 2, 34, lw, lh);
  } else if (s.look === 'band') {
    const { L, size } = fit(W - 140, 4, 92), th = L.length * size * 1.36, ph = th + 226;
    cover(0, 0, W, H - ph + 40); c.fillStyle = '#FFF8F0'; c.beginPath(); c.roundRect(0, H - ph, W, ph + 60, 48); c.fill();
    c.fillStyle = '#2B2320'; text(L, size, 70, H - ph + 62 + size * 0.92); sign(70, H - 78, '#4E423B');
  } else if (s.look === 'full') {
    cover(0, 0, W, H); const g = c.createLinearGradient(0, H * 0.35, 0, H); g.addColorStop(0, 'rgba(25,14,6,0)'); g.addColorStop(0.55, 'rgba(25,14,6,.68)'); g.addColorStop(1, 'rgba(25,14,6,.9)'); c.fillStyle = g; c.fillRect(0, 0, W, H);
    const { L, size } = fit(W - 140, 4, 100), th = L.length * size * 1.36; c.fillStyle = '#fff'; text(L, size, 70, H - 172 - th + size * 0.92);
    c.fillStyle = '#FFF8F0'; c.beginPath(); c.roundRect(50, H - 142, 452, 106, 53); c.fill(); sign(78, H - 89, '#2B2320');
  } else {
    c.fillStyle = '#C94D07'; c.fillRect(0, 0, W, H); const { L, size } = fit(W - 140, 3, 96), th = L.length * size * 1.36; c.fillStyle = '#fff'; text(L, size, 70, 78 + size * 0.92);
    const y = 78 + th + 34, h = H - y - 166; c.save(); c.beginPath(); c.roundRect(50, y, W - 100, h, 40); c.clip(); cover(50, y, W - 100, h); c.restore();
    c.fillStyle = '#FFF8F0'; c.beginPath(); c.roundRect(50, H - 134, 452, 104, 52); c.fill(); sign(78, H - 82, '#2B2320');
  }
  const mark = isStock(s) || (s.topic.isNews && s.pic === 'shop') ? 'ภาพประกอบ' : '';
  if (mark) {
    const ty = s.look === 'frame' ? H - 82 : 58; c.font = `600 26px ${F}`; c.textBaseline = 'middle'; const w = c.measureText(mark).width + 44;
    c.fillStyle = 'rgba(25,14,6,.62)'; c.beginPath(); c.roundRect(W - w - 40, ty - 26, w, 52, 26); c.fill(); c.fillStyle = '#fff'; c.fillText(mark, W - w - 18, ty + 1);
  }
}

// s.src = ที่อยู่รูปที่เลือก · คืนรูปเต็ม + รูปเล็กสำหรับปฏิทิน (jpeg data URL)
export async function renderPost(s) {
  const cv = document.createElement('canvas'); await drawPost(cv, s);
  const t = document.createElement('canvas'); t.width = 160; t.height = 200; t.getContext('2d').drawImage(cv, 0, 0, 160, 200);
  let q = 0.88, full = cv.toDataURL('image/jpeg', q);
  while (full.length > 900 * 1024 && q > 0.5) { q -= 0.1; full = cv.toDataURL('image/jpeg', q); } // Firestore รับเอกสารละไม่เกิน 1 MB
  return { full, thumb: t.toDataURL('image/jpeg', 0.75) };
}
