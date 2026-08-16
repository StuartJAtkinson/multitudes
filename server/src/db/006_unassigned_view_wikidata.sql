-- ── 006_unassigned_view_wikidata.sql — surface wikidata_qid in the view ───
--
-- The view v_unassigned_entities was created in schema.sql before the
-- wikidata migration existed, so SELECTing wikidata_qid from it 500s.
-- This is a CREATE OR REPLACE so it's safe to re-run; migrate.ts picks
-- it up via the existing *.sql glob.
--
-- ponytail: only adds the new column; leaves the rest of the view shape
-- alone so the suggest endpoint's downstream code is unaffected.

CREATE OR REPLACE VIEW v_unassigned_entities AS
SELECT
  e.id,
  e.name,
  e.kind,
  e.decided,
  e.metadata,
  COALESCE(SUM((i.metadata->>'host_count')::int), 0) AS item_count,
  (
    SELECT host
    FROM (
      SELECT
        split_part(regexp_replace(url, '^https?://(www\.)?', ''), '/', 1) AS host,
        COUNT(*) AS c
      FROM items
      WHERE entity_id = e.id
      GROUP BY host
      ORDER BY c DESC
      LIMIT 1
    ) h
  ) AS primary_host,
  e.wikidata_qid
FROM entities e
LEFT JOIN items i ON i.entity_id = e.id
WHERE e.facet_id IS NULL
GROUP BY e.id, e.name, e.kind, e.decided, e.metadata, e.wikidata_qid;
