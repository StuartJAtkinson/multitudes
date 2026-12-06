// scripts/seed-survey-candidates.test.ts — self-check for the CSV reader and
// the registrable-domain helper. Pure functions, no database.
//
//   npx tsx scripts/seed-survey-candidates.test.ts

import assert from 'node:assert/strict';
import { parseCsv, registrable } from './seed-survey-candidates.js';

let n = 0;
const ok = (cond: boolean, label: string) => { assert.ok(cond, label); n++; };

// Chrome's export: quoted fields, embedded commas, CRLF, no trailing newline.
const csv = 'name,url,username,password\r\n' +
  '"Bank, plc",https://www.example.co.uk/login,me,secret\r\n' +
  'Plain,https://sub.deep.example.com/a?b=1,me2,"pa,ss"\r\n' +
  'Last,https://example.org,me3,x';

const rows = parseCsv(csv);
ok(rows.length === 4, 'header plus three data rows');
ok(rows[0].join(',') === 'name,url,username,password', 'header preserved');
ok(rows[1][0] === 'Bank, plc', 'quoted field keeps its comma');
ok(rows[2][3] === 'pa,ss', 'quoted password field keeps its comma');
ok(rows[3][1] === 'https://example.org', 'final row without trailing newline');

ok(registrable('www.example.co.uk') === 'example.co.uk', 'second-level suffix collapses');
ok(registrable('sub.deep.example.com') === 'example.com', 'subdomains collapse');
ok(registrable('example.org') === 'example.org', 'already registrable');

console.log(`seed-survey-candidates self-check: ${n} assertions passed`);
