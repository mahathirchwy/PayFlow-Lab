import test from 'node:test';
import assert from 'node:assert/strict';
import {runScenario} from '../lib/engine.js';
import {REGRESSION_VERSION,createRegressionEnvelope,serializeRegression,parseRegression,validateCustomScenario,validateRegressionSuite,compareRegressionResults,regressionReportToCsv} from '../public/regression.js';

const custom={id:'custom_timeout',name:'Custom timeout recovery',description:'A saved synthetic timeout case',baseScenario:'timeout',amountCents:12500,balanceCents:50000,maxRetries:2};
const suite={id:'suite_smoke',name:'Smoke suite',scenarioIds:['success','custom_timeout']};

test('custom scenarios and suites validate and round-trip in a versioned envelope',()=>{
  assert.equal(validateCustomScenario(custom),true);
  assert.equal(validateRegressionSuite(suite),true);
  const raw=serializeRegression([custom],[suite]);
  const parsed=parseRegression(raw);
  assert.equal(parsed.ok,true);
  assert.equal(parsed.customScenarios[0].baseScenario,'timeout');
  assert.equal(parsed.suites[0].scenarioIds.length,2);
  assert.equal(JSON.parse(raw).version,REGRESSION_VERSION);
});

test('corrupt or incompatible regression definitions are rejected safely',()=>{
  assert.equal(parseRegression('{bad').ok,false);
  assert.equal(parseRegression('{"version":99,"customScenarios":[],"suites":[]}').ok,false);
  assert.equal(validateCustomScenario({...custom,amountCents:0}),false);
  assert.equal(validateRegressionSuite({...suite,scenarioIds:[]}),false);
  assert.throws(()=>createRegressionEnvelope([{id:'bad'}],[]));
});

test('regression comparison finds changed outcomes, new assertion failures and resolved defects',()=>{
  const base=runScenario({scenario:'success'});
  const candidate=structuredClone(base);
  candidate.regressionKey='success';candidate.status='failed';candidate.actualOutcome='failed';candidate.passed=false;candidate.hasSystemDefect=true;
  candidate.checks=candidate.checks.map(check=>check.name==='Balanced journal'?{...check,passed:false}:check);
  base.regressionKey='success';
  const report=compareRegressionResults([base],[candidate]);
  assert.equal(report.source,'synthetic_simulation');
  assert.equal(report.changedOutcomes,1);
  assert.equal(report.newlyFailingAssertions,1);
  assert.equal(report.resolvedDefects,0);
});

test('regression comparison identifies resolved defects and missing/new cases',()=>{
  const base={regressionKey:'mismatch',scenarioName:'Mismatch',status:'settled',passed:false,hasSystemDefect:true,checks:[{name:'Settlement',passed:false}]};
  const candidate={regressionKey:'mismatch',scenarioName:'Mismatch',status:'settled',passed:true,hasSystemDefect:false,checks:[{name:'Settlement',passed:true}]};
  const report=compareRegressionResults([base],[candidate]);
  assert.equal(report.resolvedDefects,1);
  assert.equal(report.comparisons[0].resolvedAssertions[0],'Settlement');
  const changed=compareRegressionResults([base],[]);
  assert.equal(changed.comparisons[0].missingFromCandidate,true);
});

test('missing candidate results are not counted as resolved defects',()=>{
  const base={regressionKey:'missing',scenarioName:'Missing',status:'failed',passed:false,hasSystemDefect:true,checks:[{name:'Invariant',passed:false}]};
  const report=compareRegressionResults([base],[]);
  assert.equal(report.resolvedDefects,0);
  assert.equal(report.comparisons[0].missingFromCandidate,true);
});

test('regression report exports stable CSV columns',()=>{
  const report=compareRegressionResults([runScenario({scenario:'success'})],[runScenario({scenario:'success'})]);
  const csv=regressionReportToCsv(report);
  assert.match(csv,/"key","scenarioName","baselineStatus"/);
  assert.equal(csv.split('\r\n').length,2);
});
