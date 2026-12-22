// Node test for calendar-sync.gs — mocks Google Calendar + Firestore REST (no network). Run: node apps-script/calendar-sync.test.js
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const src = fs.readFileSync(process.argv[2] || require('path').join(__dirname, 'calendar-sync.gs'), 'utf8');

function bkkYmd(d){ return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Bangkok',year:'numeric',month:'2-digit',day:'2-digit'}).format(d); }
let logs = [];
let NOW = new Date('2026-12-22T10:00:00+07:00');

// ── mock calendar ──
let EVENTS = [], nextId = 1;
function mkEvent(o){
  const ev = { id: nextId++, title:o.title, desc:o.desc||'', allDay:o.allDay, start:o.start, end:o.end, tags:Object.assign({},o.tags||{}), deleted:false,
    getTitle(){return this.title}, getDescription(){return this.desc}, isAllDayEvent(){return this.allDay},
    getAllDayStartDate(){return this.start}, getAllDayEndDate(){return this.end}, getStartTime(){return this.start}, getEndTime(){return this.end},
    getTag(k){return this.tags[k]||null}, setTag(k,v){this.tags[k]=v}, setTitle(t){this.title=t}, setDescription(d){this.desc=d},
    setAllDayDates(s,e){this.start=s;this.end=e}, setTime(s,e){this.start=s;this.end=e}, deleteEvent(){this.deleted=true; EVENTS=EVENTS.filter(x=>x!==this)} };
  EVENTS.push(ev); return ev;
}
const cal = {
  getEvents(a,b){ return EVENTS.filter(e=> e.start < b && e.end > a); },
  createAllDayEvent(t,s,e,o){ return mkEvent({title:t,desc:o.description,allDay:true,start:s,end:e}); },
  createEvent(t,s,e,o){ return mkEvent({title:t,desc:o.description,allDay:false,start:s,end:e}); },
};
// ── mock firestore ──
let DB = { bookings:{}, appointments:{}, checkinForms:{} };
function enc(v){
  if (v===null||v===undefined) return {nullValue:null};
  if (typeof v==='string') return {stringValue:v};
  if (typeof v==='number') return Number.isInteger(v)?{integerValue:String(v)}:{doubleValue:v};
  if (typeof v==='boolean') return {booleanValue:v};
  if (Array.isArray(v)) return {arrayValue:{values:v.map(enc)}};
  return {mapValue:{fields:Object.fromEntries(Object.entries(v).map(([k,x])=>[k,enc(x)]))}};
}
function docOf(col,id){ return { name:`projects/pph-booking/databases/(default)/documents/${col}/${id}`, fields: enc(DB[col][id]).mapValue.fields }; }
let fetchCount = 0;
const UrlFetchApp = { fetch(url,opt){
  fetchCount++;
  assert(opt.headers.Authorization.startsWith('Bearer '));
  if (url.endsWith(':runQuery')) {
    const q = JSON.parse(opt.payload).structuredQuery;
    const col = q.from[0].collectionId, f = q.where.fieldFilter;
    const rows = Object.keys(DB[col]).filter(id => (DB[col][id][f.field.fieldPath]||'') >= f.value.stringValue).map(id=>({document:docOf(col,id)}));
    return { getResponseCode:()=>200, getContentText:()=>JSON.stringify(rows.length?rows:[{readTime:'x'}]) };
  }
  const m = url.match(/documents\/(\w+)\/([^/?]+)$/);
  const col=m[1], id=decodeURIComponent(m[2]);
  if (!DB[col][id]) return { getResponseCode:()=>404, getContentText:()=>'{}' };
  return { getResponseCode:()=>200, getContentText:()=>JSON.stringify(docOf(col,id)) };
}};
const ctx = {
  Logger:{log:(s)=>logs.push(s)}, UrlFetchApp,
  Utilities:{ formatDate:(d,tz,fmt)=>{ assert(fmt==='yyyy-MM-dd'); return bkkYmd(d); } },
  CalendarApp:{ getDefaultCalendar:()=>cal },
  ScriptApp:{ getOAuthToken:()=>'tok', getProjectTriggers:()=>[], newTrigger:()=>({timeBased:()=>({everyMinutes:()=>({create(){}})})}) },
  LockService:{ getScriptLock:()=>({tryLock:()=>true, releaseLock(){}}) },
  Date: class extends Date { constructor(...a){ if(a.length===0) super(NOW); else super(...a); } static now(){ return NOW.getTime(); } },
  JSON, Math, Number, String, Object, Array, Error, RegExp, encodeURIComponent,
};
vm.createContext(ctx); vm.runInContext(src, ctx);
const D = (ymd)=> new Date(ymd+'T00:00:00+07:00');
const live = ()=> EVENTS.slice();
const titles = ()=> EVENTS.map(e=>e.title).sort();

// ── seed ──
// web-created events (as booking-notify.gs makes them)
mkEvent({ title:'🐾 ฝากเลี้ยง (ค้างคืน) — โมจิ · คุณเอ', allDay:true, start:D('2026-12-24'), end:D('2026-12-28'),
  desc:'🏨 จองห้องพักออนไลน์\nรหัสจอง: PPH-ABC123\n👤 คุณเอ · 📞 081-111-2222\n\n(สร้างอัตโนมัติจากระบบจองบนเว็บ — รอยืนยันกับลูกค้า)' });
mkEvent({ title:'🐾 อาบน้ำตัดขน — ถั่ว · คุณบี', allDay:false, start:new Date('2026-12-23T10:00:00+07:00'), end:new Date('2026-12-23T12:00:00+07:00'),
  desc:'👤 เจ้าของ: คุณบี\n📞 เบอร์โทร: 0823334444\n\n(สร้างอัตโนมัติจากระบบจองบนเว็บ — รอยืนยันกับลูกค้า)' });
// a web stay for คุณบี same day must NOT be eaten by her grooming appt
mkEvent({ title:'🐾 Day Care — ถั่ว · คุณบี', allDay:true, start:D('2026-12-23'), end:D('2026-12-24'),
  desc:'📞 เบอร์โทร: 0823334444\n(สร้างอัตโนมัติจากระบบจองบนเว็บ — รอยืนยันกับลูกค้า)' });
// unrelated personal event must be untouched
mkEvent({ title:'ประชุมธนาคาร', allDay:false, start:new Date('2026-12-24T14:00:00+07:00'), end:new Date('2026-12-24T15:00:00+07:00'), desc:'' });

DB.bookings = {
  b1: { customerName:'คุณเอ', phone:'0811112222', checkIn:'2026-12-24', checkOut:'2026-12-27', lineItems:[{roomType:'deluxe',petType:'dog',rooms:1}], addOns:[], depositStatus:'มัดจำแล้ว', onlineCode:'PPH-ABC123', grandTotal:2970 },
  b2: { customerName:'คุณซี', phone:'0899990000', checkIn:'2026-12-25', checkOut:'2026-12-29', lineItems:[{roomType:'cozy',petType:'cat',rooms:2}], addOns:[], depositStatus:'ยังไม่มัดจำ' },
  b3: { customerName:'คุณดี', phone:'0800000001', checkIn:'2026-12-26', checkOut:'2026-12-26', lineItems:[], addOns:[{name:'Day Care สุนัขเล็ก'}], depositStatus:'จ่ายครบแล้ว' },
  b4: { customerName:'คุณยกเลิก', phone:'0800000002', checkIn:'2026-12-28', checkOut:'2026-12-30', lineItems:[{roomType:'vip',petType:'dog',rooms:1}], depositStatus:'ยกเลิก' },
  old:{ customerName:'คุณเก่า', phone:'0800000003', checkIn:'2026-11-01', checkOut:'2026-11-03', lineItems:[{roomType:'cozy',petType:'dog',rooms:1}], depositStatus:'จ่ายครบแล้ว' },
};
DB.appointments = {
  a1: { type:'grooming', date:'2026-12-23', time:'10:00', customerName:'คุณบี', phone:'082-333-4444', pets:[{petName:'ถั่ว',groomService:'bathCut'}], status:'มาแล้ว', durationMin:120 },
  a2: { type:'exercise', date:'2026-12-24', time:'16:00', customerName:'คุณอี', phone:'0855555555', zone:'pool', pets:[{petName:'ข้าวปั้น'},{petName:'ข้าวหอม'}], status:'จองแล้ว', durationMin:60 },
};
DB.checkinForms = {
  f1: { name:'คุณวิน', phone:'0877777777', checkIn:'2026-12-25', checkOut:'2026-12-28', petCount:2, bookingId:'', raw: JSON.stringify({stay:{checkinTime:'10:00'}, pets:[{name:'มะลิ', health:'แพ้ไก่'},{name:'มะปราง'}], owner:{idcard:'1234567890123'}}) },
  f2: { name:'คุณซี', phone:'0899990000', checkIn:'2026-12-25', checkOut:'2026-12-29', petCount:2, bookingId:'', raw:'{}' }, // matches b2 by phone
  f3: { name:'คุณผูก', phone:'0811110000', checkIn:'2026-12-27', checkOut:'2026-12-28', petCount:1, bookingId:'b9', raw:'{}' },
};

// ── run 1: preview writes nothing ──
let before = titles();
let s = ctx.previewSync();
assert.deepStrictEqual(titles(), before, 'preview must not write');
console.log('preview summary', s);
assert.strictEqual(JSON.stringify(s), JSON.stringify({create:6, update:0, remove:0, replaceWeb:2}));

// ── run 2: real ──
s = ctx.syncNow();
console.log('sync1', s); console.log(titles().join('\n'));
assert.strictEqual(EVENTS.filter(e=>e.desc.includes('สร้างอัตโนมัติจากระบบจองบนเว็บ')).length, 1, 'only คุณบี Day Care web event stays');
assert(EVENTS.some(e=>e.title==='ประชุมธนาคาร'));
const eb1 = EVENTS.find(e=>e.tags.pphKey==='bookings/b1');
assert.strictEqual(bkkYmd(eb1.start),'2026-12-24'); assert.strictEqual(bkkYmd(eb1.end),'2026-12-28'); // end exclusive
assert(eb1.allDay && eb1.title.includes('ฝากเลี้ยง 3 คืน') && eb1.title.includes('Deluxe (สุนัข)'));
assert(!eb1.desc.includes('2970') && !eb1.desc.includes('2,970'), 'no money');
const ef1 = EVENTS.find(e=>e.tags.pphKey==='checkinForms/f1');
assert(ef1 && ef1.title.includes('มะลิ') && ef1.title.includes('(2 ตัว)'));
assert(!ef1.desc.includes('แพ้ไก่') && !ef1.desc.includes('1234567890123'), 'no health/ID');
assert(!EVENTS.some(e=>e.tags.pphKey==='checkinForms/f2'), 'f2 covered by booking b2');
assert(!EVENTS.some(e=>e.tags.pphKey==='checkinForms/f3'), 'f3 linked');
assert(!EVENTS.some(e=>e.tags.pphKey==='bookings/b4'), 'cancelled not created');
assert(!EVENTS.some(e=>e.tags.pphKey==='bookings/old'), 'old not touched');
const ea1 = EVENTS.find(e=>e.tags.pphKey==='appointments/a1');
assert(ea1.allDay && ea1.title.startsWith('✅ 10:00 ✂️ อาบน้ำ+ตัดขน — ถั่ว · คุณบี'));
assert(EVENTS.find(e=>e.tags.pphKey==='appointments/a2').title.includes('(สระ)'));
assert(EVENTS.find(e=>e.tags.pphKey==='bookings/b2').title.includes('(รอมัดจำ)'));

// ── run 3: no change = no writes ──
fetchCount = 0;
s = ctx.syncNow(); console.log('sync2 (no change)', s, 'fetches', fetchCount);
assert.strictEqual(JSON.stringify(s), JSON.stringify({create:0, update:0, remove:0, replaceWeb:0}));
assert.strictEqual(fetchCount, 3, 'only 3 queries, no per-doc reads');

// ── run 4: edits ──
DB.bookings.b2.checkOut = '2026-12-30';            // extend stay
DB.bookings.b1.stayStatus = 'checked-out';          // checked out
DB.appointments.a2.status = 'ยกเลิก';               // cancelled
delete DB.bookings.b3;                              // deleted
DB.checkinForms.f1.bookingId = 'b2';                // registration now linked
s = ctx.syncNow(); console.log('sync3 (edits)', s); console.log(titles().join('\n'));
assert.strictEqual(JSON.stringify(s), JSON.stringify({create:0, update:2, remove:3, replaceWeb:0}));
assert.strictEqual(bkkYmd(EVENTS.find(e=>e.tags.pphKey==='bookings/b2').end), '2026-12-31');
assert(EVENTS.find(e=>e.tags.pphKey==='bookings/b1').title.startsWith('✅ '));

// ── run 5: new staff booking, date moved ──
DB.bookings.b5 = { customerName:'คุณเอฟ', phone:'0866666666', checkIn:'2027-01-02', checkOut:'2027-01-05', lineItems:[{roomType:'cozy',petType:'dog',rooms:1}], depositStatus:'มัดจำแล้ว' };
s = ctx.syncNow(); assert.strictEqual(JSON.stringify(s), JSON.stringify({create:1, update:0, remove:0, replaceWeb:0}));
DB.bookings.b5.checkIn = '2027-01-03';
s = ctx.syncNow(); assert.strictEqual(JSON.stringify(s), JSON.stringify({create:0, update:1, remove:0, replaceWeb:0}));
assert.strictEqual(bkkYmd(EVENTS.find(e=>e.tags.pphKey==='bookings/b5').start), '2027-01-03');

// ── timed mode ──
ctx.SYNC.TIMED_APPOINTMENTS = true;
DB.appointments.a3 = { type:'grooming', date:'2026-12-27', time:'13:30', customerName:'คุณจี', phone:'0844444444', pets:[{petName:'ป๊อป',groomService:'bath'}], durationMin:90 };
s = ctx.syncNow(); console.log('timed', s);
const ea3 = EVENTS.find(e=>e.tags.pphKey==='appointments/a3');
assert(!ea3.allDay && ea3.start.toISOString()==='2026-12-27T06:30:00.000Z' && ea3.end.toISOString()==='2026-12-27T08:00:00.000Z');
assert(!EVENTS.find(e=>e.tags.pphKey==='appointments/a1').allDay, 'a1 switched to timed');
console.log('\nALL TESTS PASSED');
console.log(logs.slice(0,12).join('\n'));
// web title carried over and survives later updates
const eb1b = EVENTS.find(e=>e.tags.pphKey==='bookings/b1');
assert(eb1b.desc.includes('🌐 จองผ่านเว็บ: ฝากเลี้ยง (ค้างคืน) — โมจิ · คุณเอ'), eb1b.desc);
console.log('\n--- sample description ---\n' + eb1b.desc);
