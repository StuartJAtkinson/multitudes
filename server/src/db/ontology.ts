// db/ontology.ts — the seed data for the BFO / ToK / Wikidata schema.
//
// Every BFO IRI and every Wikidata id below was resolved against the live
// APIs (OLS4 for BFO, wbsearchentities for Wikidata) rather than written from
// memory. If you change a class, re-resolve it the same way: the point of
// the schema is that it federates with the rest of the world's knowledge.
//
// The shape of the thing:
//
//   BFO  answers WHAT exists and how things relate:
//        entity → continuant | occurrent
//        continuant → material entity | information content entity |
//                     role | disposition | object aggregate
//        occurrent → process
//
//   ToK  answers WHERE a thing sits in the progression of complexity:
//        four planes (matter, life, mind, culture) × three levels of
//        analysis (part, whole, group), plus the joint points where one
//        plane's information processing becomes the next plane's.
//
//   Wikidata supplies the concrete classes and the relation properties, so
//        the graph exports as triples and federates.
//
// Why it fits a digital footprint: the corpus is not a collection of things,
// it is a record of BEHAVIOUR. A follow, a listen, a save is a process (an
// occurrent) performed by a person (a material entity) that produces a
// disposition (a taste, a habit) and, once externalised, a cultural artefact
// (an information content entity). That is exactly the mind→culture joint
// point. A facet is the role those behaviours justify.

import { query } from './index.js';

export interface PlaneSeed {
  key: string; label: string; description: string;
  bfo_iri: string | null; wikidata_qid: string | null; ordinal: number;
}

export interface LevelSeed {
  key: string; label: string; description: string;
  bfo_iri: string | null; ordinal: number;
}

export interface CellSeed {
  key: string; plane_key: string; level_key: string;
  label: string; description: string;
  bfo_iri: string | null; wikidata_qid: string | null;
}

export interface JointPointSeed {
  key: string; from_plane: string; to_plane: string;
  label: string; description: string;
  bfo_iri: string | null; wikidata_qid: string | null;
}

export interface TermSeed {
  key: string; label: string; description: string;
  parent_key: string | null;
  bfo_iri: string | null; wikidata_qid: string | null; wikidata_property: string | null;
  tok_cell_key: string | null; notes: string | null;
}

export interface SourceDimensionSeed {
  source_type: string; tok_cell_key: string | null; ontology_term_key: string | null;
  identity_sensitive: boolean; notes: string | null;
}

const BFO = 'http://purl.obolibrary.org/obo/';
const bfo = (id: string) => `${BFO}${id.replace(':', '_')}`;
const IAO = 'http://purl.obolibrary.org/obo/';

// ── The four planes ─────────────────────────────────────────────────────────
export const PLANES: PlaneSeed[] = [
  {
    key: 'matter',
    label: 'Matter / Object',
    description:
      'Material objects and their behaviour through time. In a digital footprint this is the physical substrate you own: vinyl, instruments, cameras, consoles, the devices the behaviour happened on.',
    bfo_iri: bfo('BFO:0000040'),
    wikidata_qid: 'Q223557', // physical object
    ordinal: 1,
  },
  {
    key: 'life',
    label: 'Life / Organism',
    description:
      'Organisms and their behaviour through time. Rarely the subject of a social account, but present wherever a following has a living referent: a species you follow, a pet, a plant, a community of keepers.',
    bfo_iri: bfo('BFO:0000040'), // realised in material entities; organism is NCBI
    wikidata_qid: 'Q7239', // organism
    ordinal: 2,
  },
  {
    key: 'mind',
    label: 'Mind / Animal',
    description:
      'Mental behaviour: cognition mediated by a nervous system, producing a functional effect on the animal–environment relation. A digital footprint is overwhelmingly THIS — plays, listens, follows, searches, saves. Behaviour is the raw material; symbols are what it becomes.',
    bfo_iri: bfo('BFO:0000015'), // process
    wikidata_qid: 'Q3769299', // behavior
    ordinal: 3,
  },
  {
    key: 'culture',
    label: 'Culture / Person',
    description:
      'Sociolinguistic behaviour, from nation states to an individual\'s justification for an action. Everything externalised: posts, follows, comments, subscriptions, the works consumed, the groups belonged to, the identities claimed.',
    bfo_iri: `${IAO}IAO_0000030`, // information content entity
    wikidata_qid: null,
    ordinal: 4,
  },
];

