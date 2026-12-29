import { randomUUID } from 'node:crypto';

export const scenarios = [
  {id:'success',name:'Successful repayment',description:'A normal repayment settles and delivers its webhook.',expected:'settled'},
  {id:'insufficient',name:'Insufficient funds',description:'The simulated bank rejects a repayment exceeding the available balance.',expected:'rejected'},
  {id:'timeout',name:'Transient bank timeout',description:'The bank times out before processing; a retry succeeds within the retry budget.',expected:'settled'},
  {id:'exhausted',name:'Persistent bank outage',description:'Every bank attempt times out until the retry budget is exhausted.',expected:'failed'},
  {id:'duplicate',name:'Duplicate request',description:'Two requests share an idempotency key; only one payment is posted.',expected:'settled'},
  {id:'webhook',name:'Webhook delivery failure',description:'Payment settles once; failed notification can be replayed safely.',expected:'settled'},
  {id:'mismatch',name:'Settlement mismatch',description:'The external bank statement contains a deliberate amount discrepancy.',expected:'settled'},
];
const assertInt = (v,min,max,label) => { if(!Number.isSafeInteger(v)||v<min||v>max) throw new Error(`${label} must be an integer between ${min} and ${max}`); return v; };

export function runScenario(input={}) {
  const scenario = scenarios.find(s=>s.id===(input.scenario??'success'));
  if(!scenario) throw new Error('Unknown scenario');
  const amount = assertInt(input.amountCents??12500,1,75000,'amountCents');
  const suppliedBalance = assertInt(input.balanceCents??50000,0,10000000,'balanceCents');
  const maxRetries = assertInt(input.maxRetries??2,0,5,'maxRetries');
  const openingBalance = scenario.id==='insufficient' ? Math.min(suppliedBalance, amount-1) : suppliedBalance;
  const id = `pf_${randomUUID().slice(0,8)}`;
  const key = `idem_${id.slice(3)}`;
  const events=[], ledger=[]; let bankBalance=openingBalance, attempts=0, status='pending', webhookStatus='not_sent', elapsed=0, duplicateSuppressed=0;
  const emit=(name,level,detail,delta=35)=>{elapsed+=delta;events.push({seq:events.length+1,elapsedMs:elapsed,name,level,detail});};
  emit('payment.requested','info',`Synthetic repayment ${(amount/100).toFixed(2)} CAD; ${key}`);
  const processedKeys=new Map();
  function submitPayment(idempotencyKey){
    if(processedKeys.has(idempotencyKey)){
      duplicateSuppressed++;emit('payment.duplicate_suppressed','success','Original result returned; no second debit or journal.');return processedKeys.get(idempotencyKey);
    }
    for(let a=0;a<=maxRetries;a++) {
    attempts++; emit('bank.requested','info',`Attempt ${attempts} of ${maxRetries+1}`);
    const timeout=scenario.id==='exhausted'||(scenario.id==='timeout'&&a===0);
    if(timeout){emit('bank.timeout','warning','Simulated pre-processing timeout; no debit posted.',250);
      if(a<maxRetries){emit('payment.retry_scheduled','warning',`Retry ${a+1} scheduled (simulated ${2**a*1000} ms backoff).`,2**a*1000);continue;}
      status='failed';emit('payment.failed','error','Retry budget exhausted. No funds moved.');break;}
    if(bankBalance<amount){status='rejected';emit('bank.declined','error','Insufficient simulated balance. No funds moved.');break;}
    bankBalance-=amount;status='settled';emit('bank.accepted','success','Simulated bank accepted the debit.',90);
    ledger.push({account:'Cash clearing',debitCents:amount,creditCents:0,reference:id},{account:'Loan receivable',debitCents:0,creditCents:amount,reference:id});
    emit('ledger.posted','success','Balanced double-entry journal posted.');break;
  }
    processedKeys.set(idempotencyKey,status);return status;
  }
  submitPayment(key);
  if(scenario.id==='duplicate' && status==='settled'){
    emit('payment.duplicate_received','warning',`Reused ${key}`);submitPayment(key);
  }
  if(status==='settled'){
    emit('webhook.queued','info','payment.settled event prepared.');
    if(scenario.id==='webhook'){webhookStatus='failed';emit('webhook.delivery_failed','error','Synthetic consumer returned HTTP 503. Payment remains settled.');}
    else {webhookStatus='delivered';emit('webhook.delivered','success','Synthetic consumer acknowledged event.');}
  }
  const debits=ledger.reduce((s,r)=>s+r.debitCents,0),credits=ledger.reduce((s,r)=>s+r.creditCents,0);
  const bankReportedCents=status==='settled'?amount+(scenario.id==='mismatch'?250:0):0;
  const reconciliation={debitsCents:debits,creditsCents:credits,bankReportedCents,differenceCents:bankReportedCents-debits,balanced:debits===credits,matched:bankReportedCents===debits};
  emit('reconciliation.checked',reconciliation.matched?'success':'error',reconciliation.matched?'Bank report matches posted cash clearing.':'Bank report differs from cash clearing by CAD 2.50.');
  const expected = scenario.id==='timeout'&&maxRetries===0 ? 'failed' : scenario.expected;
  const checks=[
    {name:'Expected terminal outcome',passed:status===expected,detail:`Expected ${expected}; got ${status}`},
    {name:'Balanced journal',passed:reconciliation.balanced,detail:'Total debits equal total credits'},
    {name:'No double debit',passed:openingBalance-bankBalance===(status==='settled'?amount:0),detail:'Balance movement matches terminal state'},
    {name:'Settlement reconciliation',passed:reconciliation.matched,detail:reconciliation.matched?'External statement matches':'Deliberate external mismatch detected'},
    {name:'Webhook delivery',passed:status!=='settled'||webhookStatus==='delivered',detail:webhookStatus==='failed'?'Needs replay':webhookStatus},
  ];
  if(scenario.id==='duplicate') checks.push({name:'Idempotency suppression',passed:duplicateSuppressed===1,detail:`${duplicateSuppressed} duplicate(s) suppressed`});
  return {id,key,scenario:scenario.id,scenarioName:scenario.name,createdAt:new Date().toISOString(),amountCents:amount,openingBalanceCents:openingBalance,closingBalanceCents:bankBalance,status,attempts,maxRetries,duplicateSuppressed,webhookStatus,webhookEventId:`evt_${id.slice(3)}`,events,ledger,reconciliation,checks,passed:checks.every(c=>c.passed),durationMs:elapsed};
}
export function replayWebhook(run){
  if(!run||run.status!=='settled'||!Array.isArray(run.events))throw new Error('Only a settled payment has a replayable webhook');
  const next=structuredClone(run);const already=next.webhookStatus==='delivered';next.durationMs+=35;
  next.events.push({seq:next.events.length+1,elapsedMs:next.durationMs,name:already?'webhook.duplicate_ignored':'webhook.replayed',level:'success',detail:already?'Consumer already acknowledged this event ID; no duplicate delivery.':'Same event ID delivered successfully; payment and ledger unchanged.'});
  next.webhookStatus='delivered';next.checks=next.checks.map(c=>c.name==='Webhook delivery'?{...c,passed:true,detail:'delivered'}:c);next.passed=next.checks.every(c=>c.passed);return next;
}
export function runSuite(input={}){return scenarios.map(s=>runScenario({...input,scenario:s.id}));}

