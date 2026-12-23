// ═══════════════════════════════════════════════════════════════
// photo-scan.js — ให้ Gemini อ่านรูปใบเสร็จน้ำมัน / หน้าปัดไมล์ (Firebase AI Logic)
//   • การต่อ AI และวิธีปิดอยู่ใน ai-model.js — ปิดแล้วฟอร์มกรอกเองได้เหมือนเดิม
//   • ผลที่ได้ต้องผ่าน clean* ใน mileage-calc.js ก่อนลงฟอร์มเสมอ
// ═══════════════════════════════════════════════════════════════
import { aiReady, aiSdk } from './ai-model.js';

const PROMPT = {
  odo: `This is a photo of a car dashboard. Read the TOTAL odometer in whole kilometres.
Ignore trip meters (Trip A/B), speed, range, clock, temperature and any decimal (tenths) digit.
If the total odometer is not clearly readable, omit the field. Never guess a digit.`,
  receipt: `This is a photo of a fuel receipt or tax invoice from a petrol station in Thailand. Copy what is printed.
date: purchase date as YYYY-MM-DD in the Gregorian calendar (Thai receipts are day-first; Buddhist year minus 543).
no: receipt or tax invoice number (เลขที่). Not the tax ID, POS ID, approval code or card number.
station: name of the station or the selling company, with branch if printed.
liters: volume in litres. price: price per litre. amount: net amount actually paid in baht, after any discount.
buyer: customer name if printed. plate: vehicle registration (ทะเบียนรถ) if printed.
Omit any field that is not printed or not clearly readable. Never guess or calculate a value.`,
};

export const canScan = aiReady;

let models = null;
async function load() {
  const { Schema, make } = await aiSdk();
  const s = () => Schema.string(), n = () => Schema.number();
  const all = (properties) => make(Schema.object({ properties, optionalProperties: Object.keys(properties) }));
  return {
    odo: all({ odometer: n() }),
    receipt: all({ date: s(), no: s(), station: s(), liters: n(), price: n(), amount: n(), buyer: s(), plate: s() }),
  };
}

// kind: 'odo' | 'receipt' · dataUrl: รูป JPEG ที่ย่อแล้ว → object ดิบจากโมเดล
export async function scanPhoto(kind, dataUrl) {
  models ??= load().catch((e) => { models = null; throw e; });
  const model = (await models)[kind];
  const out = await model.generateContent([PROMPT[kind], { inlineData: { data: dataUrl.split(',')[1], mimeType: 'image/jpeg' } }]);
  return JSON.parse(out.response.text());
}
