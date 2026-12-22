// ═══════════════════════════════════════════════════════════════
// photo-scan.js — ให้ Gemini อ่านรูปใบเสร็จน้ำมัน / หน้าปัดไมล์ (Firebase AI Logic)
//   • ปิดได้โดยลบค่า RECAPTCHA_SITE_KEY ให้ว่าง (วิธีตั้งค่าอยู่ใน README-setup-th.md) — ฟอร์มกรอกเองได้เหมือนเดิม
//   • คีย์นี้เป็นค่าสาธารณะ ใส่ในโค้ดได้ · ด่านกันคนนอกคือ App Check ที่ผูกกับโดเมนของร้าน
//   • ผลที่ได้ต้องผ่าน clean* ใน mileage-calc.js ก่อนลงฟอร์มเสมอ
// ═══════════════════════════════════════════════════════════════
import { MODE } from './db.js';
import { firebaseConfig } from './firebase-config.js';

const RECAPTCHA_SITE_KEY = '6LeiI04uAAAAAI4GTmstxWpRiLKCeB2FhEtoxs-Y';
const MODEL = 'gemini-4-hydrogen';
// แยกเวอร์ชัน/แยก app จาก db.js: โมดูล AI ไม่มีใน 10.12.2 และ App Check จะได้ไม่ไปแตะการอ่านเขียนข้อมูลของทั้งแอป
// shortcut: ไม่ได้แนบตัวตนผู้ล็อกอินไปกับคำขอ, ทำเพิ่มเมื่อจะเปิด authenticated-users mode ใน Firebase
const SDK = 'https://www.gstatic.com/firebasejs/13.0.0/firebase-';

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

export const canScan = () => MODE === 'firestore' && !!RECAPTCHA_SITE_KEY;

let models = null;
async function load() {
  const [{ initializeApp }, { initializeAppCheck, ReCaptchaEnterpriseProvider }, { getAI, getGenerativeModel, GoogleAIBackend, Schema }] =
    await Promise.all(['app', 'app-check', 'ai'].map(m => import(`${SDK}${m}.js`)));
  const app = initializeApp(firebaseConfig, 'photo-scan');
  initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(RECAPTCHA_SITE_KEY) });
  const ai = getAI(app, { backend: new GoogleAIBackend(), useLimitedUseAppCheckTokens: true });
  const make = (properties) => getGenerativeModel(ai, {
    model: MODEL,
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: Schema.object({ properties, optionalProperties: Object.keys(properties) }),
      thinkingConfig: { thinkingLevel: 'LOW' }, // ค่าเริ่มต้นคือ HIGH ช้าเกินไปสำหรับคนยืนรอหน้าปั๊ม
    },
  });
  const s = () => Schema.string(), n = () => Schema.number();
  return {
    odo: make({ odometer: n() }),
    receipt: make({ date: s(), no: s(), station: s(), liters: n(), price: n(), amount: n(), buyer: s(), plate: s() }),
  };
}

// kind: 'odo' | 'receipt' · dataUrl: รูป JPEG ที่ย่อแล้ว → object ดิบจากโมเดล
export async function scanPhoto(kind, dataUrl) {
  models ??= load().catch((e) => { models = null; throw e; });
  const model = (await models)[kind];
  const out = await model.generateContent([PROMPT[kind], { inlineData: { data: dataUrl.split(',')[1], mimeType: 'image/jpeg' } }]);
  return JSON.parse(out.response.text());
}
