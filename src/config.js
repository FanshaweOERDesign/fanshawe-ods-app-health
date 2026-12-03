import { readFile } from "node:fs/promises";

function validPublicUrl(value) {
  if (typeof value !== "string" || !value.startsWith("https://") ||
      /[\s@?#]/.test(value) || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === "https:" &&
    (url.pathname === "/health" || url.pathname === "/health/deep");
}

export function validateTargets(targets) {
  if (!Array.isArray(targets) || targets.length === 0) {
    throw new Error("targets.json must contain at least one target");
  }
  const names = new Set();
  for (const target of targets) {
    const publicTarget = target && target.url !== undefined;
    const validAddress = publicTarget
      ? validPublicUrl(target.url) && target.host === undefined &&
        target.port === undefined && target.path === undefined
      : target && typeof target.host === "string" &&
        /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.railway\.internal$/.test(target.host) &&
        Number.isInteger(target.port) && target.port >= 1 && target.port <= 65535 &&
        (target.path === undefined || target.path === "/health" || target.path === "/health/deep");
    if (!target || typeof target.name !== "string" ||
        !/^[a-z0-9][a-z0-9-]*$/.test(target.name) ||
        !validAddress ||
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
