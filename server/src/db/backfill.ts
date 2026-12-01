import { query } from './index.js';

// ponytail: per-source URL/path → entity-name heuristic. Cross-source
// merging of same-named entities (e.g. a band on github + youtube +
// bandcamp with the same slug) is the LLM's job in the suggest endpoint;
// this backfill just produces candidate rows to cluster against.

function entityNameFromUrl(sourceType: string, url: string): string | null {
  let host = '';
  let path = '';
  try {
    const u = new URL(url);
    host = u.host.toLowerCase().replace(/^www\./, '');
    path = u.pathname.replace(/^\/+|\/+$/g, '');
  } catch {
    return null;
  }
  if (!host) return null;
  switch (sourceType) {
    case 'github_star': {
      // github.com/owner/repo[/...]
      const m = path.match(/^([^/]+)\/([^/]+)/);
      return m ? `${m[1]}/${m[2]}` : host;
    }
    case 'bluesky_follow': {
      // bsky.app/profile/<handle>
      const m = path.match(/^profile\/([^/]+)/);
      return m ? `@${m[1]}` : host;
    }
    case 'youtube_subscription': {
      // youtube.com/@handle or /channel/UC... or /c/Name
      const handle = path.match(/^@([^/]+)/);
      if (handle) return `@${handle[1]}`;
      const channel = path.match(/^channel\/([^/]+)/);
      if (channel) return channel[1];
      const custom = path.match(/^c\/([^/]+)/);
      if (custom) return custom[1];
      return host;
    }
    case 'facebook_like': {
      // facebook.com/<page-or-group-slug>
      const m = path.match(/^([^/]+)/);
      return m && m[1] !== 'pages' ? m[1] : host;
    }
    case 'chrome_bookmark':
      // The chrome connector stores the page title in `title`; caller passes that separately.
      return null;
    case 'meta_horizon_friend':
    case 'meta_horizon_avatar':
    case 'meta_horizon_world_saved':
    case 'meta_horizon_world_visited':
      // Horizon items carry their own name (a person's display name, a
      // world's name) and often a synthetic meta-horizon:// URL with no
      // meaningful host. Fall through to the title, which is the real name.
      return null;
    default:
      return host;
  }
}

async function backfill() {
  await query('BEGIN');
  try {
    // Per-source backfill. For each non-chrome source, extract name from URL.
    const nonChrome = await query<{
      id: string;
      source_type: string;
      url: string;
      title: string;
    }>(`
      SELECT id, source_type, url, title
      FROM items
      WHERE entity_id IS NULL AND source_type <> 'chrome_bookmark'
    `);

    let created = 0;
    let linked = 0;
    const entityCache = new Map<string, string>(); // key = `${source_type}|${name}` -> entity id

    for (const row of nonChrome.rows) {
      const name = entityNameFromUrl(row.source_type, row.url)
        ?? row.title
        ?? new URL(row.url).host;
      const key = `${row.source_type}|${name}`;
      let entityId = entityCache.get(key);
      if (!entityId) {
        const kind = row.source_type === 'github_star' ? 'media'
          : row.source_type === 'youtube_subscription' ? 'media'
          : row.source_type === 'bluesky_follow' ? 'person'
          : row.source_type === 'facebook_like' ? 'business'
          : row.source_type === 'meta_horizon_friend' ? 'person'
          : 'media';
        const ins = await query<{ id: string }>(
          `INSERT INTO entities (name, kind, metadata)
           VALUES ($1, $2, $3::jsonb)
           ON CONFLICT DO NOTHING
           RETURNING id`,
          [name, kind, JSON.stringify({ source_type: row.source_type, sample_url: row.url })]
        );
        if (ins.rows[0]) {
          entityId = ins.rows[0].id;
          created++;
        } else {
          // Conflict: find existing. Since name+kind isn't UNIQUE, search by name+source_type.
          const found = await query<{ id: string }>(
            `SELECT id FROM entities
             WHERE name = $1
               AND metadata->>'source_type' = $2
             LIMIT 1`,
            [name, row.source_type]
          );
          if (found.rows[0]) {
            entityId = found.rows[0].id;
          }
        }
        if (entityId) entityCache.set(key, entityId);
      }
      if (entityId) {
        await query('UPDATE items SET entity_id = $1 WHERE id = $2', [entityId, row.id]);
        linked++;
      }
    }

    // Chrome bookmarks: name = page title (cheap, high-quality).
    const chrome = await query<{ id: string; title: string }>(
      `SELECT id, title FROM items
       WHERE entity_id IS NULL AND source_type = 'chrome_bookmark' AND title <> ''`
    );
    for (const row of chrome.rows) {
      const key = `chrome_bookmark|${row.title}`;
      let entityId = entityCache.get(key);
      if (!entityId) {
        const ins = await query<{ id: string }>(
          `INSERT INTO entities (name, kind, metadata)
           VALUES ($1, 'media', $2::jsonb)
           ON CONFLICT DO NOTHING
           RETURNING id`,
          [row.title, JSON.stringify({ source_type: 'chrome_bookmark' })]
        );
        if (ins.rows[0]) {
          entityId = ins.rows[0].id;
          created++;
        } else {
          const found = await query<{ id: string }>(
            `SELECT id FROM entities
             WHERE name = $1 AND metadata->>'source_type' = 'chrome_bookmark'
             LIMIT 1`,
            [row.title]
          );
          if (found.rows[0]) entityId = found.rows[0].id;
        }
        if (entityId) entityCache.set(key, entityId);
      }
      if (entityId) {
        await query('UPDATE items SET entity_id = $1 WHERE id = $2', [entityId, row.id]);
        linked++;
      }
    }

    await query('COMMIT');
    console.log(`[backfill] created ${created} entities, linked ${linked} items`);
  } catch (e) {
    await query('ROLLBACK');
    throw e;
  }
}

backfill().then(() => process.exit(0)).catch(err => {
  console.error('[backfill] failed:', err);
  process.exit(1);
});