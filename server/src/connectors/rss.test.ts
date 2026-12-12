// connectors/rss.test.ts — runnable self-check for the feed parser.
// No DB, no network: the parser is pure.
//
//   npx tsx server/src/connectors/rss.test.ts

import assert from 'node:assert/strict';
import { parseFeed, decodeEntities } from './rss.js';

let passed = 0;
function test(name: string, fn: () => void) {
  try { fn(); console.log(`  ok  ${name}`); passed++; }
  catch (e) { console.error(`  FAIL ${name}\n    ${(e as Error).message}`); process.exitCode = 1; }
}

const RSS = `<?xml version="1.0"?>
<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel>
    <title>Example Blog</title>
    <link>https://example.com</link>
    <item>
      <title>First post</title>
      <link>https://example.com/1</link>
      <description><![CDATA[Hello <b>world</b> & welcome]]></description>
      <pubDate>Tue, 01 Jan 2024 12:00:00 GMT</pubDate>
      <guid>https://example.com/1</guid>
      <category>tech</category>
      <dc:creator>Ada</dc:creator>
    </item>
    <item>
      <title>Second post</title>
      <link>https://example.com/2</link>
      <description>Plain summary</description>
      <pubDate>Tue, 02 Jan 2024 12:00:00 GMT</pubDate>
      <guid>tag:example.com,2024:2</guid>
      <enclosure url="https://example.com/a.mp3" type="audio/mpeg" length="1234" />
    </item>
  </channel>
</rss>`;

test('parseFeed: reads the channel title and link', () => {
  const f = parseFeed(RSS);
  assert.equal(f.title, 'Example Blog');
  assert.equal(f.link, 'https://example.com');
  assert.equal(f.entries.length, 2);
});

test('parseFeed: an entry keeps its title, link and id', () => {
  const e = parseFeed(RSS).entries[0]!;
  assert.equal(e.title, 'First post');
  assert.equal(e.url, 'https://example.com/1');
  assert.equal(e.id, 'https://example.com/1');
});

test('parseFeed: CDATA is unwrapped and entities decoded', () => {
  const e = parseFeed(RSS).entries[0]!;
  assert.equal(e.summary, 'Hello <b>world</b> & welcome');
});

test('parseFeed: an RFC822 pubDate becomes an ISO timestamp', () => {
  const e = parseFeed(RSS).entries[0]!;
  assert.equal(e.publishedAt, '2024-01-01T12:00:00.000Z');
  assert.equal(e.publishedEstimated, false);
});

test('parseFeed: author, categories and enclosure are captured', () => {
  const [first, second] = parseFeed(RSS).entries;
  assert.equal(first!.author, 'Ada');
  assert.deepEqual(first!.categories, ['tech']);
  assert.equal(second!.enclosure?.url, 'https://example.com/a.mp3');
  assert.equal(second!.enclosure?.type, 'audio/mpeg');
  assert.equal(second!.enclosure?.length, 1234);
});

const ATOM = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Atom Example</title>
  <link href="https://atom.example" />
  <entry>
    <title>Atom entry</title>
    <link href="https://atom.example/1" />
    <id>urn:uuid:1</id>
    <published>2024-03-04T05:06:07Z</published>
    <summary>Atom summary</summary>
    <category term="news" />
  </entry>
</feed>`;

test('parseFeed: an Atom feed uses href links and <entry>', () => {
  const f = parseFeed(ATOM);
  assert.equal(f.title, 'Atom Example');
  assert.equal(f.link, 'https://atom.example');
  assert.equal(f.entries.length, 1);
  const e = f.entries[0]!;
  assert.equal(e.url, 'https://atom.example/1');
  assert.equal(e.id, 'urn:uuid:1');
  assert.equal(e.publishedAt, '2024-03-04T05:06:07.000Z');
  assert.deepEqual(e.categories, ['news']);
});

test('parseFeed: a relative pubDate is resolved and flagged estimated', () => {
  const feed = `<rss><channel><title>t</title>
    <item><title>x</title><link>https://e/1</link><guid>1</guid>
    <pubDate>1 month ago</pubDate></item></channel></rss>`;
  const e = parseFeed(feed).entries[0]!;
  assert.ok(e.publishedAt);
  assert.equal(e.publishedEstimated, true);
});

test('parseFeed: duplicate ids are collapsed', () => {
  const feed = `<rss><channel><title>t</title>
    <item><title>a</title><link>https://e/1</link><guid>same</guid></item>
    <item><title>b</title><link>https://e/2</link><guid>same</guid></item>
    </channel></rss>`;
  assert.equal(parseFeed(feed).entries.length, 1);
});

test('parseFeed: an empty or broken document yields no entries', () => {
  assert.equal(parseFeed('').entries.length, 0);
  assert.equal(parseFeed('<rss><channel><title>t</title>').entries.length, 0);
  assert.equal(parseFeed('not xml at all').entries.length, 0);
});

test('decodeEntities: numeric and named entities', () => {
  assert.equal(decodeEntities('a &amp; b'), 'a & b');
  assert.equal(decodeEntities('&#65;&#x42;'), 'AB');
  assert.equal(decodeEntities('&unknown;'), '&unknown;');
});

console.log(`\n${passed} passed`);
