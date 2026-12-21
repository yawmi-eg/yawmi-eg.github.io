#!/usr/bin/env node
// اختبارات استيراد النسخة الاحتياطية في «يومي» — من غير أي مكتبة.
// التشغيل: node tests/run.js            (بيختبر index.html اللي جنبه)
//           node tests/run.js <file>    (بيختبر ملف تاني، مثلاً نسخة قديمة)
//
// الفكرة: الاختبار بيقرا الصفحة نفسها، بيستخرج الدوال الحقيقية منها،
// وبيشغّلها في sandbox باستubs — مفيش متصفح ومفيش تثبيت.
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const target = process.argv[2] || path.join(__dirname, '..', 'index.html');
const html = fs.readFileSync(target, 'utf8');

// ---------- استخراج كود من الصفحة ----------
function matchBrace(src, open) {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const ch = src[i];
    if (ch === "'" || ch === '"' || ch === '`') {
      const q = ch;
      for (i++; i < src.length; i++) {
        if (src[i] === '\\') { i++; continue; }
        if (src[i] === q) break;
      }
      continue;
    }
    if (ch === '/' && src[i + 1] === '/') { i = src.indexOf('\n', i); if (i < 0) return -1; continue; }
    if (ch === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i); if (i < 0) return -1; i++; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) return i; }
  }
  return -1;
}

function extractFunction(name) {
  const i = html.indexOf('function ' + name + '(');
  if (i < 0) throw new Error('الدالة ' + name + ' مش موجودة في ' + path.basename(target));
  const open = html.indexOf('{', i);
  const close = matchBrace(html, open);
  return html.slice(i, close + 1);
}

function extractDefaults() {
  const i = html.indexOf('var DEFAULTS = {');
  if (i < 0) throw new Error('DEFAULTS مش موجود');
  const open = html.indexOf('{', i);
  return 'var DEFAULTS = ' + html.slice(open, matchBrace(html, open) + 1) + ';';
}

// ---------- بناء sandbox ----------
const sandbox = {};
vm.createContext(sandbox);

const stub = `
function clone(o) { return JSON.parse(JSON.stringify(o)); }
var S = clone(DEFAULTS);
var toasts = [], saves = 0, renders = 0;
function toast(m) { toasts.push(m); }
function save() { saves++; }
function render() { renders++; }
var C = { ar: function (n) { return String(n); }, PRAYERS: PRAYERS };
function FileReader() { var self = this; this.readAsText = function (f) { self.result = f.text; self.onload(); }; }
`;

// الدوال المساعدة اللي validateBackup بيتعمد عليها (مش موجودة في النسخ القديمة).
function extractOptional(name) {
  try { return extractFunction(name); } catch (e) { return ''; }
}
function extractVarObject(name) {
  const i = html.indexOf('var ' + name + ' = {');
  if (i < 0) return '';
  const open = html.indexOf('{', i);
  const close = matchBrace(html, open);
  if (close < 0) return '';
  return 'var ' + name + ' = ' + html.slice(open, close + 1) + ';';
}

try {
  const code = [
    extractDefaults(),
    (html.match(/var PRAYERS = \[[^\]]*\];/) || [''])[0],
    stub,
    extractOptional('unsafeKey'),
    extractOptional('typeOk'),
    extractVarObject('RANGES'),
    extractVarObject('NESTED_RANGES'),
    extractVarObject('DAY_SHAPE'),
    extractVarObject('TAFSIR_SOURCE'),
    (html.match(/var TAFSIR_PIN = '[^']*';/) || [''])[0],
    extractOptional('inRange'),
    extractVarObject('DAY_KEYS'),
    extractOptional('stripDayExtras'),
    extractVarObject('DAY_FIELD_AR'),
    extractOptional('warnText'),
    extractOptional('day'),
    extractFunction('validateBackup'),
    extractFunction('applyBackup'),
    extractFunction('importData')
  ].join('\n');
  vm.runInContext(code, sandbox, { filename: 'yawmi-extract.js' });
} catch (e) {
  console.error('مش قادر أحمّل الدوال من الصفحة: ' + e.message);
  console.error('(لو الملف قديم قبل فصل validateBackup/applyBackup، ده متوقع.)');
  process.exit(2);
}

const run = expr => vm.runInContext(expr, sandbox);
const reset = () => run('S = clone(DEFAULTS); toasts.length = 0; saves = 0; renders = 0;');
const validate = obj => run('validateBackup(' + JSON.stringify(obj) + ')');
const importText = text => {
  reset();
  run('importData({ text: ' + JSON.stringify(text) + ' })');
  return { toasts: run('toasts.slice()'), S: run('JSON.parse(JSON.stringify(S))') };
};

