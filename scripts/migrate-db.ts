import { closePostgresSql, getPostgresSql } from "../server/utils/db";
import { DEFAULT_ACTORS, POSTGRES_DDL } from "../server/utils/fediverseStore";

async function main(): Promise<void> {
  const ifConfigured = process.argv.includes("--if-configured");
  const sql = getPostgresSql();
  if (!sql) {
    if (ifConfigured) {
      console.info(
        "[db:migrate] Skipping (no database URL in build env; runtime will auto-initialize).",
      );
      process.exit(0);
    }
    console.error(
      "[db:migrate] No NETLIFY_DB_URL or DATABASE_URL configured. Set one before running Postgres migrations.",
    );
    process.exit(1);
  }

  await sql.unsafe(POSTGRES_DDL);

  for (const actor of DEFAULT_ACTORS) {
    await sql`
      INSERT INTO ap_actors (handle, actor_type, display_name, summary_fi, summary_en, avatar_url, header_url)
      VALUES (${actor.handle}, ${actor.actorType}, ${actor.displayName}, ${actor.summaryFi}, ${actor.summaryEn}, ${actor.avatarUrl}, ${actor.headerUrl})
      ON CONFLICT (handle) DO NOTHING
    `;
  }

  console.info("[db:migrate] Schema applied and default actors (@petri, @gogam) ensured.");
  await closePostgresSql();
}

main().catch((err) => {
  console.error("[db:migrate] Migration failed:", err);
  process.exit(1);
});