// ── The three levels of analysis ────────────────────────────────────────────
export const LEVELS: LevelSeed[] = [
  {
    key: 'part',
    label: 'Part',
    description:
      'The unit within a whole: one track, one post, one episode, one device component. The grain of a corpus item.',
    bfo_iri: bfo('BFO:0000040'),
    ordinal: 1,
  },
  {
    key: 'whole',
    label: 'Whole',
    description:
      'A complete individual considered as one thing: a person, a band, a book, a game, a machine.',
    bfo_iri: bfo('BFO:0000004'), // independent continuant
    ordinal: 2,
  },
  {
    key: 'group',
    label: 'Group',
    description:
      'An aggregate: a label, a subreddit, a scene, a company, a herd, a fandom. The level where identity is social rather than personal.',
    bfo_iri: bfo('BFO:0000027'), // object aggregate
    ordinal: 3,
  },
];

// ── The 12 cells ────────────────────────────────────────────────────────────
export const CELLS: CellSeed[] = [
  {
    key: 'matter/part', plane_key: 'matter', level_key: 'part',
    label: 'Physical component',
    description: 'A component of a physical object: a record, a cartridge, a lens, a cable. Part of a thing you own.',
    bfo_iri: bfo('BFO:0000040'), wikidata_qid: null,
  },
  {
    key: 'matter/whole', plane_key: 'matter', level_key: 'whole',
    label: 'Physical object',
    description: 'A complete material object considered as one thing: a vinyl pressing, a camera, a console, a synth.',
    bfo_iri: bfo('BFO:0000040'), wikidata_qid: 'Q223557',
  },
  {
    key: 'matter/group', plane_key: 'matter', level_key: 'group',
    label: 'Physical aggregate',
    description: 'A set of physical objects acting together: a studio, a hardware rig, a record collection, a shelf.',
    bfo_iri: bfo('BFO:0000027'), wikidata_qid: null,
  },
  {
    key: 'life/part', plane_key: 'life', level_key: 'part',
    label: 'Living process',
    description: 'A process of an organism: a growth stage, a behaviour of a kept animal, a migration.',
    bfo_iri: bfo('BFO:0000015'), wikidata_qid: null,
  },
  {
    key: 'life/whole', plane_key: 'life', level_key: 'whole',
    label: 'Organism',
    description: 'A living being considered whole: a pet, a followed species, a plant, a person as a biological entity.',
    bfo_iri: bfo('BFO:0000040'), wikidata_qid: 'Q7239',
  },
  {
    key: 'life/group', plane_key: 'life', level_key: 'group',
    label: 'Population',
    description: 'An aggregate of organisms: a species population, a reef, a colony, a keeper community.',
    bfo_iri: bfo('BFO:0000027'), wikidata_qid: null,
  },
  {
    key: 'mind/part', plane_key: 'mind', level_key: 'part',
    label: 'Behaviour episode',
    description:
      'A single mental-behaviour episode: the play, the listen, the follow, the search, the save. The atomic unit of a digital footprint, and a process (an occurrent) in BFO.',
    bfo_iri: bfo('BFO:0000015'), wikidata_qid: 'Q3769299',
  },
  {
    key: 'mind/whole', plane_key: 'mind', level_key: 'whole',
    label: 'Mindedness',
    description:
      'A mind as a whole: the user\'s own cognition, an animal\'s disposition, a persistent set of tendencies. Realised in a material entity, so it is a realizable entity.',
    bfo_iri: bfo('BFO:0000017'), wikidata_qid: null,
  },
  {
    key: 'mind/group', plane_key: 'mind', level_key: 'group',
    label: 'Collective cognition',
    description:
      'Cognition shared across a group: the references a scene shares, the vocabulary of a fandom, the consensus of a team.',
    bfo_iri: bfo('BFO:0000017'), wikidata_qid: null,
  },
  {
    key: 'culture/part', plane_key: 'culture', level_key: 'part',
    label: 'Information artefact',
    description:
      'A symbolic unit: a post, a track, a comment, a paper, a bookmark, a playlist. An information content entity — a generically dependent continuant.',
    bfo_iri: `${IAO}IAO_0000030`, wikidata_qid: null,
  },
  {
    key: 'culture/whole', plane_key: 'culture', level_key: 'whole',
    label: 'Person or work',
    description:
      'An individual or a work considered whole: you, a band, a book, a game, a channel. Where the ToK\'s Culture–Person plane lives.',
    bfo_iri: bfo('BFO:0000040'), wikidata_qid: 'Q5',
  },
  {
    key: 'culture/group', plane_key: 'culture', level_key: 'group',
    label: 'Community or institution',
    description:
      'A social aggregate: a subreddit, a record label, a scene, a company, a fandom. Where identity is social rather than personal.',
    bfo_iri: bfo('BFO:0000027'), wikidata_qid: 'Q874405',
  },
];

