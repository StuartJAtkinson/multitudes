// scripts/provision.ts — read a per-facet provisioning dossier and open the
// needed-channel sign-up pages in the default browser. The user creates the
// facet's email manually (the only genuinely irreversible step) and then
// the channels.needed list becomes the "register these accounts" checklist.
//
// Usage:
//   npm run provision                       # all facets, dry-run first
//   npm run provision -- --dry-run          # print only, open nothing
//   npm run provision -- --facet "Personal" # one facet by name match
//   npm run provision -- --facet <uuid>     # one facet by id
//
// The script talks to the running API over HTTP, same as the SPA — no DB
// access on its own. If the API isn't running, fail loudly.

import { spawn } from 'node:child_process';
import process from 'node:process';

interface DossierFacet {
  id: string;
  name: string;
  email: string | null;
  entityCount?: number;
}

interface Dossier {
  exportVersion: number;
  exportDate: string;
  facet: { id: string; name: string; email: string | null };
  provisioning: {
    channelsNeeded: string[];
    channelsUnnecessary: string[];
    apps: string[];
  };
  entities: Array<{ id: string; name: string; kind: string; items: unknown[] }>;
}

interface ListResponse {
  facets: DossierFacet[];
}

// Sign-up URL map. Inlined rather than a config file — the list is small,
// stable, and the URLs rarely move. Each entry is the URL that lands on the
// sign-up form (skipping "log in" landing pages).
const SIGNUP_URLS: Record<string, string> = {
  github: 'https://github.com/signup',
  gitlab: 'https://gitlab.com/users/sign_up',
  bitbucket: 'https://bitbucket.org/account/signup/',
  bluesky: 'https://bsky.app/signup',
  mastodon: 'https://mastodon.social/auth/sign_up', // hosted; self-host users register on their own instance
  twitter: 'https://twitter.com/i/flow/signup',
  x: 'https://x.com/i/flow/signup',
  facebook: 'https://www.facebook.com/r.php',
  instagram: 'https://www.instagram.com/accounts/emailsignup/',
  reddit: 'https://www.reddit.com/register/',
  youtube: 'https://www.youtube.com/account',
  tiktok: 'https://www.tiktok.com/signup',
  linkedin: 'https://www.linkedin.com/signup',
  researchgate: 'https://www.researchgate.net/application/signup.html',
  pinterest: 'https://www.pinterest.com/signup/',
  snapchat: 'https://accounts.snapchat.com/accounts/signup',
  discord: 'https://discord.com/register',
  twitch: 'https://www.twitch.tv/signup',
  spotify: 'https://www.spotify.com/signup',
  netflix: 'https://www.netflix.com/signup',
  amazon: 'https://www.amazon.com/ap/register',
};

const API = process.env.API_BASE || 'http://localhost:3001/api';

