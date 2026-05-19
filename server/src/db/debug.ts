import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import pg from 'pg';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const { Pool } = pg;
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

async function debug() {
  try {
    // Check current user
    const userResult = await pool.query('SELECT current_user');
    console.log('Current user:', userResult.rows[0].current_user);

    // Check schema privileges - different query
    const permResult = await pool.query(`
      SELECT privilege_type
      FROM information_schema.usage_privileges
      WHERE grantee = 'user'
    `);
    console.log('Privileges:', permResult.rows);

    // Try to create a test table
    await pool.query('CREATE TABLE IF NOT EXISTS test_perms (id SERIAL)');
    console.log('CREATE TABLE works!');

    // Clean up
    await pool.query('DROP TABLE IF EXISTS test_perms');
    console.log('DROP TABLE works!');

  } catch (error: any) {
    console.error('Error:', error.message);
  } finally {
    await pool.end();
  }
}

debug();
