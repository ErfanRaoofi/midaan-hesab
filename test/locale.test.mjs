import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
const text = await readFile(new URL('../web/src/core/locale.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(text, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
}).outputText;
const l = await import('data:text/javascript;base64,' + Buffer.from(compiled).toString('base64'));
test('Persian presentation localizes Latin and Arabic-Indic digits', () => {
  assert.equal(l.faDigits('کد 00-١٢-۳۴'), 'کد ۰۰-۱۲-۳۴');
  assert.equal(l.asciiDigits('۰۰۱۲٣'), '00123');
});
test('Rial/toman keeps exact minor amounts and Persian separators', () => {
  assert.equal(l.amountInRials('۱۲٬۳۴۵٫۶', 'toman'), 123456);
  assert.equal(l.amountInRials('۱۲۳٬۴۵۶', 'rial'), 123456);
  assert.equal(l.displayAmount(12345678, 'toman'), '۱٬۲۳۴٬۵۶۷٫۸');
  assert.equal(l.displayAmount(12345678, 'rial'), '۱۲٬۳۴۵٬۶۷۸');
  assert.equal(l.displayAmount(-8, 'toman'), '−۰٫۸');
  assert.equal(l.displayAmount(123456789012345678901n, 'toman'), '۱۲٬۳۴۵٬۶۷۸٬۹۰۱٬۲۳۴٬۵۶۷٬۸۹۰٫۱');
  assert.throws(() => l.amountInRials('۱۲٫۳', 'rial'));
  assert.throws(() => l.amountInRials('۱۲٫۳۴', 'toman'));
  assert.throws(() => l.amountInRials('۹۰۰۷۱۹۹۲۵۴۷۴۰۹۹۲', 'rial'));
  assert.equal(l.entryText('1234567.5'), '۱٬۲۳۴٬۵۶۷٫۵');
});
test('Persian spell-out preserves currency and remainder', () => {
  assert.equal(
    l.amountWords(12345678, 'toman'),
    'یک میلیون و دویست و سی و چهار هزار و پانصد و شصت و هفت تومان و هشت ریال',
  );
  assert.equal(l.amountWords(2125000, 'rial'), 'دو میلیون و صد و بیست و پنج هزار ریال');
  assert.equal(l.amountWords(-8, 'toman'), 'منفی هشت ریال');
  assert.equal(l.amountWords(0, 'rial'), 'صفر ریال');
});
test('input digits convert in real time without grouping or altering identifier punctuation', () => {
  assert.equal(l.inputDigits('12٣۴.50'), '۱۲۳۴٫۵۰');
  assert.equal(l.inputDigits('0001.'), '۰۰۰۱٫');
  assert.equal(l.inputDigits('٠١٬۲۳۴٫۵'), '۰۱٬۲۳۴٫۵');
  assert.equal(l.inputDigits('AB٠12.4-5', false), 'AB۰۱۲.۴-۵');
  assert.equal(l.inputDigits(''), '');
});
test('live numeric input groups just the whole part and preserves in-progress precision', () => {
  assert.deepEqual(l.liveNumberEntry('12345.'), { value: '۱۲٬۳۴۵٫', start: 7, end: 7 });
  assert.equal(l.liveNumberEntry('٠١,٢٣٤.۵۰۰').value, '۰۱٬۲۳۴٫۵۰۰');
  assert.equal(l.liveNumberEntry('').value, '');
  assert.equal(l.liveNumberEntry('0.000').value, '۰٫۰۰۰');
  assert.equal(l.liveNumberEntry('۱۲۳۴.٥.۰').value, '۱۲۳۴٫۵٫۰');
  assert.equal(l.liveNumberEntry('9'.repeat(65)).value.replaceAll('٬', '').length, 65);
  assert.equal(l.amountInRials(l.liveNumberEntry('12345.6').value, 'toman'), 123456);
});
test('live grouping maps caret and ranges by meaningful digit boundaries', () => {
  assert.deepEqual(l.liveNumberEntry('۱۲۳۴۵', 3), { value: '۱۲٬۳۴۵', start: 4, end: 4 });
  assert.deepEqual(l.liveNumberEntry('۱٬۹۲۳۴', 3), { value: '۱۹٬۲۳۴', start: 2, end: 2 });
  assert.deepEqual(l.liveNumberEntry('۱۲٬۳۴۵۶', 3, 6), { value: '۱۲۳٬۴۵۶', start: 2, end: 6 });
  assert.deepEqual(l.liveNumberEntry('۱۲٬۳۴۵٫۶', 3), { value: '۱۲٬۳۴۵٫۶', start: 3, end: 3 });
});
test('a lone zero is detected and leftover leading zeroes are removed', () => {
  assert.equal(l.isLoneZero('۰'), true);
  assert.equal(l.isLoneZero('۰٫۰'), true);
  assert.equal(l.isLoneZero('۰٫۵'), false);
  assert.equal(l.withoutLeadingZeros('۰۱۵٬۰۰۰'), '۱۵٬۰۰۰');
  assert.equal(l.withoutLeadingZeros('۰٫۵۰'), '۰٫۵۰');
});
test('money hint shows the toman amount and toman words on separate lines', () => {
  assert.deepEqual(l.moneyHintLines('۱۲٬۳۴۵', 'rial'), {
    amount: '۱٬۲۳۴٫۵ تومان',
    words: 'یک هزار و دویست و سی و چهار تومان و پنج ریال',
  });
  assert.equal(
    l.moneyHint('۱۲٬۳۴۵', 'rial'),
    '۱٬۲۳۴٫۵ تومان\nیک هزار و دویست و سی و چهار تومان و پنج ریال',
  );
  assert.deepEqual(l.moneyHintLines('۲۵۱٬۱۱۱٬۴۵۵', 'rial'), {
    amount: '۲۵٬۱۱۱٬۱۴۵٫۵ تومان',
    words: 'بیست و پنج میلیون و صد و یازده هزار و صد و چهل و پنج تومان و پنج ریال',
  });
  assert.equal(l.moneyHint('', 'rial'), '');
  assert.equal(l.moneyHintLines('', 'rial'), null);
});
test('Backspace and Delete at a generated separator remove the adjacent digit', () => {
  assert.deepEqual(l.deleteAtGrouping('۱۲٬۳۴۵', 3, true), { value: '۱٬۳۴۵', start: 1, end: 1 });
  assert.deepEqual(l.deleteAtGrouping('۱۲٬۳۴۵', 2, false), { value: '۱٬۲۴۵', start: 3, end: 3 });
  assert.deepEqual(l.deleteAtGrouping('۱٬۲۳۴٫۰', 2, true), { value: '۲۳۴٫۰', start: 0, end: 0 });
  assert.equal(l.deleteAtGrouping('۱۲٬۳۴۵', 3, false), null);
  assert.equal(l.deleteAtGrouping('AB٬۱۲۳', 3, true), null);
});