// ---------- أدوات الاختبار ----------
let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); console.log('  ✓ ' + name); pass++; }
  catch (e) { console.log('  ✗ ' + name + ' — ' + e.message); fail++; }
}
function ok(v, msg) { if (!v) throw new Error(msg || 'متوقع true'); }
function eq(a, b, msg) {
  if (JSON.stringify(a) !== JSON.stringify(b)) {
    throw new Error((msg ? msg + ': ' : '') + 'متوقع ' + JSON.stringify(b) + ' لكن طلع ' + JSON.stringify(a));
  }
}

console.log('اختبار استيراد النسخة الاحتياطية — ' + path.basename(target));

// ---------- ١) الشكل ----------
console.log('\n١) الشكل (validateBackup)');
t('باك أب سليم يترجع ok', () => {
  const r = validate({ days: { '2026-12-20': { done: 1 } }, settings: { city: 'الجيزة' } });
  ok(r.ok, 'المفروض يعدي');
  eq(Object.keys(r.data.clean.days), ['2026-12-20'], 'الأيام');
  eq(r.data.settings.city, 'الجيزة', 'المدينة');
});
t('من غير days يترفض', () => ok(!validate({ settings: {} }).ok));
t('days نص يترفض', () => ok(!validate({ days: 'x' }).ok));
t('days مصفوفة يترفض', () => ok(!validate({ days: [] }).ok));
t('null يترفض', () => ok(!validate(null).ok));
t('مصفوفة فوق يترفض', () => ok(!validate([1, 2]).ok));

// ---------- ٢) الأمان ----------
console.log('\n٢) الأمان (تلويث الـprototype وأنواع غلط)');
t('__proto__ فوق بيتشال ومفيش تلويث', () => {
  const r = validate({ __proto__: { polluted: 1 }, days: { '2026-12-20': {} } });
  ok(r.ok, 'المفروض يعدي بعد التنضيف');
  ok(!Object.prototype.hasOwnProperty.call(r.data.clean, '__proto__'), 'المفتاح لسه موجود');
  eq(run('Object.prototype.polluted'), undefined, 'Object.prototype اتلوث');
});
t('constructor وprototype بيتشالوا', () => {
  const r = validate({ constructor: { x: 1 }, prototype: { y: 2 }, days: { d: {} } });
  ok(r.ok);
  eq(Object.keys(r.data.clean).filter(k => k === 'constructor' || k === 'prototype'), []);
});
t('settings.__proto__ بيتشال', () => {
  const r = validate({ days: { d: {} }, settings: { __proto__: { bad: 1 }, theme: 'dark' } });
  ok(r.ok);
  eq(r.data.settings.theme, 'dark', 'الإعداد السليم');
  eq(Object.keys(r.data.settings), ['theme'], 'مفاتيح الإعدادات');
});
t('نوع غلط لحقل معروف بيرفض الملف كله', () => {
  const r = validate({ days: { d: {} }, weights: 'مش مصفوفة' });
  ok(!r.ok, 'المفروض يترفض مش يتشال الحقل ونسيب الباقي');
  eq(r.reason, 'weights', 'السبب');
});
t('بيانات إضافية سليمة بتفضل', () => {
  const r = validate({ days: { d: {} }, ayahBookmarks: [{ s: 1, a: 2 }] });
  ok(r.ok);
  eq(r.data.clean.ayahBookmarks.length, 1, 'العلامات');
});

// ---------- ٣) SRP: الدالة النقية ----------
console.log('\n٣) SRP: التحقق مش بيلمس الحالة ولا الشاشة');
t('validateBackup مبيغيّرش S ولا بيعمل toast ولا save', () => {
  reset();
  const before = run('JSON.stringify(S)');
  validate({ days: { d: {} }, settings: { city: 'أسوان' } });
  eq(run('JSON.stringify(S)'), before, 'الحالة اتغيرت');
  eq(run('toasts.length'), 0, 'طلع toast');
  eq(run('saves'), 0, 'اتعمل save');
  eq(run('renders'), 0, 'اتعمل render');
});

