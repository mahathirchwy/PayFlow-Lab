export const REGRESSION_VERSION=1;
export const REGRESSION_STORAGE_KEY='payflow-lab.regression.v1';

const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const integer=(value,min,max)=>Number.isSafeInteger(value)&&value>=min&&value<=max;
export function validateCustomScenario(scenario){return record(scenario)&&typeof scenario.id==='string'&&scenario.id.length>0&&typeof scenario.name==='string'&&scenario.name.trim().length>0&&typeof scenario.description==='string'&&typeof scenario.baseScenario==='string'&&integer(scenario.amountCents,1,75000)&&integer(scenario.balanceCents,0,10000000)&&integer(scenario.maxRetries,0,5)}
export function validateRegressionSuite(suite){return record(suite)&&typeof suite.id==='string'&&typeof suite.name==='string'&&suite.name.trim().length>0&&Array.isArray(suite.scenarioIds)&&suite.scenarioIds.length>0&&suite.scenarioIds.every(id=>typeof id==='string')}
export function createRegressionEnvelope(customScenarios=[],suites=[],savedAt=new Date().toISOString()){
  if(!Array.isArray(customScenarios)||!customScenarios.every(validateCustomScenario)||!Array.isArray(suites)||!suites.every(validateRegressionSuite)) throw new Error('Invalid regression definitions');
  return {version:REGRESSION_VERSION,savedAt,customScenarios,suites};
}
export function serializeRegression(customScenarios,suites){return JSON.stringify(createRegressionEnvelope(customScenarios,suites))}
export function parseRegression(raw){
  if(typeof raw!=='string'||raw.trim()==='') return {ok:true,customScenarios:[],suites:[],reason:null};
  try{const parsed=JSON.parse(raw);if(!record(parsed)||parsed.version!==REGRESSION_VERSION||!Array.isArray(parsed.customScenarios)||!parsed.customScenarios.every(validateCustomScenario)||!Array.isArray(parsed.suites)||!parsed.suites.every(validateRegressionSuite))return {ok:false,customScenarios:[],suites:[],reason:'incompatible'};return {ok:true,customScenarios:parsed.customScenarios,suites:parsed.suites,reason:null}}catch{return {ok:false,customScenarios:[],suites:[],reason:'corrupt'}}
}

const assertionMap=run=>new Map((run?.checks??[]).map(check=>[check.name,Boolean(check.passed)]));
export function compareRegressionResults(baselineRuns=[],candidateRuns=[]){
  const baseline=new Map(baselineRuns.map(run=>[run.regressionKey||run.scenario,run])),candidate=new Map(candidateRuns.map(run=>[run.regressionKey||run.scenario,run]));
  const keys=[...new Set([...baseline.keys(),...candidate.keys()])];
  const comparisons=keys.map(key=>{const before=baseline.get(key),after=candidate.get(key),beforeChecks=assertionMap(before),afterChecks=assertionMap(after),assertions=[...new Set([...beforeChecks.keys(),...afterChecks.keys()])],newlyFailingAssertions=assertions.filter(name=>beforeChecks.get(name)!==false&&afterChecks.get(name)===false),resolvedAssertions=assertions.filter(name=>beforeChecks.get(name)===false&&afterChecks.get(name)===true);return {key,scenarioName:after?.scenarioName||before?.scenarioName||key,baseline:before?{status:before.status,passed:before.passed,actualOutcome:before.actualOutcome}:null,candidate:after?{status:after.status,passed:after.passed,actualOutcome:after.actualOutcome}:null,changedOutcome:Boolean(before&&after&&(before.status!==after.status||before.actualOutcome!==after.actualOutcome||before.passed!==after.passed)),newlyFailingAssertions,resolvedAssertions,resolvedDefect:Boolean(before&&after&&before.hasSystemDefect&&!after.hasSystemDefect),missingFromCandidate:Boolean(before&&!after),newInCandidate:Boolean(!before&&after)}});
  return {source:'synthetic_simulation',comparisons,changedOutcomes:comparisons.filter(item=>item.changedOutcome).length,newlyFailingAssertions:comparisons.reduce((sum,item)=>sum+item.newlyFailingAssertions.length,0),resolvedDefects:comparisons.filter(item=>item.resolvedDefect||item.resolvedAssertions.length>0).length,generatedAt:new Date().toISOString()};
}

export function regressionReportToCsv(report){const header=['key','scenarioName','baselineStatus','candidateStatus','changedOutcome','newlyFailingAssertions','resolvedDefect','missingFromCandidate','newInCandidate'];const cell=value=>`"${String(value??'').replaceAll('"','""')}"`;const rows=(report?.comparisons??[]).map(item=>[item.key,item.scenarioName,item.baseline?.status,item.candidate?.status,item.changedOutcome,item.newlyFailingAssertions.join('; '),item.resolvedDefect,item.missingFromCandidate,item.newInCandidate]);return [header,...rows].map(row=>row.map(cell).join(',')).join('\r\n')}
