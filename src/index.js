import { loadTargets } from "./config.js";
import { createLogger } from "./logger.js";
import { createOrchestrator } from "./orchestrator.js";

const logger = createLogger();
const targets = await loadTargets();
const port = Number(process.env.PORT || 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PORT");
const server = createOrchestrator({
  secret: process.env.HEALTH_SECRET,
  targetSecret: process.env.TARGET_HEALTH_SECRET,
  targets,
  logger
});
server.listen(port, "::", () => logger.info({ requestId: null, port }, "Health orchestrator listening"));
