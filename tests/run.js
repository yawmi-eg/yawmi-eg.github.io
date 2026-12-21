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
var C = { ar: function (n) { return String(n); } };
function FileReader() { var self = this; this.readAsText = function (f) { self.result = f.text; self.onload(); }; }
`;

try {
  const code = [
    extractDefaults(),
    stub,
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
t('نوع غلط لحقل معروف بيتشال والباقي بيفضل', () => {
  const r = validate({ days: { d: {} }, weights: 'مش مصفوفة', pauses: [1] });
  ok(r.ok);
  eq(Object.keys(r.data.clean).includes('weights'), false, 'weights المفروض يتشال');
  ok(Object.keys(r.data.clean).includes('pauses'), 'pauses المفروض يفضل');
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

console.log('\n' + (fail === 0 ? 'النتيجة: ' + pass + '/' + (pass + fail) + ' ناجح ✓' : 'النتيجة: ' + pass + ' ناجح · ' + fail + ' فاشل ✗'));
process.exit(fail === 0 ? 0 : 1);
