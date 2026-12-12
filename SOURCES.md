# Sources — what can be absorbed

> The candidate list, and the survey that decides it.
>
> **Identity info** — does this site hold information that identifies *you*?
> (real name, handle, email, avatar, location, birthday) as opposed to a
> record of what you consumed? A follow list is a set of interests; a profile
> page is a name. That distinction decides what can enter an ontology export
> without a further decision from you.
>
> **Mode** — `EXPORT` (your data, uploaded, no quota, best), `API`
> (read-only, token, rate-limited), `SCRAPE` (last resort; breaks, needs a
> visible browser, gets you blocked).
>
> The `☐` in the identity column is filled by the foreground explorer:
> open the site, log in, look, flag. See "The explorer" below.

---

## The rule the list follows

**Upload first, API second, scrape last.** Every platform that will hand you
a ZIP of your own data gets ingested that way: no quota, no rate limit, no
breakage, and it is *your* data on *your* disk. The Horizon importer is the
template: the browser POSTs the ZIP as raw bytes, the server reads it
in-process.

**Value** is the facet signal: how much does this source tell you about which
of your identities is real? A source that only records *consumption* is
"consumable" evidence; one that records *who you are* is "following"
evidence; one that records *your behaviour over time* is the richest of all.

---

## A — Already ingested

| Source | Layers | Mode | Identity | Value | ToK cell |
|---|---|---|---|---|---|
| Chrome bookmarks | saved links | EXPORT | low | mid | mind/part |
| GitHub stars | repos | API | low | mid | culture/whole |
| GitHub (extended) | profile, orgs, repos, issues, gists, starred, contributed | API | **high** | high | culture/whole |
| Bluesky follows | people, posts, feeds, lists, feeds | API | **high** | mid | culture/whole |
| YouTube subscriptions | channels | API | low | mid | culture/whole |
| YouTube Watch Later | saved videos, history, playlists, comments | API | low | **high** | mind/part |
| Facebook pages/groups | pages, groups | API/EXPORT | mid | mid | culture/group |
| Mastodon follows + favourites | accounts, boosts, favourites | API | **high** | mid | culture/whole |
| Reddit | subreddits, saved posts | API | low | mid | culture/group |
| X / Twitter | following, bookmarks, likes | API | **high** | mid | culture/whole |
| Spotify | artists, saved | API | low | high | culture/whole |
| Pocket / Wallabag | saved articles, tags | EXPORT | low | high | mind/part |
| OPML subscriptions | feed list, folder structure | EXPORT | low | mid | mind/part |
| RSS / Atom feeds | posts, authors, categories, enclosures | API | low | **high** | culture/part |
| Discord voice sessions | spoken segments, speakers, timings | EXPORT | **high** | high | mind/part |
| Meta Horizon | profile, connections, avatars, worlds | EXPORT | **high** | high | culture/whole |

---

## B — Own-account archives (the highest-yield queue)

Each of these gives you a ZIP of your own history, often with years of it.
None needs an API key, none rate-limits, none breaks.

