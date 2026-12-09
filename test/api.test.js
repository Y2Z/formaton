import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CharSet, compile, FormatonSyntaxError, FormatonUnsupportedError } from '../dist/index.js';

test('CharSet operations', () => {
  const a = CharSet.fromRanges([
    [10, 20],
    [21, 25],
    [30, 40],
  ]);
  assert.deepEqual(a.ranges(), [
    [10, 25],
    [30, 40],
  ]);
  assert.equal(a.size, 27);
  assert.ok(a.has(25) && !a.has(26) && a.has(30));
  assert.deepEqual(a.intersect(CharSet.range(20, 35)).ranges(), [
    [20, 25],
    [30, 35],
  ]);
  assert.ok(a.complement().complement().equals(a));
  assert.deepEqual(a.minus(CharSet.of(15)).ranges(), [
    [10, 14],
    [16, 25],
    [30, 40],
  ]);
  assert.equal(a.nth(16), 26 + 4);
  assert.equal(CharSet.of(65).single(), 65);
});

test('invalid patterns throw FormatonSyntaxError', () => {
  for (const p of ['(', 'a{2,1}', '[z-a]', '*a', '\\', '[a-]']) {
    assert.throws(() => compile(p, { mode: 'v' }), FormatonSyntaxError, p);
  }
});

test('patterns an automaton cannot model throw FormatonUnsupportedError', () => {
  for (const p of ['(a)\\1', '(?<x>a)\\k<x>', '(?=a)a', '(?!a)b', '(?<=a)b', 'a\\bb', 'a{20000}', '\\p{RGI_Emoji}']) {
    assert.throws(() => compile(p, { mode: 'v' }), FormatonUnsupportedError, p);
  }
});

test('u mode follows the older class syntax', () => {
  const v = compile('[a-]{2}', { mode: 'u' });
  assert.ok(v.test('a-'));
  assert.throws(() => compile('[a-]', { mode: 'v' }), FormatonSyntaxError);
});

test('astral characters count as two UTF-16 units for lengths', () => {
  const v = compile('[\\u{1F600}-\\u{1F64F}]{1,2}', { mode: 'v' });
  assert.equal(v.minLength(), 2);
  assert.equal(v.maxLength(), 4);
  assert.ok(v.test('😀😃'));
});

test('unbounded and empty patterns', () => {
  assert.equal(compile('\\d+').maxLength(), Infinity);
  assert.equal(compile('\\d+').example({ length: 'max' }), '0'); // falls back to shortest
  assert.equal(compile('[]', { mode: 'v' }).example(), null);
  assert.equal(compile('[]', { mode: 'v' }).minLength(), null);
  assert.equal(compile('').example(), '');
  assert.ok(compile('').test(''));
});

test('example() picks readable characters', () => {
  assert.equal(compile('[^0-9]').example(), 'A');
  assert.equal(compile('.').example(), '0');
  const random = () => 0.999;
  assert.equal(compile('[a-c]').example({ random }), 'c');
});

test('allowedNext() and isPrefix()', () => {
  const v = compile('(ab|ac)d');
  assert.equal(v.allowedNext('a').toString(), '[b-c]');
  assert.equal(v.allowedNext('x'), null);
  assert.equal(v.isPrefix('ab'), true);
  assert.equal(v.isPrefix('ad'), false);
});

test('integerRangePattern() matches exactly lo..hi (including negative ranges)', async () => {
  const { integerRangePattern } = await import('../dist/index.js');
  for (const [lo, hi] of [
    [0, 0],
    [0, 9],
    [1, 12],
    [0, 59],
    [7, 7],
    [5, 123],
    [10, 99],
    [100, 999],
    [1, 1000],
    [19, 2024],
    [123, 4567],
    [0, 99999],
    [-1, 5],
    [-12, 12],
    [-40, 50],
    [-100, -10],
    [-100, -1],
    [-7, -7],
  ]) {
    const v = compile(integerRangePattern(lo, hi));
    const start = Math.min(lo - 20, -10);
    const end = Math.max(hi + 50, 10);
    for (let n = start; n <= end; n++) assert.equal(v.test(String(n)), n >= lo && n <= hi, `${lo}..${hi}: ${n}`);
    assert.ok(!v.test('-0'), 'no negative zero');
    assert.ok(!v.test('0' + String(Math.max(Math.abs(lo), 1))), 'no leading zeros');
  }
  // With max 12, "1" can grow but "2" cannot: what type=number auto-advance relies on.
  const month = compile(integerRangePattern(1, 12));
  assert.equal(month.allowedNext('1').isEmpty, false);
  assert.equal(month.allowedNext('2').isEmpty, true);
  assert.throws(() => integerRangePattern(5, 1), RangeError);
  assert.throws(() => integerRangePattern(1.5, 5), RangeError);
});

