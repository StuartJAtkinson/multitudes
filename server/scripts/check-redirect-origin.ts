// ponytail: one-shot self-check for parseOrigin / redirectOrigin behaviour.
// Run with: npx tsx scripts/check-redirect-origin.ts
// Not committed to test frameworks — single-user homelab app, no suite.
import { redirectOrigin } from '../src/auth/oauth.js';

const cases: Array<{ in: string | undefined; want: string }> = [
  { in: undefined, want: 'http://localhost:5173' },
  { in: 'http://localhost:5173', want: 'http://localhost:5173' },
  { in: 'https://app.example.com', want: 'https://app.example.com' },
  { in: 'javascript:alert(1)', want: 'http://localhost:5173' },         // bad scheme
  { in: 'not-a-url', want: 'http://localhost:5173' },
  { in: 'http://app.example.com/path', want: 'http://localhost:5173' }, // path not allowed
  { in: 'http://app.example.com?x=1', want: 'http://localhost:5173' },  // query not allowed
];

let pass = 0;
let fail = 0;
for (const c of cases) {
  if (c.in === undefined) delete process.env.UI_ORIGIN;
  else process.env.UI_ORIGIN = c.in;
  const got = redirectOrigin();
  if (got === c.want) {
    pass++;
  } else {
    fail++;
    console.log(`FAIL in=${c.in} want=${c.want} got=${got}`);
  }
}
console.log(`pass=${pass} fail=${fail}`);
process.exit(fail ? 1 : 0);
