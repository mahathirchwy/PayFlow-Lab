import test from 'node:test';
import assert from 'node:assert/strict';
import {runScenario,runCreditLifecycle} from '../lib/engine.js';
import {HISTORY_VERSION,createHistoryEnvelope,serializeHistory,parseHistory,filterHistory,buildHistoryReport,historyToCsv} from '../public/history.js';

const payment=runScenario({scenario:'success'});
const expected=runScenario({scenario:'webhook'});
const credit=runCreditLifecycle();

test('history serializes and restores payment, webhook and credit records',()=>{
  const raw=serializeHistory([payment,expected,credit]);
  const parsed=parseHistory(raw);
  assert.equal(parsed.ok,true);
  assert.equal(parsed.runs.length,3);
  assert.equal(parsed.runs[2].kind,'credit_lifecycle');
  assert.equal(JSON.parse(raw).version,HISTORY_VERSION);
});

test('corrupt and incompatible history are rejected without throwing',()=>{
  assert.deepEqual(parseHistory('{broken').runs,[]);
  assert.equal(parseHistory('{"version":999,"runs":[]}').ok,false);
  assert.equal(parseHistory('{"version":1,"runs":[{"id":"bad"}]}').ok,false);
  assert.deepEqual(parseHistory('').runs,[]);
});

test('history filters by type, status, scenario, search and date',()=>{
  const runs=[{...payment,createdAt:'2026-01-02T12:00:00.000Z'},{...expected,createdAt:'2026-01-04T12:00:00.000Z'},{...credit,createdAt:'2026-01-05T12:00:00.000Z'}];
  assert.equal(filterHistory(runs,{type:'credit'}).length,1);
  assert.equal(filterHistory(runs,{scenario:'webhook'}).length,1);
  assert.equal(filterHistory(runs,{search:'pf_'}).length,2);
  assert.equal(filterHistory(runs,{dateFrom:'2026-01-03',dateTo:'2026-01-04'}).length,1);
  assert.equal(filterHistory(runs,{status:'passed'}).length,2);
  assert.equal(filterHistory(runs,{status:'completed'}).length,1);
});

test('history report aggregates cumulative engineering metrics',()=>{
  const report=buildHistoryReport([payment,expected,credit]);
  assert.equal(report.totalRuns,3);
  assert.equal(report.expectedFailures,1);
  assert.equal(report.actualDefects,0);
  assert.equal(report.creditLifecycles,1);
  assert.equal(report.reconciliationIssues,0);
  assert.equal(typeof report.successRate,'number');
});

test('CSV export includes stable headers and escaped transaction rows',()=>{
  const csv=historyToCsv([payment,credit]);
  assert.match(csv,/"id","createdAt"/);
  assert.match(csv,/"credit"/);
  assert.equal(csv.split('\r\n').length,3);
});

test('serialization validates records before writing',()=>{
  assert.throws(()=>createHistoryEnvelope([{id:'not-a-run'}]));
});
