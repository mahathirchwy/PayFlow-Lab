export const HISTORY_VERSION=1;
export const HISTORY_STORAGE_KEY='payflow-lab.history.v1';

const isRecord=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const validRun=run=>isRecord(run)&&typeof run.id==='string'&&run.id.length>0&&Array.isArray(run.events)&&Array.isArray(run.ledger)&&Array.isArray(run.checks)&&(run.kind==='credit_lifecycle'||typeof run.scenario==='string');

export function createHistoryEnvelope(runs, savedAt=new Date().toISOString()){
  if(!Array.isArray(runs)||!runs.every(validRun)) throw new Error('Cannot serialize invalid simulation history');
  return {version:HISTORY_VERSION,savedAt,runs};
}

export function serializeHistory(runs){return JSON.stringify(createHistoryEnvelope(runs));}

export function parseHistory(raw){
  if(typeof raw!=='string'||raw.trim()==='') return {ok:true,runs:[],reason:null};
  try{
    const parsed=JSON.parse(raw);
    if(!isRecord(parsed)||parsed.version!==HISTORY_VERSION||!Array.isArray(parsed.runs)||!parsed.runs.every(validRun)) return {ok:false,runs:[],reason:'incompatible'};
    return {ok:true,runs:parsed.runs,reason:null};
  }catch{return {ok:false,runs:[],reason:'corrupt'};}
}

export function filterHistory(runs, filters={}){
  if(!Array.isArray(runs)) return [];
  const search=String(filters.search??'').trim().toLowerCase();
  const from=filters.dateFrom?new Date(`${filters.dateFrom}T00:00:00`):null;
  const to=filters.dateTo?new Date(`${filters.dateTo}T23:59:59.999`):null;
  return runs.filter(run=>{
    const type=run.kind==='credit_lifecycle'?'credit':'payment';
    const effectiveStatus=run.status??(run.kind==='credit_lifecycle'?'completed':'');
    const haystack=[run.id,run.scenario,run.scenarioName,run.status,run.kind].filter(Boolean).join(' ').toLowerCase();
    const when=new Date(run.createdAt||0);
    return (!filters.type||filters.type==='all'||type===filters.type)&&
      (!filters.status||filters.status==='all'||(filters.status==='passed'?run.passed:filters.status==='issues'?!run.passed:effectiveStatus===filters.status))&&
      (!filters.scenario||filters.scenario==='all'||run.scenario===filters.scenario)&&
      (!search||haystack.includes(search))&&(!from||when>=from)&&(!to||when<=to);
  });
}

export function buildHistoryReport(runs){
  const list=Array.isArray(runs)?runs:[];
  const paymentRuns=list.filter(run=>run.kind!=='credit_lifecycle');
  return {totalRuns:list.length,successRate:list.length?Number((list.filter(run=>run.passed).length/list.length*100).toFixed(1)):0,expectedFailures:list.filter(run=>run.expectedFailure).length,actualDefects:list.filter(run=>run.hasSystemDefect).length,retryCount:paymentRuns.reduce((sum,run)=>sum+Math.max(0,(run.attempts??1)-1),0),reconciliationIssues:paymentRuns.filter(run=>run.reconciliation&&!run.reconciliation.matched).length,creditLifecycles:list.filter(run=>run.kind==='credit_lifecycle').length};
}

const csvCell=value=>`"${String(value??'').replaceAll('"','""')}"`;
export function historyToCsv(runs){
  const header=['id','createdAt','type','scenario','status','expectedOutcome','actualOutcome','passed','expectedFailure','hasSystemDefect','amountCents','creditLimitCents','outstandingBalanceCents','attempts','retryCount','reconciliationMatched','eventCount','ledgerRows'];
  const rows=(Array.isArray(runs)?runs:[]).map(run=>[run.id,run.createdAt,run.kind==='credit_lifecycle'?'credit':'payment',run.scenarioName||run.scenario,run.status||'completed',run.expectedOutcome,run.actualOutcome,run.passed,run.expectedFailure,run.hasSystemDefect,run.amountCents,run.creditLimitCents,run.outstandingBalanceCents,run.attempts,Math.max(0,(run.attempts??1)-1),run.reconciliation?.matched??'',run.events?.length??0,run.ledger?.length??0]);
  return [header,...rows].map(row=>row.map(csvCell).join(',')).join('\r\n');
}
