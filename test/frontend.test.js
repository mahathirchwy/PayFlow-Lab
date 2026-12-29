import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

test('frontend keeps credit classification and history rendering paths wired',async()=>{
  const app=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
  assert.match(app,/const credit=isCredit;/);
  assert.ok(app.indexOf(',isCredit=r=>')<app.indexOf('const credit=isCredit;'));
  assert.ok(app.indexOf('const credit=isCredit;')<app.indexOf('render();execute(\'suite\')'));
  assert.match(app,/function runRow\(run\).*__payflowIsCredit\(run\)/s);
  assert.match(app,/filterHistory\(runs,activeFilters\(\)\)/);
  assert.doesNotMatch(app,/function runRow\(run\).*credit is not a function/s);
});

test('regression UI replaces the custom scenario placeholder with real options',async()=>{
  const ui=await readFile(new URL('../public/regression-ui.js',import.meta.url),'utf8');
  assert.match(ui,/\$\('custom-base'\)\.innerHTML=builtIns\.map/);
  assert.match(ui,/function regressionPanel\(\).*id="custom-base"/s);
});
