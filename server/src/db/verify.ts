import pool from './index.js';

async function verify() {
  const result = await pool.query('SELECT table_name FROM information_schema.tables WHERE table_schema = \'public\' ORDER BY table_name');
  console.log('Tables:', result.rows.map(x => x.table_name).join(', '));
  await pool.end();
}

verify();
