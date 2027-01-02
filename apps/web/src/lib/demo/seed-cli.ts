import { seedDemo } from "./seed";

const dir =
  process.env.HOUSEKEEPERS_DEMO_DIR || process.env.HOUSEKEEPERS_DATA || "/data";

try {
  const result = seedDemo({ dir });
  console.log(`✓ 240 days of demo data written to ${result.dbFile}`);
  console.log(`  configuration: ${result.configFile}`);
} catch (error) {
  const message =
    error instanceof Error ? error.message : "failed to create demo data";
  console.error(`✗ ${message}`);
  process.exitCode = 1;
}
