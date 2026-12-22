/**
 * Perfect Pet House — ซิงก์คิวจากหลังบ้าน (pph-booking) เข้า Google Calendar ร้าน
 *
 * ทำงานเองทุก 30 นาที (ตั้งทริกเกอร์ด้วย installTrigger) แล้วทำ 3 อย่าง:
 *   1) อ่านคิวจาก Firestore ของหลังบ้าน — อ่านอย่างเดียว ไม่แก้ข้อมูลในหลังบ้านเลย
 *        • ใบจองห้องพัก / Day Care          (bookings)
 *        • คิว Grooming / โซนออกกำลังกาย     (appointments)
 *        • ใบลงทะเบียนเข้าพักที่ยังไม่ผูกใบจอง (checkinForms)
 *   2) สร้าง / แก้ / ลบ อีเวนต์ในปฏิทินร้านให้ตรงกับหลังบ้าน
 *        • จองใหม่ → สร้างอีเวนต์   • แก้วัน/ห้อง/สถานะ → แก้อีเวนต์
 *        • ยกเลิก/ลบใบ → ลบอีเวนต์   • เช็คเอาท์/มาแล้ว → ติด ✅ หน้าชื่อ
 *   3) กันอีเวนต์ซ้ำกับคิวที่เว็บจองลงปฏิทินไว้แล้ว — ถ้าเจอคิวเว็บที่เป็นใบเดียวกัน
 *      (รหัสจองตรง หรือ เบอร์โทร+วันตรง) จะแทนที่อีเวนต์เว็บด้วยอีเวนต์จากหลังบ้านใบเดียว
 *
 * ทุกอีเวนต์ที่สคริปต์นี้ดูแลจะมีป้ายลับ (tag) "pphKey" ผูกกับรหัสใบในหลังบ้าน
 * → สคริปต์แตะเฉพาะอีเวนต์ที่มีป้ายนี้ + อีเวนต์เว็บที่จับคู่ได้เท่านั้น อีเวนต์อื่นในปฏิทินไม่ถูกแตะ
 *
 * ทุกอีเวนต์เป็นแบบ "ทั้งวัน" (เวลาอยู่ในชื่อ) โดยตั้งใจ:
 *   หน้าเว็บ exercise-zone / app ใช้อีเวนต์ "มีเวลาเริ่ม-จบ" ในปฏิทินนี้คำนวณรอบที่เต็มให้ลูกค้า
 *   ถ้าลงแบบมีเวลา รอบบนเว็บจะเต็มเร็วขึ้นทันที (และนับคิวกรูมปนกับคิวออกกำลังกาย)
 *   ตั้ง TIMED_APPOINTMENTS: true ได้ถ้าอยากให้คิวหน้าร้านไปปิดรอบบนเว็บด้วย
 *
 * ข้อมูลที่ลงปฏิทิน: ชื่อลูกค้า เบอร์โทร ชื่อน้อง ห้อง/บริการ วัน-เวลา สถานะ
 * ไม่ลง: ยอดเงิน เลขบัตร รูป ลายเซ็น ข้อมูลสุขภาพ
 */

// ═══════════════ ตั้งค่าตรงนี้ ═══════════════
var SYNC = {
  PROJECT_ID: 'pph-booking',      // โปรเจกต์ Firebase ของหลังบ้าน
  CALENDAR_ID: 'primary',         // ปฏิทินเดียวกับที่เว็บจองลงอยู่แล้ว
  TZ: 'Asia/Bangkok',
  DAYS_BACK: 1,                   // ดูย้อนหลังกี่วัน (คิวที่จบไปแล้วไม่ต้องตามแก้)
  DAYS_AHEAD: 400,                // ดูล่วงหน้ากี่วัน
  TIMED_APPOINTMENTS: false,      // true = คิว Grooming/ออกกำลังกายลงแบบมีเวลา (ดูหมายเหตุด้านบน)
  ADOPT_WEB_EVENTS: true,         // true = แทนที่อีเวนต์ที่เว็บจองสร้างไว้ เมื่อเจอใบเดียวกันในหลังบ้าน
  WEB_EVENT_MARK: 'สร้างอัตโนมัติจากระบบจองบนเว็บ',
  TRIGGER_MINUTES: 30
};
// ═════════════════════════════════════════════