// ── Joint points ────────────────────────────────────────────────────────────
export const JOINT_POINTS: JointPointSeed[] = [
  {
    key: 'matter_life', from_plane: 'matter', to_plane: 'life',
    label: 'Matter → Life',
    description: 'Genetic information processing emerges from matter and becomes the substrate of organisms.',
    bfo_iri: bfo('BFO:0000015'), wikidata_qid: null,
  },
  {
    key: 'life_mind', from_plane: 'life', to_plane: 'mind',
    label: 'Life → Mind',
    description: 'Neural information processing emerges from life and becomes the substrate of animal behaviour.',
    bfo_iri: bfo('BFO:0000015'), wikidata_qid: null,
  },
  {
    key: 'mind_culture', from_plane: 'mind', to_plane: 'culture',
    label: 'Mind → Culture',
    description:
      'Symbolic information processing emerges from mind and becomes culture. This is the joint point a digital footprint lives on: a behaviour becomes a post, a listen becomes a playlist, a private taste becomes a public identity.',
    bfo_iri: `${IAO}IAO_0000030`, wikidata_qid: null,
  },
];

// ── The domain vocabulary ────────────────────────────────────────────────────
export const TERMS: TermSeed[] = [
  // ── the person and their roles ──
  { key: 'person', label: 'Person', description: 'An individual human.', parent_key: null, bfo_iri: bfo('BFO:0000040'), wikidata_qid: 'Q5', wikidata_property: null, tok_cell_key: 'culture/whole', notes: null },
  { key: 'personal_identity', label: 'Personal identity', description: 'The set of qualities and beliefs by which a person is recognised as themselves over time.', parent_key: null, bfo_iri: `${IAO}IAO_0000030`, wikidata_qid: 'Q844569', wikidata_property: null, tok_cell_key: 'culture/whole', notes: 'A facet is a role this identity may be filed under.' },
  { key: 'digital_identity', label: 'Digital identity', description: 'The information about an entity used by computer systems to identify it.', parent_key: 'personal_identity', bfo_iri: `${IAO}IAO_0000030`, wikidata_qid: 'Q528053', wikidata_property: null, tok_cell_key: 'culture/whole', notes: null },
  { key: 'digital_footprint', label: 'Digital footprint', description: 'The unique set of traceable digital activities left behind by using a device or service.', parent_key: 'personal_identity', bfo_iri: `${IAO}IAO_0000030`, wikidata_qid: 'Q845916', wikidata_property: null, tok_cell_key: 'mind/whole', notes: 'What this project ingests.' },
  { key: 'personal_data', label: 'Personal data', description: 'Any piece of information about a person that is recorded.', parent_key: 'personal_identity', bfo_iri: `${IAO}IAO_0000030`, wikidata_qid: 'Q3702971', wikidata_property: null, tok_cell_key: 'culture/part', notes: null },
  { key: 'user_account', label: 'User account', description: 'An entity representing a user of a computer system.', parent_key: 'personal_identity', bfo_iri: `${IAO}IAO_0000030`, wikidata_qid: 'Q3604202', wikidata_property: null, tok_cell_key: 'culture/whole', notes: null },
  { key: 'email_address', label: 'Email address', description: 'An identifier of the destination where email is delivered.', parent_key: 'digital_identity', bfo_iri: `${IAO}IAO_0000030`, wikidata_qid: 'Q1273217', wikidata_property: null, tok_cell_key: 'culture/part', notes: null },
  { key: 'social_media_account', label: 'Social media account', description: 'A user account on a social network.', parent_key: 'user_account', bfo_iri: `${IAO}IAO_0000030`, wikidata_qid: 'Q102345381', wikidata_property: null, tok_cell_key: 'culture/whole', notes: null },

  // ── the person as an agent ──
  { key: 'creator', label: 'Creator', description: 'A person who does creative work.', parent_key: 'person', bfo_iri: bfo('BFO:0000023'), wikidata_qid: 'Q2500638', wikidata_property: 'P170', tok_cell_key: 'culture/whole', notes: null },
  { key: 'author', label: 'Author', description: 'A person who uses written words to communicate.', parent_key: 'creator', bfo_iri: bfo('BFO:0000023'), wikidata_qid: 'Q36180', wikidata_property: 'P50', tok_cell_key: 'culture/whole', notes: null },
  { key: 'journalist', label: 'Journalist', description: 'A person who collects, writes and distributes news.', parent_key: 'creator', bfo_iri: bfo('BFO:0000023'), wikidata_qid: 'Q1930187', wikidata_property: 'P50', tok_cell_key: 'culture/whole', notes: null },
  { key: 'researcher', label: 'Researcher', description: 'A person who engages in research.', parent_key: 'person', bfo_iri: bfo('BFO:0000023'), wikidata_qid: 'Q1650915', wikidata_property: 'P106', tok_cell_key: 'culture/whole', notes: null },
  { key: 'developer', label: 'Developer', description: 'A person who writes computer software.', parent_key: 'creator', bfo_iri: bfo('BFO:0000023'), wikidata_qid: 'Q5482740', wikidata_property: 'P178', tok_cell_key: 'culture/whole', notes: null },
  { key: 'maintainer', label: 'Maintainer', description: 'A person who builds and maintains software.', parent_key: 'developer', bfo_iri: bfo('BFO:0000023'), wikidata_qid: 'Q1420140', wikidata_property: 'P178', tok_cell_key: 'culture/whole', notes: null },
  { key: 'moderator', label: 'Moderator', description: 'A person who mediates and administers a space.', parent_key: 'person', bfo_iri: bfo('BFO:0000023'), wikidata_qid: 'Q16961937', wikidata_property: 'P39', tok_cell_key: 'culture/whole', notes: 'A role in the BFO sense: a realizable entity borne by a person.' },
  { key: 'listener', label: 'Listener', description: 'A person to whom sound is directed.', parent_key: 'person', bfo_iri: bfo('BFO:0000023'), wikidata_qid: 'Q4425763', wikidata_property: null, tok_cell_key: 'mind/whole', notes: null },
  { key: 'viewer', label: 'Viewer', description: 'A person watching a programme.', parent_key: 'person', bfo_iri: bfo('BFO:0000023'), wikidata_qid: 'Q3982960', wikidata_property: null, tok_cell_key: 'mind/whole', notes: null },
  { key: 'resident', label: 'Resident', description: 'A person who lives in a certain place.', parent_key: 'person', bfo_iri: bfo('BFO:0000023'), wikidata_qid: 'Q22947', wikidata_property: 'P276', tok_cell_key: 'culture/whole', notes: null },

  // ── groups and institutions ──
  { key: 'social_group', label: 'Social group', description: 'Two or more humans who interact with one another.', parent_key: null, bfo_iri: bfo('BFO:0000027'), wikidata_qid: 'Q874405', wikidata_property: 'P463', tok_cell_key: 'culture/group', notes: null },
  { key: 'organisation', label: 'Organisation', description: 'A social entity established to meet needs.', parent_key: 'social_group', bfo_iri: bfo('BFO:0000027'), wikidata_qid: 'Q43229', wikidata_property: 'P112', tok_cell_key: 'culture/group', notes: null },
  { key: 'record_label', label: 'Record label', description: 'A brand associated with releasing recorded music.', parent_key: 'organisation', bfo_iri: bfo('BFO:0000027'), wikidata_qid: 'Q18127', wikidata_property: 'P264', tok_cell_key: 'culture/group', notes: null },
  { key: 'publisher', label: 'Publisher', description: 'An organisation that publishes works.', parent_key: 'organisation', bfo_iri: bfo('BFO:0000027'), wikidata_qid: 'Q2085381', wikidata_property: 'P123', tok_cell_key: 'culture/group', notes: null },
  { key: 'online_community', label: 'Online community', description: 'A virtual community that exists online.', parent_key: 'social_group', bfo_iri: bfo('BFO:0000027'), wikidata_qid: 'Q6576792', wikidata_property: 'P463', tok_cell_key: 'culture/group', notes: 'A subreddit, a forum, a Discord server, a fandom.' },
  { key: 'social_networking_service', label: 'Social networking service', description: 'An online platform that facilitates building social relations.', parent_key: null, bfo_iri: bfo('BFO:0000027'), wikidata_qid: 'Q3220391', wikidata_property: 'P400', tok_cell_key: 'culture/group', notes: null },

  // ── works and artefacts ──
  { key: 'musical_work', label: 'Musical work', description: 'An original piece of music.', parent_key: null, bfo_iri: `${IAO}IAO_0000030`, wikidata_qid: 'Q207628', wikidata_property: 'P175', tok_cell_key: 'culture/part', notes: null },
  { key: 'song', label: 'Song', description: 'A musical composition for voice.', parent_key: 'musical_work', bfo_iri: `${IAO}IAO_0000030`, wikidata_qid: 'Q7366', wikidata_property: 'P175', tok_cell_key: 'culture/part', notes: null },
  { key: 'album', label: 'Album', description: 'A grouping of album releases by an artist.', parent_key: 'musical_work', bfo_iri: `${IAO}IAO_0000030`, wikidata_qid: 'Q482994', wikidata_property: 'P175', tok_cell_key: 'culture/part', notes: null },
  { key: 'musical_artist', label: 'Musical artist', description: 'A person who composes, conducts or performs music.', parent_key: 'creator', bfo_iri: bfo('BFO:0000023'), wikidata_qid: 'Q639669', wikidata_property: 'P175', tok_cell_key: 'culture/whole', notes: null },
  { key: 'music_group', label: 'Music group', description: 'A musical ensemble which performs music.', parent_key: 'social_group', bfo_iri: bfo('BFO:0000027'), wikidata_qid: 'Q215380', wikidata_property: 'P175', tok_cell_key: 'culture/group', notes: null },
  { key: 'podcast', label: 'Podcast', description: 'A digital broadcasting method in episodic form.', parent_key: null, bfo_iri: `${IAO}IAO_0000030`, wikidata_qid: 'Q20899', wikidata_property: 'P175', tok_cell_key: 'culture/part', notes: null },
  { key: 'podcast_episode', label: 'Podcast episode', description: 'A single instalment of a podcast.', parent_key: 'podcast', bfo_iri: `${IAO}IAO_0000030`, wikidata_qid: 'Q61855877', wikidata_property: 'P175', tok_cell_key: 'culture/part', notes: null },
  { key: 'book', label: 'Book', description: 'A medium for recording information in words.', parent_key: null, bfo_iri: `${IAO}IAO_0000030`, wikidata_qid: 'Q571', wikidata_property: 'P50', tok_cell_key: 'culture/part', notes: null },
  { key: 'film', label: 'Film', description: 'A visual art work simulating experiences.', parent_key: null, bfo_iri: `${IAO}IAO_0000030`, wikidata_qid: 'Q11424', wikidata_property: 'P57', tok_cell_key: 'culture/part', notes: null },
  { key: 'video_game', label: 'Video game', description: 'An electronic game involving interaction.', parent_key: null, bfo_iri: `${IAO}IAO_0000030`, wikidata_qid: 'Q7889', wikidata_property: 'P400', tok_cell_key: 'culture/part', notes: null },
  { key: 'software', label: 'Software', description: 'A non-tangible executable component of a computer system.', parent_key: null, bfo_iri: `${IAO}IAO_0000030`, wikidata_qid: 'Q7397', wikidata_property: 'P306', tok_cell_key: 'culture/part', notes: null },
  { key: 'software_repository', label: 'Software repository', description: 'A storage location on a server for source code.', parent_key: null, bfo_iri: `${IAO}IAO_0000030`, wikidata_qid: 'Q1334294', wikidata_property: 'P400', tok_cell_key: 'culture/whole', notes: null },
  { key: 'mobile_app', label: 'Mobile app', description: 'A software application designed for mobile devices.', parent_key: 'software', bfo_iri: `${IAO}IAO_0000030`, wikidata_qid: 'Q620615', wikidata_property: 'P306', tok_cell_key: 'culture/part', notes: null },
  { key: 'website', label: 'Website', description: 'A set of related web pages served from a single domain.', parent_key: null, bfo_iri: `${IAO}IAO_0000030`, wikidata_qid: 'Q35127', wikidata_property: 'P856', tok_cell_key: 'culture/part', notes: null },
  { key: 'blog_post', label: 'Blog post', description: 'An individual entry on a blog.', parent_key: null, bfo_iri: `${IAO}IAO_0000030`, wikidata_qid: 'Q17928402', wikidata_property: 'P50', tok_cell_key: 'culture/part', notes: null },
  { key: 'comment', label: 'Comment', description: 'A close explication of a text.', parent_key: null, bfo_iri: `${IAO}IAO_0000030`, wikidata_qid: 'Q1749541', wikidata_property: 'P50', tok_cell_key: 'culture/part', notes: null },
  { key: 'newsletter', label: 'Newsletter', description: 'An electronic report containing news.', parent_key: null, bfo_iri: `${IAO}IAO_0000030`, wikidata_qid: 'Q264238', wikidata_property: null, tok_cell_key: 'culture/part', notes: null },
  { key: 'photograph', label: 'Photograph', description: 'An image created by light falling on a light-sensitive surface.', parent_key: null, bfo_iri: `${IAO}IAO_0000030`, wikidata_qid: 'Q125191', wikidata_property: 'P170', tok_cell_key: 'culture/part', notes: null },
  { key: 'video', label: 'Video', description: 'A technique of recording and reproducing moving images.', parent_key: null, bfo_iri: `${IAO}IAO_0000030`, wikidata_qid: 'Q34508', wikidata_property: 'P170', tok_cell_key: 'culture/part', notes: null },
  { key: 'bookmark', label: 'Bookmark', description: 'A digital link saved for easy future access.', parent_key: null, bfo_iri: `${IAO}IAO_0000030`, wikidata_qid: 'Q875110', wikidata_property: null, tok_cell_key: 'mind/part', notes: 'An intention, not a work.' },
  { key: 'playlist', label: 'Playlist', description: 'A curated list of audio or video files.', parent_key: null, bfo_iri: `${IAO}IAO_0000030`, wikidata_qid: 'Q1569406', wikidata_property: null, tok_cell_key: 'culture/part', notes: null },
  { key: 'virtual_world', label: 'Virtual world', description: 'A computer-based simulated environment.', parent_key: null, bfo_iri: `${IAO}IAO_0000030`, wikidata_qid: 'Q444835', wikidata_property: null, tok_cell_key: 'culture/part', notes: null },

  // ── concepts, topics, activity ──
  { key: 'concept', label: 'Concept', description: 'A semantic unit understood in different ways.', parent_key: null, bfo_iri: `${IAO}IAO_0000030`, wikidata_qid: 'Q151885', wikidata_property: null, tok_cell_key: 'culture/part', notes: null },
  { key: 'musical_genre', label: 'Musical genre', description: 'A category that identifies pieces of music.', parent_key: 'concept', bfo_iri: `${IAO}IAO_0000030`, wikidata_qid: 'Q188451', wikidata_property: 'P136', tok_cell_key: 'culture/part', notes: null },
  { key: 'interest', label: 'Interest', description: 'A desire for a specific item or event.', parent_key: null, bfo_iri: bfo('BFO:0000016'), wikidata_qid: 'Q241625', wikidata_property: null, tok_cell_key: 'mind/whole', notes: 'A disposition in BFO: a realizable entity that can be realised by behaviour.' },
  { key: 'hobby', label: 'Hobby', description: 'A regular leisure activity done for pleasure.', parent_key: 'interest', bfo_iri: bfo('BFO:0000016'), wikidata_qid: 'Q47728', wikidata_property: null, tok_cell_key: 'mind/whole', notes: null },
  { key: 'behavior', label: 'Behaviour', description: 'An array of physical actions and observable responses.', parent_key: null, bfo_iri: bfo('BFO:0000015'), wikidata_qid: 'Q3769299', wikidata_property: null, tok_cell_key: 'mind/part', notes: 'A process (an occurrent).' },
  { key: 'social_relation', label: 'Social relation', description: 'A voluntary or involuntary interpersonal relation.', parent_key: null, bfo_iri: bfo('BFO:0000016'), wikidata_qid: 'Q853725', wikidata_property: null, tok_cell_key: 'culture/group', notes: null },
  { key: 'friendship', label: 'Friendship', description: 'A relationship between people who have mutual affection.', parent_key: 'social_relation', bfo_iri: bfo('BFO:0000016'), wikidata_qid: 'Q491', wikidata_property: null, tok_cell_key: 'culture/group', notes: null },
  { key: 'follower_account', label: 'Follower account', description: 'An individual account that follows another.', parent_key: 'social_relation', bfo_iri: `${IAO}IAO_0000030`, wikidata_qid: 'Q111610243', wikidata_property: null, tok_cell_key: 'mind/part', notes: 'A follow is a behaviour, not an identity.' },
  { key: 'subscription', label: 'Subscription', description: 'A system that prevents Internet users from unsubscribing.', parent_key: 'social_relation', bfo_iri: bfo('BFO:0000016'), wikidata_qid: 'Q910845', wikidata_property: null, tok_cell_key: 'mind/part', notes: null },
  { key: 'recommendation_system', label: 'Recommendation system', description: 'An information-filtering system that predicts what a user will like.', parent_key: null, bfo_iri: bfo('BFO:0000015'), wikidata_qid: 'Q554950', wikidata_property: null, tok_cell_key: 'culture/group', notes: 'The thing this project exists to take back control from.' },
  { key: 'algorithm', label: 'Algorithm', description: 'A sequence of instructions to perform a task.', parent_key: null, bfo_iri: `${IAO}IAO_0000030`, wikidata_qid: 'Q8366', wikidata_property: null, tok_cell_key: 'culture/part', notes: null },
  { key: 'knowledge_graph', label: 'Knowledge graph', description: 'An information repository structured as a graph.', parent_key: null, bfo_iri: `${IAO}IAO_0000030`, wikidata_qid: 'Q33002955', wikidata_property: null, tok_cell_key: 'culture/group', notes: 'What this project becomes.' },
  { key: 'ontology', label: 'Ontology', description: 'A specification of a conceptualisation.', parent_key: null, bfo_iri: `${IAO}IAO_0000030`, wikidata_qid: 'Q324254', wikidata_property: null, tok_cell_key: 'culture/group', notes: null },
  { key: 'knowledge_base', label: 'Knowledge base', description: 'An information repository with multiple applications.', parent_key: null, bfo_iri: `${IAO}IAO_0000030`, wikidata_qid: 'Q593744', wikidata_property: null, tok_cell_key: 'culture/group', notes: null },

  // ── physical and living ──
  { key: 'instrument', label: 'Instrument', description: 'A physical item used to achieve a musical result.', parent_key: null, bfo_iri: bfo('BFO:0000040'), wikidata_qid: 'Q39546', wikidata_property: 'P1303', tok_cell_key: 'matter/whole', notes: null },
  { key: 'device', label: 'Device', description: 'The physical components of a computer.', parent_key: null, bfo_iri: bfo('BFO:0000040'), wikidata_qid: 'Q3966', wikidata_property: null, tok_cell_key: 'matter/whole', notes: null },
  { key: 'species', label: 'Species', description: 'One of the basic units of biological classification.', parent_key: null, bfo_iri: bfo('BFO:0000040'), wikidata_qid: 'Q7432', wikidata_property: 'P171', tok_cell_key: 'life/whole', notes: null },
  { key: 'organism', label: 'Organism', description: 'A living being or physical living system.', parent_key: null, bfo_iri: bfo('BFO:0000040'), wikidata_qid: 'Q7239', wikidata_property: 'P171', tok_cell_key: 'life/whole', notes: null },
];

