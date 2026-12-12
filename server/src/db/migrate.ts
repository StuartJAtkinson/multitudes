import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import dotenv from 'dotenv';
import pg from 'pg';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.resolve(process.cwd(), '.env');
console.log('Loading .env from:', envPath);
dotenv.config({ path: envPath });

console.log('DATABASE_URL:', process.env.DATABASE_URL ? 'set' : 'MISSING');

const { Pool } = pg;
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

/**
 * Order the migration files.
 *
 * schema.sql goes FIRST: it creates categories/items/entities/facets and the
 * source_type enum, and every numbered migration alters those. (The old
 * 'zzz' anchor put it last, so 002's `REFERENCES entities` and 003's
 * `ALTER TABLE items` both failed on a fresh database.)
 *
 * The numbered files then run in numeric order, because they build on each
 * other: 002 needs entities, 007 needs 005's scraper tables.
 *
 * schema.sql's view must not reference entities.wikidata_qid — 004 adds that
 * column and 006 recreates the view with it.
 */
export function migrationOrder(files: string[]): string[] {
  const numbered = files.filter((f) => f !== 'schema.sql').sort();
  return files.includes('schema.sql') ? ['schema.sql', ...numbered] : numbered;
}

async function migrate() {
  console.log('Running migrations...');

  try {
    // Each file is a full SQL script run as one batch — they must be
    // idempotent because migrate is re-runnable.
    const files = migrationOrder(fs.readdirSync(__dirname).filter((f) => f.endsWith('.sql')));

    for (const f of files) {
      const full = path.join(__dirname, f);
      const sql = fs.readFileSync(full, 'utf-8');
      console.log(`  applying ${f}...`);
      await pool.query(sql);
    }

    console.log('Migrations completed successfully');

    // Verify tables exist
    const result = await pool.query(`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
      AND table_name IN ('items', 'categories', 'facets', 'entities', 'merge_evidence', 'oauth_tokens')
    `);

    console.log('Tables present:', result.rows.map(r => r.table_name).join(', '));
  } catch (error) {
    console.error('Migration failed:', error);
    throw error;
  } finally {
    await pool.end();
  }
}

// Only run when invoked as a script, so the test can import migrationOrder.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  migrate();
}