var ROOM_LABEL = { cozy: 'Cozy', deluxe: 'Deluxe', vip: 'VIP Villa' };
var PET_LABEL = { dog: 'สุนัข', cat: 'แมว' };
var ZONE_LABEL = { field: 'สนาม', pool: 'สระ' };
var GROOM_LABEL = { bath: 'อาบน้ำ', cut: 'ตัดขน', bathCut: 'อาบน้ำ+ตัดขน' };

// ▶ กดรันอันนี้ก่อน: ดูว่าจะสร้าง/แก้/ลบอะไรบ้าง โดยยังไม่เขียนปฏิทินจริง (ผลอยู่ใน "บันทึกการดำเนินการ")
function previewSync() { return runSync_(true); }

// ▶ ซิงก์จริง 1 รอบ (ทริกเกอร์เรียกอันนี้ทุก 30 นาที)
function syncNow() { return runSync_(false); }

// ▶ ตั้งให้ซิงก์เองทุก 30 นาที (รันครั้งเดียวพอ)
function installTrigger() {
  removeTrigger();
  ScriptApp.newTrigger('syncNow').timeBased().everyMinutes(SYNC.TRIGGER_MINUTES).create();
  Logger.log('✅ ตั้งซิงก์อัตโนมัติทุก ' + SYNC.TRIGGER_MINUTES + ' นาทีแล้ว');
}

// ▶ หยุดซิงก์อัตโนมัติ (อีเวนต์ที่สร้างไว้แล้วยังอยู่)
function removeTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'syncNow') ScriptApp.deleteTrigger(t);
  });
}

// ═══════════════ ตัวหลัก ═══════════════
function runSync_(dryRun) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) { Logger.log('มีรอบซิงก์อื่นทำงานอยู่ — ข้ามรอบนี้'); return null; }
  try {
    var today = ymdOf_(new Date());
    var from = addDays_(today, -SYNC.DAYS_BACK);

    // 1) อ่านหลังบ้าน (เฉพาะคิวที่ยังไม่จบ)
    var bookings = fsQuery_('bookings', 'checkOut', from);
    var appts = fsQuery_('appointments', 'date', from);
    var forms = fsQuery_('checkinForms', 'checkOut', from);

    // 2) คิดว่าปฏิทิน "ควร" มีอะไร  (key → อีเวนต์ หรือ null = ไม่ควรมี)
    var want = buildDesired_(bookings, appts, forms);

    // 3) เทียบกับปฏิทินแล้วแก้ให้ตรง
    var cal = getSyncCal_();
    var events = cal.getEvents(dateOf_(addDays_(today, -SYNC.DAYS_BACK - 60)), dateOf_(addDays_(today, SYNC.DAYS_AHEAD)));
    var plan = planChanges_(want, events, function (key) { return reviewMissing_(key); }, from);
    applyPlan_(cal, plan, dryRun);
    return plan.summary;
  } finally {
    lock.releaseLock();
  }
}

// ═══════════════ ส่วนที่ 1: คิดอีเวนต์ที่ควรมี (ไม่แตะ Google — ทดสอบแยกได้) ═══════════════
function buildDesired_(bookings, appts, forms) {
  var want = {};
  bookings.forEach(function (b) { want['bookings/' + b.id] = bookingEvent_(b); });
  appts.forEach(function (a) { want['appointments/' + a.id] = apptEvent_(a); });
  forms.forEach(function (f) { want['checkinForms/' + f.id] = formEvent_(f, bookings); });
  return want;
}