// ── Where each source sits on the lattice ───────────────────────────────────
export const SOURCE_DIMENSIONS: SourceDimensionSeed[] = [
  { source_type: 'chrome_bookmark', tok_cell_key: 'mind/part', ontology_term_key: 'bookmark', identity_sensitive: false, notes: 'A saved intention. Rarely identity-bearing, but the URL can be.' },
  { source_type: 'github_star', tok_cell_key: 'culture/whole', ontology_term_key: 'software_repository', identity_sensitive: false, notes: 'A project you chose to keep. The username is identity; the repo is not.' },
  { source_type: 'bluesky_follow', tok_cell_key: 'culture/whole', ontology_term_key: 'person', identity_sensitive: true, notes: 'A handle is a name. Directly identifying.' },
  { source_type: 'youtube_subscription', tok_cell_key: 'culture/whole', ontology_term_key: 'social_media_account', identity_sensitive: false, notes: 'Channel, not person, usually.' },
  { source_type: 'youtube_watchlater', tok_cell_key: 'mind/part', ontology_term_key: 'bookmark', identity_sensitive: false, notes: null },
  { source_type: 'facebook_like', tok_cell_key: 'culture/group', ontology_term_key: 'organisation', identity_sensitive: false, notes: null },
  { source_type: 'facebook_page', tok_cell_key: 'culture/group', ontology_term_key: 'organisation', identity_sensitive: false, notes: null },
  { source_type: 'mastodon_follow', tok_cell_key: 'culture/whole', ontology_term_key: 'person', identity_sensitive: true, notes: null },
  { source_type: 'mastodon_favourite', tok_cell_key: 'culture/part', ontology_term_key: 'comment', identity_sensitive: false, notes: null },
  { source_type: 'reddit_subreddit', tok_cell_key: 'culture/group', ontology_term_key: 'online_community', identity_sensitive: false, notes: null },
  { source_type: 'reddit_save', tok_cell_key: 'mind/part', ontology_term_key: 'bookmark', identity_sensitive: false, notes: null },
  { source_type: 'x_follow', tok_cell_key: 'culture/whole', ontology_term_key: 'social_media_account', identity_sensitive: true, notes: 'A handle is a name.' },
  { source_type: 'x_like', tok_cell_key: 'mind/part', ontology_term_key: 'behavior', identity_sensitive: false, notes: null },
  { source_type: 'x_bookmark', tok_cell_key: 'mind/part', ontology_term_key: 'bookmark', identity_sensitive: false, notes: null },
  { source_type: 'spotify_artist', tok_cell_key: 'culture/whole', ontology_term_key: 'musical_artist', identity_sensitive: false, notes: null },
  { source_type: 'spotify_save', tok_cell_key: 'mind/part', ontology_term_key: 'playlist', identity_sensitive: false, notes: null },
  { source_type: 'pocket_save', tok_cell_key: 'mind/part', ontology_term_key: 'bookmark', identity_sensitive: false, notes: null },
  { source_type: 'wallabag_entry', tok_cell_key: 'mind/part', ontology_term_key: 'bookmark', identity_sensitive: false, notes: null },
  { source_type: 'wallabag_star', tok_cell_key: 'mind/part', ontology_term_key: 'interest', identity_sensitive: false, notes: null },
  { source_type: 'opml_subscription', tok_cell_key: 'mind/part', ontology_term_key: 'subscription', identity_sensitive: false, notes: null },
  { source_type: 'meta_horizon_friend', tok_cell_key: 'culture/whole', ontology_term_key: 'person', identity_sensitive: true, notes: 'In-world identity: display name, avatar, handle.' },
  { source_type: 'meta_horizon_avatar', tok_cell_key: 'culture/whole', ontology_term_key: 'creator', identity_sensitive: true, notes: 'An avatar is an identity anchor.' },
  { source_type: 'meta_horizon_world_saved', tok_cell_key: 'culture/part', ontology_term_key: 'virtual_world', identity_sensitive: false, notes: null },
  { source_type: 'meta_horizon_world_visited', tok_cell_key: 'mind/part', ontology_term_key: 'behavior', identity_sensitive: false, notes: null },
  { source_type: 'rss_entry', tok_cell_key: 'culture/part', ontology_term_key: 'website', identity_sensitive: false, notes: 'A post you chose to read. The content is the author’s; the subscription is yours.' },
  { source_type: 'discord_transcript', tok_cell_key: 'mind/part', ontology_term_key: 'behavior', identity_sensitive: true, notes: 'What you said, verbatim, with speaker and time. The most identity-revealing source here.' },
  { source_type: 'manual', tok_cell_key: 'culture/part', ontology_term_key: 'concept', identity_sensitive: false, notes: null },
];

