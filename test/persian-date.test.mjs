import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const encode = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const compile = async (name) =>
  ts.transpileModule(
    await readFile(new URL('../web/src/core/' + name + '.ts', import.meta.url), 'utf8'),
    {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
    },
  ).outputText;
const locale = encode(await compile('locale'));
const d = await import(
  encode(
    (await compile('persian-date'))
      .replace("'./locale'", JSON.stringify(locale))
      .replace("'jalaali-js'", JSON.stringify(import.meta.resolve('jalaali-js'))),
  )
);

test('Persian, Arabic and compact digits map to strict Gregorian date-only values', () => {
  assert.equal(d.asIsoDate(d.parsePersianDate('۱۴۰۵/۱/۱')), '2026-03-21');
  assert.equal(d.asIsoDate(d.parsePersianDate('١٤٠٣١٢٣٠')), '2025-03-20');
  assert.equal(d.displayPersianDate(d.parsePersianDate('1405/9/7')), '۱۴۰۵/۰۹/۰۷');
  assert.equal(d.parsePersianDate('1404/12/30'), null);
  assert.equal(d.parsePersianDate('1405/7/31'), null);
  assert.equal(d.parsePersianDate('1405/13/1'), null);
  assert.equal(d.parsePersianDate('2026-03-21'), null);
  assert.equal(d.parsePersianDate('1405/9'), null);
});
test('calendar uses Saturday start, leap dates and Tehran local day', () => {
  assert.equal(d.firstWeekday(1405, 1), 0);
  assert.equal(d.monthDays(1403, 12), 30);
  assert.equal(d.monthDays(1404, 12), 29);
  assert.equal(
    d.displayPersianDate(d.shiftPersianDay({ jy: 1404, jm: 12, jd: 29 }, 1)),
    '۱۴۰۵/۰۱/۰۱',
  );
  assert.equal(
    d.displayPersianDate(d.todayInTehran(new Date('2026-03-20T20:29:00Z'))),
    '۱۴۰۴/۱۲/۲۹',
  );
  assert.equal(
    d.displayPersianDate(d.todayInTehran(new Date('2026-03-20T20:30:00Z'))),
    '۱۴۰۵/۰۱/۰۱',
  );
});