function parseArgs(argv: string[]): { dryRun: boolean; facet?: string } {
  const out: { dryRun: boolean; facet?: string } = { dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run' || a === '-n') out.dryRun = true;
    else if (a === '--facet' || a === '-f') {
      const v = argv[++i];
      if (!v) throw new Error('--facet needs a value (facet name or id)');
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
  console.log(`Usage: npm run provision [-- <args>]

  --dry-run, -n    Print the checklist but don't open any URLs
  --facet <name|id>, -f <name|id>
                   Only run for one facet (substring match on name)

Env:
  API_BASE=...     API endpoint (default: http://localhost:3001/api)
`);
}

async function pickFacets(args: { dryRun: boolean; facet?: string }): Promise<DossierFacet[]> {
  const r = await fetch(`${API}/export/facets`);
  if (!r.ok) throw new Error(`GET /export/facets failed: ${r.status} ${r.statusText}`);
  const body = (await r.json()) as ListResponse;
  const all = body.facets;
  if (!args.facet) return all;
  const target = args.facet;
  // Match by exact id first, then case-insensitive substring on name.
  const byId = all.find(f => f.id === target);
  if (byId) return [byId];
  const lc = target.toLowerCase();
  const matches = all.filter(f => f.name.toLowerCase().includes(lc));
  if (matches.length === 0) {
    throw new Error(`No facet matches "${target}". Known facets: ${all.map(f => f.name).join(', ')}`);
  }
  return matches;
}

async function fetchDossier(facetId: string): Promise<Dossier> {
  const r = await fetch(`${API}/export/facets/${facetId}/facet.json`);
  if (!r.ok) throw new Error(`GET facet dossier for ${facetId} failed: ${r.status}`);
  return (await r.json()) as Dossier;
}

function openUrl(url: string): void {
  // Cross-platform. Node's `open` package would handle this in one call, but
  // we already have child_process in stdlib and the call site is rare.
  let cmd: string;
  let args: string[];
  if (process.platform === 'darwin') {
    cmd = 'open';
    args = [url];
  } else if (process.platform === 'win32') {
    // `start` is a cmd builtin, not an exe — must go through cmd.exe.
    cmd = 'cmd';
    args = ['/c', 'start', '', url];
  } else {
    cmd = 'xdg-open';
    args = [url];
  }
  const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
  child.unref();
}

function pad(s: string, width: number): string {
  return s.length >= width ? s : s + ' '.repeat(width - s.length);
}

function printDossier(d: Dossier): void {
  const w = 72;
  console.log('─'.repeat(w));
  console.log(d.facet.name);
  if (d.facet.email) console.log(`  email: ${d.facet.email}  ← create this first`);
  console.log(`  ${d.entities.length} entities, ${d.provisioning.channelsNeeded.length} channels needed, ${d.provisioning.apps.length} apps`);
  console.log();

  if (d.provisioning.channelsNeeded.length > 0) {
    console.log('  Register these accounts:');
    for (const ch of d.provisioning.channelsNeeded) {
      const url = SIGNUP_URLS[ch];
      console.log(`    ${pad(ch, 14)} ${url ? url : '(no sign-up URL known)'}`);
    }
    console.log();
  } else {
    console.log('  No channels flagged as needed.');
    console.log();
  }

  if (d.provisioning.channelsUnnecessary.length > 0) {
    console.log('  Explicitly skipped (do NOT register):');
    for (const ch of d.provisioning.channelsUnnecessary) {
      console.log(`    ${ch}`);
    }
    console.log();
  }

  if (d.provisioning.apps.length > 0) {
    console.log('  Apps / sites to install on this account:');
    for (const app of d.provisioning.apps) {
      console.log(`    ${app}`);
    }
    console.log();
  }
}

async function main(): Promise<void> {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`\n  ${(e as Error).message}\n`);
    printHelp();
    process.exit(2);
  }

  console.log('  Provision — per-facet sign-up launcher');
  console.log(`  API: ${API}`);
  console.log();

  const targets = await pickFacets(args);
  if (targets.length === 0) {
    console.log('  No facets found. Create one in the SPA first.');
    return;
  }
  console.log(`  ${targets.length} facet${targets.length === 1 ? '' : 's'} selected${args.dryRun ? ' (dry-run)' : ''}.`);
  console.log();

  let launched = 0;
  let skipped = 0;
  for (const f of targets) {
    const dossier = await fetchDossier(f.id);
    printDossier(dossier);
    if (args.dryRun) continue;
    for (const ch of dossier.provisioning.channelsNeeded) {
      const url = SIGNUP_URLS[ch];
      if (!url) {
        skipped++;
        continue;
      }
      try {
        openUrl(url);
        launched++;
      } catch (e) {
        console.error(`  Failed to open ${ch}: ${(e as Error).message}`);
        skipped++;
      }
    }
  }

  if (!args.dryRun) {
    console.log(`  Launched ${launched} browser tab${launched === 1 ? '' : 's'}${skipped > 0 ? `, ${skipped} skipped (no sign-up URL known)` : ''}.`);
  }
}

main().catch(e => {
  console.error(`\n  ${(e as Error).message}\n`);
  process.exit(1);
});
