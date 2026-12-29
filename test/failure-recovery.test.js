import test from 'node:test';
import assert from 'node:assert/strict';
import {runScenario,replayWebhook} from '../lib/engine.js';

const run=(scenario,input={})=>runScenario({scenario,...input});

test('processed timeout retries safely through idempotency without a second charge',()=>{
  const r=run('processed_timeout',{maxRetries:2});
  assert.equal(r.status,'settled');
  assert.equal(r.attempts,2);
  assert.equal(r.ledger.length,2);
  assert.equal(r.openingBalanceCents-r.closingBalanceCents,r.amountCents);
  assert.equal(r.duplicateSuppressed,0);
  assert.ok(r.events.some(e=>e.name==='bank.response_timeout_after_processing'));
  assert.ok(r.events.some(e=>e.name==='bank.idempotency_replayed'));
  assert.equal(r.reconciliation.balanced,true);
  assert.equal(r.hasSystemDefect,false);
});

test('webhook duplicate and out-of-order deliveries are ignored safely',()=>{
  const r=run('webhook_ordering');
  assert.equal(r.status,'settled');
  assert.equal(r.webhookStatus,'delivered');
  assert.ok(r.events.some(e=>e.name==='webhook.duplicate_ignored'));
  assert.ok(r.events.some(e=>e.name==='webhook.out_of_order_ignored'));
  assert.equal(r.ledger.length,2);
  assert.equal(r.reconciliation.balanced,true);
  assert.equal(r.passed,true);
});

test('failed webhook is placed in a dead-letter queue and manual replay is safe',()=>{
  const r=run('webhook');
  assert.equal(r.webhookStatus,'failed');
  assert.equal(r.deadLetterQueue.length,1);
  assert.equal(r.deadLetterQueue[0].status,'queued');
  assert.equal(r.expectedFailure,true);
  assert.equal(r.hasSystemDefect,false);
  const replay=replayWebhook(r);
  assert.equal(replay.webhookStatus,'delivered');
  assert.equal(replay.deadLetterQueue[0].status,'replayed');
  assert.deepEqual(replay.ledger,r.ledger);
  assert.equal(replay.passed,true);
});

test('retry backoff is exponential and exhaustion moves no funds',()=>{
  const r=run('retry_exhausted',{maxRetries:3});
  assert.equal(r.status,'failed');
  assert.equal(r.attempts,4);
  assert.deepEqual(r.retrySchedule.map(x=>x.backoffMs),[1000,2000,4000]);
  assert.equal(r.ledger.length,0);
  assert.equal(r.openingBalanceCents,r.closingBalanceCents);
  assert.equal(r.passed,true);
});

test('expected mismatch is not misclassified as a system defect',()=>{
  const r=run('mismatch');
  assert.equal(r.outcomeMatch,true);
  assert.equal(r.hasSystemDefect,false);
  assert.equal(r.expectedFailure,true);
  assert.equal(r.reconciliation.matched,false);
});
