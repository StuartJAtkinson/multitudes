#!/usr/bin/env node
// Discover play sessions from a VTT chat log, without being told when they were.
//
// The chat log is one continuous stream going back to the campaign's first
// night. Sessions are visible in it as dense clusters of messages separated by
// days of silence — so a gap threshold recovers the session boundaries with no
// frontmatter, no folder names and no human bookkeeping.
//
// This is what makes a session exist without audio: a night with rolls is a
// session whether or not anyone recorded it.
//
// Usage:
//   node discover_sessions.cjs --world the-first-step [--gap-hours 4] [--min-events 5]
//
// Prints JSON: [{ start, end, count, date, durationMin }, ...] oldest first.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--world') args.world = argv[++i];
    else if (a === '--foundryRoot') args.foundryRoot = argv[++i];
    else if (a === '--gap-hours') args.gapHours = Number(argv[++i]);
    else if (a === '--min-events') args.minEvents = Number(argv[++i]);
  }
  return args;
}

// Foundry v13 stores microseconds; older worlds ms or s. Same heuristic as
// ingest_chat.cjs — kept identical so both tools agree on what time it is.
function toMs(raw) {
  const n = Number(raw ?? 0);
  if (n > 1e15) return n / 1000;
  if (n > 1e12) return n;
  return n * 1000;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.world) {
    console.error('Need --world <slug>');
    process.exit(2);
  }
  const gapMs = (Number.isFinite(args.gapHours) ? args.gapHours : 4) * 3600 * 1000;
  const minEvents = Number.isFinite(args.minEvents) ? args.minEvents : 5;

  const base = (args.foundryRoot ?? 'H:/FoundryVTT').replace(/[\\/]+$/, '');
  const { ClassicLevel } = require(path.join(base, 'App/resources/app/node_modules/classic-level'));
  const liveSrc = path.join(base, 'Data/worlds', args.world, 'data', 'messages');
  if (!fs.existsSync(liveSrc)) {
    console.error('Messages dir not found:', liveSrc);
    process.exit(2);
  }

  // Copy first: Foundry holds the LevelDB lock while running. LOCK itself is
  // exclusively held, so it's skipped and ClassicLevel makes a fresh one.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'foundry-sessions-'));
  const stamps = [];
  try {
    fs.cpSync(liveSrc, tmp, { recursive: true, filter: (s) => path.basename(s) !== 'LOCK' });
    const db = new ClassicLevel(tmp, {
      createIfMissing: false, errorIfExists: false,
      keyEncoding: 'utf8', valueEncoding: 'utf8',
    });
    for await (const [key, raw] of db.iterator()) {
      if (!key.startsWith('!messages!')) continue;
      let msg;
      try { msg = JSON.parse(raw); } catch { continue; }
      const ms = toMs(msg.timestamp ?? msg.created);
      if (Number.isFinite(ms) && ms > 0) stamps.push(ms);
    }
    await db.close();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  stamps.sort((a, b) => a - b);

  const sessions = [];
  let run = [];
  for (const ms of stamps) {
    if (run.length && ms - run[run.length - 1] > gapMs) {
      sessions.push(run);
      run = [];
    }
    run.push(ms);
  }
  if (run.length) sessions.push(run);

  // A handful of stray messages on an off-night (a player testing a macro, the
  // GM prepping) is not a session. minEvents is what separates the two.
  const out = sessions
    .filter((r) => r.length >= minEvents)
    .map((r) => {
      const start = new Date(r[0]), end = new Date(r[r.length - 1]);
      return {
        start: start.toISOString(),
        end: end.toISOString(),
        date: start.toISOString().slice(0, 10),
        count: r.length,
        durationMin: Math.round((r[r.length - 1] - r[0]) / 60000),
      };
    });

  console.log(JSON.stringify(out, null, 2));
}

main().catch((err) => {
  console.error('discover_sessions failed:', err?.stack || err?.message || err);
  process.exit(1);
});
