// scripts/seed-survey-candidates.ts — turn a browser password export into
// survey candidates.
//
// The survey asks one question per site: does this account hold identity
// information? This script queues the sites to ask it about, so the queue
// lives in source_surveys (identity_info IS NULL = not yet surveyed) rather
// than in a spreadsheet.
//
// It reads the CSV's url column and nothing else — never username, never
// password. The explorer never types credentials either: you log in yourself
// in the visible window, so the passwords in that file are not needed here.
//
//   npm run survey:seed -- "C:\Users\Stuart\Downloads\Chrome Passwords.csv"
//
// Re-running is safe: ON CONFLICT DO NOTHING, so a verdict you have already
// given is never reset.

import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { query } from '../server/src/db/index.js';
import { pathToFileURL } from 'url';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

// Registrable domain, enough to group accounts by site. Not a full public
// suffix list — just the second-level suffixes that show up in practice.
// shortcut: a new ccTLD with a second-level suffix would group under its
// parent, when to upgrade: add the suffix here or swap in a PSL package.
const MULTI = [
  'co.uk', 'org.uk', 'gov.uk', 'ac.uk', 'me.uk', 'net.uk', 'ltd.uk', 'plc.uk',
  'com.au', 'net.au', 'org.au', 'co.nz', 'co.jp', 'co.za', 'com.br', 'com.mx', 'co.in',
];

export function registrable(host: string): string {
  const parts = host.split('.');
  if (parts.length < 2) return host;
  return MULTI.includes(parts.slice(-2).join('.')) ? parts.slice(-3).join('.') : parts.slice(-2).join('.');
}

/** Minimal RFC-4180 reader: quoted fields, embedded commas, CRLF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (const c of text) {
    if (quoted) {
      if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

async function main() {
  const file = process.argv[2];
  if (!file || !fs.existsSync(file)) {
    console.error('usage: npm run survey:seed -- <path to password export csv>');
    process.exit(1);
  }

  const rows = parseCsv(fs.readFileSync(file, 'utf8'));
  const header = (rows[0] ?? []).map((h) => h.trim().toLowerCase());
  const urlCol = header.indexOf('url');
  if (urlCol === -1) {
    console.error('no "url" column in that CSV — nothing to read');
    process.exit(1);
  }

  const sites = new Map<string, number>();
  let skipped = 0;
  for (const row of rows.slice(1)) {
    const raw = (row[urlCol] ?? '').trim();
    if (!/^https?:/i.test(raw)) { skipped++; continue; }
    let host: string;
    try { host = new URL(raw).hostname.replace(/^www\./, '').toLowerCase(); }
    catch { skipped++; continue; }
    // bare IPs, localhost and single-label hosts are devices and dev servers,
    // not accounts worth surveying.
    if (!host.includes('.') || /^\d+\.\d+\.\d+\.\d+$/.test(host) || host === 'localhost') { skipped++; continue; }
    const site = registrable(host);
    sites.set(site, (sites.get(site) ?? 0) + 1);
  }

  const list = [...sites.keys()].sort();
  let inserted = 0;
  for (let i = 0; i < list.length; i += 500) {
    const batch = list.slice(i, i + 500);
    const res = await query(
      `INSERT INTO source_surveys (platform, url, identity_info, notes)
       SELECT * FROM unnest($1::text[], $2::text[], $3::boolean[], $4::text[])
       ON CONFLICT (platform, url) DO NOTHING`,
      [batch, batch.map((s) => `https://${s}`), batch.map(() => null), batch.map(() => 'candidate: browser password export')],
    );
    inserted += res.rowCount ?? 0;
  }

  const { rows: pending } = await query<{ n: string }>(
    `SELECT count(*)::text AS n FROM source_surveys WHERE identity_info IS NULL`,
  );
  console.log(`accounts in file : ${rows.length - 1}`);
  console.log(`distinct sites   : ${list.length}  (${skipped} non-site URLs skipped)`);
  console.log(`newly queued     : ${inserted}`);
  console.log(`awaiting survey  : ${pending[0].n}`);
  process.exit(0);
}

// Only run when invoked as a script, so the test can import the pure helpers.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
