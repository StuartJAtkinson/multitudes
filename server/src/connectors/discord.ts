// connectors/discord.ts — ingest a recorded Discord voice session.
//
// Absorbed from reference/discord-transcriber (retired; the live repo lives at
// H:\Github\discord-transcriber). That project records a voice channel to one
// FLAC per speaker and merges the per-speaker transcripts into a single
// `master.json`:
//
//   { "session": "2026-06-17T19-00-00",
//     "duration_sec": 4210.5,
//     "speakers": ["alice", "bob"],
//     "segments": [ { "speaker": "alice", "start": 0.0, "end": 2.3, "text": "…" } ] }
//
// One item per segment, not one per session: an utterance is the unit a
// date-filtered NLP pass wants, and speaker + start time live in metadata so
// the session can be reassembled.
//
// What you said is the most identity-revealing data this project ingests, so
// the source is marked identity-sensitive in the ontology (see db/ontology.ts).

import { query } from '../db/index.js';

export interface DiscordSegment {
  speaker: string;
  start: number;
  end: number;
  text: string;
}

export interface DiscordMaster {
  session: string;
  duration_sec: number;
  speakers: string[];
  segment_count: number;
  segments: DiscordSegment[];
}

/**
 * The session folder is named like `2026-06-17T19-00-00` — a local
 * wall-clock time. Restore the colons and let the Date parser read it as
 * local, not UTC: the session happened when you were there.
 */
export function sessionStart(session: string): Date | undefined {
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2})[-:](\d{2})[-:](\d{2})/.exec(session);
  if (!m) return undefined;
  const d = new Date(`${m[1]}T${m[2]}:${m[3]}:${m[4]}`);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

export function parseDiscordMaster(json: string): DiscordMaster {
  const raw = JSON.parse(json) as Partial<DiscordMaster>;
  if (!raw || !Array.isArray(raw.segments)) {
    throw new Error('Not a discord-transcriber master.json (no "segments" array)');
  }
  return {
    session: String(raw.session ?? ''),
    duration_sec: Number(raw.duration_sec ?? 0),
    speakers: Array.isArray(raw.speakers) ? raw.speakers.map(String) : [],
    segment_count: Number(raw.segment_count ?? raw.segments.length),
    segments: raw.segments
      .filter((s): s is DiscordSegment => !!s && typeof s === 'object')
      .map((s) => ({
        speaker: String(s.speaker ?? 'unknown'),
        start: Number(s.start ?? 0),
        end: Number(s.end ?? s.start ?? 0),
        text: String(s.text ?? '').trim(),
      }))
      .filter((s) => s.text.length > 0),
  };
}

export async function importDiscordTranscripts(content: string): Promise<{
  items: number;
  session: string;
  speakers: string[];
  startedAt: string | null;
}> {
  const master = parseDiscordMaster(content);
  const started = sessionStart(master.session);
  const startedAt = started ? started.toISOString() : null;

  let items = 0;
  for (const [index, seg] of master.segments.entries()) {
    try {
      await query(
        `INSERT INTO items (title, url, source_type, source_id, description, metadata, kind, related_at)
         VALUES ($1, $2, 'discord_transcript', $3, $4, $5::jsonb, 'consumable', $6)
         ON CONFLICT (source_type, source_id) DO UPDATE SET
           title = EXCLUDED.title, description = EXCLUDED.description,
           metadata = EXCLUDED.metadata,
           related_at = COALESCE(EXCLUDED.related_at, items.related_at),
           updated_at = NOW()`,
        [
          `${seg.speaker}: ${seg.text}`.slice(0, 512),
          `discord://session/${master.session}#${index}`,
          `${master.session}#${index}`,
          seg.text,
          JSON.stringify({
            sessionStartedAt: startedAt,
            session: master.session,
            speaker: seg.speaker,
            startSec: seg.start,
            endSec: seg.end,
            durationSec: master.duration_sec,
            speakers: master.speakers,
          }),
          startedAt,
        ],
      );
      items++;
    } catch (e) {
      console.error(`[Discord] ${master.session}#${index}:`, (e as Error).message);
    }
  }

  return { items, session: master.session, speakers: master.speakers, startedAt };
}
