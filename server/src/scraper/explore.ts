// scraper/explore.ts — the FOREGROUND explorer.
//
// The crawler in this repo is for unattended extraction. This is the other
// half: a visible, human-driven window where YOU log in, and the tool reads
// the page you land on to answer two questions per site:
//
//   1. Does this site hold IDENTITY INFORMATION about you? (yes / no)
//   2. What data layers does it actually expose? (profile, feed, graph,
//      library, history, messages…)
//
// It is deliberately conservative:
//   - headless is false; the window is real and the user types the password
//   - cookies and localStorage are read for NAMES only, never values
//   - nothing is typed into the page, nothing is submitted
//   - the identity flag is SUGGESTED by heuristics; the human confirms it
//
// The survey it produces (source_surveys) is what decides which sources are
// worth ingesting, and which are identity-bearing enough to need a decision
// before they enter an ontology export.

import { getBrowser } from './browser.js';
import { query } from '../db/index.js';

export interface ExplorePage {
  id: string;
  url: string;
  title: string;
  openedAt: string;
}

export interface IdentitySignal {
  kind: string;
  strength: 'strong' | 'weak';
  detail: string;
}

export interface ExploreReport {
  pageId: string;
  url: string;
  title: string;
  headings: string[];
  linkLabels: string[];
  forms: Array<{ action: string; method: string; fields: Array<{ name: string; type: string; placeholder?: string }> }>;
  storage: { cookieNames: string[]; localStorageKeys: string[] };
  signals: IdentitySignal[];
  suggestedIdentityInfo: 'yes' | 'no' | 'unknown';
  dataLayers: string[];
}

const pages = new Map<string, { id: string; page: import('playwright').Page; openedAt: Date }>();
let counter = 0;

// ── heuristics ───────────────────────────────────────────────────────────────

const STRONG_FIELD = /^(password|passwd|pwd)$/i;
const IDENTITY_FIELD = /(e-?mail|phone|mobile|tel|user(name)?|display.?name|real.?name|first.?name|last.?name|surname|full.?name|address|postcode|zip|birth(day|date)?|dob|national.?id|passport|ssn)/i;
const PROFILE_LINK = /\/(profile|settings|account|preferences|me|about)(\/|$|\?)/i;

