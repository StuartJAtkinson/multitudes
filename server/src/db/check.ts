import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import pg from 'pg';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const { Pool } = pg;

async function check() {
  // Try connecting to postgres database
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL?.replace('/data_reclaimer', '/postgres'),
  });

  try {
    const result = await pool.query('SELECT current_user, version()');
    console.log('Connected as:', result.rows[0]);
  } catch (error) {
    console.error('Error:', error);
  } finally {
    await pool.end();
  }
}

check();