test('fix() reports rejected input', () => {
  const v = compile(String.raw`\d{3}-\d{2}`);
  assert.equal(v.fix('12a45').rejected, 'a45');
  assert.equal(v.fix('12a45', { drop: true }).rejected, 'a');
  assert.equal(v.fix('12345').rejected, '');
  assert.equal(v.fix('1234567').rejected, '67');
});

test('unformat() from an offset', () => {
  const v = compile(String.raw`\(\d{3}\) \d{3}`);
  assert.equal(v.unformat('(212) 555', 4), '555');
  assert.equal(v.unformat('(212) 555', 3), '2555');
});

test('masks hide forced characters that follow a choice', () => {
  const dmy = compile(String.raw`(0[1-9]|[12]\d|3[01])\/(0[1-9]|1[0-2])\/(19|20)\d{2}`);
  assert.equal(dmy.mask(), '__/__/____'); // not "__/__/_9__"
  assert.equal(compile(String.raw`DE\d{2} \d{4}`).mask(), 'DE__ ____');
  assert.equal(compile(String.raw`0x[0-9a-f]{4}`).mask(), '0x____');
  assert.equal(compile(String.raw`\+1 \(\d{3}\)`).mask(), '+1 (___)');
});

test('mid-pattern ^ is exact for isPrefix, lengths, alphabet and value lengths', () => {
  for (const p of ['a^b', 'ab^c', 'a+b^c']) {
    const v = compile(p);
    assert.equal(v.isPrefix(''), false, p);
    assert.equal(v.isPrefix('a'), false, p);
    assert.equal(v.minLength(), null, p);
    assert.equal(v.maxLength(), null, p);
    assert.equal(v.minValueLength(), null, p);
    assert.equal(v.maxValueLength(), null, p);
    assert.equal(v.alphabet().isEmpty, true, p);
  }
  const alt = compile('a(^|ccc)');
  assert.equal(alt.minLength(), 4);
  assert.equal(alt.maxLength(), 4);
  assert.ok(alt.test('accc'));
  assert.ok(!alt.test('a'));
  const emptyAnchor = compile('^$');
  assert.equal(emptyAnchor.minLength(), 0);
  assert.equal(emptyAnchor.maxLength(), 0);
  assert.ok(emptyAnchor.test(''));
});

test('long padded \\u{} escapes and v-mode string class operations', () => {
  const u = compile('\\u{00000000000000041}{000000000000000000000000000000000000000000000000000000000000000002}', { mode: 'v' });
  assert.ok(u.test('AA'));
  const inter = compile('[\\q{ab|cd|a}&&[a-z\\q{ab}]]', { mode: 'v' });
  assert.ok(inter.test('ab') && inter.test('a') && !inter.test('cd'));
  const sub = compile('[\\q{ab|cd|a}--[a\\q{cd}]]', { mode: 'v' });
  assert.ok(sub.test('ab') && !sub.test('cd') && !sub.test('a'));
});

test('fix() with insertSeparators and dropDelimiters', () => {
  const t12 = compile(String.raw`(0?[1-9]|1[0-2]):[0-5]\d ?[AP]M`);
  assert.equal(t12.fix('130pm', { insertSeparators: true }).value, '1:30PM');
  assert.equal(t12.fix('1230pm', { insertSeparators: true }).value, '12:30PM');

  const uk = compile(String.raw`[A-Z]{1,2}\d[A-Z\d]? \d[A-Z]{2}`);
  assert.equal(uk.fix('m11aa', { insertSeparators: true }).value, 'M1 1AA');
  assert.equal(uk.fix('cr26xh', { insertSeparators: true }).value, 'CR2 6XH');

  const ipv4 = compile(String.raw`((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)`);
  assert.equal(ipv4.fix('256', { insertSeparators: true }).value, '25.6');

  const phone = compile(String.raw`\+1 \([2-9]\d{2}\) \d{3}-\d{4}`);
  assert.equal(phone.fix('212-555-1234', { dropDelimiters: true }).value, '+1 (212) 555-1234');
  assert.equal(phone.fix('212x5551234', { dropDelimiters: true }).rejected, 'x5551234');

  const mac = compile(String.raw`[0-9A-F]{2}(:[0-9A-F]{2}){5}`);
  assert.equal(mac.fix('00-1a-2b-3c-4d-5e', { dropDelimiters: true }).value, '00:1A:2B:3C:4D:5E');
});

test('fixedMask() requires fixed positions across all branches and handles literal maskChar', () => {
  assert.equal(compile(String.raw`(\d{3}-\d{4}|\d{4}-\d{3})`).fixedMask(), null);
  assert.equal(compile(String.raw`ID_\d{4}`).fixedMask('_'), 'ID_____');
  assert.equal(compile(String.raw`(0[1-9]|[12]\d|3[01])\/(0[1-9]|1[0-2])\/(19|20)\d{2}`).fixedMask(), '__/__/____');
  assert.equal(compile(String.raw`[A-Z]{4}`).fixedMask(), null);
});
