// Retention for PostgreSQL storage. Deletes children before observations.
import { Pool } from "pg";

function argument(name, fallback) {
  const prefix = `--${name}=`;
  const found = process.argv.find((value) => value.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

const days = Number(argument("days", "365"));
const dryRun = process.argv.includes("--dry-run");
if (!Number.isFinite(days) || days < 30 || days > 3650) {
  console.error("--days must be between 30 and 3650.");
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is required for PostgreSQL retention.");
  process.exit(1);
}

const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const client = await pool.connect();
try {
  const counts = {};
  const run = async (label, sql, params = [cutoff]) => {
    if (dryRun) {
      const result = await client.query(sql.replace(/^DELETE/, "SELECT count(*)::int AS count"), params);
      counts[label] = result.rows[0]?.count ?? 0;
    } else {
      const result = await client.query(sql, params);
      counts[label] = result.rowCount ?? 0;
    }
  };
  await client.query("BEGIN");
  await run("anomaly_results", "DELETE FROM anomaly_results WHERE observation_id IN (SELECT id FROM observations WHERE observed_at < $1)");
  await run("alerts", "DELETE FROM alerts WHERE observation_id IN (SELECT id FROM observations WHERE observed_at < $1)");
  await run("observations", "DELETE FROM observations WHERE observed_at < $1");
  await run("observation_events", "DELETE FROM observation_events WHERE received_at < $1");
  if (dryRun) await client.query("ROLLBACK"); else await client.query("COMMIT");
  console.log(JSON.stringify({ dry_run: dryRun, days, cutoff, deleted: counts }, null, 2));
} catch (error) {
  await client.query("ROLLBACK").catch(() => undefined);
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
