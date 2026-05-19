import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import pg from 'pg';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const { Pool } = pg;

async function grantPermissions() {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
  });

  try {
    // Grant schema permissions
    await pool.query('GRANT USAGE ON SCHEMA public TO "user"');
    console.log('Granted USAGE on schema');

    await pool.query('GRANT CREATE ON SCHEMA public TO "user"');
    console.log('Granted CREATE on schema');

    // Grant table permissions
    await pool.query('GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO "user"');
    await pool.query('GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO "user"');
    console.log('Granted table/sequence privileges');

    // Default privileges
    await pool.query('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO "user"');
    await pool.query('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO "user"');
    console.log('Granted default privileges');

    console.log('All permissions granted successfully!');
  } catch (error: any) {
    console.error('Error:', error.message);
  } finally {
    await pool.end();
  }
}

grantPermissions();
