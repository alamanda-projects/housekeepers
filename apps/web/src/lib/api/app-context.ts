import { databaseFile, loadConfig, type AppConfig } from "@/lib/config/config";
import { openDatabase } from "@/lib/storage/db";
import type Database from "better-sqlite3";
import { ApiError } from "./errors";

/**
 * Opens config and SQLite for one API request and always closes the database.
 * Configuration failures become a generic validation error with no values.
 */
export function withAppData<T>(fn: (db: Database.Database, config: AppConfig) => T): T {
  let config: AppConfig;
  try {
    config = loadConfig(process.env);
  } catch {
    throw new ApiError("VALIDATION_FAILED");
  }
  const db = openDatabase(databaseFile(process.env));
  try {
    return fn(db, config);
  } finally {
    db.close();
  }
}
