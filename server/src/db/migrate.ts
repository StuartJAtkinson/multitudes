import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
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

async function migrate() {
  console.log('Running migrations...');

  try {
    // Apply schema.sql first (base tables + identity layer), then any
    // 00N_*.sql files in order. Each file is a full SQL script run as one
    // batch — they must be idempotent because migrate is re-runnable.
    const files = fs.readdirSync(__dirname)
      .filter(f => f.endsWith('.sql'))
      .sort((a, b) => {
        // Numeric-prefix-aware: schema.sql sorts after 002_*.sql so we anchor it last.
        const na = a === 'schema.sql' ? 'zzz' : a;
        const nb = b === 'schema.sql' ? 'zzz' : b;
        return na.localeCompare(nb);
      });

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

migrate();