// ---------- ٤) التطبيق ----------
console.log('\n٤) التطبيق (applyBackup)');
t('بيحط الأيام ويحافظ على الإعدادات الافتراضية', () => {
  reset();
  const r = validate({ days: { '2026-12-20': { done: 1 } }, settings: { city: 'الجيزة' } });
  run('applyBackup(' + JSON.stringify(r.data) + ')');
  eq(run('Object.keys(S.days)'), ['2026-12-20'], 'الأيام');
  eq(run('S.settings.city'), 'الجيزة', 'المدينة');
  eq(run('S.settings.theme'), run('DEFAULTS.settings.theme'), 'الثيم الافتراضي');
});
t('settings محتفظة بالـprototype الطبيعي', () => {
  reset();
  const r = validate({ days: { d: {} }, settings: { __proto__: { bad: 1 } } });
  run('applyBackup(' + JSON.stringify(r.data) + ')');
  eq(run('Object.getPrototypeOf(S.settings) === Object.prototype'), true, 'الـprototype اتغير');
});

// ---------- ٥) التوصيل ----------
console.log('\n٥) التوصيل والرد على المستخدم (importData)');
t('ملف سليم: رسالة نجاح + الحالة اتغيرت', () => {
  const res = importText(JSON.stringify({ days: { '2026-12-20': { done: 1 } }, settings: { city: 'الجيزة' } }));
  eq(res.toasts.length, 1, 'عدد الرسائل');
  ok(/اتستورد/.test(res.toasts[0]), 'رسالة النجاح: ' + res.toasts[0]);
  eq(Object.keys(res.S.days), ['2026-12-20'], 'الأيام');
  eq(run('saves'), 1, 'save مرة واحدة');
  eq(run('renders'), 1, 'render مرة واحدة');
});
t('JSON تالف: رسالة الخطأ', () => {
  const res = importText('{ ده مش JSON');
  eq(res.toasts, ['الملف مش مفهوم']);
  eq(run('saves'), 0, 'مفيش save');
});
t('شكل غلط: رسالة الخطأ والحالة زي ما هي', () => {
  const res = importText(JSON.stringify({ days: 'x' }));
  eq(res.toasts, ['الملف مش مفهوم']);
  eq(Object.keys(res.S.days).length, 0, 'الأيام اتغيرت');
});
t('ملف فيه __proto__: بيتستورد من غير تلويث', () => {
  const res = importText(JSON.stringify({ __proto__: { polluted: 1 }, days: { d: {} } }));
  ok(/اتستورد/.test(res.toasts[0]), 'المفروض ينجح: ' + res.toasts[0]);
  eq(run('Object.prototype.polluted'), undefined, 'Object.prototype اتلوث');
});

// ---------- ٦) قيم غلط = الملف كله مرفوض (BUG-002) ----------
console.log('\n٦) قيم غلط: الملف كله يترفض (BUG-002)');
t('settings.lat نص يترفض', () => ok(!validate({ days: { d: {} }, settings: { lat: 'abc' } }).ok));
t('settings.lat بره المدى يترفض (200)', () => ok(!validate({ days: { d: {} }, settings: { lat: 200 } }).ok));
t('settings.lat في المدى يعدي (-90 و 90)', () => {
  ok(validate({ days: { d: {} }, settings: { lat: -90 } }).ok);
  ok(validate({ days: { d: {} }, settings: { lat: 90 } }).ok);
});
t('settings.offsets.fajr نص يترفض', () => ok(!validate({ days: { d: {} }, settings: { offsets: { fajr: 'x' } } }).ok));
t('settings نص بدل كائن يترفض', () => ok(!validate({ days: { d: {} }, settings: 'x' }).ok));
t('يوم = null يترفض', () => ok(!validate({ days: { '2026-12-20': null } }).ok));
t('يوم = نص يترفض', () => ok(!validate({ days: { '2026-12-20': 'x' } }).ok));
t('إعداد مش معروف بيتحفظ زي ما هو', () => {
  const r = validate({ days: { d: {} }, settings: { futureThing: 5 } });
  ok(r.ok);
  eq(r.data.settings.futureThing, 5, 'الإعداد الجديد');
});
t('ملف مرفوض ما بيمسحش البيانات ولا بيعمل save', () => {
  const res = importText(JSON.stringify({ days: { '2026-12-20': null }, settings: { lat: 'abc' } }));
  eq(res.S.days, {}, 'الأيام اتمسحت');
  eq(run('saves'), 0, 'اتعمل save');
});
t('importData بيقول «قيم غلط» مش «الملف مش مفهوم»', () => {
  const res = importText(JSON.stringify({ days: { d: {} }, settings: { lat: 'abc' } }));
  ok(/قيم غلط/.test(res.toasts[0] || ''), 'الرسالة: ' + (res.toasts[0] || 'مفيش'));
});