| Source | What the export holds | Identity | Value | Mode |
|---|---|---|---|---|
| **Google Takeout** | YouTube activity/watch history/comments/subscriptions/playlists; Chrome history, bookmarks, searches, saved pages; Google Maps saved places & reviews; Google Photos metadata | **high** | **very high** | EXPORT |
| **Facebook** | posts, friends, groups, pages, likes, comments, messages, ads interests, location history | **high** | very high | EXPORT |
| **Instagram** | posts, stories, saved, follows, comments, DMs, search history | **high** | high | EXPORT |
| **TikTok** | videos, likes, comments, watch history, searches | **high** | high | EXPORT |
| **X / Twitter archive** | tweets, likes, bookmarks, follows, DMs, ads interests | **high** | high | EXPORT |
| **Apple (iCloud)** | photos metadata, notes, messages, calendar, app usage | **high** | mid | EXPORT |
| **Steam** | library, playtime, friends, achievements, screenshots, reviews | **high** | high | EXPORT |
| **Spotify (extended)** | library, playlists, followed artists, listening history, recommendations | low | **very high** | EXPORT |
| **Last.fm** | every scrobble, ever — timestamped listening | **high** | **very high** | EXPORT |
| **Letterboxd** | films, ratings, likes, diary, lists, following | **high** | high | EXPORT |
| **Goodreads** | books, ratings, shelves, reviews, groups | **high** | high | EXPORT |
| **Twitch** | follows, subscriptions, chat history, clips | mid | mid | EXPORT |
| **Discord (data package)** | messages, guilds, relationships, connections | **high** | high | EXPORT |
| **Telegram** | full chat export, contacts, channels, media | **high** | high | EXPORT |
| **Signal** | message history export | **high** | mid | EXPORT |
| **Reddit (own data)** | comments, posts, votes, saved, subscriptions, chats | **high** | high | EXPORT |
| **Amazon** | orders, wish lists, reviews, browsing history | **very high** | **very high** | EXPORT |
| **eBay** | purchases, bids, sold, watching, saved sellers | **high** | **very high** | EXPORT |
| **Bandcamp** | wishlists, collections, following | mid | high | EXPORT |
| **Discogs** | collection, releases, artists — physical media owned | **high** | very high | EXPORT |
| **itch.io** | library, purchases, dev follows, collections | mid | high | EXPORT |
| **Goodreads-adjacent: Storygraph / LibraryThing / OpenLibrary** | reading history, shelves, reviews | **high** | mid | EXPORT |
| **Notion / Evernote / Obsidian / Logseq** | notes, journals, databases — the professional and private planes | **very high** | **very high** | EXPORT |
| **Todoist / Things / OmniFocus** | tasks — what you actually do | **high** | high | EXPORT |

---

## C — Activity & consumption (behaviour-rich, identity-light)

The ToK's **mind** plane: dated behaviour episodes. High value for clustering,
low identity risk.

| Source | Layers | Mode | Identity | Value |
|---|---|---|---|---|
| Strava | activities, routes, clubs, friends | API | mid | high |
| Komoot / AllTrails | routes, places, lists | API | mid | mid |
| Google Maps | saved places, reviews, contributions, timeline | EXPORT | mid | high |
| Airbnb | trips, hosts, reviews, wishlists | EXPORT | **high** | very high |
| Booking / TripAdvisor / Google Travel | trips, reviews, wishlists | EXPORT/SCRAPE | **high** | high |
| Trakt / IMDb / TMDB | watched, rated, lists | API | low | high |
| Letterboxd-adjacent: Tastedive, Rate Your Music | ratings, lists | SCRAPE | mid | high |
| BoardGameGeek | plays, wishlist, groups | EXPORT | mid | high |
| Lichess / Chess.com | games, puzzles, following | API | mid | mid |
| Strava-adjacent: Garmin, Whoop, Oura, Fitbit | workouts, sleep, readiness | EXPORT | **high** | mid |
| Duolingo | learning streak, languages | API | mid | low |
| Untappd | beers, venues, ratings | API | mid | mid |
| MyFitnessPal / Food diary | what you eat | EXPORT | **high** | mid |
| Audible / Libby / Kindle | books, highlights, annotations | EXPORT | **high** | high |
| Comics: Kavita, Komga, Tachiyomi | library, reading progress | EXPORT | low | mid |
| Jellyfin / Plex / Emby | watched, ratings, library | EXPORT | low | high |
| Podcast apps (Pocket Casts, Overcast, Castro, AntennaPod) | subscriptions, plays, queues | EXPORT | mid | mid |
| Music: Apple Music, Tidal, Deezer, Bandcamp, SoundCloud, Mixcloud | library, playlists, follows, listening history | EXPORT/API | mid | high |
| Setlist.fm / Songkick / Bandsintown / MusicBrainz | concerts attended, favourites | EXPORT/API | mid | mid |
| BoardGame/tabletop: Mod DB, Nexus Mods, Steam Workshop | owned, favourited, activity | EXPORT | low | mid |
| Charity: JustGiving, Open Collective, Patreon, Ko-fi, GitHub Sponsors | donations, backing, history | EXPORT | **high** | high |