function bookingEvent_(b) {
  if (!b || !isYmd_(b.checkIn)) return null;
  if (b.depositStatus === 'ยกเลิก') return null; // ยกเลิก = ไม่ต้องมีในปฏิทิน
  var checkOut = isYmd_(b.checkOut) && b.checkOut >= b.checkIn ? b.checkOut : b.checkIn;
  var lines = (b.lineItems || []).filter(function (li) { return li && li.roomType; });
  var isStay = lines.length > 0 && checkOut > b.checkIn;

  var rooms = lines.map(function (li) {
    var n = Number(li.rooms) || 1;
    return (ROOM_LABEL[li.roomType] || li.roomType) + ' (' + (PET_LABEL[li.petType] || li.petType || '') + ')' + (n > 1 ? ' ×' + n : '');
  });
  var addOns = (b.addOns || []).map(function (a) { return a && a.name; }).filter(Boolean);
  var nights = daysBetween_(b.checkIn, checkOut);

  var what = isStay ? 'ฝากเลี้ยง ' + nights + ' คืน' : (addOns[0] || 'Day Care');
  var who = clean_(b.customerName) || 'ไม่ระบุชื่อ';
  var title = (isStay ? '🏨 ' : '🐾 ') + what + ' — ' + who + (rooms.length ? ' · ' + rooms.join(', ') : '');
  if (b.depositStatus === 'ยังไม่มัดจำ') title += ' (รอมัดจำ)';
  if (b.stayStatus === 'checked-out') title = '✅ ' + title;
  else if (b.stayStatus === 'checked-in') title = '🟢 ' + title;

  var desc = [
    '👤 ' + who + (b.phone ? ' · 📞 ' + clean_(b.phone) : ''),
    '📅 เข้า ' + b.checkIn + (b.checkInTime ? ' ' + b.checkInTime : '') +
      (isStay ? ' → ออก ' + checkOut + (b.checkOutTime ? ' ' + b.checkOutTime : '') : ''),
    rooms.length ? '🏠 ห้อง: ' + rooms.join(', ') : '',
    addOns.length ? '➕ บริการเสริม: ' + addOns.join(', ') : '',
    '💳 สถานะ: ' + (b.depositStatus || '-') + stayText_(b.stayStatus),
    b.onlineCode ? '🔖 รหัสจองออนไลน์: ' + b.onlineCode : ''
  ];
  return {
    title: title,
    start: b.checkIn,
    end: isStay ? checkOut : b.checkIn,     // วันสุดท้ายที่โชว์ (รวมวันเช็คเอาท์ เหมือนอีเวนต์จากเว็บ)
    time: '',
    durationMin: 0,
    desc: footer_(desc, 'ใบจอง'),
    phone: digits_(b.phone),
    code: b.onlineCode || '',
    kind: 'stay'
  };
}

function apptEvent_(a) {
  if (!a || !isYmd_(a.date)) return null;
  var st = a.status || 'จองแล้ว';
  if (st === 'ยกเลิก') return null;
  var pets = Array.isArray(a.pets) && a.pets.length ? a.pets : [{ petName: a.petName, petType: a.petType, groomService: a.groomService, zone: a.zone }];
  var names = pets.map(function (p) { return clean_(p && p.petName); }).filter(Boolean);
  var who = clean_(a.customerName) || 'ไม่ระบุชื่อ';
  var time = /^\d{2}:\d{2}$/.test(a.time || '') ? a.time : '';

  var what;
  if (a.type === 'exercise') {
    var zone = a.zone || (pets[0] && pets[0].zone);
    what = '🏃 ' + 'โซนออกกำลังกาย' + (ZONE_LABEL[zone] ? ' (' + ZONE_LABEL[zone] + ')' : '');
  } else {
    var svc = pets.map(function (p) { return GROOM_LABEL[p && p.groomService]; }).filter(Boolean);
    what = '✂️ ' + (svc.length ? uniq_(svc).join('/') : 'อาบน้ำตัดขน');
  }
  var count = pets.length > 1 ? ' (' + pets.length + ' ตัว)' : '';
  var title = (time ? time + ' ' : '') + what + ' — ' + (names.length ? names.join(', ') + ' · ' : '') + who + count;
  if (st === 'มาแล้ว' || st === 'เสร็จแล้ว') title = '✅ ' + title;
  else if (st === 'ไม่มา') title = '❌ ไม่มา · ' + title;

  var desc = [
    '👤 ' + who + (a.phone ? ' · 📞 ' + clean_(a.phone) : ''),
    '📅 ' + a.date + (time ? ' รอบ ' + time + ' น.' : '') + (a.durationMin ? ' (ประมาณ ' + Math.round(a.durationMin / 60 * 10) / 10 + ' ชม.)' : ''),
    names.length ? '🐾 น้อง: ' + names.join(', ') : '',
    '📌 สถานะ: ' + st,
    a.onlineCode ? '🔖 รหัสจองออนไลน์: ' + a.onlineCode : ''
  ];
  return {
    title: title,
    start: a.date,
    end: a.date,
    time: SYNC.TIMED_APPOINTMENTS ? time : '',
    durationMin: Number(a.durationMin) || 60,
    desc: footer_(desc, a.type === 'exercise' ? 'คิวออกกำลังกาย' : 'คิว Grooming'),
    phone: digits_(a.phone),
    code: a.onlineCode || '',
    kind: a.type === 'exercise' ? 'exercise' : 'grooming'
  };
}

