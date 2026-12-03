import http from "node:http";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { performance } from "node:perf_hooks";
import { requestLogger } from "./logger.js";
import { validateTargets } from "./config.js";

function isAuthorized(provided, secret) {
  if (typeof provided !== "string") return false;
  const expected = Buffer.from(secret);
  const actual = Buffer.from(provided);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function sendJson(res, status, data) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(data));
}

async function checkTarget(target, requestId, targetSecret, timeoutMs, fetchImpl) {
  const start = performance.now();
  try {
    const url = target.url ?? `http://${target.host}:${target.port}${target.path || "/health"}`;
    const response = await fetchImpl(url, {
      headers: { "x-request-id": requestId, "x-health-secret": targetSecret },
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "error"
    });
    await response.body?.cancel();
    return {
      service: target.name,
      ok: response.status === 200,
      status: response.status,
      durationMs: Math.round(performance.now() - start)
    };
  } catch (error) {
    return {
      service: target.name,
      ok: false,
      error: error.name === "TimeoutError" ? "timeout" : "request_failed",
      durationMs: Math.round(performance.now() - start)
    };
  }
}

export function createOrchestrator({ secret, targetSecret, targets, logger, timeoutMs = 15000, fetchImpl = fetch }) {
  if (typeof secret !== "string" || secret.length === 0) throw new Error("HEALTH_SECRET is required");
  if (typeof targetSecret !== "string" || targetSecret.length === 0) throw new Error("TARGET_HEALTH_SECRET is required");
  if (targetSecret === secret) throw new Error("HEALTH_SECRET and TARGET_HEALTH_SECRET must differ");
  if (!logger) throw new Error("A logger is required");
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1) throw new Error("Invalid timeout");
  validateTargets(targets);

  return http.createServer(async (req, res) => {
    if (req.url !== "/run-checks") return sendJson(res, 404, { error: "Not found" });
    if (req.method !== "POST") {
      res.setHeader("allow", "POST");
      return sendJson(res, 405, { error: "Method not allowed" });
    }
    if (!isAuthorized(req.headers["x-health-secret"], secret)) {
      return sendJson(res, 401, { error: "Unauthorized" });
    }

    const requestId = `chk_${randomUUID()}`;
    const log = requestLogger(logger, requestId);
    const start = performance.now();
    const settled = await Promise.allSettled(
      targets.map((target) => checkTarget(target, requestId, targetSecret, timeoutMs, fetchImpl))
    );
    const results = settled.map((result, index) => result.status === "fulfilled"
      ? result.value
      : { service: targets[index].name, ok: false, error: "request_failed" });
    const failedServices = results.filter((result) => !result.ok).map((result) => result.service);
    const allHealthy = failedServices.length === 0;
    const event = {
      allHealthy,
      totalDurationMs: Math.round(performance.now() - start),
      failedServices,
      results
    };
    if (allHealthy) log.info(event, "Health checks completed");
    else log.error(event, "Health checks failed");
    sendJson(res, allHealthy ? 200 : 503, { ok: allHealthy, requestId, failedCount: failedServices.length });
  });
}
