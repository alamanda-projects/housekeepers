import { ConfigError, databaseFile, loadConfig } from "../lib/config/config";
import { runSnapshot } from "../lib/snapshot/run";
import { openDatabase } from "../lib/storage/db";

async function main(): Promise<void> {
  let config;
  try {
    config = loadConfig(process.env);
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(`✗ konfigurasi tidak valid:\n${err.message}`);
    } else {
      console.error("✗ konfigurasi tidak valid");
    }
    process.exitCode = 1;
    return;
  }

  let db;
  try {
    db = openDatabase(databaseFile(process.env));
  } catch {
    console.error("✗ database SQLite tidak dapat dibuka");
    process.exitCode = 1;
    return;
  }

  try {
    const result = await runSnapshot({ config, db });
    const ok = result.connections.length > 0 && result.connections.every((c) => c.ok);
    console.log(JSON.stringify({ ok, ...result }, null, 2));
    if (!ok) process.exitCode = 1;
  } catch {
    console.error("✗ snapshot gagal");
    process.exitCode = 1;
  } finally {
    db.close();
  }
}

void main();
