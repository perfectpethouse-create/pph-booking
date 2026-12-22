// ═══════════════════════════════════════════════════════════════
// mileage-doc.js — ชุดเอกสารเบิกค่าน้ำมัน (แนบใบสำคัญจ่ายของบริษัท) + ร่างระเบียบ/หนังสืออนุญาต
// รับข้อมูล "ภาพนิ่ง" ของใบเบิก (snapshot) ไม่อ่านฐานข้อมูลเอง → พิมพ์ซ้ำกี่ครั้งก็ได้เลขเดิม
// ═══════════════════════════════════════════════════════════════
import { el, escapeHtml as esc } from './ui.js';
import { bahtText, daysLabel, monthLabel, shortDate, tripKm } from './mileage-calc.js';

const nf = (n, p = 0) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: p, maximumFractionDigits: Math.max(p, p ? 3 : 0) });
const money = (n) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const chunk = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
const kv = (rows) => `<table class="fc-kv"><tbody>${rows.map(r => `<tr><td>${r[0]}</td><td>${r[1]}</td></tr>`).join('')}</tbody></table>`;

function head(co, right) {
  return `<div class="fc-hd"><div><b>${esc(co.name)}</b><br>ที่อยู่: ${esc(co.addr)}<br>เลขประจำตัวผู้เสียภาษี: ${esc(co.tax)}${co.tel ? ` โทร: ${esc(co.tel)}` : ''}</div><div class="fc-r">${right}</div></div>`;
}
function signs(list) {
  return `<div class="fc-sg">${list.map(([name, role]) => `<div><i></i>(${name ? esc(name) : '.'.repeat(38)})<br>${role}<br>วันที่ ......./......./.......</div>`).join('')}</div>`;
}
function photo(src, alt) {
  return src ? `<img src="${esc(src)}" alt="${alt}">` : '<div class="fc-noimg">โหลดรูปไม่ได้</div>';
}

function sheet(pages, { draft, zoomBase = 830 } = {}) {
  const root = el('div', { class: 'fc-doc' });
  // จอมือถือ: ย่อทั้งแผ่นให้พอดีจอ (ตอนพิมพ์ CSS รีเซ็ตกลับเป็นขนาดจริง)
  root.style.zoom = Math.min(1, window.innerWidth / zoomBase);
  root.innerHTML = pages.map((html, i) => `<section class="fc-pg">${draft ? '<div class="fc-wm" aria-hidden="true">ฉบับร่าง</div>' : ''}${html.replace('{{page}}', `แผ่นที่ ${i + 1} / ${pages.length}`)}</section>`).join('');
  return root;
}

