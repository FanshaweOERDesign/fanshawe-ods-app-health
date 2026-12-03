import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { Writable } from "node:stream";
import { createLogger } from "../src/logger.js";
import { validateTargets } from "../src/config.js";
import { createOrchestrator } from "../src/orchestrator.js";

const targets = [
  { name: "first", host: "first.railway.internal", port: 8080 },
  { name: "second", host: "second.railway.internal", port: 8080 }
];

async function setup(t, fetchImpl, timeoutMs, testTargets = targets) {
  const entries = [];
  const destination = new Writable({
    write(chunk, encoding, callback) {
      entries.push(JSON.parse(chunk.toString()));
      callback();
    }
  });
  const logger = createLogger("orchestrator-test", destination);
  const server = createOrchestrator({
    secret: "shared-secret",
    targetSecret: "downstream-secret",
    targets: testTargets,
    logger,
    fetchImpl,
    timeoutMs,
    warmupDelayMs: 1
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  return { url: `http://127.0.0.1:${server.address().port}/run-checks`, entries };
}

test("authenticates before invoking any target", async (t) => {
  let calls = 0;
  const { url, entries } = await setup(t, () => { calls++; });
  for (const secret of [undefined, "wrong", "shared-secreu"]) {
    const response = await fetch(url, { method: "POST", headers: secret ? { "x-health-secret": secret } : {} });
    assert.equal(response.status, 401);
  }
  assert.equal((await fetch(url)).status, 405);
  assert.equal(calls, 0);
  assert.deepEqual(entries, []);
});

test("correlates concurrent successes and produces a single JSON event", async (t) => {
  const calls = [];
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const { url, entries } = await setup(t, async (target, options) => {
    calls.push({ target, options });
    if (calls.length === targets.length) release();
    await gate;
    return new Response(null, { status: 200 });
  });
  const response = await fetch(url, { method: "POST", headers: { "x-health-secret": "shared-secret" } });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(Object.keys(body).sort(), ["failedCount", "ok", "requestId"]);
  assert.match(body.requestId, /^chk_[0-9a-f-]{36}$/);
  assert.equal(body.failedCount, 0);
  assert.equal(body.ok, true);
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call.options.headers["x-request-id"], body.requestId);
    assert.equal(call.options.headers["x-health-secret"], "downstream-secret");
    assert.equal(call.options.redirect, "error");
  }
  assert.equal(entries.length, 1);
  assert.equal(entries[0].level, "info");
  assert.equal(entries[0].service, "orchestrator-test");
  assert.equal(entries[0].requestId, body.requestId);
  assert.deepEqual(entries[0].failedServices, []);
  assert.equal(entries[0].results.length, 2);
});

test("reports failures without exposing target details in the response", async (t) => {
  const { url, entries } = await setup(t, async (target) => {
    if (target.includes("first")) return new Response(null, { status: 503 });
    throw new Error("private secret and internal URL");
  });
  const response = await fetch(url, { method: "POST", headers: { "x-health-secret": "shared-secret" } });
  const text = await response.text();
  const body = JSON.parse(text);
  assert.equal(response.status, 503);
  assert.equal(body.ok, false);
  assert.equal(body.failedCount, 2);
  assert.equal(text.includes("internal"), false);
  assert.equal(text.includes("secret"), false);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].level, "error");
  assert.equal(entries[0].requestId, body.requestId);
  assert.deepEqual(entries[0].failedServices, ["first", "second"]);
  assert.equal(entries[0].results[0].status, 503);
  assert.equal(entries[0].results[1].error, "request_failed");
});

test("checks public HTTPS and private targets with authentication and no redirects", async (t) => {
  const testTargets = [
    { name: "public", url: "https://service.example.com/health/deep" },
    { name: "private", host: "private.railway.internal", port: 8080 }
  ];
  const calls = [];
  const { url } = await setup(t, async (address, options) => {
    calls.push({ address, options });
    return new Response(null, { status: 200 });
  }, undefined, testTargets);
  const response = await fetch(url, { method: "POST", headers: { "x-health-secret": "shared-secret" } });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(calls.map((call) => call.address), [
    "https://service.example.com/health/deep",
    "http://private.railway.internal:8080/health"
  ]);
  for (const call of calls) {
    assert.equal(call.options.headers["x-health-secret"], "downstream-secret");
    assert.equal(call.options.headers["x-request-id"], body.requestId);
    assert.equal(call.options.redirect, "error");
  }
});

test("treats a failed first pass as warm-up and reports the second pass", async (t) => {
  const attempts = new Map();
  const { url, entries } = await setup(t, async (address) => {
    const count = (attempts.get(address) ?? 0) + 1;
    attempts.set(address, count);
    return new Response(null, { status: address.includes("first") && count === 1 ? 503 : 200 });
  });
  const response = await fetch(url, { method: "POST", headers: { "x-health-secret": "shared-secret" } });
  assert.equal(response.status, 200);
  assert.equal(attempts.get("http://first.railway.internal:8080/health"), 2);
  assert.equal(attempts.get("http://second.railway.internal:8080/health"), 2);
  assert.deepEqual(entries[0].warmupFailedServices, ["first"]);
  assert.deepEqual(entries[0].failedServices, []);
});

test("enforces target timeout", async (t) => {
  const { url, entries } = await setup(t, (target, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  }), 20);
  const response = await fetch(url, { method: "POST", headers: { "x-health-secret": "shared-secret" } });
  assert.equal(response.status, 503);
  assert.deepEqual(entries[0].results.map((result) => result.error), ["timeout", "timeout"]);
});

test("rejects unsafe, duplicate, or empty target configurations", () => {
  for (const invalid of [
    [],
    [targets[0], targets[0]],
    [{ ...targets[0], host: "example.com" }],
    [{ ...targets[0], host: "service.railway.internal.example.com" }],
    [{ ...targets[0], port: 65536 }],
    [{ ...targets[0], path: "/other" }],
    [{ name: "public", url: "http://service.example.com/health" }],
    [{ name: "public", url: "https://user:password@service.example.com/health" }],
    [{ name: "public", url: "https://service.example.com/other" }],
    [{ name: "public", url: "https://service.example.com/health?token=secret" }],
    [{ name: "public", url: "https://service.example.com/health#fragment" }],
    [{ name: "public", url: "https://service.example.com/health", host: "first.railway.internal", port: 8080 }],
    [{ name: "public", url: "not a URL" }]
  ]) {
    assert.throws(() => validateTargets(invalid));
  }
  assert.throws(() => createOrchestrator({ secret: "", targets, logger: {} }));
  assert.throws(() => createOrchestrator({ secret: "secret", targetSecret: "secret", targets, logger: {} }));
});
