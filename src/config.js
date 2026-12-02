import { readFile } from "node:fs/promises";

export function validateTargets(targets) {
  if (!Array.isArray(targets) || targets.length === 0) {
    throw new Error("targets.json must contain at least one target");
  }
  const names = new Set();
  for (const target of targets) {
    if (!target || typeof target.name !== "string" ||
        !/^[a-z0-9][a-z0-9-]*$/.test(target.name) ||
        typeof target.host !== "string" ||
        !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.railway\.internal$/.test(target.host) ||
        !Number.isInteger(target.port) || target.port < 1 || target.port > 65535 ||
        (target.path !== undefined && target.path !== "/health" && target.path !== "/health/deep") ||
        names.has(target.name)) {
      throw new Error("Invalid or duplicate target in targets.json");
    }
    names.add(target.name);
  }
  return targets;
}

export async function loadTargets() {
  return validateTargets(JSON.parse(await readFile(new URL("../targets.json", import.meta.url), "utf8")));
}
