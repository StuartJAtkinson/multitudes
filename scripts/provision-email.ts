// scripts/provision-email.ts — automate the Fastmail identity-creation
// side of provisioning. Creates one JMAP identity per facet
// (first.last@<DOMAIN_FOR_FACETS>) so each facet's registration forms
// can use a real, working mailbox that funnels into your single Fastmail
// inbox. Then defers to scripts/provision.ts for the per-channel
// sign-up tabs.
//
// Why this script exists:
//   Without automation, per-facet email creation is the bottleneck.
//   It's repeatable and idempotent: re-running is safe and only fills
//   in the gaps. DNS verification is the only manual step (the
//   registrar has to be told, by a human, in a web form).
//
// Usage:
//   npm run provision:email                       # dry-run; prints plan
//   npm run provision:email -- --apply           # actually create identities
//   npm run provision:email -- --facet "Personal" --apply
//   npm run provision:email -- --skip-verify     # skip DNS-verification gate
//   FASTMAIL_API_TOKEN=... npm run provision:email -- --apply

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';

const API = process.env.API_BASE || 'http://localhost:3001/api';
const FASTMAIL_API = 'https://api.fastmail.com/jmap/api'; // session API
const TOKEN = process.env.FASTMAIL_API_TOKEN || '';
const DOMAIN = process.env.DOMAIN_FOR_FACETS || '';
const STATE_FILE = 'state/fastmail-identities.json';

interface Args { apply: boolean; skipVerify: boolean; facet?: string; launchProvisionTabs: boolean }
function parseArgs(argv: string[]): Args {
  const out: Args = { apply: false, skipVerify: false, launchProvisionTabs: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--apply') out.apply = true;
    else if (a === '--dry-run') out.apply = false;
    else if (a === '--skip-verify') out.skipVerify = true;
    else if (a === '--no-tabs') out.launchProvisionTabs = false;
    else if (a === '--facet' || a === '-f') {
      const v = argv[++i];
      if (!v) throw new Error('--facet needs a value');
      out.facet = v;
    } else if (a === '--help' || a === '-h') {
      printHelp();
      process.exit(0);
    } else {
      throw new Error(`Unknown arg: ${a}`);
    }
  }
  return out;
}

function printHelp(): void {
  console.log(`Usage: npm run provision:email [-- <args>]

  --apply              Create identities and write state. Default is dry-run.
  --dry-run            Print the plan; create nothing.
  --skip-verify        Don't pause on DNS verification gate.
  --facet <name|id>    One facet (substring on name, exact on id).
  --no-tabs            Skip the post-create sign-up tab launch.

Required env:
  FASTMAIL_API_TOKEN   From https://app.fastmail.com/settings/security/tokens
  DOMAIN_FOR_FACETS    Your mail domain (required), e.g. "example.com"
  API_BASE             Defaults to http://localhost:3001/api
`);
}

// ── JMAP client (stdlib fetch; one method per call we need) ─────────────────

interface JmapSession {
  apiUrl: string;
  accountId: string;
  primaryEmail: string;
  identityCapability: boolean;
  submissionCapability: boolean;
}

async function discoverSession(): Promise<JmapSession> {
  if (!TOKEN) throw new Error('FASTMAIL_API_TOKEN is not set. Create one at https://app.fastmail.com/settings/security/tokens and set it in .env.');
  // The 401-with-body trick: Fastmail returns JMAP session info in the WWW-Authenticate / response body
  // even without auth. With a token we send Bearer and get a 200. Either way, parse the JSON.
  const res = await fetch(FASTMAIL_API, {
    method: 'GET',
    headers: { Authorization: `Bearer ${TOKEN}` },
  });
  if (!res.ok && res.status !== 401) {
    throw new Error(`JMAP session discovery failed: ${res.status} ${res.statusText}`);
  }
  const body = (await res.json()) as {
    primaryAccounts?: Record<string, string>;
    capabilities?: Record<string, unknown>;
    apiUrl?: string;
  };
  const accountId = body.primaryAccounts?.['urn:ietf:params:jmap:mail'];
  if (!accountId) throw new Error('JMAP session missing primaryAccounts.urn:ietf:params:jmap:mail');
  const caps = body.capabilities ?? {};
  return {
    apiUrl: body.apiUrl ?? FASTMAIL_API,
    accountId,
    primaryEmail: '', // filled by a separate Identity/get call below if needed
    identityCapability: 'https://www.fastmail.com/dev/identity' in caps,
    submissionCapability: 'https://www.fastmail.com/dev/submission' in caps,
  };
}

async function jmapCall<T>(session: JmapSession, body: unknown): Promise<T> {
  const res = await fetch(session.apiUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`JMAP ${session.apiUrl}: ${res.status} ${res.statusText}`);
  const data = (await res.json()) as { methodResponses: Array<[string, unknown, string]> };
  for (const [name, resp] of data.methodResponses) {
    if (name !== 'error') continue;
    throw new Error(`JMAP call failed: ${JSON.stringify(resp)}`);
  }
  return data as unknown as T;
}