// claim: { id, month, issuedDate, company, vehicle, trips, receipts, calc, status } · photos: Map(id รูป → data URL)
export function buildClaimSheet(claim, photos, { draft = false } = {}) {
  const { company: co, vehicle: v, trips, receipts, calc: c } = claim;
  const no = draft ? 'ยังไม่ออกเลข' : esc(claim.id);
  const who = esc(v.who);
  const attach = head(co, `แนบใบเบิก ${no}<br>{{page}}`);
  const pages = [];

  pages.push(`${head(co, `เลขที่: ${no}<br>วันที่: ${shortDate(claim.issuedDate)}<br>{{page}}`)}
    <h1>ใบเบิกค่าน้ำมันรถยนต์ส่วนตัว</h1>
    ${claim.status === 'void' ? '<p class="fc-void">ยกเลิกแล้ว ห้ามใช้เบิก</p>' : ''}
    ${kv([['ผู้เบิก', who], ['ตำแหน่ง', esc(v.pos)], ['ชื่อเจ้าของรถตามทะเบียน', esc(v.carOwner)], ['หมายเลขทะเบียนรถ', esc(v.plate)],
      ['วันที่ใช้รถที่ขอเบิก', daysLabel(claim.month, trips)], ['อ้างอิงใบสำคัญจ่ายเลขที่', 'PV-........................']])}
    <h3>การคำนวณ</h3>
    <table><thead><tr><th>รายการ</th><th>ที่มา</th><th>จำนวน</th></tr></thead><tbody>
    ${[['1. ระยะทางที่ใช้ปฏิบัติงาน', `บันทึกการเดินทาง ${trips.length} เที่ยว`, `${nf(c.km)} กม.`],
      ['2. น้ำมันที่ใช้กับงาน', `ข้อ 1 ÷ ${esc(v.kmpl)} กม./ลิตร`, `${money(c.used)} ลิตร`],
      ['3. ราคาน้ำมันเฉลี่ย', `ใบเสร็จ ${receipts.length} ใบ: ${money(c.paid)} บาท ÷ ${nf(c.liters, 2)} ลิตร`, `${money(c.avg)} บาท/ลิตร`],
      ['4. ค่าน้ำมันส่วนที่ใช้กับงาน', 'ข้อ 2 × ข้อ 3', `${money(c.raw)} บาท`],
      c.claimed
        ? ['5. ยอดใบเสร็จที่เหลือให้เบิก (เพดาน)', `ใบเสร็จรวม ${money(c.paid)} บาท − เบิกแล้ว ${money(c.claimed)} บาท (${esc((claim.prior || []).join(', '))})`, `${money(c.cap)} บาท`]
        : ['5. ยอดจ่ายจริงตามใบเสร็จ (เพดาน)', 'รวมใบเสร็จทุกใบ', `${money(c.paid)} บาท`],
    ].map(r => `<tr><td>${r[0]}</td><td>${r[1]}</td><td class="n">${r[2]}</td></tr>`).join('')}
    <tr><td colspan="2"><b>จำนวนเงินที่ขอเบิก</b> (ยอดที่น้อยกว่าระหว่างข้อ 4 และข้อ 5)</td><td class="n"><b>${money(c.pay)} บาท</b></td></tr>
    </tbody></table>
    <p class="fc-right">(${bahtText(c.pay)})</p>
    <p>ข้าพเจ้าขอรับรองว่าค่าน้ำมันข้างต้นจ่ายไปโดยสุจริต ตามความจำเป็น เฉพาะในการปฏิบัติงานตามหน้าที่ให้บริษัท และได้จ่ายไปทั้งหมดเพื่อการนั้น</p>
    <p>เอกสารแนบ: บันทึกการเดินทาง · รูปเลขไมล์ก่อนและหลัง ${trips.length} เที่ยว · ใบเสร็จค่าน้ำมัน ${receipts.length} ใบ</p>
    ${signs([[v.who, 'ผู้เบิก'], ['', 'ผู้ตรวจสอบ'], ['', 'ผู้อนุมัติ']])}`);

  const LOG = 11;
  chunk(trips, LOG).forEach((g, i, all) => {
    const last = i === all.length - 1;
    pages.push(`${attach}<h1>บันทึกการเดินทางและการอนุญาตใช้รถ</h1>
      <p>เจ้าของรถ: ${esc(v.carOwner)} · ทะเบียน: ${esc(v.plate)} · ${monthLabel(claim.month)}</p>
      <table class="fc-log"><thead><tr><th>ลำดับ</th><th>วันที่</th><th>จาก</th><th>ไป</th><th>วัตถุประสงค์</th><th>ไมล์ก่อน</th><th>ไมล์หลัง</th><th>กม.</th><th>ผลอนุมัติ</th></tr></thead><tbody>
      ${g.map((t, j) => `<tr><td class="c">${i * LOG + j + 1}</td><td class="c">${shortDate(t.date)}</td><td>${esc(t.from)}</td><td>${esc(t.to)}</td><td>${esc(t.why)}</td><td class="n">${nf(t.start)}</td><td class="n">${nf(t.end)}</td><td class="n">${nf(tripKm(t))}</td><td class="c">อนุมัติ</td></tr>`).join('')}
      ${last ? `<tr><td colspan="7" class="n"><b>รวมระยะทางปฏิบัติงาน</b></td><td class="n"><b>${nf(c.km)}</b></td><td></td></tr>` : ''}</tbody></table>
      ${last ? signs([[v.who, 'ผู้เดินทาง'], ['', 'ผู้ตรวจสอบ'], ['', 'ผู้อนุญาตให้เดินทาง']]) : ''}`);
  });

  chunk(trips, 3).forEach((g, i) => pages.push(`${attach}<h1>รูปเลขไมล์ก่อนและหลังเดินทาง</h1>
    ${g.map((t, j) => `<div class="fc-ev"><b>เที่ยวที่ ${i * 3 + j + 1}</b> · ${shortDate(t.date)} · ${esc(t.why)} · ${nf(tripKm(t))} กม.
      <div class="fc-two"><div>${photo(photos.get(`${t.id}_start`), 'ไมล์ก่อน')}ก่อนเดินทาง: ${nf(t.start)}</div><div>${photo(photos.get(`${t.id}_end`), 'ไมล์หลัง')}หลังเดินทาง: ${nf(t.end)}</div></div></div>`).join('')}`));

  chunk(receipts, 2).forEach((g, i) => pages.push(`${attach}<h1>ใบเสร็จค่าน้ำมัน</h1>
    ${g.map((r, j) => `<div class="fc-ev fc-slip"><b>ใบที่ ${i * 2 + j + 1}</b> · ${shortDate(r.date)} · เลขที่ ${esc(r.no)} · ${esc(r.station)}<br>${nf(r.liters, 2)} ลิตร × ${money(r.price)} บาท · จ่ายจริง ${money(r.amount)} บาท
      ${photo(photos.get(`${r.id}_slip`), 'ใบเสร็จ')}</div>`).join('')}`));

  return sheet(pages, { draft });
}

