import { getConnectionString } from "@netlify/database";
import postgres, { type Sql } from "postgres";

let cachedSql: Sql | null = null;
let cachedConnectionString: string | null = null;

/**
 * Resolves a PostgreSQL connection string if configured in the current environment.
 * Returns null in local/test/prerender environments without a Postgres database.
 */
export function resolvePostgresUrl(): string | null {
  const envUrl = process.env.NETLIFY_DB_URL || process.env.DATABASE_URL;
  if (envUrl && envUrl.trim().length > 0) {
    return envUrl.trim();
  }
  try {
    const netlifyUrl = getConnectionString();
    if (netlifyUrl && netlifyUrl.trim().length > 0) {
      return netlifyUrl.trim();
    }
  } catch {
    // @netlify/database throws MissingDatabaseConnectionError when unconfigured locally
  }
  return null;
}

/**
 * Returns a shared postgres.js SQL client when Postgres is configured, or null otherwise.
 */
export function getPostgresSql(): Sql | null {
  const connStr = resolvePostgresUrl();
  if (!connStr) return null;

  if (cachedSql && cachedConnectionString === connStr) {
    return cachedSql;
  }

  cachedConnectionString = connStr;
  cachedSql = postgres(connStr, {
    max: 5,
    idle_timeout: 20,
    connect_timeout: 10,
    onnotice: () => {},
  });
  return cachedSql;
}

export async function closePostgresSql(): Promise<void> {
  if (cachedSql) {
    await cachedSql.end({ timeout: 5 });
    cachedSql = null;
    cachedConnectionString = null;
  }
}