---

## D — Professional & knowledge (the "professional" facet)

| Source | Layers | Mode | Identity | Value |
|---|---|---|---|---|
| Stack Overflow | answers, questions, favourites, badges | EXPORT | mid | mid |
| Stack Exchange (all sites) | the same, across sites | EXPORT | mid | mid |
| Hacker News / Lobsters | submissions, favourites, comments | API | mid | mid |
| dev.to / Hashnode / personal blogs | posts, follows, comments | API/RSS | mid | mid |
| GitLab / Codeberg / Bitbucket | projects, groups, activity | API | **high** | high |
| npm / PyPI / crates.io / Docker Hub | published packages, downloads | API | mid | mid |
| LinkedIn | activity, connections, interests, endorsements | EXPORT | **very high** | **very high** |
| Xing | connections, activity | SCRAPE | **very high** | high |
| Figma / Canva / design tools | files, projects, comments | EXPORT | **high** | mid |
| Zotero / Mendeley / EndNote | libraries, annotations, papers | EXPORT | mid | mid |
| arXiv / Google Scholar | papers, citations, saved | EXPORT/API | mid | mid |
| Miro / FigJam / Mural | boards, activity | EXPORT | **high** | low |

---

## E — Commerce, finance, travel (strong material + place signals)

| Source | Layers | Mode | Identity | Value |
|---|---|---|---|---|
| Amazon | orders, wishlist, reviews | EXPORT | **very high** | very high |
| eBay | purchases, bids, sellers | EXPORT | **high** | very high |
| Steam / Epic / GOG / Humble | library, purchases | EXPORT | mid | high |
| PlayStation / Xbox / Nintendo | trophies, friends, playtime | EXPORT | **high** | mid |
| Steam Workshop / itch.io | purchases | EXPORT | mid | mid |
| Just Eat / Deliveroo / Uber Eats | orders, places | EXPORT | **high** | mid |
| YNAB / Monzo / Revolut / Starling | transactions, merchants | EXPORT | **very high** | high |
| Firefly III / Actual Budget / SimpleMoney | accounts, budgets | EXPORT | **very high** | high |
| Coinbase / Binance | holdings, transfers | EXPORT | **very high** | mid |
| Google Play / Apple receipts | purchases, subscriptions | EXPORT | **high** | mid |
| Airbnb | stays, hosts, reviews | EXPORT | **high** | very high |
| Railway / Trainline / Citymapper / Flix | routes taken | EXPORT | mid | mid |
| Insurance / utilities / council tax | — | SCRAPE | **very high** | low |
| HMRC / self-assessment | — | SCRAPE | **very high** | low — but a very strong identity record |

---

## F — Subscriptions & the algorithm (the thing to take back control of)

| Source | Layers | Mode | Identity | Value |
|---|---|---|---|---|
| Netflix / Disney+ / BBC iPlayer | watch history, profiles, ratings | EXPORT | mid | high |
| Spotify / Apple Music | listening history | EXPORT | mid | very high |
| YouTube Premium / Watch Later | history, subscriptions | EXPORT | low | high |
| Kindle Unlimited | reads | EXPORT | mid | mid |
| Substack / Buttondown / Mailchimp | newsletters sent and read | EXPORT | **high** | mid |
| Newsletter reading (Gmail) | subscriptions, opens | EXPORT | **high** | mid |

---

## G — Social & messaging (identity-heavy)

| Source | Layers | Mode | Identity | Value |
|---|---|---|---|---|
| Facebook | friends, groups, messages | EXPORT | **very high** | very high |
| Instagram | followers, DMs, close friends | EXPORT | **very high** | high |
| Discord | guilds, DMs, friends | EXPORT | **very high** | high |
| Slack | channels, DMs | EXPORT | **very high** | mid |
| WhatsApp / iMessage / Signal | chats, contacts | EXPORT | **very high** | high |
| Reddit | comments, karma, subs | EXPORT | **high** | high |
| Tumblr | blogs, follows | EXPORT | **high** | mid |
| Flickr / Google Photos / Immich | photos, albums, faces, places | EXPORT | **very high** | high |
| Nextdoor / local groups | neighbourhood posts, identity | EXPORT | **very high** | mid |
| VRChat / Horizon / Rec Room | friends, worlds, avatars | EXPORT/API | **high** | high |
| Steam / Xbox friends | friend graph | EXPORT | **high** | mid |
| LinkedIn / Xing | professional graph | EXPORT | **very high** | very high |

