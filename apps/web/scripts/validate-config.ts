import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ConfigError, parseConfigText } from "../src/lib/config/config";

const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
const exampleFile = path.join(repoRoot, "housekeepers.example.yaml");
const envExampleFile = path.join(repoRoot, ".env.example");

function readEnvExample(text: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    const index = line.indexOf("=");
    if (index <= 0) continue;
    env[line.slice(0, index).trim()] = line.slice(index + 1).trim();
  }
  return env;
}

try {
  const env = readEnvExample(readFileSync(envExampleFile, "utf8"));
  const config = parseConfigText(readFileSync(exampleFile, "utf8"), env);
  console.log(
    `✓ housekeepers.example.yaml valid (${config.connections.length} koneksi)`,
  );
} catch (err) {
  if (err instanceof ConfigError) {
    console.error(`✗ housekeepers.example.yaml tidak valid:\n${err.message}`);
  } else {
    console.error("✗ housekeepers.example.yaml tidak dapat divalidasi");
  }
  process.exit(1);
}