// ใบลงทะเบียน: ลงปฏิทินเฉพาะใบที่ยังไม่มีใบจองคู่กัน (มีใบจองแล้ว = อีเวนต์ใบจองครอบคลุมอยู่แล้ว)
// เกณฑ์จับคู่เดียวกับหน้า "ลงทะเบียน" ในหลังบ้าน: ผูกไว้แล้ว หรือ เบอร์ตรง + วันเข้าพักคลาดไม่เกิน 2 วัน
function formEvent_(f, bookings) {
  if (!f || !isYmd_(f.checkIn)) return null;
  if (f.stayStatus === 'cancelled') return null;
  if (f.bookingId) return null;
  var ph = digits_(f.phone);
  var hasBooking = ph && (bookings || []).some(function (b) {
    return b.depositStatus !== 'ยกเลิก' && digits_(b.phone) === ph && isYmd_(b.checkIn) &&
      Math.abs(daysBetween_(b.checkIn, f.checkIn)) <= 2;
  });
  if (hasBooking) return null;

  var raw = {};
  try { raw = JSON.parse(f.raw || '{}'); } catch (e) {}
  var stay = raw.stay || {};
  var petNames = (raw.pets || []).map(function (p) { return clean_(p && p.name); }).filter(Boolean);
  var n = Number(f.petCount) || (raw.pets || []).length || 0;
  var checkOut = isYmd_(f.checkOut) && f.checkOut >= f.checkIn ? f.checkOut : f.checkIn;
  var who = clean_(f.name) || 'ไม่ระบุชื่อ';

  var title = '📝 ลงทะเบียนเข้าพัก — ' + (petNames.length ? petNames.join(', ') + ' · ' : '') + who + (n ? ' (' + n + ' ตัว)' : '');
  if (f.stayStatus === 'checkedout') title = '✅ ' + title;
  else if (f.stayStatus === 'checkedin') title = '🟢 ' + title;

  var desc = [
    '👤 ' + who + (f.phone ? ' · 📞 ' + clean_(f.phone) : ''),
    '📅 เข้า ' + f.checkIn + (stay.checkinTime ? ' ' + clean_(stay.checkinTime) : '') +
      ' → ออก ' + checkOut + (stay.checkoutTime ? ' ' + clean_(stay.checkoutTime) : ''),
    petNames.length ? '🐾 น้อง: ' + petNames.join(', ') : '',
    '⚠️ ยังไม่มีใบจองคู่กันในหลังบ้าน — ผูกใบจองหรือสร้างใบจองในเมนู "ลงทะเบียน"'
  ];
  return {
    title: title,
    start: f.checkIn,
    end: checkOut,
    time: '',
    durationMin: 0,
    desc: footer_(desc, 'ใบลงทะเบียน'),
    phone: ph,
    code: '',
    kind: 'stay'
  };
}

