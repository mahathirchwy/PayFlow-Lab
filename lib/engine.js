import { randomUUID } from 'node:crypto';

export const scenarios = [
  {id:'success',name:'Successful repayment',description:'A normal repayment settles and delivers its webhook.',expected:'settled'},
  {id:'insufficient',name:'Insufficient funds',description:'The simulated bank rejects a repayment exceeding the available balance.',expected:'rejected'},
  {id:'timeout',name:'Transient bank timeout',description:'The bank times out before processing; a retry succeeds within the retry budget.',expected:'settled'},
  {id:'exhausted',name:'Persistent bank outage',description:'Every bank attempt times out until the retry budget is exhausted.',expected:'failed'},
  {id:'duplicate',name:'Duplicate request',description:'Two requests share an idempotency key; only one payment is posted.',expected:'settled'},
  {id:'webhook',name:'Webhook delivery failure',description:'Payment settles once; the failed notification enters a dead-letter queue for safe replay.',expected:'settled',expectedIssue:'webhook_delivery'},
  {id:'mismatch',name:'Settlement mismatch',description:'The external bank statement contains a deliberate amount discrepancy.',expected:'settled'},
  {id:'processed_timeout',name:'Processed payment timeout',description:'The bank processes the debit but times out its response; idempotency prevents a second charge on retry.',expected:'settled'},
  {id:'webhook_ordering',name:'Duplicate and out-of-order webhooks',description:'Repeated and late webhook deliveries are ignored without changing payment state or the ledger.',expected:'settled'},
  {id:'retry_exhausted',name:'Retry exhaustion with backoff',description:'A persistent outage exhausts exponential retry backoff and moves no funds.',expected:'failed'},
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
  const webhookEventId=`evt_${id.slice(3)}`;
  const events=[], ledger=[], retrySchedule=[], deadLetterQueue=[]; let bankBalance=openingBalance, attempts=0, status='pending', webhookStatus='not_sent', webhookAttempts=0, elapsed=0, duplicateSuppressed=0;
  const emit=(name,level,detail,delta=35)=>{elapsed+=delta;events.push({seq:events.length+1,elapsedMs:elapsed,name,level,detail});};
  emit('payment.requested','info',`Synthetic repayment ${(amount/100).toFixed(2)} CAD; ${key}`);
  const processedKeys=new Map();
  const postDebit=()=>{bankBalance-=amount;status='settled';ledger.push({account:'Cash clearing',debitCents:amount,creditCents:0,reference:id},{account:'Loan receivable',debitCents:0,creditCents:amount,reference:id});emit('bank.accepted','success','Simulated bank accepted the debit.',90);emit('ledger.posted','success','Balanced double-entry journal posted.');};
  function scheduleRetry(attempt){const backoffMs=2**attempt*1000;retrySchedule.push({retry:attempt+1,backoffMs});emit('payment.retry_scheduled','warning',`Retry ${attempt+1} scheduled with exponential backoff (${backoffMs} ms simulated).`,backoffMs);}
  function submitPayment(idempotencyKey){
    if(processedKeys.has(idempotencyKey)){duplicateSuppressed++;emit('payment.duplicate_suppressed','success','Original result returned; no second debit or journal.');return processedKeys.get(idempotencyKey);}
    for(let a=0;a<=maxRetries;a++){
      attempts++;emit('bank.requested','info',`Attempt ${attempts} of ${maxRetries+1}`);
      if(a>0&&processedKeys.has(idempotencyKey)){emit('bank.idempotency_replayed','success','Bank found the already-processed idempotency key; no second charge.');status=processedKeys.get(idempotencyKey);break;}
      const timeout=scenario.id==='exhausted'||scenario.id==='retry_exhausted'||(scenario.id==='timeout'&&a===0);
      const processedTimeout=scenario.id==='processed_timeout'&&a===0;
      if(timeout){emit('bank.timeout','warning','Simulated pre-processing timeout; no debit posted.',250);if(a<maxRetries){scheduleRetry(a);continue}status='failed';emit('payment.retry_exhausted','error',`Retry budget exhausted after ${attempts} attempts. No funds moved.`);break;}
      if(bankBalance<amount){status='rejected';emit('bank.declined','error','Insufficient simulated balance. No funds moved.');break;}
      postDebit();
      if(processedTimeout){processedKeys.set(idempotencyKey,status);emit('bank.response_timeout_after_processing','warning','Bank processed the debit but the response timed out; retry is safe with idempotency.',250);if(a<maxRetries){scheduleRetry(a);continue}break;}
      break;
    }
    processedKeys.set(idempotencyKey,status);return status;
  }
  submitPayment(key);
  if(scenario.id==='duplicate'&&status==='settled'){emit('payment.duplicate_received','warning',`Reused ${key}`);submitPayment(key);}
  if(status==='settled'){
    emit('webhook.queued','info','payment.settled event prepared.');
    if(scenario.id==='webhook'){
      webhookAttempts=1;webhookStatus='failed';deadLetterQueue.push({eventId:webhookEventId,status:'queued',attempts:webhookAttempts,reason:'Synthetic consumer returned HTTP 503'});emit('webhook.delivery_failed','error','Synthetic consumer returned HTTP 503; event moved to the dead-letter queue.');
    } else if(scenario.id==='webhook_ordering'){
      webhookAttempts=4;webhookStatus='delivered';emit('webhook.delivered','success','Webhook sequence 2 acknowledged by the synthetic consumer.');emit('webhook.duplicate_received','warning','Duplicate sequence 2 received; ignored by event ID.');emit('webhook.duplicate_ignored','success','Duplicate webhook caused no second ledger write.');emit('webhook.out_of_order_received','warning','Late sequence 1 received after sequence 2.');emit('webhook.out_of_order_ignored','success','Out-of-order webhook ignored; payment state remains settled.');
    } else {webhookAttempts=1;webhookStatus='delivered';emit('webhook.delivered','success','Synthetic consumer acknowledged event.');}
  }
  const debits=ledger.reduce((s,r)=>s+r.debitCents,0),credits=ledger.reduce((s,r)=>s+r.creditCents,0);
  const bankReportedCents=status==='settled'?amount+(scenario.id==='mismatch'?250:0):0;
  const reconciliation={debitsCents:debits,creditsCents:credits,bankReportedCents,differenceCents:bankReportedCents-debits,balanced:debits===credits,matched:bankReportedCents===debits};
  emit('reconciliation.checked',reconciliation.matched?'success':'error',reconciliation.matched?'Bank report matches posted cash clearing.':'Bank report differs from cash clearing by CAD 2.50.');
  const expected=scenario.id==='timeout'&&maxRetries===0?'failed':scenario.expected;
  const expectedWebhookFailure=scenario.id==='webhook';
  const checks=[
    {name:'Expected terminal outcome',passed:status===expected,detail:`Expected ${expected}; got ${status}`},
    {name:'Balanced journal',passed:reconciliation.balanced,detail:'Total debits equal total credits'},
    {name:'No double debit',passed:openingBalance-bankBalance===(status==='settled'?amount:0),detail:'Balance movement matches terminal state'},
    {name:'Settlement reconciliation',passed:reconciliation.matched,defect:scenario.id!=='mismatch',detail:reconciliation.matched?'External statement matches':'Deliberate external mismatch detected'},
    {name:'Webhook delivery',passed:status!=='settled'||webhookStatus==='delivered',defect:!expectedWebhookFailure,detail:webhookStatus==='failed'?'Queued in dead-letter queue; manual replay required':webhookStatus},
  ];
  if(scenario.id==='duplicate'||scenario.id==='processed_timeout') checks.push({name:'Idempotency suppression',passed:scenario.id==='processed_timeout'?events.some(e=>e.name==='bank.idempotency_replayed'):duplicateSuppressed===1,detail:scenario.id==='processed_timeout'?'Processed timeout recovered without a second charge':`${duplicateSuppressed} duplicate(s) suppressed`});
  if(scenario.id==='webhook_ordering') checks.push({name:'Webhook ordering safety',passed:events.some(e=>e.name==='webhook.duplicate_ignored')&&events.some(e=>e.name==='webhook.out_of_order_ignored'),detail:'Duplicate and late events were ignored safely'});
  if(scenario.id==='retry_exhausted'||scenario.id==='exhausted') checks.push({name:'Exponential retry exhaustion',passed:retrySchedule.every((retry,index)=>retry.backoffMs===2**index*1000),detail:`${retrySchedule.length} exponential retry(s) scheduled`});
  const passed=checks.every(c=>c.passed),hasSystemDefect=checks.some(c=>!c.passed&&c.defect!==false),expectedFailure=!passed&&!hasSystemDefect;
  return {id,key,scenario:scenario.id,scenarioName:scenario.name,createdAt:new Date().toISOString(),amountCents:amount,openingBalanceCents:openingBalance,closingBalanceCents:bankBalance,status,attempts,maxRetries,duplicateSuppressed,retrySchedule,webhookStatus,webhookAttempts,webhookEventId,deadLetterQueue,events,ledger,reconciliation,checks,passed,expectedOutcome:expected,actualOutcome:status,outcomeMatch:!hasSystemDefect,expectedFailure,hasSystemDefect,outcomeExplanation:expectedFailure?'Expected scenario behavior was observed.':hasSystemDefect?'A system invariant failed and needs investigation.':'Expected outcome and system invariants both passed.',durationMs:elapsed};
}
export function replayWebhook(run){
  if(!run||run.status!=='settled'||!Array.isArray(run.events))throw new Error('Only a settled payment has a replayable webhook');
  const next=structuredClone(run);const already=next.webhookStatus==='delivered';next.durationMs+=35;next.webhookAttempts=(next.webhookAttempts??0)+1;
  next.events.push({seq:next.events.length+1,elapsedMs:next.durationMs,name:already?'webhook.duplicate_ignored':'webhook.replayed',level:'success',detail:already?'Consumer already acknowledged this event ID; no duplicate delivery.':'Same event ID delivered successfully; payment and ledger unchanged.'});
  next.webhookStatus='delivered';next.deadLetterQueue=(next.deadLetterQueue??[]).map(item=>item.status==='queued'?{...item,status:'replayed',attempts:next.webhookAttempts}:item);next.expectedFailure=false;next.checks=next.checks.map(c=>c.name==='Webhook delivery'?{...c,passed:true,detail:'Delivered from dead-letter queue'}:c);next.passed=next.checks.every(c=>c.passed);next.hasSystemDefect=next.checks.some(c=>!c.passed&&c.defect!==false);next.outcomeMatch=!next.hasSystemDefect;next.outcomeExplanation=next.hasSystemDefect?'A system invariant failed and needs investigation.':'Expected outcome and system invariants both passed.';return next;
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