---

## H — The physical world (the matter plane)

Almost none of this is online, but it is the plane a footprint cannot see and
therefore the one worth recording by hand.

| Source | Layers | Mode | Identity | Value |
|---|---|---|---|---|
| Discogs | physical releases owned | EXPORT | mid | high |
| Goodreads / LibraryThing | books owned | EXPORT | mid | mid |
| Steam / itch.io | games owned | EXPORT | mid | mid |
| eBay / Amazon | physical goods bought | EXPORT | **high** | high |
| Spotify / Bandcamp / vinyl | albums owned | — | low | mid |
| BoardGameGeek | games owned | EXPORT | mid | mid |
| Strava / Komoot | places visited | EXPORT | mid | mid |
| Google Maps Timeline | places visited | EXPORT | **high** | high |
| Own notes | instruments, kit, setup, instruments played | MANUAL | — | high |

---

## The explorer — how the `☐` gets filled

The list above is a hypothesis. The explorer is the check.

```
POST /api/explore/open    { url }        → a VISIBLE browser window opens
   … you log in, navigate, let it settle …
POST /api/explore/inspect { pageId }     → what the page holds
POST /api/explore/flag    { pageId, platform, identityInfo: true|false, notes }
GET  /api/explore/surveys                → the survey so far
```

The inspector reads headings, links, form fields, JSON-LD, meta tags and
cookie/localStorage **names** (never values), then *suggests* a verdict:

- **strong signal** — JSON-LD `Person`/`ProfilePage`, a password field, an
  email address in the text, identity-shaped fields (name, phone, birthday,
  address) → suggests **yes**
- **weak signal** — `og:title`, an avatar image, profile/settings links →
  suggests **unknown**
- nothing → suggests **no**

You confirm or override it. The verdict lands in `source_surveys` and the
survey becomes the gate on the ontology export: identity-bearing sources need
a decision before their records leave the database.

Run the server with a display available (`npm run dev`); the window is real
Chromium, not headless — you type the password, the tool never does.

---

## Priority

If the queue is worked in order:

1. **Google Takeout** — the single richest export (YouTube history, Chrome
   history, Maps, Photos, searches, saved). One ZIP, five sources.
2. **Spotify extended + Last.fm** — timestamped listening, the strongest
   facet signal in the music data.
3. **Amazon + eBay** — what you *bought* is the least gameable identity
   signal there is.
4. **Steam library + friends** — playtime and the friend graph.
5. **Letterboxd + Goodreads** — taste, as ratings.
6. **Note apps + task apps** — the professional and private planes, which
   nothing else reaches.
7. **Facebook / Instagram / Discord exports** — the graph, and the messages.
8. **GitLab / Codeberg / Stack Exchange** — the professional dev graph.
9. **Airbnb + Google Maps Timeline** — the place signal.
10. **LinkedIn** — last, because it is the most identity-dense and the least
    needed to start.

---

## Portfolio alignment — retired `media-hub` ingestion items (2026-12-06)

`media-hub` was deleted on 2026-12-06; its social/archive ingestion repos (`socialMediaArchiver`, `YouTubeCommunityPosts`, `EXIF-SpaceTime`, plus starred references `clopso/tweetext` for Wayback tweet recovery, `alabarga/linkedin-api`, and `ArchiveBox`) align here on the ingestion side, while watch/reading tracking (`simklExporter`, `CBL-ReadingLists`, `comictagger`, `Suwayomi-Server`, `Kavita`, `Komga`) aligns with `yamtrack` and `ontology-marvel`, and photo/file restoration & tagging (`AIPhotoRestore`, `TagStudio`, `Immich`) stays on the media/storage side.
