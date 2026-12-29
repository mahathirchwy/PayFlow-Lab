# PayFlow Lab

PayFlow Lab is an independent, synthetic fintech engineering sandbox for testing payment reliability, credit-line lifecycles, webhook recovery, and regression outcomes. It complements an engineering team's QA process with repeatable failure fixtures, event timelines, ledger assertions, and browser-local regression comparisons. It is not affiliated with Bree and does not use Bree's branding, infrastructure, financial services, or data.

## Features

- Synthetic repayment scenarios covering success, declines, timeouts, retry exhaustion, duplicates, processed-after-timeout recovery, webhook failures, ordering, and reconciliation mismatches.
- Integer-cent double-entry ledger checks, idempotency protection, retry schedules, dead-letter queue replay, and expected-failure versus system-defect classification.
- Configurable synthetic lines of credit up to CAD $750 with withdrawals, partial/full repayments, guardrails, utilization, and reconciliation.
- Versioned browser-local history with search, filters, detail timelines, reporting, JSON/CSV exports, comparison views, and reset controls.
- Reusable custom regression scenarios and suites with baseline/candidate labels, changed-outcome detection, failing assertions, resolved defects, and downloadable reports.
- Guided demo for duplicate-payment prevention, webhook recovery, and regression comparison.

All data is synthetic. No credentials, bank connections, payment processor, or real money are involved.

## Run locally

Requires Node.js 20 or newer. There are no third-party runtime dependencies, credentials, or database requirements.

```bash
npm install
npm start
```

Open <http://localhost:3000>. The dashboard runs a sample suite when the browser has no saved history. Use the controls to configure scenarios, inspect event timelines, replay dead-letter webhooks, run credit lifecycles, create regression suites, compare labels, and export reports.

```bash
npm test
npm run build
```

`npm test` runs engine, credit, failure-recovery, persistence, regression, and HTTP integration tests. `npm run build` verifies all shipped source, documentation, and deployment entrypoints.

## Browser-local persistence

Simulation history is stored in versioned browser `localStorage` under `payflow-lab.history.v1`. Regression definitions and suites use `payflow-lab.regression.v1`. This survives refreshes only in the current browser profile; it is not a production database, is not shared between users or browsers, and is not authoritative. Dashboard reset controls are available. Corrupt or incompatible records are rejected safely and replaced with empty state.

## Synthetic scenarios

| Scenario | Expected behavior |
| --- | --- |
| Successful repayment | Settled with a balanced journal and delivered webhook |
| Insufficient funds | Rejected without a journal |
| Transient bank timeout | Retry with virtual exponential backoff, then settle |
| Persistent bank outage | Retry budget exhausted with no funds moved |
| Duplicate request | One debit and one journal through idempotency |
| Webhook delivery failure | Settled payment; failed notification enters the synthetic DLQ |
| Settlement mismatch | Settled payment with a deliberate reconciliation issue |
| Processed payment timeout | One debit; retry is suppressed by idempotency |
| Duplicate and out-of-order webhooks | Duplicate and late events are ignored safely |
| Retry exhaustion with backoff | Exponential retry schedule ends in a failed payment |

Expected failures are test fixtures, not production defects. A defect is reported only when an invariant or expected system behavior fails. Dashboard metrics are derived from saved simulation results, not fixed sample numbers.

## Architecture

- `public/` — dependency-free responsive HTML, CSS, and ES-module dashboard.
- `lib/engine.js` — synthetic payment and credit state machines, integer-cent calculations, idempotency, retries, ledger checks, reconciliation, webhook replay, and assertions.
- `public/history.js` — versioned history serialization, validation, filtering, reporting, and CSV export.
- `public/regression.js` — custom scenario/suite validation, persistence, comparison, and report export.
- `public/regression-ui.js` — regression workspace and guided demo controls.
- `server.js` — local Node HTTP static server and JSON API.
- `api/simulate.js` — Vercel-compatible serverless API handler.
- `test/` — automated unit and HTTP integration coverage.

## API example

The API is stateless and accepts synthetic JSON only:

```bash
curl -X POST http://localhost:3000/api/simulate \
  -H "Content-Type: application/json" \
  -d '{"action":"run","input":{"scenario":"processed_timeout","amountCents":12500,"balanceCents":50000,"maxRetries":2}}'
```

Supported actions are `run`, `suite`, `credit`, and `replay`. Amounts are integer cents. `maxRetries` is limited to 0–5. `replay` accepts a synthetic settled result and returns an updated event trace without changing payment or ledger amounts.

## Vercel deployment

Import the repository into Vercel. `vercel.json` runs `npm run build`, serves `public`, and exposes `api/simulate.js` as a serverless function. No environment variables are required. After deployment, exercise a scenario and webhook replay from the live dashboard. The included checks validate compatibility at source level; they do not replace a live deployment smoke test.

## Boundaries

PayFlow Lab is a test harness, not a financial backend, regulated product, underwriting model, or payment processor. The server is stateless, browser history is local and user-controlled, and idempotency/replay behavior demonstrates synthetic correctness rather than production durability or concurrency guarantees. A production QA integration would pair these fixtures with the team's real test runner, CI artifacts, service logs, durable idempotency storage, authenticated APIs, queue infrastructure, and independent reconciliation data.