function textOf(value: string | null | undefined, max = 200): string {
  if (!value) return '';
  const t = value.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** Read the page and report what it holds. Never reads a password value. */
export async function inspectPage(pageId: string): Promise<ExploreReport | null> {
  const entry = pages.get(pageId);
  if (!entry) return null;
  const { page } = entry;

  // Typed selectors rather than a raw `document` walk: the server tsconfig has
  // no DOM lib (this is Node), so the browser-side callbacks describe the
  // shape they need structurally.
  const headings = await page.$$eval('h1,h2,h3', (els: Array<{ textContent?: string | null }>) =>
    els.slice(0, 25).map(e => (e.textContent ?? '').replace(/\s+/g, ' ').trim()),
  );
  const links = await page.$$eval(
    'a[href]',
    (els: Array<{ textContent?: string | null; href?: string }>) =>
      els.slice(0, 120)
        .map(a => ({
          text: (a.textContent ?? '').replace(/\s+/g, ' ').trim(),
          href: a.href ?? '',
        }))
        .filter(l => l.text || l.href),
  );
  const forms = await page.$$eval(
    'form',
    (els: Array<{
      action?: string;
      method?: string;
      querySelectorAll: (sel: string) => Array<{
        name?: string; id?: string; type?: string; placeholder?: string; tagName?: string;
      }>;
    }>) =>
      els.slice(0, 10).map(f => ({
        action: f.action ?? '',
        method: (f.method ?? 'get').toUpperCase(),
        fields: f.querySelectorAll('input,select,textarea').slice(0, 40).map(i => ({
          name: i.name || i.id || '',
          type: i.type || (i.tagName ?? 'input').toLowerCase(),
          placeholder: i.placeholder || '',
        })),
      })),
  );
  const ld = await page.$$eval(
    'script[type="application/ld+json"]',
    (els: Array<{ textContent?: string | null }>) => els.slice(0, 5).map(s => s.textContent ?? ''),
  );
  const metaList = await page.$$eval(
    'meta',
    (els: Array<{ getAttribute: (a: string) => string | null; content?: string }>) =>
      els.map(m => ({
        key: m.getAttribute('property') || m.getAttribute('name') || '',
        value: m.content ?? '',
      })),
  );
  const meta: Record<string, string> = {};
  for (const m of metaList) if (m.key && !meta[m.key]) meta[m.key] = m.value;

  const bodyText = await page.$eval('body', (el: { innerText?: string }) => (el.innerText ?? '').slice(0, 20000)).catch(() => '');
  const snapshot = {
    headings,
    links,
    forms,
    ld,
    meta,
    bodyText,
    title: await page.title().catch(() => ''),
    url: page.url(),
  };

  const signals: IdentitySignal[] = [];

  // JSON-LD: an explicit Person/ProfilePage is the strongest signal.
  for (const raw of snapshot.ld) {
    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch { continue; }
    const text = raw.toLowerCase();
    if (/"@type"\s*:\s*"?person/.test(text) || /profilepage/.test(text)) {
      signals.push({ kind: 'jsonld_person', strength: 'strong', detail: textOf(raw, 160) });
    } else if (/@type/.test(text)) {
      signals.push({ kind: 'jsonld', strength: 'weak', detail: textOf(raw, 160) });
    }
  }

  // Meta tags that name a person or a profile.
  const ogTitle = snapshot.meta['og:title'] ?? snapshot.meta['twitter:title'] ?? '';
  const ogType = snapshot.meta['og:type'] ?? '';
  if (/profile/i.test(ogType)) {
    signals.push({ kind: 'og_type_profile', strength: 'strong', detail: `og:type=${ogType}` });
  }
  if (ogTitle) {
    signals.push({ kind: 'og_title', strength: 'weak', detail: textOf(ogTitle, 120) });
  }
  if (snapshot.meta['og:image']) {
    signals.push({ kind: 'og_image', strength: 'weak', detail: 'avatar/profile image present' });
  }

  // Form fields: a password field proves an account; identity fields prove
  // the account carries identity.
  let sawPassword = false;
  let identityFields: string[] = [];
  for (const form of snapshot.forms) {
    for (const f of form.fields) {
      if (STRONG_FIELD.test(f.type)) {
        sawPassword = true;
        signals.push({ kind: 'password_field', strength: 'strong', detail: `field "${f.name || f.type}"` });
      } else if (IDENTITY_FIELD.test(f.name) || IDENTITY_FIELD.test(f.placeholder ?? '')) {
        identityFields.push(f.name || f.placeholder || f.type);
      }
    }
  }
  if (identityFields.length > 0) {
    signals.push({
      kind: 'identity_fields',
      strength: 'strong',
      detail: [...new Set(identityFields)].slice(0, 8).join(', '),
    });
  }

  // An email address rendered in the page text.
  const email = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.exec(snapshot.bodyText);
  if (email) {
    signals.push({ kind: 'email_in_page', strength: 'strong', detail: textOf(email[0], 120) });
  }

  // Profile-ish navigation.
  const profileLinks = snapshot.links.filter(l => PROFILE_LINK.test(l.href)).slice(0, 6);
  if (profileLinks.length > 0) {
    signals.push({
      kind: 'profile_links',
      strength: 'weak',
      detail: profileLinks.map(l => textOf(l.text || l.href, 40)).join(' | '),
    });
  }

  // Storage: NAMES only. Values are never read, never logged, never stored.
  const cookieNames = (await page.context().cookies()).map(c => c.name);
  const localStorageKeys = await page.evaluate(() => {
    try {
      const store = (globalThis as { localStorage?: Record<string, unknown> }).localStorage;
      return Object.keys(store ?? {});
    } catch {
      return [] as string[];
    }
  });

  // Data layers the page exposes — the "what can we ingest" signal.
  const dataLayers: string[] = [];
  const layerProbes: Array<[string, RegExp]> = [
    ['profile', /\/(profile|settings|account|about)(\/|$|\?)/i],
    ['feed', /\/(feed|timeline|home|stream|explore)(\/|$|\?)/i],
    ['graph', /\/(friends|followers|following|connections|network)(\/|$|\?)/i],
    ['library', /\/(library|saved|bookmarks|favorites|watchlist|collection)(\/|$|\?)/i],
    ['history', /\/(history|archive|activity|recent)(\/|$|\?)/i],
    ['messages', /\/(messages|inbox|dms|chat|notifications)(\/|$|\?)/i],
    ['groups', /\/(communities|groups|channels|teams|servers)(\/|$|\?)/i],
  ];
  const allHrefs = snapshot.links.map(l => l.href);
  for (const [layer, re] of layerProbes) {
    if (allHrefs.some(h => re.test(h))) dataLayers.push(layer);
  }

  const strong = signals.filter(s => s.strength === 'strong');
  const suggestedIdentityInfo: 'yes' | 'no' | 'unknown' =
    strong.length > 0 ? 'yes'
    : signals.length > 0 ? 'unknown'
    : 'no';

  return {
    pageId,
    url: snapshot.url,
    title: snapshot.title,
    headings: snapshot.headings.slice(0, 15),
    linkLabels: snapshot.links.map(l => textOf(l.text, 60)).filter(Boolean).slice(0, 40),
    forms: snapshot.forms,
    storage: { cookieNames, localStorageKeys },
    signals,
    suggestedIdentityInfo,
    dataLayers,
  };
}

// ── operations ───────────────────────────────────────────────────────────────

export async function openPage(url: string): Promise<ExplorePage> {
  const ctx = await getBrowser();
  const page = await ctx.newPage();
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 }).catch(() => {
    // A page that never finishes loading is still worth looking at.
  });
  const id = `explore-${++counter}-${Date.now()}`;
  pages.set(id, { id, page, openedAt: new Date() });
  return {
    id,
    url: page.url(),
    title: await page.title().catch(() => ''),
    openedAt: new Date().toISOString(),
  };
}