// ---------- ٦ب) شكل اليوم ونطاق الإزاحات (مراجعة ٢١/١٢) ----------
console.log('\n٦ب) شكل اليوم + نطاق الإزاحات');
t('يوم فيه prayers نص يترفض', () => ok(!validate({ days: { d: { prayers: 'x' } } }).ok));
t('يوم فيه quran نص يترفض', () => ok(!validate({ days: { d: { quran: 'x' } } }).ok));
t('يوم فيه tasks مش مصفوفة يترفض', () => ok(!validate({ days: { d: { tasks: 'x' } } }).ok));
t('يوم فيه workout نص يترفض', () => ok(!validate({ days: { d: { workout: 'x' } } }).ok));
t('يوم فاضي {} يعدي (day() بتملا الافتراضي)', () => ok(validate({ days: { d: {} } }).ok));
t('يوم كامل سليم يعدي', () => {
  ok(validate({ days: { d: { prayers: { fajr: true }, quran: 3, tasks: [], workout: { on: false, type: '' }, reading: { unit: 'pages', amount: 2 }, family: {}, fasting: { fasted: false, type: '' }, adhkar: {} } } }).ok);
});
t('settings.offsets.fajr = 1e9 يترفض', () => ok(!validate({ days: { d: {} }, settings: { offsets: { fajr: 1e9 } } }).ok));
t('settings.offsets.fajr = -5 يعدي', () => ok(validate({ days: { d: {} }, settings: { offsets: { fajr: -5 } } }).ok));
t('settings.iqama.fajr = -1 يترفض', () => ok(!validate({ days: { d: {} }, settings: { iqama: { fajr: -1 } } }).ok));
t('settings.iqama.fajr = 20 يعدي', () => ok(validate({ days: { d: {} }, settings: { iqama: { fajr: 20 } } }).ok));
t('settings.preAlert = 999 يترفض', () => ok(!validate({ days: { d: {} }, settings: { preAlert: 999 } }).ok));
t('يوم فيه workout.type = null يعدي (مش متحدد)', () => {
  const r = validate({ days: { d: { workout: { on: false, type: null } } } });
  ok(r.ok, 'السبب: ' + (r.reason || ''));
});
t('يوم فيه quran = null و tasks = null يعدي', () => {
  ok(validate({ days: { d: { quran: null, tasks: null } } }).ok);
});
t('settings.lat = null لسه يترفض', () => {
  const r = validate({ days: { d: {} }, settings: { lat: null } });
  ok(!r.ok, 'المفروض يترفض');
  eq(r.reason, 'settings.lat', 'السبب');
});
t('يوم فيه prayers نص لسه يترفض', () => ok(!validate({ days: { d: { prayers: 'x' } } }).ok));