// ── Seeding ─────────────────────────────────────────────────────────────────

async function upsert(table: string, keyCol: string, rows: Record<string, unknown>[], cols: string[]): Promise<number> {
  if (rows.length === 0) return 0;
  const values: unknown[] = [];
  const tuples = rows.map(r => {
    const placeholders = cols.map(c => {
      values.push(r[c] ?? null);
      return `$${values.length}`;
    });
    return `(${placeholders.join(', ')})`;
  });
  const updates = cols.filter(c => c !== keyCol).map(c => `${c} = EXCLUDED.${c}`).join(', ');
  await query(
    `INSERT INTO ${table} (${cols.join(', ')}) VALUES ${tuples.join(', ')}
     ON CONFLICT (${keyCol}) DO UPDATE SET ${updates}`,
    values,
  );
  return rows.length;
}

export async function seedOntology(): Promise<Record<string, number>> {
  const planes = await upsert('tok_planes', 'key', PLANES as unknown as Record<string, unknown>[], ['key', 'label', 'description', 'bfo_iri', 'wikidata_qid', 'ordinal']);
  const levels = await upsert('tok_levels', 'key', LEVELS as unknown as Record<string, unknown>[], ['key', 'label', 'description', 'bfo_iri', 'ordinal']);
  const cells = await upsert('tok_cells', 'key', CELLS as unknown as Record<string, unknown>[], ['key', 'plane_key', 'level_key', 'label', 'description', 'bfo_iri', 'wikidata_qid']);
  const joints = await upsert('tok_joint_points', 'key', JOINT_POINTS as unknown as Record<string, unknown>[], ['key', 'from_plane', 'to_plane', 'label', 'description', 'bfo_iri', 'wikidata_qid']);

  // Terms have a self-referencing parent, so insert parents before children.
  const ordered = [...TERMS].sort((a, b) => {
    const depth = (t: TermSeed): number => {
      let d = 0;
      let cur = t.parent_key;
      while (cur) {
        const p = TERMS.find(x => x.key === cur);
        if (!p) break;
        d++;
        cur = p.parent_key;
      }
      return d;
    };
    return depth(a) - depth(b);
  });
  const terms = await upsert('ontology_terms', 'key', ordered as unknown as Record<string, unknown>[], ['key', 'label', 'description', 'parent_key', 'bfo_iri', 'wikidata_qid', 'wikidata_property', 'tok_cell_key', 'notes']);
  const sources = await upsert('source_dimensions', 'source_type', SOURCE_DIMENSIONS as unknown as Record<string, unknown>[], ['source_type', 'tok_cell_key', 'ontology_term_key', 'identity_sensitive', 'notes']);

  return { planes, levels, cells, joints, terms, sources };
}

/** The lattice cell a source's records live in, or null if unsurveyed. */
export function cellForSource(sourceType: string): CellSeed | undefined {
  const seed = SOURCE_DIMENSIONS.find(s => s.source_type === sourceType);
  return seed?.tok_cell_key ? CELLS.find(c => c.key === seed.tok_cell_key) : undefined;
}

/** Does this source's data carry identity information about the person? */
export function sourceIsIdentitySensitive(sourceType: string): boolean {
  return SOURCE_DIMENSIONS.find(s => s.source_type === sourceType)?.identity_sensitive ?? false;
}
