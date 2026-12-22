import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { loadEnvConfig } from "@next/env";

export function loadDatabaseEnvironment() {
  const [option, extra] = process.argv.slice(2);
  if (!option) { loadEnvConfig(process.cwd()); return; }
  const path = option.startsWith("--env-file=") ? option.slice("--env-file=".length) : "";
  if (!path || extra) throw new Error("Use --env-file=PATH to select a database environment file");
  const { DATABASE_URL } = parseEnv(readFileSync(path, "utf8"));
  if (!DATABASE_URL) throw new Error("The selected environment file must define DATABASE_URL");
  process.env.DATABASE_URL = DATABASE_URL;
}