async function listIdentities(session: JmapSession): Promise<Array<{ id: string; email: string; name: string }>> {
  const res = await jmapCall<{ methodResponses: Array<[string, unknown, string]> }>(session, {
    using: ['https://www.fastmail.com/dev/identity'],
    methodCalls: [['Identity/get', { accountId: session.accountId, ids: null }, 'i']],
  });
  const list = res.methodResponses.find(([n]) => n === 'Identity/get')?.[1] as { list: Array<{ id: string; email: string; name: string }> };
  return list?.list ?? [];
}

async function createIdentity(session: JmapSession, name: string, email: string): Promise<string> {
  const res = await jmapCall<{ methodResponses: Array<[string, unknown, string]> }>(session, {
    using: ['https://www.fastmail.com/dev/identity'],
    methodCalls: [['Identity/set', {
      accountId: session.accountId,
      create: { '1': { name, email, maySend: true, textSignature: null, htmlSignature: null } },
    }, 'i']],
  });
  const set = res.methodResponses.find(([n]) => n === 'Identity/set')?.[1] as { created?: Record<string, string> };
  const newId = set?.created?.['1'];
  if (!newId) throw new Error(`Identity/set returned no id for ${email}`);
  return newId;
}

async function checkDomainVerified(session: JmapSession, domain: string): Promise<boolean> {
  // No first-class domain verification endpoint in the public JMAP core; we
  // can infer it by listing identities — if no identity uses @<domain>, the
  // domain has not been added to this account yet. The practical verification
  // step (TXT record) happens outside JMAP in the Fastmail settings UI; the
  // script tells the user what records to add and waits.
  const all = await listIdentities(session);
  return all.some(i => i.email.toLowerCase().endsWith(`@${domain.toLowerCase()}`));
}

// ── State file: remember which identities we've already created ────────────

interface IdentityMapping { name: string; email: string; jmapIdentityId: string; createdAt: string }
interface IdentityState { domain: string; facets: Record<string, IdentityMapping> }

function loadState(): IdentityState {
  if (!existsSync(STATE_FILE)) return { domain: DOMAIN, facets: {} };
  try {
    const raw = readFileSync(STATE_FILE, 'utf-8');
    const s = JSON.parse(raw) as IdentityState;
    if (s.domain !== DOMAIN) {
      console.warn(`  ⚠ State file was for ${s.domain}; this run uses ${DOMAIN}. Old state preserved.`);
    }
    return s;
  } catch (e) {
    throw new Error(`State file ${STATE_FILE} is unreadable. Refusing to overwrite it.`);
  }
}

function saveState(s: IdentityState): void {
  mkdirSync(dirname(STATE_FILE), { recursive: true });
  writeFileSync(STATE_FILE, JSON.stringify(s, null, 2) + '\n');
}

function pickLocalPart(facetName: string, existing: Set<string>): string {
  const base = facetName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.+|\.+$/g, '')
    .replace(/\.+/g, '.')
    .slice(0, 32) || 'facet';
  if (!existing.has(base)) return base;
  let i = 2;
  while (existing.has(`${base}.${i}`)) i++;
  return `${base}.${i}`;
}

// ── Multitudes API client (small; reuses what provision.ts already does) ──

interface MtFacet { id: string; name: string; email: string | null }
interface MtListResponse { facets: MtFacet[] }

async function listMtFacets(): Promise<MtFacet[]> {
  const r = await fetch(`${API}/export/facets`);
  if (!r.ok) throw new Error(`Multitudes /api/export/facets ${r.status}: ${r.statusText}`);
  const body = (await r.json()) as MtListResponse;
  return body.facets;
}

async function pickByNameOrId(list: MtFacet[], target?: string): Promise<MtFacet[]> {
  if (!target) return list;
  const byId = list.find(f => f.id === target);
  if (byId) return [byId];
  const lc = target.toLowerCase();
  const m = list.filter(f => f.name.toLowerCase().includes(lc));
  if (m.length === 0) throw new Error(`No facet matches "${target}". Known: ${list.map(f => f.name).join(', ')}`);
  return m;
}

