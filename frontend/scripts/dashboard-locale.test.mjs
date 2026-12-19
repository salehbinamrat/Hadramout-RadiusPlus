import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=path=>readFileSync(new URL('../src/'+path,import.meta.url),'utf8');
test('Single dashboard catalogue preserves the legacy dictionary and its type',()=>{
  // A real second locale needs a separate import or lazy loader, not this alias.
  assert.deepEqual(JSON.parse(read('locales/ar.json')),JSON.parse(read('locales/id.json')));
  const hook=read('hooks/useTranslation.ts');
  assert.match(hook,/id: arTranslations/);
  assert.doesNotMatch(hook,/from ['"]@\/locales\/id\.json/);
});
