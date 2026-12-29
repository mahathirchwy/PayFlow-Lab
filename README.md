# PayFlow Lab

An independent fintech payment reliability sandbox built by Mahathir Chowdhury as an engineering proof of concept. Explore synthetic repayment workflows, inject controlled failures, and inspect the results from an interactive dashboard. Inspired by problems in consumer fintech; not affiliated with Bree or connected to a financial provider.

## Run locally

Requires Node.js 20+ (22 recommended). No third-party packages, credentials or database needed.

```bash
npm start
```

Open http://localhost:3000. The dashboard runs a sample suite on a fresh browser-local history. Configure a new scenario, inspect a transaction, replay its webhook, search/filter history, compare runs, or export JSON/CSV reports. Use `npm test` to run the automated engine and HTTP integration tests, and `npm run build` to validate the static entrypoints.

Simulation history is persisted only in versioned browser `localStorage` (`payflow-lab.history.v1`). It survives refreshes in that browser profile, but it is not a production database, is not shared between browsers or users, and can be reset from the dashboard. Corrupt or incompatible local data is discarded safely and replaced with a new empty history.

The Regression workspace stores custom scenarios and suites in `payflow-lab.regression.v1`, runs them through the same synthetic API, and compares baseline/candidate labels by scenario key. These labels are engineering metadata only: the platform does not load, execute, inspect or certify actual software versions. Regression reports are downloadable JSON/CSV summaries of synthetic simulation results.

## What the simulator tests

| Scenario | Behavior | Expected result (default configuration) |
|---|---|---|
| Successful repayment | Debit a simulated balance and post a balanced journal | Settled |
| Insufficient funds | Force available funds below payment amount | Rejected, no journal |
| Transient bank timeout | Timeout before processing; retry with virtual backoff | Settled on second attempt |
| Persistent outage | Time out until the retry budget is exhausted | Failed, no journal |
| Duplicate request | Submit the same idempotency key twice to the payment processor | One debit and a single journal |
| Webhook delivery failure | Simulate HTTP 503 from the consumer | Settled; notification replayable |
| Settlement mismatch | Report a deliberately incorrect bank amount | Settled; reconciliation issue flagged |
| Processed payment timeout | Bank processes before its response times out; retry reuses the idempotency key | One debit; settled |
| Duplicate and out-of-order webhooks | Replay duplicate and late event sequences | Settled; duplicates ignored |
| Retry exhaustion with backoff | Exhaust a persistent outage using exponential retry delays | Failed; no journal |

The dashboard distinguishes expected scenario failures from actual system defects. A decline, deliberate mismatch or failed webhook can therefore be an expected test result rather than a defect. Webhook failures enter a synthetic dead-letter queue and can be manually replayed. All amounts use integer cents, while the event log uses a virtual clock to model exponential retry backoff without real delays.

## Architecture

- `public/` — responsive, dependency-free HTML/CSS/ES module UI, with session metrics, simulator, test run list, event inspector and JSON export.
- `lib/engine.js` — payment state machine, simulated bank failures, per-run idempotency cache, retry budget, double-entry journal, reconciliation, assertions and webhook replay.
- `server.js` — Node HTTP static server and API for local use.
- `api/simulate.js` — HTTP-compatible Vercel function for deployment.
- `test/` — automated unit and local HTTP integration tests.
- `.github/workflows/ci.yml` — CI runs tests and checks entrypoints.

### API example

```bash
curl -X POST http://localhost:3000/api/simulate \
  -H 'Content-Type: application/json' \
  -d '{"action":"run","input":{"scenario":"timeout","amountCents":12500,"balanceCents":50000,"maxRetries":2}}'
```

Actions are `run`, `suite` (runs all ten payment scenarios), `credit`, and `replay` (accepts a synthetic result object and returns its updated event trace). Inputs are validated integer cents, known scenario IDs and retry counts from 0 to 5. The `replay` action is the manual dead-letter replay control for failed synthetic webhook events.

### Deploy on Vercel

1. Create a GitHub repository named `PayFlow-Lab` and push the project files.
2. In Vercel, import the GitHub repository as a new project. The `vercel.json` configuration sets the static `public` directory and a serverless payment simulation API.
3. Choose the Other framework preset if prompted, and leave the configured build and output settings in place. No environment variables needed.
4. Deploy and test the live dashboard, run a scenario and replay a webhook before sharing the link.

The Vercel deployment configuration is included but has not been tested against a live deployment.

## Boundaries and future work

This is a deliberately scoped synthetic test harness, not a financial backend, a regulated product, a real payment processor, an underwriting model or integration with Bree. It never connects to banks, collects credentials, or transmits / moves actual money. Runs are held in the browser session and the server is stateless; the per-run idempotency cache only demonstrates repeated requests within a single simulation, and client-carried replay results are not authoritative or suitable for production. Logs represent simulated events, and the external statement is generated by the simulator. No PostgreSQL, authentication, background workers, durable idempotency or external webhook destinations are included. Production extensions could include persistent unique keys and atomic journal writes, queue-driven replay, verified synthetic settlement fixtures, authentication, an audit store and concurrency tests.
