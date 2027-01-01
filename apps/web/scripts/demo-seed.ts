import path from "node:path";
import { fileURLToPath } from "node:url";
import { seedDemo } from "../src/lib/demo/seed";

const webRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
let dir = path.join(webRoot, "demo");
const dirFlag = args.indexOf("--dir");
if (dirFlag !== -1 && args[dirFlag + 1]) {
  dir = path.resolve(args[dirFlag + 1]);
}

try {
  const result = seedDemo({ dir });
  console.log(`✓ data demo 240 hari ditulis di ${result.dbFile}`);
  console.log(`  konfigurasi: ${result.configFile}`);
  console.log(
    `  jalankan: HOUSEKEEPERS_CONFIG=${path.relative(process.cwd(), result.configFile)} HOUSEKEEPERS_DATA=${path.relative(process.cwd(), dir)} DEMO_DB_URL=postgresql://demo:demo@127.0.0.1:1/demo HOUSEKEEPERS_DISABLE_SCHEDULER=1 npm run dev`,
  );
} catch (error) {
  const message = error instanceof Error ? error.message : "gagal membuat data demo";
  console.error(`✗ ${message}`);
  process.exitCode = 1;
}
