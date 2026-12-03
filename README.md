# Central health orchestrator

This repository contains a Railway health orchestrator and a GitHub Actions trigger.
The inventory in `targets.json` is based on `backend-services.txt`, not proof that
the targets are ready for health checks. **The scheduled check will fail until
each listed service supports the contract below.** Remove a target from the
inventory only if it is intentionally excluded from monitoring.

## Deploy the orchestrator

1. Deploy this repository as a Node 22+ service. Targets using private networking
   must be in the **same Railway project and environment** as the orchestrator;
   targets in other projects can use public HTTPS URLs. The start command is
   `npm start`; the server listens on Railway's `PORT` on `::`. Set
   `CYPRESS_INSTALL_BINARY=0` at build time to skip downloading the Cypress
   desktop binary into the orchestrator deployment.
2. Set `HEALTH_SECRET` and `TARGET_HEALTH_SECRET` to separate, long, randomly
   generated secrets. Give the same `TARGET_HEALTH_SECRET` to the downstream
   services using their deployment settings. Railway supplies
   `RAILWAY_SERVICE_NAME`. Missing settings or an invalid/empty target list
   prevent startup. Provision a public HTTPS domain for the orchestrator.
3. Configure GitHub Actions secrets `HEALTH_SECRET` (the same value) and
   `ORCHESTRATOR_URL` (the HTTPS origin, without `/run-checks`).
4. Enable GitHub Actions and failure notifications for the relevant users, then
   run **Synthetic health** using `workflow_dispatch`. Scheduled workflows run
   on the default branch at 22:37 UTC weekdays (5:37 p.m. EST / 6:37 p.m. EDT in
   London, Ontario). Actions schedules can be delayed; failure email is not a
   guaranteed paging or incident-escalation system.

For local development set `RAILWAY_SERVICE_NAME`, `HEALTH_SECRET`, and
`TARGET_HEALTH_SECRET` before
`npm start`. Railway private hostnames are not expected to resolve outside its
network. Run `npm test` for local tests. Do not commit credentials.

## Configure targets

Edit `targets.json` to select the reachable address for each service. Keep the
existing private `host`, `port`, and optional `path` format for services in the
orchestrator's Railway project and environment. For a public service, replace
those fields with its complete HTTPS health URL:

```json
{ "name": "example-service", "url": "https://example.up.railway.app/health" }
```

Public URLs must use HTTPS and end in `/health` or `/health/deep`; credentials,
query strings, and fragments are not allowed. Do not combine `url` with
`host`, `port`, or `path`. Configure only trusted endpoints: each receives
`TARGET_HEALTH_SECRET`. Keep the QA Agent's `/health/deep` path when updating
its address. The checked-in inventory still uses private addresses and must be
updated with the actual public domains before cross-project checks can work.

## Target contract and outstanding integration

Each configured target must accept `GET /health` (or its configured health path)
at its configured address, return exactly HTTP 200 when healthy and 503 otherwise, and
authenticate `x-health-secret` with `TARGET_HEALTH_SECRET` and log the incoming
`x-request-id`. The orchestrator sends all checks
concurrently with a 15-second timeout; redirects and any non-200 status fail.
If any target fails, that pass is treated as a warm-up for services with app
sleeping: the orchestrator waits 10 seconds and checks every target again, and only
the second pass decides the result. The log event lists the first-pass failures in
`warmupFailedServices`. A run takes up to about 40 seconds.
Checks should be bounded, read-only and cover the dependencies essential to that
service. Do not return secrets or stack traces. Bind Node services to `::` for
Railway IPv6.

This repository does **not** implement or deploy those routes in downstream
repositories. The OER QA Agent is Python and already has a public `/health`
route that returns HTTP 200 even when ingestion is degraded. Its inventory entry
therefore targets a separate authenticated `/health/deep` route, which must be
implemented before enabling monitoring.
The static H5P Text Description Generator is intentionally excluded from
backend monitoring. The Stats Dashboard source was not available locally.
Verify that each configured address is a deployed service and that its
port and route work before enabling the schedule.

Private Railway networking alone does not make a route private when a service
also has a public domain; an IPv6 bind does not restrict public access.
Downstream health endpoints must enforce the separate shared secret. Dependency
checks and database permissions must be designed against the actual services.

The orchestrator writes one single-line Pino event per authorized run with
string `level`, `service`, `requestId`, `allHealthy`, `totalDurationMs`,
`failedServices` and `results`. Its public response contains only `ok`,
`requestId` and `failedCount`. On a workflow failure, copy the `requestId`
from the Actions log and search Railway Project Observability with
`@requestId:<id>`; downstream logs will appear only once their services
implement correlation logging. Authentication and transport failures may not
produce a request ID.

## Frontend smoke checks

After the backend job, the workflow calls the reusable `live-smoke.yml` workflow in
each GitHub Pages frontend repo: `BoxChartBuilder`, `h5p-text-description-generator`
and `AttributionBuilder-Online`. Each one runs `npm run test:live`, using
`cypress.live.config.js` and the specs in `cypress/live/` in that repo. The specs
are read-only: they load the deployed page, check key elements and confirm that its
same-origin scripts and stylesheets return HTTP 200. The jobs run even if the
backend job fails. The workflows can also be run from each repo's Actions tab, and
accept a `base_url` input to check a different deployment.

The Cypress scaffolding in this repo (`cypress/`, `cypress.config.js` and
`npm run test:frontend`) is no longer used by the workflow.
