#!/usr/bin/env node
// Export a Foundry VTT world's chat log for one session's time window into the
// same {speaker, segments:[{speaker,start,end,text}]} shape transcribe.py's
// per-track JSON already uses — so merge_transcripts.py picks it up as just
// another track, no separate merge path needed.
//
// Read-only against Foundry: copies the messages LevelDB to a temp dir first
// (Foundry holds a write lock on the live copy while running) rather than
// requiring a manual pre-copy step.
//
// Usage:
//   node ingest_chat.cjs --world the-first-step --start 2026-08-12T18:00:00Z
//                         --out H:\...\recordings\2026-08-12T18-00-00 [--end <ISO>]
//
// --end defaults to now. --start/--end must be UTC ISO (Foundry timestamps are
// UTC epoch; session folders are already named in UTC — see webapp/server.py).

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--world') args.world = argv[++i];
    else if (a === '--start') args.start = argv[++i];
    else if (a === '--end') args.end = argv[++i];
    else if (a === '--out') args.out = argv[++i];
    else if (a === '--foundryRoot') args.foundryRoot = argv[++i];
  }
  return args;
}

// Verbatim from foundry-chat-reader.cjs (H:\FoundryVTT) — proven against
// Foundry v13's actual message shape, kept identical rather than reimplemented.
function stripHtml(s) {
  return String(s || '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 400);
}

function summariseRolls(rolls) {
  if (!Array.isArray(rolls) || rolls.length === 0) return [];
  return rolls.map((raw) => {
    let r;
    try {
      r = typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch {
      return { formula: '', total: 0 };
    }
    return {
      formula: String(r?.formula ?? ''),
      total: Number(r?.total ?? 0),
      flavor: String(r?.options?.flavor ?? ''),
    };
  });
}

function rollsText(rolls) {
  if (!rolls.length) return '';
  return rolls.map((r) => `[${r.flavor ? r.flavor + ': ' : ''}${r.formula} = ${r.total}]`).join(' ');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.world || !args.start || !args.out) {
    console.error('Need --world <slug> --start <ISO> --out <session_dir> (--end <ISO> optional, defaults to now)');
    process.exit(2);
  }

  // One base path, both derived: the LevelDB reader ships inside Foundry's own
  // app bundle, and the worlds live beside it under Data/. Taking these as two
  // unrelated constants is how the data path ended up hardcoded while the app
  // path was configurable.
  const base = (args.foundryRoot ?? 'H:/FoundryVTT').replace(/[\\/]+$/, '');
  const appRoot = path.join(base, 'App/resources/app');
  const worldsRoot = path.join(base, 'Data/worlds');
  const { ClassicLevel } = require(path.join(appRoot, 'node_modules/classic-level'));

  const startMs = Date.parse(args.start);
  const endMs = args.end ? Date.parse(args.end) : Date.now();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    console.error('--start/--end must be parseable ISO timestamps');
    process.exit(2);
  }

  const liveSrc = path.join(worldsRoot, args.world, 'data', 'messages');
  if (!fs.existsSync(liveSrc)) {
    console.error('Messages dir not found:', liveSrc);
    process.exit(2);
  }

  // Copy first: Foundry holds the LevelDB lock on the live dir while running.
  // The LOCK file itself is held with an exclusive OS lock by Foundry's live
  // process (even a read-only copy of it fails) — skip it; ClassicLevel just
  // creates a fresh one in our independent copy when it opens.
  const tmpSrc = fs.mkdtempSync(path.join(os.tmpdir(), 'foundry-chat-'));
  fs.cpSync(liveSrc, tmpSrc, {
    recursive: true,
    filter: (src) => path.basename(src) !== 'LOCK',
  });

  let rows = [];
  try {
    const db = new ClassicLevel(tmpSrc, {
      createIfMissing: false,
      errorIfExists: false,
      keyEncoding: 'utf8',
      valueEncoding: 'utf8',
    });

    for await (const [key, raw] of db.iterator()) {
      if (!key.startsWith('!messages!')) continue;
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        continue;
      }
      // Foundry v13 stores timestamps in microseconds; same heuristic as the
      // original reader in case an older world stores ms or s instead.
      const rawTs = Number(msg.timestamp ?? msg.created ?? 0);
      let tsMs;
      if (rawTs > 1e15) tsMs = rawTs / 1000;
      else if (rawTs > 1e12) tsMs = rawTs;
      else tsMs = rawTs * 1000;
      if (!Number.isFinite(tsMs) || tsMs < startMs || tsMs > endMs) continue;

      const rolls = summariseRolls(msg.rolls);
      const content = stripHtml(msg.content || '');
      const text = [content, rollsText(rolls)].filter(Boolean).join(' ').trim();
      if (!text) continue;

      rows.push({
        speaker: String(msg?.speaker?.alias ?? 'Unknown'),
        start: (tsMs - startMs) / 1000,
        end: (tsMs - startMs) / 1000,
        text,
      });
    }
    await db.close();
  } finally {
    fs.rmSync(tmpSrc, { recursive: true, force: true });
  }

  rows.sort((a, b) => a.start - b.start);

  const transcriptDir = path.join(args.out, 'transcript');
  fs.mkdirSync(transcriptDir, { recursive: true });
  const outPath = path.join(transcriptDir, '00-foundry-chat.json');
  fs.writeFileSync(outPath, JSON.stringify({ speaker: 'foundry', segments: rows }, null, 2));
  console.log(`Wrote ${rows.length} Foundry chat event(s) -> ${outPath}`);
}

main().catch((err) => {
  console.error('ingest_chat failed:', err?.stack || err?.message || err);
  process.exit(1);
});
