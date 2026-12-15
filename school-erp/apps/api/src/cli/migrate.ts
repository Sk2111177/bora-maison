import { defaultMigrationsDir, migrate } from '../db/migrator.js';

const url = process.env.DATABASE_OWNER_URL;
if (!url) {
  console.error('DATABASE_OWNER_URL is required to run migrations');
  process.exit(1);
}
const applied = await migrate(url, process.env.MIGRATIONS_DIR ?? defaultMigrationsDir());
console.log(applied.length ? `Applied ${applied.length} migration(s).` : 'Database is up to date.');