// เอกสารที่ทำครั้งเดียว: ระเบียบบริษัท + หนังสืออนุญาตรายคัน (ร่างให้สำนักงานบัญชีตรวจก่อนลงนาม)
export function buildPolicySheet(co, v) {
  const h = head(co, 'ฉบับร่าง<br>{{page}}');
  const dots = '................................................';
  return sheet([`${h}<h1>ระเบียบการเบิกค่าน้ำมันรถยนต์ส่วนตัว</h1>
    <p>เพื่อให้การเบิกค่าน้ำมันรถยนต์ส่วนตัวที่ใช้ปฏิบัติงานให้บริษัทเป็นไปโดยสุจริต ตามความจำเป็น และตรวจสอบได้ บริษัทกำหนดระเบียบดังนี้</p>
    <ol>${[
      ['ผู้มีสิทธิเบิก', 'กรรมการและพนักงานที่ได้รับหนังสืออนุญาตให้ใช้รถยนต์ส่วนตัวปฏิบัติงานจากบริษัท'],
      ['การเดินทางที่เบิกได้', 'เฉพาะการเดินทางเพื่อปฏิบัติงานตามหน้าที่ ไม่รวมการเดินทางระหว่างที่พักกับที่ทำงานและการใช้ส่วนตัว'],
      ['การบันทึก', 'ทุกเที่ยวต้องบันทึกวันที่ ต้นทาง ปลายทาง วัตถุประสงค์ เลขไมล์ก่อนและหลังเดินทาง พร้อมรูปถ่ายหน้าปัด'],
      ['การอนุญาต', 'ทุกเที่ยวต้องได้รับอนุมัติจากผู้มีอำนาจก่อนนำมารวมเบิก'],
      ['หลักฐานการจ่าย', 'ต้องแนบใบเสร็จรับเงินค่าน้ำมันที่ระบุชื่อเจ้าของรถและหมายเลขทะเบียนรถให้ชัดเจน'],
      ['วิธีคำนวณ', 'ระยะทางงาน ÷ อัตราสิ้นเปลืองที่บริษัทอนุมัติของรถคันนั้น × ราคาน้ำมันเฉลี่ยต่อลิตรตามใบเสร็จในเดือนที่เบิก ทั้งนี้ไม่เกินยอดที่จ่ายจริงตามใบเสร็จ'],
      ['กำหนดเบิก', 'แยกใบเบิกตามเดือน ผู้เบิก และทะเบียนรถ เดือนหนึ่งเบิกได้มากกว่าหนึ่งครั้ง แต่รวมทุกครั้งต้องไม่เกินยอดจ่ายจริงตามใบเสร็จของเดือนนั้น'],
      ['การเก็บเอกสาร', 'เก็บชุดเบิกไว้พร้อมใบสำคัญจ่ายและใบเสร็จต้นฉบับ'],
    ].map(([a, b]) => `<li><b>${a}</b> ${b}</li>`).join('')}</ol>
    <p>ให้ใช้บังคับตั้งแต่วันที่ ${dots} เป็นต้นไป</p>
    <div class="fc-one">${signs([['', 'กรรมการผู้มีอำนาจลงนาม']])}</div>`,
  `${h}<h1>หนังสืออนุญาตให้ใช้รถยนต์ส่วนตัวปฏิบัติงาน</h1>
    <p>บริษัทอนุญาตให้ผู้มีรายชื่อต่อไปนี้ใช้รถยนต์ส่วนตัวเดินทางไปติดต่องานของบริษัท และเบิกค่าน้ำมันได้ตามระเบียบการเบิกค่าน้ำมันรถยนต์ส่วนตัวของบริษัท</p>
    ${kv([['ผู้ได้รับอนุญาต', esc(v.who)], ['ตำแหน่ง', esc(v.pos)], ['ชื่อเจ้าของรถตามทะเบียน', esc(v.carOwner)], ['หมายเลขทะเบียนรถ', esc(v.plate)], ['ยี่ห้อ / รุ่น', esc(v.model) || dots],
      ['อัตราสิ้นเปลืองที่อนุมัติ', `${esc(v.kmpl)} กม./ลิตร`], ['ที่มาของอัตราสิ้นเปลือง', esc(v.kmplSrc) || dots], ['ระยะเวลาอนุญาต', 'ตั้งแต่ ........................... ถึง ...........................']])}
    <p>เอกสารแนบ: สำเนาเล่มทะเบียนรถ</p>
    ${signs([[v.who, 'ผู้ได้รับอนุญาต'], ['', 'พยาน'], ['', 'กรรมการผู้มีอำนาจลงนาม']])}`]);
}