// ── Main ────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  let args: Args;
  try { args = parseArgs(process.argv.slice(2)); }
  catch (e) { console.error(`\n  ${(e as Error).message}\n`); printHelp(); process.exit(2); }

  if (!DOMAIN) {
    console.error('\n  DOMAIN_FOR_FACETS is not set — it is the mail domain the facet identities use.\n');
    printHelp();
    process.exit(2);
  }

  console.log(`  Fastmail identity automation — ${args.apply ? 'APPLY' : 'DRY-RUN'}`);
  console.log(`  Domain: ${DOMAIN}`);
  console.log(`  API:    ${API}`);
  console.log();

  // Phase 1 — session discovery.
  const session = await discoverSession();
  console.log(`  ✓ JMAP session ok (account ${session.accountId.slice(0, 8)}…)`);

  // Phase 2 — domain verification gate (informational; manual step).
  const verified = await checkDomainVerified(session, DOMAIN);
  if (verified) {
    console.log(`  ✓ Domain ${DOMAIN} is verified in your Fastmail account.`);
  } else {
    console.log(`  ⚠ Domain ${DOMAIN} is NOT yet verified in Fastmail.`);
    console.log(`    Add these records to your DNS (your DNS provider → ${DOMAIN} → DNS → Records):`);
    console.log(`      TXT @ "v=spf1 include:spf.messagingengine.com ~all"`);
    console.log(`      MX  @ 10 in1-smtp.messagingengine.com`);
    console.log(`    Then in Fastmail: Settings → Domains → Add ${DOMAIN} → copy the verification TXT.`);
    console.log();
    if (!args.skipVerify && !args.apply) {
      const rl = createInterface({ input, output });
      const v = await rl.question('    Press Enter after adding the records (or Ctrl-C to abort)…');
      void v;
      rl.close();
      const recheck = await checkDomainVerified(session, DOMAIN);
      if (!recheck) {
        throw new Error(`Verification still failing. Run with --skip-verify to bypass (you can verify later; identities will fail to create until then).`);
      }
      console.log(`  ✓ Verified now.`);
    } else if (args.apply && !args.skipVerify) {
      throw new Error(`Refusing to apply without verification. Re-run with --skip-verify to force.`);
    }
  }

  // Phase 3 — pull facets, filter.
  const all = await listMtFacets();
  const targets = await pickByNameOrId(all, args.facet);
  if (targets.length === 0) throw new Error('No facets found. Create one in the SPA first.');
  console.log(`  ✓ ${targets.length} facet${targets.length === 1 ? '' : 's'} selected.`);

  // Phase 4 — identity creation.
  const existingIdentities = await listIdentities(session);
  const existingEmails = new Set(existingIdentities.map(i => i.email.toLowerCase()));
  const state = loadState();
  const newMapping: Record<string, IdentityMapping> = {};

  for (const f of targets) {
    const local = pickLocalPart(f.name, new Set([...existingEmails, ...Object.values(state.facets).map(m => m.email.toLowerCase().split('@')[0])]));
    const email = `${local}@${DOMAIN}`;
    const key = `${f.id}→${email}`;
    const displayName = `${f.name}`;

    if (state.facets[f.id] && state.facets[f.id].email === email) {
      console.log(`  · ${f.name} → ${email} (already created; state file has it)`);
      continue;
    }
    if (existingEmails.has(email.toLowerCase())) {
      console.log(`  · ${f.name} → ${email} (already exists in Fastmail; recording in state)`);
      newMapping[f.id] = {
        name: displayName,
        email,
        jmapIdentityId: existingIdentities.find(i => i.email.toLowerCase() === email.toLowerCase())!.id,
        createdAt: new Date().toISOString(),
      };
      continue;
    }

    if (!args.apply) {
      console.log(`  · would create ${f.name} → ${email} (${displayName})`);
      continue;
    }

    console.log(`  · creating ${f.name} → ${email}…`);
    const id = await createIdentity(session, displayName, email);
    newMapping[f.id] = { name: displayName, email, jmapIdentityId: id, createdAt: new Date().toISOString() };
    existingEmails.add(email.toLowerCase());
  }

  if (!args.apply) {
    console.log(`\n  Dry run complete. State NOT written. Add --apply to create.`);
    return;
  }
  state.facets = { ...state.facets, ...newMapping };
  saveState(state);
  console.log(`\n  ✓ State written to ${STATE_FILE}.`);

  console.log('\n  Per-facet identity map:');
  for (const f of targets) {
    const m = state.facets[f.id];
    if (m) console.log(`    ${f.name.padEnd(20)} ${m.email}`);
  }

  if (args.launchProvisionTabs) {
    console.log(`\n  Launching sign-up tabs per facet…`);
    for (const f of targets) {
      console.log(`\n  ── ${f.name} ──`);
      // Hand off to the existing provision script via npm so tsx discovery
      // matches what the user has installed. ponytail: don't reach for
      // tsx directly here — npm is the one that knows what's installed.
      const sub = spawnSync('npm', ['run', '--silent', 'provision', '--', '--facet', f.name], {
        stdio: 'inherit',
      });
      if (sub.status !== 0) {
        console.warn(`    (tab-launch for ${f.name} exited ${sub.status ?? '?'}; continuing)`);
      }
    }
  }
}

main().catch(e => { console.error(`\n  ${(e as Error).message}\n`); process.exit(1); });
