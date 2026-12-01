# Ontology — BFO × Tree of Knowledge × Wikidata

> The schema this project files its corpus under. It exists so that the graph
> is not a pile of strings: every entity is a *thing of a known kind*, every
> edge is a *relation of known meaning*, and every claim carries its
> provenance.

Three ontologies, three jobs:

| Ontology | Job | Why here |
|---|---|---|
| **BFO** (Basic Formal Ontology) | WHAT kinds of things exist, and how they relate | The upper ontology. Continuant vs occurrent, material entity vs information content entity, process vs role vs disposition. Gives every claim a type that other ontologies can reason over. |
| **ToK** (Henriques' Tree of Knowledge) | WHERE a thing sits in the progression of complexity | Four planes — Matter, Life, Mind, Culture — crossed with three levels of analysis — part, whole, group — plus the joint points where one plane's information processing becomes the next's. A digital footprint is almost entirely *behaviour*, which the ToK places precisely. |
| **Wikidata** | The concrete classes and the relation properties | Portability. The graph exports as triples and federates with everything else, instead of being a private dialect. |

Every BFO IRI and every Wikidata id in `server/src/db/ontology.ts` was resolved
against the live APIs (OLS4 for BFO, `wbsearchentities` for Wikidata), not
typed from memory. Re-resolve the same way if you change one.

---

## The lattice

```
                    part              whole              group
                ┌──────────────┬──────────────────┬──────────────┐
  MATTER        │ physical     │ physical object  │ physical     │
                │ component    │                  │ aggregate    │
                ├──────────────┼──────────────────┼──────────────┤
  LIFE          │ living       │ organism         │ population   │
                │ process      │                  │              │
                ├──────────────┼──────────────────┼──────────────┤
  MIND          │ behaviour    │ mindedness       │ collective   │
                │ episode      │                  │ cognition    │
                ├──────────────┼──────────────────┼──────────────┤
  CULTURE       │ information  │ person or work   │ community or │
                │ artefact     │                  │ institution  │
                └──────────────┴──────────────────┴──────────────┘
```

**Joint points** — where one plane's information processing becomes the next
plane's. The one that matters for this project is **mind → culture**: a
behaviour becomes a *post*, a listen becomes a *playlist*, a private taste
becomes a *public identity*. Every item in the corpus sits on that
transition, which is why the corpus is worth ingesting at all.

```
matter ──▶ life ──▶ mind ──▶ culture
                              ▲
                              └── a facet lives here
```

## The BFO alignment

Verified IRIs (OLS4, BFO 2.x):

| BFO | Label | What it covers here |
|---|---|---|
| `BFO:0000001` | entity | the root |
| `BFO:0000002` | continuant | things that persist |
| `BFO:0000003` | occurrent | things that happen |
| `BFO:0000004` | independent continuant | a whole thing on its own |
| `BFO:0000031` | generically dependent continuant | things that need a bearer (a file, a post, a dossier) |
| `BFO:0000020` | specifically dependent continuant | things that need a *particular* bearer (a role, a disposition) |
| `BFO:0000015` | process | behaviour: the play, the follow, the import |
| `BFO:0000016` | disposition | a taste, an interest, a habit — a realizable entity |
| `BFO:0000017` | realizable entity | the umbrella for dispositions and roles |
| `BFO:0000023` | role | **a facet**: "the music persona" is a role you bear |
| `BFO:0000027` | object aggregate | a group: a label, a subreddit, a scene |
| `BFO:0000029` | site | a place: a venue, a platform, a physical location |
| `BFO:0000034` | function | what something is for |
| `BFO:0000035` | process boundary | a dated, bounded occurrence of a process |
| `BFO:0000019` | quality | an attribute: the genre of a release |
| `BFO:0000040` | material entity | a person, a device, a physical thing |
| `BFO:0000008` | temporal region | a date window — what `from`/`to` filter on |
| `IAO:0000030` | information content entity | a post, a track, a page, a dossier |

## How the corpus maps onto it

| Multitudes thing | BFO | ToK | Note |
|---|---|---|---|
| `items` row | occurrent — a **process boundary** (`BFO:0000035`) | mind/part | A follow, a listen, a save: one dated episode of behaviour. The `from`/`to` filter is a temporal region, `BFO:0000008`. |
| `entities` row | independent continuant (`BFO:0000004`) | culture/whole or culture/group | The band, the person, the subreddit, the repo. |
| `entities.kind` | `person` / `business` / `product` / `media` | life / matter / culture | The existing enum, kept; the ontology term is a refinement of it. |
| `facets` row | **role** (`BFO:0000023`) — a specifically dependent continuant | culture/whole | "The music persona" is a role you bear; it is realised by the behaviour, and it justifies the dossier. |
| `facets.channels` / `apps` | a **function** (`BFO:0000034`) | — | What the role requires to operate. |
| the dossier (JSON/HTML export) | information content entity (`IAO:0000030`) | culture/part | The written justification for a role — ToK's "justification system" in the small. |
| the daily assistant | role: **private narrator** | mind/culture | Henriques' tripartite consciousness — experiential, private narrator, public narrator. The assistant is the private narrator: it narrates your behaviour to you, and it never speaks publicly for you. |
| `entity_relations` | object properties | any | Typed edges with evidence. |
| `entity_terms` | classification | any | Which ontology term an entity is, with the items that justified it. |

## The relation vocabulary

Predicates are **Wikidata property ids**, so the graph exports as triples
with no mapping table. Verified: `P31` instance of · `P279` subclass of ·
`P361` part of · `P527` has part · `P175` performer · `P136` genre ·
`P123` publisher · `P50` author · `P170` creator · `P178` developer ·
`P57` director · `P371` host · `P264` record label · `P112` founded by ·
`P463` member of · `P710` participant · `P921` main subject · `P400` platform ·
`P306` operating system · `P856` official website · `P127` owner ·
`P750` distributor · `P135` movement · `P106` occupation · `P101` field of
work · `P276` location · `P22`/`P25`/`P3373` family · `P108` employer ·
`P69` educated at · `P1303` instrument · `P86` composer · `P39` position
held · `P166` award received · `P1889` different from · `P460` said to be
the same as · `P1382` partially coincident with · `P144` based on ·
`P1552` characterized by · `P1557` manifestation of.

Two relations are ours rather than Wikidata's, because Wikidata has no good
equivalent:

| Predicate | Meaning | Inverse |
|---|---|---|
| `P-follows` | the subject follows the object (behavioural, dated) | `P-followed-by` |
| `P-engaged-with` | the subject engaged with the object at a time (play, save, like, read) | `P-engaged-by` |

## The domain vocabulary

`ontology_terms` holds the project's own classes, each mapped to a BFO class,
a Wikidata class, a lattice cell, and (where it applies) the Wikidata
property that links a thing to it. Seeded by `npm run db:seed:ontology`.

Examples: `music_group` (Q215380, `BFO:0000027`, culture/group) ·
`musical_artist` (Q639669, `BFO:0000023`, culture/whole) ·
`song` (Q7366, `IAO:0000030`, culture/part) ·
`bookmark` (Q875110, `IAO:0000030`, mind/part) ·
`interest` (Q241625, `BFO:0000016`, mind/whole) ·
`follower_account` (Q111610243, mind/part) ·
`personal_identity` (Q844569, culture/whole) ·
`digital_footprint` (Q845916, mind/whole) ·
`virtual_world` (Q444835, culture/part).

## Where each source sits

`source_dimensions` maps every source type to its lattice cell and marks
whether the source carries **identity information** about the person. That
flag is the one that matters for an ontology export: a follow list is a set of
interests, a profile is a name.

| Source | Cell | Term | Identity-bearing |
|---|---|---|---|
| chrome_bookmark | mind/part | bookmark | no |
| github_star | culture/whole | software_repository | no |
| bluesky_follow | culture/whole | person | **yes** |
| youtube_subscription | culture/whole | social_media_account | no |
| mastodon_follow | culture/whole | person | **yes** |
| x_follow | culture/whole | social_media_account | **yes** |
| reddit_subreddit | culture/group | online_community | no |
| pocket_save | mind/part | bookmark | no |
| wallabag_star | mind/part | interest | no |
| opml_subscription | mind/part | subscription | no |
| spotify_artist | culture/whole | musical_artist | no |
| meta_horizon_friend | culture/whole | person | **yes** |
| meta_horizon_avatar | culture/whole | creator | **yes** |
| meta_horizon_world_saved | culture/part | virtual_world | no |
| meta_horizon_world_visited | mind/part | behavior | no |

New sources are added to `SOURCE_DIMENSIONS` in
`server/src/db/ontology.ts` and seeded; the survey in `SOURCES.md` is what
decides what goes in.

## Export

The graph is exportable as triples without a translation layer:

```
<entity_uri>  a  wd:Q215380 .              # music_group
<entity_uri>  wdt:P136  wd:Q188451 .       # genre: musical genre
<entity_uri>  wikidata:P856 "https://…" .
```

`entity_relations.object_uri` lets an edge point at something Multitudes has
not ingested — the graph can reference the wider world without owning it.

## What this does NOT do

- It does not classify *you*. You are the subject, not a term.
- It does not merge entities. Resolution is a separate, evidenced process.
- It does not decide facets. A facet is a role you assign; the machine
  proposes.
- It does not export anything without a decision about identity-bearing
  sources. That is what the survey is for.