// ---------- ٧) BUG-001: الأذكار في نفس موديول البيانات ----------
console.log('\n٧) BUG-001: أذكار الصباح/المساء بتقرا من موديولها');
const blocks = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
const dataIdx = blocks.findIndex(b => b.includes('var DATA = {'));
const viewIdx = blocks.findIndex(b => b.includes('function viewAdhkarPart'));
const shellIdx = blocks.findIndex(b => b.includes('var TITLES = {'));
t('دالة أذكار الصباح/المساء موجودة', () => ok(viewIdx >= 0, 'مش موجودة خالص'));
t('وهي في نفس موديول DATA', () => eq(viewIdx, dataIdx, 'موديول تاني'));
t('وموديول الشل مش بينادي DATA ولا dhBump', () => {
  ok(shellIdx >= 0, 'موديول الشل مش موجود');
  const shell = blocks[shellIdx];
  ok(!/DATA\./.test(shell), 'الشل لسه بيستخدم DATA');
  ok(!/\bdhBump\s*\(/.test(shell), 'الشل لسه بينادي dhBump');
});
t('ومصدَّرين عبر window.YawmiExtraViews', () => {
  ok(/window\.YawmiExtraViews\s*=/.test(html), 'مفيش تصدير');
  const m = html.match(/window\.YawmiExtraViews\s*=\s*\{([\s\S]*?)\};/);
  ok(m && /adhkarm/.test(m[1]) && /adhkare/.test(m[1]), 'adhkarm/adhkare مش مصدّرين');
});

// ---------- ٨) DIP: مصدر واحد للتفسير ----------
console.log('\n٨) DIP: كل روابط التفسير من مكان واحد (YAWMI-DIP-001)');
function tafsirBlock() {
  const i = html.indexOf('var TAFSIR_SOURCE = {');
  if (i < 0) return null;
  const open = html.indexOf('{', i);
  const close = matchBrace(html, open);
  return close < 0 ? null : html.slice(i, close + 1);
}
const tb = tafsirBlock();
t('مصدر التفسير موجود', () => ok(tb, 'مفيش TAFSIR_SOURCE'));
t('مفيش أي رابط تفسير برّه المصدر', () => {
  ok(tb, 'مفيش TAFSIR_SOURCE');
  const outside = html.replace(tb, '');
  eq(outside.includes('cdn.jsdelivr.net'), false, 'jsdelivr برّه المصدر');
  eq(outside.includes('api.alquran.cloud'), false, 'alquran.cloud برّه المصدر');
  eq(outside.includes('api.quran.com'), false, 'quran.com برّه المصدر');
});
t('رابط الآية من spa مثبّت على نفس الcommit', () => {
  eq(run("TAFSIR_SOURCE.ayah({kind:'spa', ed:'ar-tafsir-ibn-kathir'}, 2, 255)"),
    'https://cdn.jsdelivr.net/gh/spa5k/tafsir_api@311a038bf532fa84566ca1bb2cdbeb210da3d5ed/tafsir/ar-tafsir-ibn-kathir/2/255.json');
});
t('رابط الآية من cloud', () => {
  eq(run("TAFSIR_SOURCE.ayah({kind:'cloud', ed:'ar.muyassar'}, 2, 255)"),
    'https://api.alquran.cloud/v1/ayah/2:255/ar.muyassar');
});
t('رابط السورة من spa', () => {
  eq(run("TAFSIR_SOURCE.surah({kind:'spa', ed:'ar-tafsir-al-tabari'}, 18)"),
    'https://cdn.jsdelivr.net/gh/spa5k/tafsir_api@311a038bf532fa84566ca1bb2cdbeb210da3d5ed/tafsir/ar-tafsir-al-tabari/18.json');
});
t('رابط السورة من cloud', () => {
  eq(run("TAFSIR_SOURCE.surah({kind:'cloud', ed:'ar.qurtubi'}, 18)"),
    'https://api.alquran.cloud/v1/surah/18/ar.qurtubi');
});
t('رابط كلمات الآية', () => {
  eq(run("TAFSIR_SOURCE.words('2:255')"),
    'https://api.quran.com/api/v4/verses/by_key/2:255?words=true&word_fields=transliteration,root,lemma&language=ar');
});

// ---------- ٩) quran مش متحدد + المفاتيح الزيادة ----------
console.log('\n٩) quran مش متحدد + المفاتيح الزيادة (YAWMI-DAYDEF-001 / YAWMI-SHAPE-001)');
t('يوم مستورد فيه quran = null: day() بتحط ٠', () => {
  const res = importText(JSON.stringify({ days: { '2026-12-20': { quran: null } } }));
  eq(res.S.days['2026-12-20'].quran, null, 'الملف نفسه فيه null');
  eq(run('day("2026-12-20").quran'), 0, 'قيمة quran بعد day()');
});
t('يوم مستورد من غير quran خالص: day() بتحط ٠', () => {
  importText(JSON.stringify({ days: { '2026-12-20': { prayers: {} } } }));
  eq(run('day("2026-12-20").quran'), 0, 'قيمة quran بعد day()');
});
t('quran = 5 ما بيتغيرش', () => {
  importText(JSON.stringify({ days: { '2026-12-20': { quran: 5 } } }));
  eq(run('day("2026-12-20").quran'), 5);
});
t('مفتاح زيادة جوّه prayers بيتشال مع تحذير', () => {
  const res = importText(JSON.stringify({ days: { '2026-12-20': { prayers: { fajr: 'ontime', foo: true } } } }));
  eq(res.S.days['2026-12-20'].prayers, { fajr: 'ontime' }, 'اللي فضل من prayers');
  const m = res.toasts[0] || '';
  ok(/foo/.test(m), 'اسم المفتاح في التحذير: ' + m);
  ok(/اتشال/.test(m), 'التحذير بيقول اتشال: ' + m);
  ok(/اتستورد/.test(m), 'التحذير بيقول باقي البيانات اتستوردت: ' + m);
});
t('مفتاح زيادة جوّه adhkar بيتشال', () => {
  const res = importText(JSON.stringify({ days: { d: { adhkar: { morning: true, night: true } } } }));
  eq(res.S.days.d.adhkar, { morning: true }, 'اللي فضل من adhkar');
  ok(/night/.test(res.toasts[0] || ''), 'اسم المفتاح: ' + (res.toasts[0] || ''));
});
t('family: عضو مسجّل بيفضل، مفتاح مش عضو بيتشال', () => {
  const res = importText(JSON.stringify({ family: { members: [{ id: 'm1', name: 'سارة' }], tasks: [] }, days: { d: { family: { m1: true, ghost: true } } } }));
  eq(res.S.days.d.family, { m1: true }, 'اللي فضل من family');
  ok(/ghost/.test(res.toasts[0] || ''), 'اسم المفتاح: ' + (res.toasts[0] || ''));
});
t('family من غير قايمة أعضاء: المفاتيح بتتساب زي ما هي', () => {
  const res = importText(JSON.stringify({ days: { d: { family: { m1: true } } } }));
  eq(res.S.days.d.family, { m1: true });
});
t('نسخة نضيفة: نفس رسالة النجاح القديمة من غير تحذير', () => {
  const res = importText(JSON.stringify({ days: { '2026-12-20': { prayers: { fajr: 'ontime' }, adhkar: { morning: true } } } }));
  eq(res.toasts, ['اتستورد 1 يوم']);
});
t('مفتاح زيادة في أكتر من يوم: كلهم في التحذير', () => {
  const res = importText(JSON.stringify({ days: { d1: { prayers: { aa: true } }, d2: { prayers: { bb: true } } } }));
  const m = res.toasts[0] || '';
  ok(/aa/.test(m) && /bb/.test(m), 'المفاتيح: ' + m);
  ok(/اتشال 2/.test(m), 'العدد: ' + m);
});
t('مفتاح زيادة مش بيمنع الاستيراد', () => {
  const res = importText(JSON.stringify({ days: { '2026-12-20': { prayers: { zzz: true } } } }));
  eq(run('saves'), 1, 'save');
  eq(Object.keys(res.S.days), ['2026-12-20'], 'الأيام');
});

t('مفتاح زيادة على مستوى اليوم نفسه بيتشال مع تحذير', () => {
  const res = importText(JSON.stringify({ days: { '2026-12-20': { quran: 3, note: 'hi' } } }));
  eq(Object.keys(res.S.days['2026-12-20']).sort(), ['quran'], 'حقول اليوم الباقية');
  eq(res.S.days['2026-12-20'].quran, 3, 'قيمة quran اتحفظت');
  const m = res.toasts[0] || '';
  ok(/note/.test(m), 'اسم المفتاح: ' + m);
  ok(/حقول اليوم/.test(m), 'بيقول إنه على مستوى اليوم: ' + m);
  ok(/اتشال/.test(m) && /اتستورد/.test(m), 'التحذير كامل: ' + m);
});
t('حقل يوم معروف ما بيتشالش (quran · tasks · reading)', () => {
  const res = importText(JSON.stringify({ days: { d: { quran: 2, tasks: [], reading: { unit: 'pages', amount: 4 } } } }));
  eq(Object.keys(res.S.days.d).sort(), ['quran', 'reading', 'tasks'], 'الحقول');
  eq(res.toasts, ['اتستورد 1 يوم'], 'مفيش تحذير');
});
t('التحذير عربي مش مسار إنجليزي', () => {
  const res = importText(JSON.stringify({ days: { '2026-12-20': { prayers: { foo: true } } } }));
  const m = res.toasts[0] || '';
  ok(/الصلوات/.test(m), 'اسم الحقل بالعربي: ' + m);
  eq(/days\./.test(m), false, 'لسه فيه مسار إنجليزي: ' + m);
  ok(/2026-12-20/.test(m), 'التاريخ موجود: ' + m);
});
t('حقل يوم زيادة + مفتاح جوّه prayers: الاتنين في تحذير واحد', () => {
  const res = importText(JSON.stringify({ days: { d: { quran: 1, note: 'x', adhkar: { night: true } } } }));
  const m = res.toasts[0] || '';
  ok(/note/.test(m) && /night/.test(m), 'الاتنين: ' + m);
  ok(/اتشال 2/.test(m), 'العدد: ' + m);
});

console.log('\n' + (fail === 0 ? 'النتيجة: ' + pass + '/' + (pass + fail) + ' ناجح ✓' : 'النتيجة: ' + pass + ' ناجح · ' + fail + ' فاشل ✗'));
process.exit(fail === 0 ? 0 : 1);