// ═══════════════ ส่วนที่ 2: เทียบกับปฏิทิน (ไม่แตะ Google — ทดสอบแยกได้) ═══════════════
// events = อีเวนต์ในช่วงวันที่ (CalendarEvent หรือของจำลองที่มี getTag/getDescription/...)
// reviewMissing(key) = ใช้ตอนเจออีเวนต์ของเราแต่ใบไม่อยู่ในผลค้น → คืน 'delete' หรือ 'keep'
function planChanges_(want, events, reviewMissing, from) {
  var mine = {};     // key → [event]
  var web = [];      // อีเวนต์จากเว็บที่ยังไม่มีเจ้าของ
  events.forEach(function (ev) {
    var key = ev.getTag('pphKey');
    if (key) (mine[key] = mine[key] || []).push(ev);
    else if (SYNC.ADOPT_WEB_EVENTS && (ev.getDescription() || '').indexOf(SYNC.WEB_EVENT_MARK) >= 0) web.push(ev);
  });

  var plan = { create: [], update: [], remove: [], replaceWeb: [], summary: null };
  var usedWeb = [];

  Object.keys(want).forEach(function (key) {
    var w = want[key];
    var have = mine[key] || [];
    if (!w) { have.forEach(function (ev) { plan.remove.push({ key: key, ev: ev, why: 'ยกเลิก/ไม่ต้องลงปฏิทิน' }); }); return; }
    // ใบเดียวกับคิวเว็บ → ลบอีเวนต์เว็บ (อีเวนต์หลังบ้านมาแทน) · ใช้ได้ทั้งตอนสร้างใหม่และใบที่ซิงก์ไว้แล้ว
    // เก็บชื่ออีเวนต์เว็บเดิมไว้ในรายละเอียด (ใบจองหลังบ้านไม่มีชื่อน้อง แต่คิวเว็บมี)
    if (have.length && have[0].getTag('pphWebTitle')) w.webTitle = have[0].getTag('pphWebTitle');
    web.forEach(function (ev) {
      if (usedWeb.indexOf(ev) >= 0) return;
      if (sameBooking_(w, ev)) {
        usedWeb.push(ev); plan.replaceWeb.push({ key: key, ev: ev });
        if (!w.webTitle) w.webTitle = (ev.getTitle() || '').replace(/^🐾\s*/, '').slice(0, 150);
      }
    });
    if (w.webTitle) w.desc = w.desc.replace('\n\n(ซิงก์อัตโนมัติ', '\n🌐 จองผ่านเว็บ: ' + w.webTitle + '\n\n(ซิงก์อัตโนมัติ');
    w.hash = hash_(w);
    if (have.length) {
      if (have[0].getTag('pphHash') !== w.hash) plan.update.push({ key: key, ev: have[0], w: w });
      have.slice(1).forEach(function (ev) { plan.remove.push({ key: key, ev: ev, why: 'อีเวนต์ซ้ำ' }); });
    } else {
      plan.create.push({ key: key, w: w });
    }
  });

  Object.keys(mine).forEach(function (key) {
    if (key in want) return;
    // คิวที่จบไปก่อนช่วงที่ค้น = ของเก่า ปล่อยไว้ (ไม่ต้องอ่านหลังบ้านซ้ำทุกรอบ)
    var stillOpen = mine[key].some(function (ev) { return lastDayOf_(ev) >= from; });
    if (stillOpen && reviewMissing(key) === 'delete') {
      mine[key].forEach(function (ev) { plan.remove.push({ key: key, ev: ev, why: 'ใบถูกลบในหลังบ้าน' }); });
    }
  });

  plan.summary = {
    create: plan.create.length, update: plan.update.length,
    remove: plan.remove.length, replaceWeb: plan.replaceWeb.length
  };
  return plan;
}

// คิวเว็บกับใบหลังบ้านเป็นใบเดียวกันไหม: วันเริ่มตรงกัน และ (รหัสจองตรง หรือ เบอร์โทรตรง)
// และต้องเป็นบริการประเภทเดียวกัน (กันคิวอาบน้ำไปจับคู่กับคิวฝากเลี้ยงของลูกค้าคนเดียวกันในวันเดียวกัน)
function sameBooking_(w, ev) {
  var evStart = ymdOf_(ev.isAllDayEvent() ? ev.getAllDayStartDate() : ev.getStartTime());
  if (evStart !== w.start) return false;
  if (webKind_(ev.getTitle() || '') !== w.kind) return false;
  var d = ev.getDescription() || '';
  if (w.code && d.indexOf(w.code) >= 0) return true;
  return !!(w.phone && w.phone.length >= 9 && digits_(d).indexOf(w.phone) >= 0);
}

