// ═══════════════════════════════════════════════════════════════
// ai-model.js — ต่อ Gemini ผ่าน Firebase AI Logic (ใช้ร่วมกัน: อ่านรูปใบเสร็จ + สตูดิโอคอนเทนต์)
//   • ปิดได้โดยลบค่า RECAPTCHA_SITE_KEY ให้ว่าง (วิธีตั้งค่าอยู่ใน README-setup-th.md)
//   • คีย์นี้เป็นค่าสาธารณะ ใส่ในโค้ดได้ · ด่านกันคนนอกคือ App Check ที่ผูกกับโดเมนของร้าน
//   • แบบฟรี Google นำข้อความไปพัฒนาบริการได้ → ห้ามส่งชื่อ/เบอร์/รูปลูกค้า
// ═══════════════════════════════════════════════════════════════
import { MODE } from './db.js';
import { firebaseConfig } from './firebase-config.js';

const RECAPTCHA_SITE_KEY = '6LeiI04uAAAAAI4GTmstxWpRiLKCeB2FhEtoxs-Y';
const MODEL = 'gemini-4-hydrogen';
// แยกเวอร์ชัน/แยก app จาก db.js: โมดูล AI ไม่มีใน 10.12.2 และ App Check จะได้ไม่ไปแตะการอ่านเขียนข้อมูลของทั้งแอป
// shortcut: ไม่ได้แนบตัวตนผู้ล็อกอินไปกับคำขอ, ทำเพิ่มเมื่อจะเปิด authenticated-users mode ใน Firebase
const SDK = 'https://www.gstatic.com/firebasejs/13.0.0/firebase-';

export const aiReady = () => MODE === 'firestore' && !!RECAPTCHA_SITE_KEY;

let sdk = null;
// คืน { Schema, make } · make(schema, { system }) = โมเดลที่ตอบเป็น JSON ตามโครงที่กำหนด
export function aiSdk() {
  return (sdk ??= load().catch((e) => { sdk = null; throw e; }));
}

async function load() {
  const [{ initializeApp }, { initializeAppCheck, ReCaptchaEnterpriseProvider }, { getAI, getGenerativeModel, GoogleAIBackend, Schema }] =
    await Promise.all(['app', 'app-check', 'ai'].map(m => import(`${SDK}${m}.js`)));
  const app = initializeApp(firebaseConfig, 'photo-scan');
  initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(RECAPTCHA_SITE_KEY) });
  const ai = getAI(app, { backend: new GoogleAIBackend(), useLimitedUseAppCheckTokens: true });
  const make = (responseSchema, { system } = {}) => getGenerativeModel(ai, {
    model: MODEL,
    ...(system ? { systemInstruction: system } : {}),
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema,
      thinkingConfig: { thinkingLevel: 'LOW' }, // ค่าเริ่มต้นคือ HIGH ช้าเกินไปสำหรับคนยืนรอหน้าปั๊ม
    },
  }, { timeout: 60e3 }); // ค่าเริ่มต้นคือ 3 นาที · เคยเจอ Google เงียบไปเฉย ๆ คนใช้จะนั่งรอเปล่า
  return { Schema, make };
}
