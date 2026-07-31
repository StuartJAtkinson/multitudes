// importers.test.ts — runnable self-check for the Pocket / Wallabag / OPML
// pure parsers. Run with: `tsx server/src/connectors/importers.test.ts`.
//
// No test framework — stdlib assert is enough for the kind of smoke checks
// the connectors need. Each parser exercises the happy path + a couple of
// edge cases the live exporters actually produce (BOM, quoted CSV, nested
// OPML folders, missing fields).

import assert from 'node:assert/strict';
import { parsePocketCsv } from './pocket.js';
import { parseWallabagJson } from './wallabag.js';
import { parseOpml } from './opml.js';

let passed = 0;
function test(name: string, fn: () => void) {
  try { fn(); console.log(`  ok  ${name}`); passed++; }
  catch (e) { console.error(`  FAIL ${name}\n    ${(e as Error).message}`); process.exitCode = 1; }
}

console.log('Pocket:');
test('parses header + 3 rows, skips deleted', () => {
  const csv = [
    'title,url,time_added,tags,status',
    '"Some article",https://example.com/a,1700000000,tech|news,unread',
    'Plain row,https://example.com/b,1700001000,,archive',
    'Skip me,https://example.com/c,1700002000,,deleted',
  ].join('\n');
  const r = parsePocketCsv(csv);
  assert.equal(r.rows.length, 2);
  assert.equal(r.skippedDeleted, 1);
  assert.equal(r.rows[0]!.title, 'Some article');
  assert.deepEqual(r.rows[0]!.tags, ['tech', 'news']);
  assert.equal(r.rows[0]!.timeAdded, 1700000000);
  assert.equal(r.rows[1]!.tags.length, 0);
  assert.equal(r.rows[1]!.status, 'archive');
});

test('tolerates BOM + missing header', () => {
  const csv = '﻿No header here,https://example.com/x,,,unread';
  const r = parsePocketCsv(csv);
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0]!.url, 'https://example.com/x');
});

test('quoted commas inside title do not break', () => {
  const csv = '"hello, world",https://example.com/y,,,unread';
  const r = parsePocketCsv(csv);
  assert.equal(r.rows[0]!.title, 'hello, world');
});

console.log('Wallabag:');
test('parses an array, splits stars from entries', () => {
  const j = JSON.stringify([
    { id: 1, title: 'A', url: 'https://a.example', is_starred: true, is_archived: false, tags: [{ label: 'tech' }, { slug: 'news' }] },
    { id: 2, title: 'B', url: 'https://b.example', is_starred: false, is_archived: true, tags: ['plain-string'] },
    { id: 3, title: 'C', url: 'https://c.example' },
  ]);
  const r = parseWallabagJson(j);
  assert.equal(r.articles.length, 3);
  assert.equal(r.articles[0]!.tags!.length, 2);
  // Object tags are normalised to their label/slug string in the parser.
  assert.equal(r.articles[0]!.tags![0], 'tech');
  assert.equal(r.articles[0]!.tags![1], 'news');
  assert.equal(r.articles[1]!.tags![0], 'plain-string');
  assert.equal(r.articles[0]!.is_starred, true);
});

test('rejects non-array payload', () => {
  assert.throws(() => parseWallabagJson('{"not":"an array"}'));
});

test('skips rows missing id or url, but keeps the rest', () => {
  const j = JSON.stringify([
    { id: 1, title: 'ok', url: 'https://a' },
    { id: 2, title: 'no url' },
    { title: 'no id', url: 'https://c' },
  ]);
  const r = parseWallabagJson(j);
  assert.equal(r.articles.length, 1);
  assert.equal(r.parseErrors, 2);
});

console.log('OPML:');
test('walks a flat outline + extracts xmlUrl + type', () => {
  const xml = `<?xml version="1.0"?>
<opml version="2.0">
  <head><title>subs</title></head>
  <body>
    <outline type="rss" text="Blog A" title="Blog A" xmlUrl="https://blog-a.example/feed" htmlUrl="https://blog-a.example/" />
    <outline type="atom" text="YouTube B" xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=UCX" htmlUrl="https://www.youtube.com/channel/UCX" />
  </body>
</opml>`;
  const r = parseOpml(xml);
  assert.equal(r.feeds.length, 2);
  assert.equal(r.feeds[0]!.title, 'Blog A');
  assert.equal(r.feeds[0]!.type, 'rss');
  assert.equal(r.feeds[1]!.xmlUrl, 'https://www.youtube.com/feeds/videos.xml?channel_id=UCX');
});

test('threads folder names into categories', () => {
  const xml = `<?xml version="1.0"?>
<opml version="2.0"><head/><body>
    <outline text="Tech" title="Tech">
      <outline text="Inside Tech" title="Inside Tech">
        <outline type="rss" text="Foo" xmlUrl="https://foo.example/feed"/>
      </outline>
      <outline type="rss" text="Bar" xmlUrl="https://bar.example/feed"/>
    </outline>
  </body></opml>`;
  const r = parseOpml(xml);
  assert.equal(r.feeds.length, 2);
  assert.deepEqual(r.feeds[0]!.categories, ['Tech', 'Inside Tech']);
  assert.deepEqual(r.feeds[1]!.categories, ['Tech']);
});

test('decodes common XML entities in title + xmlUrl', () => {
  const xml = `<opml version="2.0"><head/><body>
    <outline type="rss" text="Tom &amp; Jerry" title="Tom &amp; Jerry" xmlUrl="https://example.com/feed?a=1&amp;b=2"/>
  </body></opml>`;
  const r = parseOpml(xml);
  assert.equal(r.feeds[0]!.title, 'Tom & Jerry');
  assert.equal(r.feeds[0]!.xmlUrl, 'https://example.com/feed?a=1&b=2');
});

test('no body → empty feeds, no crash', () => {
  assert.deepEqual(parseOpml('<opml version="2.0"></opml>'), { feeds: [], parseErrors: 0 });
});

console.log(`\n${passed} passed`);
