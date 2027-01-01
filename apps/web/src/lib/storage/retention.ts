import type Database from "better-sqlite3";
import { DAY_MS } from "../history/status";

export const DETAIL_RETENTION_DAYS = 7;
export const DAILY_RETENTION_DAYS = 400;

function utcDay(timestamp: number): string {
  return new Date(timestamp).toISOString().slice(0, 10);
}

/**
 * Removes snapshot details older than 7 days and daily summaries older than
 * 400 days. The latest successful snapshot of each connection is always kept:
 * it is the comparison point for the next delta and the fallback view when the
 * source has been unreachable for a long time.
 */
export function pruneOldData(db: Database.Database, now: number): void {
  const detailCutoff = now - DETAIL_RETENTION_DAYS * DAY_MS;
  db.prepare(
    `DELETE FROM snapshots
     WHERE taken_at < ?
       AND id NOT IN (
         SELECT id FROM (
           SELECT id,
                  ROW_NUMBER() OVER (
                    PARTITION BY connection
                    ORDER BY taken_at DESC, id DESC
                  ) AS rn
           FROM snapshots
           WHERE ok = 1
         )
         WHERE rn = 1
       )`,
  ).run(detailCutoff);

  const dailyCutoffDay = utcDay(now - DAILY_RETENTION_DAYS * DAY_MS);
  db.prepare("DELETE FROM table_daily WHERE day < ?").run(dailyCutoffDay);
  db.prepare("DELETE FROM connection_daily WHERE day < ?").run(dailyCutoffDay);
}