const creditOperationTypes = new Set(['withdrawal','repayment']);
const defaultCreditOperations = [
  {type:'withdrawal',amountCents:30000},
  {type:'repayment',amountCents:10000},
  {type:'repayment',amountCents:20000},
];

export function runCreditLifecycle(input={}) {
  const creditLimitCents = assertInt(input.creditLimitCents??75000,1,75000,'creditLimitCents');
  const suppliedOperations = input.operations??defaultCreditOperations;
  if(!Array.isArray(suppliedOperations)||suppliedOperations.length===0||suppliedOperations.length>50) {
    throw new Error('operations must contain between 1 and 50 entries');
  }
  const operations = suppliedOperations.map((operation,index)=>{
    if(!operation||!creditOperationTypes.has(operation.type)) throw new Error(`operations[${index}].type must be withdrawal or repayment`);
    return {type:operation.type,amountCents:assertInt(operation.amountCents,1,75000,`operations[${index}].amountCents`)};
  });
  const id = `cr_${randomUUID().slice(0,8)}`;
  const events=[], ledger=[], results=[]; let outstandingBalanceCents=0, elapsed=0;
  const emit=(name,level,detail,delta=35)=>{elapsed+=delta;events.push({seq:events.length+1,elapsedMs:elapsed,name,level,detail});};
  const available=()=>creditLimitCents-outstandingBalanceCents;
  const utilizationPercent=()=>Number(((outstandingBalanceCents/creditLimitCents)*100).toFixed(2));
  emit('credit.line_opened','info',`Synthetic line of credit opened with a ${ (creditLimitCents/100).toFixed(2) } CAD limit.`);
  operations.forEach((operation,index)=>{
    const reference=`${id}_op${index+1}`;
    emit(`credit.${operation.type}.requested`,'info',`Synthetic ${operation.type} for ${(operation.amountCents/100).toFixed(2)} CAD requested.`);
    const allowed=operation.type==='withdrawal'?operation.amountCents<=available():operation.amountCents<=outstandingBalanceCents;
    if(!allowed){
      const reason=operation.type==='withdrawal'?'Withdrawal exceeds available credit.':'Repayment exceeds outstanding balance.';
      emit(`credit.${operation.type}.rejected`,'error',`${reason} No funds or balance moved.`);
      results.push({...operation,reference,status:'rejected',reason,availableCreditCents:available(),outstandingBalanceCents});
      return;
    }
    if(operation.type==='withdrawal'){
      outstandingBalanceCents+=operation.amountCents;
      ledger.push({account:'Loan receivable',debitCents:operation.amountCents,creditCents:0,reference},{account:'Cash clearing',debitCents:0,creditCents:operation.amountCents,reference});
      emit('credit.withdrawal.posted','success',`Withdrawal posted; ${(available()/100).toFixed(2)} CAD remains available.`);
    } else {
      outstandingBalanceCents-=operation.amountCents;
      ledger.push({account:'Cash clearing',debitCents:operation.amountCents,creditCents:0,reference},{account:'Loan receivable',debitCents:0,creditCents:operation.amountCents,reference});
      emit(outstandingBalanceCents===0?'credit.repayment.completed':'credit.repayment.partial','success',outstandingBalanceCents===0?'Full repayment posted; outstanding balance is zero.':`Partial repayment posted; ${(outstandingBalanceCents/100).toFixed(2)} CAD remains outstanding.`);
    }
    emit('ledger.posted','success','Balanced double-entry journal posted for credit transaction.');
    results.push({...operation,reference,status:'posted',availableCreditCents:available(),outstandingBalanceCents});
  });
  emit('credit.lifecycle.completed','success',`Lifecycle complete with ${(outstandingBalanceCents/100).toFixed(2)} CAD outstanding.`);
  const debits=ledger.reduce((sum,row)=>sum+row.debitCents,0), credits=ledger.reduce((sum,row)=>sum+row.creditCents,0);
  const rejected=results.filter(operation=>operation.status==='rejected');
  const reconciliation={debitsCents:debits,creditsCents:credits,balanced:debits===credits};
  const checks=[
    {name:'Credit limit respected',passed:outstandingBalanceCents<=creditLimitCents,detail:'Outstanding balance never exceeds the configured limit'},
    {name:'Withdrawal guardrail',passed:!rejected.some(operation=>operation.type==='withdrawal')||events.some(event=>event.name==='credit.withdrawal.rejected'),detail:'Over-limit withdrawals are rejected without a journal'},
    {name:'Repayment guardrail',passed:!rejected.some(operation=>operation.type==='repayment')||events.some(event=>event.name==='credit.repayment.rejected'),detail:'Overpayment attempts are rejected without changing the balance'},
    {name:'Balanced journal',passed:reconciliation.balanced,detail:'Total debits equal total credits'},
    {name:'Balance consistency',passed:outstandingBalanceCents===results.filter(operation=>operation.status==='posted'&&operation.type==='withdrawal').reduce((sum,operation)=>sum+operation.amountCents,0)-results.filter(operation=>operation.status==='posted'&&operation.type==='repayment').reduce((sum,operation)=>sum+operation.amountCents,0),detail:'Outstanding balance equals posted withdrawals less repayments'},
  ];
  return {id,kind:'credit_lifecycle',createdAt:new Date().toISOString(),creditLimitCents,availableCreditCents:available(),outstandingBalanceCents,utilizationCents:outstandingBalanceCents,utilizationPercent:utilizationPercent(),operations:results,events,ledger,reconciliation,checks,passed:checks.every(check=>check.passed),durationMs:elapsed};
}

export function handleAction(body){switch(body?.action){case 'suite':return {runs:runSuite(body.input)};case 'replay':return {run:replayWebhook(body.run)};case 'run':return {run:runScenario(body.input)};case 'credit':return {run:runCreditLifecycle(body.input)};default:throw new Error('Unsupported action');}}