function webKind_(title) {
  if (/ออกกำลัง|Dog Park|สนาม|สระ|Splash/i.test(title)) return 'exercise';
  if (/อาบน้ำ|ตัดขน|grooming/i.test(title)) return 'grooming';
  return 'stay'; // ฝากเลี้ยง / Day Care
}

// วันสุดท้ายที่อีเวนต์โชว์ (YYYY-MM-DD)
function lastDayOf_(ev) {
  if (ev.isAllDayEvent()) return addDays_(ymdOf_(ev.getAllDayEndDate()), -1);
  return ymdOf_(ev.getEndTime());
}

// อีเวนต์ของเราที่ใบไม่อยู่ในผลค้น: ใบถูกลบ → ลบ · ใบยังอยู่ (แค่ย้ายไปอดีต) → เก็บไว้
function reviewMissing_(key) {
  var parts = key.split('/');
  var doc = fsGet_(parts[0], parts[1]);
  if (!doc) return 'delete';
  var w = parts[0] === 'bookings' ? bookingEvent_(doc)
    : parts[0] === 'appointments' ? apptEvent_(doc)
    : formEvent_(doc, []);
  return w ? 'keep' : 'delete';
}

// ═══════════════ ส่วนที่ 3: เขียนปฏิทิน ═══════════════
function applyPlan_(cal, plan, dryRun) {
  var tag = dryRun ? '[ทดลอง ยังไม่เขียนจริง] ' : '';
  plan.replaceWeb.forEach(function (x) {
    Logger.log(tag + '♻️ แทนที่คิวเว็บ: ' + x.ev.getTitle() + '  → ใช้ใบหลังบ้าน ' + x.key);
    if (!dryRun) x.ev.deleteEvent();
  });
  plan.remove.forEach(function (x) {
    Logger.log(tag + '🗑️ ลบ (' + x.why + '): ' + x.ev.getTitle());
    if (!dryRun) x.ev.deleteEvent();
  });
  plan.update.forEach(function (x) {
    Logger.log(tag + '✏️ แก้: ' + x.w.title + '  [' + x.w.start + (x.w.end !== x.w.start ? ' → ' + x.w.end : '') + ']');
    if (!dryRun) writeEvent_(cal, x.w, x.key, x.ev);
  });
  plan.create.forEach(function (x) {
    Logger.log(tag + '➕ สร้าง: ' + x.w.title + '  [' + x.w.start + (x.w.end !== x.w.start ? ' → ' + x.w.end : '') + ']');
    if (!dryRun) writeEvent_(cal, x.w, x.key, null);
  });
  Logger.log(tag + 'สรุป: สร้าง ' + plan.summary.create + ' · แก้ ' + plan.summary.update +
    ' · ลบ ' + plan.summary.remove + ' · แทนที่คิวเว็บ ' + plan.summary.replaceWeb);
}

function writeEvent_(cal, w, key, ev) {
  var timed = !!w.time;
  var start = timed ? dateOf_(w.start, w.time) : dateOf_(w.start);
  var end = timed ? new Date(start.getTime() + w.durationMin * 60000) : dateOf_(addDays_(w.end, 1)); // วันจบแบบไม่นับรวม
  // เปลี่ยนชนิด (ทั้งวัน ↔ มีเวลา) แก้ทับไม่ได้ → ลบแล้วสร้างใหม่
  if (ev && ev.isAllDayEvent() === timed) { ev.deleteEvent(); ev = null; }
  if (!ev) {
    ev = timed ? cal.createEvent(w.title, start, end, { description: w.desc })
      : cal.createAllDayEvent(w.title, start, end, { description: w.desc });
  } else {
    ev.setTitle(w.title);
    ev.setDescription(w.desc);
    if (timed) ev.setTime(start, end); else ev.setAllDayDates(start, end);
  }
  ev.setTag('pphKey', key);
  ev.setTag('pphHash', w.hash);
  if (w.webTitle) ev.setTag('pphWebTitle', w.webTitle);
  return ev;
}

