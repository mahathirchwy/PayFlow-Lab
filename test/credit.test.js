import test from 'node:test';
import assert from 'node:assert/strict';
import {handleAction,runCreditLifecycle} from '../lib/engine.js';

test('credit lifecycle posts withdrawal, partial repayment and full repayment',()=>{
  const r=runCreditLifecycle({creditLimitCents:75000,operations:[
    {type:'withdrawal',amountCents:30000},
    {type:'repayment',amountCents:10000},
    {type:'repayment',amountCents:20000},
  ]});
  assert.equal(r.outstandingBalanceCents,0);
  assert.equal(r.availableCreditCents,75000);
  assert.equal(r.utilizationPercent,0);
  assert.equal(r.ledger.length,6);
  assert.equal(r.reconciliation.balanced,true);
  assert.equal(r.passed,true);
  assert.deepEqual(r.events.filter(e=>e.name.startsWith('credit.')).map(e=>e.name),[
    'credit.line_opened','credit.withdrawal.requested','credit.withdrawal.posted',
    'credit.repayment.requested','credit.repayment.partial','credit.repayment.requested',
    'credit.repayment.completed','credit.lifecycle.completed',
  ]);
});

test('credit utilization and available credit reflect an outstanding balance',()=>{
  const r=runCreditLifecycle({creditLimitCents:50000,operations:[{type:'withdrawal',amountCents:12500}]});
  assert.equal(r.outstandingBalanceCents,12500);
  assert.equal(r.availableCreditCents,37500);
  assert.equal(r.utilizationPercent,25);
  assert.equal(r.ledger[0].account,'Loan receivable');
  assert.equal(r.ledger[1].account,'Cash clearing');
});

test('withdrawals over the limit are rejected without a journal',()=>{
  const r=runCreditLifecycle({creditLimitCents:10000,operations:[{type:'withdrawal',amountCents:10001}]});
  assert.equal(r.outstandingBalanceCents,0);
  assert.equal(r.availableCreditCents,10000);
  assert.equal(r.ledger.length,0);
  assert.equal(r.operations[0].status,'rejected');
  assert.match(r.events.find(e=>e.name==='credit.withdrawal.rejected').detail,/available credit/);
});

test('repayments over the outstanding balance are rejected without changing it',()=>{
  const r=runCreditLifecycle({creditLimitCents:30000,operations:[
    {type:'withdrawal',amountCents:10000},
    {type:'repayment',amountCents:10001},
  ]});
  assert.equal(r.outstandingBalanceCents,10000);
  assert.equal(r.availableCreditCents,20000);
  assert.equal(r.ledger.length,2);
  assert.equal(r.operations[1].status,'rejected');
  assert.match(r.events.find(e=>e.name==='credit.repayment.rejected').detail,/outstanding balance/);
});

test('credit limits and operation inputs are bounded to synthetic CAD limits',()=>{
  assert.throws(()=>runCreditLifecycle({creditLimitCents:75001}));
  assert.throws(()=>runCreditLifecycle({creditLimitCents:0}));
  assert.throws(()=>runCreditLifecycle({operations:[]}));
  assert.throws(()=>runCreditLifecycle({operations:[{type:'transfer',amountCents:100}]}));
  assert.throws(()=>runCreditLifecycle({operations:[{type:'withdrawal',amountCents:0}]}));
});

test('credit lifecycle is available through the existing HTTP action dispatcher',()=>{
  const result=handleAction({action:'credit',input:{creditLimitCents:25000,operations:[{type:'withdrawal',amountCents:5000}]}}).run;
  assert.equal(result.kind,'credit_lifecycle');
  assert.equal(result.outstandingBalanceCents,5000);
});