export async function closePage(pageId: string): Promise<boolean> {
  const entry = pages.get(pageId);
  if (!entry) return false;
  pages.delete(pageId);
  await entry.page.close().catch(() => {});
  return true;
}

export function listOpenPages(): ExplorePage[] {
  return [...pages.values()].map(p => ({
    id: p.id,
    url: p.page.url(),
    title: '',
    openedAt: p.openedAt.toISOString(),
  }));
}

/** Record the survey verdict for a site. */
export async function saveSurvey(input: {
  platform: string;
  url: string;
  title?: string | null;
  identityInfo: boolean | null;
  signals?: unknown[];
  dataLayers?: string[];
  notes?: string | null;
}): Promise<void> {
  await query(
    `INSERT INTO source_surveys (platform, url, title, identity_info, identity_signals, data_layers, notes, inspected_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, NOW())
     ON CONFLICT (platform, url) DO UPDATE SET
       title = EXCLUDED.title,
       identity_info = EXCLUDED.identity_info,
       identity_signals = EXCLUDED.identity_signals,
       data_layers = EXCLUDED.data_layers,
       notes = EXCLUDED.notes,
       inspected_at = NOW()`,
    [
      input.platform,
      input.url,
      input.title ?? null,
      input.identityInfo,
      JSON.stringify(input.signals ?? []),
      JSON.stringify(input.dataLayers ?? []),
      input.notes ?? null,
    ],
  );
}

export async function listSurveys(): Promise<Array<Record<string, unknown>>> {
  const { rows } = await query(
    `SELECT platform, url, title, identity_info, identity_signals, data_layers, notes, inspected_at
     FROM source_surveys
     ORDER BY platform`,
  );
  return rows;
}