// ═══════════════ Firestore (อ่านอย่างเดียว ด้วยสิทธิ์บัญชีเจ้าของโปรเจกต์) ═══════════════
function fsBase_() {
  return 'https://firestore.googleapis.com/v1/projects/' + SYNC.PROJECT_ID + '/databases/(default)/documents';
}

function fsFetch_(url, payload) {
  var opt = {
    method: payload ? 'post' : 'get',
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true
  };
  if (payload) { opt.contentType = 'application/json'; opt.payload = JSON.stringify(payload); }
  var res = UrlFetchApp.fetch(url, opt);
  return { code: res.getResponseCode(), body: res.getContentText() };
}

// เอกสารใน collection ที่ฟิลด์วันที่ (YYYY-MM-DD) ≥ from
function fsQuery_(collection, dateField, from) {
  var r = fsFetch_(fsBase_() + ':runQuery', {
    structuredQuery: {
      from: [{ collectionId: collection }],
      where: { fieldFilter: { field: { fieldPath: dateField }, op: 'GREATER_THAN_OR_EQUAL', value: { stringValue: from } } }
    }
  });
  if (r.code !== 200) throw new Error('อ่าน ' + collection + ' ไม่ได้ (' + r.code + '): ' + r.body.slice(0, 300));
  return JSON.parse(r.body).filter(function (x) { return x.document; }).map(function (x) { return fsDoc_(x.document); });
}

function fsGet_(collection, id) {
  var r = fsFetch_(fsBase_() + '/' + collection + '/' + encodeURIComponent(id));
  if (r.code === 404) return null;
  if (r.code !== 200) throw new Error('อ่าน ' + collection + '/' + id + ' ไม่ได้ (' + r.code + ')');
  return fsDoc_(JSON.parse(r.body));
}

function fsDoc_(doc) {
  var o = fsFields_(doc.fields || {});
  o.id = doc.name.split('/').pop();
  return o;
}
function fsFields_(fields) {
  var o = {};
  Object.keys(fields).forEach(function (k) { o[k] = fsValue_(fields[k]); });
  return o;
}
function fsValue_(v) {
  if (!v) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('booleanValue' in v) return v.booleanValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('nullValue' in v) return null;
  if ('mapValue' in v) return fsFields_(v.mapValue.fields || {});
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fsValue_);
  return null;
}

// ═══════════════ ตัวช่วย ═══════════════
function getSyncCal_() {
  return SYNC.CALENDAR_ID === 'primary' ? CalendarApp.getDefaultCalendar() : CalendarApp.getCalendarById(SYNC.CALENDAR_ID);
}
function isYmd_(s) { return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s); }
function ymdOf_(d) { return Utilities.formatDate(d, SYNC.TZ, 'yyyy-MM-dd'); }
function dateOf_(ymd, hm) { return new Date(ymd + 'T' + (hm || '00:00') + ':00+07:00'); }
function addDays_(ymd, n) {
  var d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function daysBetween_(a, b) { return Math.round((new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / 86400000); }
function digits_(s) { return String(s || '').replace(/\D/g, ''); }
function clean_(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, 120); }
function uniq_(arr) { return arr.filter(function (x, i) { return arr.indexOf(x) === i; }); }
function stayText_(s) { return s === 'checked-out' ? ' · เช็คเอาท์แล้ว' : s === 'checked-in' ? ' · เช็คอินแล้ว' : ''; }
function footer_(lines, kind) {
  return lines.filter(Boolean).join('\n') + '\n\n(ซิงก์อัตโนมัติจาก' + kind + 'ในหลังบ้าน pph-booking — แก้ที่หลังบ้าน ไม่ต้องแก้ในปฏิทิน)';
}
function hash_(w) {
  var s = [w.title, w.start, w.end, w.time, w.durationMin, w.desc].join('|');
  var h = 0;
  for (var i = 0; i < s.length; i++) { h = (h * 31 + s.charCodeAt(i)) | 0; }
  return String(h);
}
