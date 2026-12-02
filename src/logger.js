import pino from "pino";

export function createLogger(service = process.env.RAILWAY_SERVICE_NAME, destination) {
  if (!service) throw new Error("RAILWAY_SERVICE_NAME is required");

  return pino({
    base: { service },
    formatters: { level: (label) => ({ level: label }) }
  }, destination);
}

export function requestLogger(logger, requestId) {
  return logger.child({ requestId });
}
