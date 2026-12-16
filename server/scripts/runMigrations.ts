import 'dotenv/config';
import { createPostgresPool, runMigrations } from '../db';

async function main() {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    console.error('DATABASE_URL environment variable is required to run migrations.');
    process.exit(1);
  }

  const pool = createPostgresPool(databaseUrl);
  try {
    const executed = await runMigrations(pool);
    console.log(
      executed.length > 0
        ? `Applied migrations: ${executed.join(', ')}`
        : 'All PostgreSQL migrations are already up to date.'
    );
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
