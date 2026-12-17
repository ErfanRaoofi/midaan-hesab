import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';
const text=await readFile(new URL('../web/src/locale.ts',import.meta.url),'utf8');
const compiled=ts.transpileModule(text,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText;
const l=await import('data:text/javascript;base64,'+Buffer.from(compiled).toString('base64'));
test('Rial/toman keeps exact minor amounts and Persian separators',()=>{
 assert.equal(l.amountInRials('۱۲٬۳۴۵٫۶','toman'),123456);
 assert.equal(l.amountInRials('۱۲۳٬۴۵۶','rial'),123456);
 assert.equal(l.displayAmount(12345678,'toman'),'۱٬۲۳۴٬۵۶۷٫۸');
 assert.equal(l.displayAmount(12345678,'rial'),'۱۲٬۳۴۵٬۶۷۸');
 assert.equal(l.displayAmount(-8,'toman'),'−۰٫۸');
 assert.equal(l.displayAmount(123456789012345678901n,'toman'),'۱۲٬۳۴۵٬۶۷۸٬۹۰۱٬۲۳۴٬۵۶۷٬۸۹۰٫۱');
 assert.throws(()=>l.amountInRials('۱۲٫۳','rial'));
 assert.throws(()=>l.amountInRials('۱۲٫۳۴','toman'));
 assert.throws(()=>l.amountInRials('۹۰۰۷۱۹۹۲۵۴۷۴۰۹۹۲','rial'));
 assert.equal(l.entryText('1234567.5'),'۱٬۲۳۴٬۵۶۷٫۵');
});
test('Persian spell-out preserves currency and remainder',()=>{
 assert.equal(l.amountWords(12345678,'toman'),'یک میلیون و دویست و سی و چهار هزار و پانصد و شصت و هفت تومان و هشت ریال');
 assert.equal(l.amountWords(2125000,'rial'),'دو میلیون و صد و بیست و پنج هزار ریال');
 assert.equal(l.amountWords(-8,'toman'),'منفی هشت ریال');
 assert.equal(l.amountWords(0,'rial'),'صفر ریال');
});
test('input digits convert in real time without grouping or altering identifier punctuation',()=>{
 assert.equal(l.inputDigits('12٣۴.50'),'۱۲۳۴٫۵۰');
 assert.equal(l.inputDigits('0001.'),'۰۰۰۱٫');
 assert.equal(l.inputDigits('٠١٬۲۳۴٫۵'),'۰۱٬۲۳۴٫۵');
 assert.equal(l.inputDigits('AB٠12.4-5',false),'AB۰۱۲.۴-۵');
 assert.equal(l.inputDigits(''),'');
});
