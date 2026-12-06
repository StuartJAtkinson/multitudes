// Minimal self-hosted Discord multi-track voice recorder.
//
// Goal: for each player in a voice channel, produce ONE continuous FLAC track
// that is the full length of the session, silence-padded so every track shares
// a common t=0. That alignment is what makes the downstream WhisperX merge
// trivial — transcribe each track independently, then interleave by timestamp.
//
// Discord only transmits a user's audio while they are actually speaking, so a
// naive recorder that concatenates speech bursts loses the gaps and de-syncs the
// tracks. We avoid that by tracking each user's absolute write position and
// padding silence for any gap before writing the next burst.
//
// Commands:  /join (solo)  /ask [user] (consent DMs)  /stop  /consent accept|deny|status
//
// Output:  $OUTPUT_DIR/<session-timestamp>/NN-<username>-<userId>.flac

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const {
  Client, GatewayIntentBits, Events, REST, Routes, SlashCommandBuilder,
  PermissionFlagsBits,
} = require('discord.js');
const {
  joinVoiceChannel, getVoiceConnection, EndBehaviorType,
  entersState, VoiceConnectionStatus,
} = require('@discordjs/voice');
const prism = require('prism-media');

// ---- config ----------------------------------------------------------------
const TOKEN = process.env.DISCORD_TOKEN;
const CLIENT_ID = process.env.DISCORD_CLIENT_ID;
const GUILD_ID = process.env.DISCORD_GUILD_ID || null; // optional: instant command registration
const OUTPUT_DIR = process.env.OUTPUT_DIR || '/recordings';
const SILENCE_MS = parseInt(process.env.END_SILENCE_MS || '1000', 10); // gap that ends a burst

// ---- consent --------------------------------------------------------------
const CONSENT_TIMEOUT_MS = parseInt(process.env.CONSENT_TIMEOUT_MS || '60000', 10);
const CONSENT_STORE_PATH = path.join(__dirname, 'recordings', '.consent.json');

// Consent is written in two shapes, deliberately — they answer different questions.
//
//   recordings/.consent.json   cross-session LOOKUP, this file.
//                              { [channelId]: { [userId]: { consent: bool, at: ISO } } }
//                              Answers "may I record this user here?" in O(1).
//                              Latest decision wins; history is not kept.
//
//   <session>/consent.json     per-session AUDIT, written at /stop (see ~line 495).
//                              { channelId, startedAt, asked[], consented[],
//                                declined[], timedOut[] }
//                              An immutable record of one recording. It keeps
//                              declined and timedOut apart, which the boolean
//                              above cannot express, and that distinction is the
//                              point of an audit — "said no" is not "never saw
//                              the DM".
//
// Collapsing them into one shape would either lose the decline/timeout split or
// turn the lookup into a scan, so they stay separate.
let consentStore = null;     // { [channelId]: { [userId]: { consent: bool, at: ISO } } }
let consentStoreDirty = false;

function loadConsentStore() {
  if (consentStore) return consentStore;
  try {
    consentStore = JSON.parse(fs.readFileSync(CONSENT_STORE_PATH, 'utf8')) || {};
  } catch (e) {
    if (e.code !== 'ENOENT') console.warn('[consent] store read failed, starting fresh:', e.message);
    consentStore = {};
  }
  return consentStore;
}

function saveConsentStore() {
  if (!consentStoreDirty) return;
  try {
    fs.mkdirSync(path.dirname(CONSENT_STORE_PATH), { recursive: true });
    fs.writeFileSync(CONSENT_STORE_PATH, JSON.stringify(consentStore, null, 2));
    consentStoreDirty = false;
  } catch (e) { console.warn('[consent] store write failed:', e.message); }
}

function recordConsent(channelId, userId, decision) {
  const store = loadConsentStore();
  (store[channelId] ??= {})[userId] = { consent: !!decision, at: new Date().toISOString() };
  consentStoreDirty = true;
  saveConsentStore();
}

function getPriorConsent(channelId, userId) {
  return loadConsentStore()[channelId]?.[userId]?.consent ?? null;
}

process.on('exit', saveConsentStore);

// ponytail: short-circuit --self-check before anything that needs Discord.
if (process.argv.includes('--self-check')) {
  consentStore = {};
  recordConsent('chan1', 'u1', true);
  recordConsent('chan1', 'u2', false);
  const a = getPriorConsent('chan1', 'u1');
  const b = getPriorConsent('chan1', 'u2');
  const c = getPriorConsent('chan1', 'u999');
  if (a !== true || b !== false || c !== null) { console.error(`store: a=${a} b=${b} c=${c}`); process.exit(1); }
  const fakeSession = {
    consentMode: true,
    consent: new Map([['u1', 'accept'], ['u2', 'decline'], ['u3', 'timeout']]),
    tracks: new Map([
      ['u1', { userId: 'u1', username: 'alice', pcmPath: 'x', stream: { end(){} }, writtenMs: 0 }],
      ['u2', { userId: 'u2', username: 'bob',   pcmPath: 'y', stream: { end(){} }, writtenMs: 0 }],
      ['u3', { userId: 'u3', username: 'carol', pcmPath: 'z', stream: { end(){} }, writtenMs: 0 }],
    ]),
  };
  const kept = [...fakeSession.tracks.values()].filter((t) =>
    !fakeSession.consentMode || fakeSession.consent?.get(t.userId) === 'accept'
  );
  if (kept.length !== 1 || kept[0].userId !== 'u1') { console.error(`filter kept: ${kept.map((t) => t.userId).join(',')}`); process.exit(1); }
  process.stdout.write('OK\n');
  process.exit(0);
}

if (!TOKEN || !CLIENT_ID) {
  console.error('FATAL: DISCORD_TOKEN and DISCORD_CLIENT_ID must be set.');
  process.exit(1);
}

// Discord delivers 48kHz, 2ch, signed 16-bit LE PCM after Opus decode.
const SAMPLE_RATE = 48000;
const CHANNELS = 2;
const BYTES_PER_SAMPLE = 2;
const BYTES_PER_MS = (SAMPLE_RATE * CHANNELS * BYTES_PER_SAMPLE) / 1000; // 192

// One recording session per guild (a single table won't run two at once).
const sessions = new Map(); // guildId -> session

// ---- LLM provider registry (reference data) -------------------------------
// Mirrors Atelier-Harness's ProviderCredential shape: {id, api_type, base_url,
// key, models}. This process does not spawn the analyse pipeline — the webapp
// dashboard does, reading keys from recorder-bot/.env — so these tables exist
// only so /status can report what that run will see.
const PROVIDER_ENV_KEY = {
  anthropic: 'ANTHROPIC_API_KEY', openai: 'OPENAI_API_KEY',
  openrouter: 'OPENROUTER_API_KEY', groq: 'GROQ_API_KEY',
  deepseek: 'DEEPSEEK_API_KEY', google: 'GEMINI_API_KEY',
  minimax: 'MINIMAX_API_KEY',
  huggingface: 'HF_API_KEY', ollama: '', litellm: 'LITELLM_MASTER_KEY',
};
const PROVIDER_DEFAULT_BASE = {
  anthropic: '', openai: 'https://api.openai.com/v1',
  openrouter: 'https://openrouter.ai/api/v1', groq: 'https://api.groq.com/openai/v1',
  deepseek: 'https://api.deepseek.com/v1',
  google: 'https://generativelanguage.googleapis.com/v1beta/openai',
  minimax: 'https://api.minimax.io/v1',
  huggingface: 'https://router.huggingface.co/v1',
  ollama: 'http://localhost:11434/v1', litellm: 'http://localhost:4000/v1',
};
const PROVIDER_DEFAULT_MODEL = {
  anthropic: 'claude-sonnet-4-6', openai: 'gpt-4o-mini',
  openrouter: 'anthropic/claude-sonnet-4-6', groq: 'llama-3.3-70b-versatile',
  deepseek: 'deepseek-chat', google: 'gemini-2.0-flash',
  minimax: 'MiniMax-M3',
  huggingface: 'meta-llama/Llama-3.1-70B-Instruct',
  ollama: 'llama3.1:8b', litellm: 'gpt-4o-mini',
};
const KNOWN_PROVIDERS = Object.keys(PROVIDER_ENV_KEY);

// Provider config as the pipeline will actually see it.
//
// This process no longer spawns analyse/pipeline.py — the webapp dashboard's
// Process button does, reading keys from recorder-bot/.env. So there is no
// in-memory state worth holding here: /status reports the environment, which
// is the only thing downstream reads. The old llmState also carried
// cooldownUntil and lastError, which nothing ever wrote.
const DEFAULT_PROVIDER_ORDER = ['minimax', 'anthropic', 'openrouter', 'groq', 'google'];

function providerOrder() {
  const raw = (process.env.PROVIDERS || '').trim();
  if (!raw) return DEFAULT_PROVIDER_ORDER;
  return raw.split(',').map(x => x.trim()).filter(Boolean);
}

function llmGet(id) {
  return {
    key: process.env[PROVIDER_ENV_KEY[id]] || '',
    model: process.env[`PROVIDER_${id.toUpperCase()}_MODEL`] || PROVIDER_DEFAULT_MODEL[id] || '',
  };
}

function sanitize(name) {
  return (name || 'unknown').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40);
}

// ---- per-user track state --------------------------------------------------
// Each user gets a raw .pcm file we append to. `writtenMs` is how much audio
// (real + silence) has been written, i.e. the user's current position on the
// shared session clock.
function getUserTrack(session, member) {
  const userId = member.id;
  let t = session.tracks.get(userId);
  if (t) return t;
  const username = sanitize(member.user?.username || member.displayName || userId);
  const pcmPath = path.join(session.dir, `${userId}.pcm`);
  t = {
    userId,
    username,
    pcmPath,
    stream: fs.createWriteStream(pcmPath),
    writtenMs: 0,
    active: false, // currently subscribed to a speech burst?
  };
  session.tracks.set(userId, t);
  return t;
}

function writeSilence(track, ms) {
  if (ms <= 0) return;
  const bytes = Math.round(ms * BYTES_PER_MS) & ~3; // keep frame-aligned (4 bytes/frame)
  if (bytes <= 0) return;
  track.stream.write(Buffer.alloc(bytes));
  track.writtenMs += bytes / BYTES_PER_MS;
}

function subscribeUser(session, member) {
  const track = getUserTrack(session, member);
  if (track.active) return; // already capturing this burst
  track.active = true;
  console.log(`[voice] subscribed burst: ${track.username}`);

  const opusStream = session.connection.receiver.subscribe(member.id, {
    end: { behavior: EndBehaviorType.AfterSilence, duration: SILENCE_MS },
  });
  const decoder = new prism.opus.Decoder({
    rate: SAMPLE_RATE, channels: CHANNELS, frameSize: 960,
  });

  // Pad silence for the gap since this user last spoke, so the burst lands at
  // the correct absolute offset on the session clock.
  const burstStartMs = Date.now() - session.startedAt;
  writeSilence(track, burstStartMs - track.writtenMs);

  const pcm = opusStream.pipe(decoder);
  pcm.on('data', (chunk) => {
    track.stream.write(chunk);
    track.writtenMs += chunk.length / BYTES_PER_MS;
  });
  const done = () => { track.active = false; };
  pcm.on('end', done);
  pcm.on('error', (e) => { console.warn(`decode error (${track.username}):`, e.message); done(); });
  opusStream.on('error', (e) => { console.warn(`opus error (${track.username}):`, e.message); done(); });
}

// ---- consent collection ---------------------------------------------------
// Ask the given members for consent via DM. `force` re-asks even if a prior
// cross-session decision exists (used by /ask user:@someone).
async function askConsent(session, channel, members, { force = false } = {}) {
  const channelId = channel.id;
  if (!session.consent) session.consent = new Map();
  const state = session.consent;

  const targets = [];
  for (const member of members) {
    const userId = member.id;
    if (member.user.bot) continue;
    if (!force) {
      const prior = getPriorConsent(channelId, userId);
      if (prior === true)  { state.set(userId, 'accept');  continue; }
      if (prior === false) { state.set(userId, 'decline'); continue; }
    }
    targets.push({ userId, member });
  }

  const dmText = (m) =>
    `🎙️ **${m.displayName}**, you're being asked to consent to voice recording in ` +
    `**#${channel.name}** on **${channel.guild.name}**.\n\n` +
    `React with ✅ to be recorded, or ❌ to decline. ` +
    `No response in ${Math.round(CONSENT_TIMEOUT_MS / 1000)}s = decline. ` +
    `You can change your mind later with \`/consent accept\` or \`/consent deny\`.`;

  const collectors = [];
  for (const { userId, member } of targets) {
    state.set(userId, 'pending');
    try {
      const dm = await member.send({ content: dmText(member), fetchReply: true });
      await dm.react('✅').catch(() => {});
      await dm.react('❌').catch(() => {});
      const collector = dm.createReactionCollector({
        filter: (r, u) => !u.bot && (r.emoji.name === '✅' || r.emoji.name === '❌'),
        time: CONSENT_TIMEOUT_MS,
        max: 1,
      });
      collector.on('collect', (r) => {
        if (state.get(userId) !== 'pending') return;
        const accept = r.emoji.name === '✅';
        state.set(userId, accept ? 'accept' : 'decline');
        recordConsent(channelId, userId, accept);
      });
      collectors.push(collector);
    } catch (e) {
      console.warn(`[consent] DM failed for ${member.user.tag}: ${e.message}`);
      state.set(userId, 'decline');
      recordConsent(channelId, userId, false);
    }
  }

  await new Promise((resolve) => {
    const timer = setTimeout(resolve, CONSENT_TIMEOUT_MS + 500);
    Promise.all(collectors.map((c) => new Promise((r) => c.on('end', r))))
      .then(() => { clearTimeout(timer); resolve(); });
  });

  for (const { userId } of targets) {
    if (state.get(userId) === 'pending') {
      state.set(userId, 'timeout');
      recordConsent(channelId, userId, false);
    }
  }
}

// ---- finalize: pad all tracks to equal length, convert pcm -> flac ----------
async function finalize(session) {
  const endMs = Date.now() - session.startedAt;
  const tracks = [...session.tracks.values()].filter((t) =>
    !session.consentMode || session.consent?.get(t.userId) === 'accept'
  );

  // Close write streams and pad each track's tail to the session length.
  await Promise.all(tracks.map((t) => new Promise((res) => {
    writeSilence(t, endMs - t.writtenMs);
    t.stream.end(res);
  })));

  // Convert each raw PCM to FLAC, numbered for stable ordering.
  tracks.sort((a, b) => a.username.localeCompare(b.username));
  let i = 0;
  for (const t of tracks) {
    i += 1;
    const out = path.join(session.dir, `${String(i).padStart(2, '0')}-${t.username}-${t.userId}.flac`);
    await new Promise((res, rej) => {
      const ff = spawn('ffmpeg', [
        '-hide_banner', '-loglevel', 'error', '-y',
        '-f', 's16le', '-ar', String(SAMPLE_RATE), '-ac', String(CHANNELS),
        '-i', t.pcmPath, out,
      ]);
      ff.on('close', (code) => code === 0 ? res() : rej(new Error(`ffmpeg exit ${code}`)));
      ff.on('error', rej);
    });
    fs.unlinkSync(t.pcmPath); // drop the raw intermediate
  }
  // Mirror the mic-session convention: webapp/server.py session_summary() reads
  // meta.json for startedAt/endedAt; without it, Discord sessions fall back to
  // the directory name's wall clock and have no endedAt at all.
  const meta = {
    source: 'discord',
    startedAt: new Date(session.startedAt).toISOString(),
    endedAt: new Date(session.startedAt + endMs).toISOString(),
    inviterId: session.inviterId,
  };
  fs.writeFileSync(path.join(session.dir, 'meta.json'), JSON.stringify(meta, null, 2));
  return { dir: session.dir, count: tracks.length, durationMs: endMs };
}

// ---- commands --------------------------------------------------------------
const commands = [
  new SlashCommandBuilder().setName('join')
    .setDescription('Start recording just you in your voice channel. Use /ask to add others.')
    .toJSON(),
  new SlashCommandBuilder().setName('ask')
    .setDescription('Ask for recording consent via DM: one person, or everyone in the channel.')
    .addUserOption(o => o.setName('user')
      .setDescription('Ask just this person (omit to ask everyone present).')
      .setRequired(false))
    .toJSON(),
  new SlashCommandBuilder().setName('stop')
    .setDescription('Stop recording and finalize the per-player tracks.')
    .toJSON(),
  new SlashCommandBuilder().setName('status')
    .setDescription('Show current LLM provider order and key presence.')
    .toJSON(),
  new SlashCommandBuilder().setName('consent')
    .setDescription('Manage your recording consent for this channel.')
    .addStringOption(o => o.setName('action')
      .setDescription('accept / deny / status').setRequired(true)
      .addChoices(
        { name: 'accept', value: 'accept' },
        { name: 'deny',   value: 'deny' },
        { name: 'status', value: 'status' },
      )).toJSON(),
];

async function registerCommands() {
  const rest = new REST({ version: '10' }).setToken(TOKEN);
  if (GUILD_ID) {
    await rest.put(Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID), { body: commands });
    console.log(`Registered guild commands on ${GUILD_ID} (instant).`);
  } else {
    await rest.put(Routes.applicationCommands(CLIENT_ID), { body: commands });
    console.log('Registered global commands (may take up to ~1h to appear).');
  }
}

// ---- bot -------------------------------------------------------------------
const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
});

client.once(Events.ClientReady, (c) => console.log(`Logged in as ${c.user.tag}`));
client.on(Events.Error, (e) => console.error('Client error (non-fatal):', e.message));

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  const guildId = interaction.guildId;

  if (interaction.commandName === 'join') {
    const channel = interaction.member?.voice?.channel;
    if (!channel) return interaction.reply({ content: 'Join a voice channel first, then run `/join`.', ephemeral: true });
    if (sessions.has(guildId)) return interaction.reply({ content: 'Already recording. Use `/stop` first.', ephemeral: true });

    // Voice connect can take longer than Discord's 3s interaction window, so ack
    // now (defer) and edit the reply later — otherwise the token dies and the
    // late reply throws an unhandled error that crashes the process.
    await interaction.deferReply();

    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const dir = path.join(OUTPUT_DIR, stamp);
    fs.mkdirSync(dir, { recursive: true });

    const connection = joinVoiceChannel({
      channelId: channel.id,
      guildId,
      adapterCreator: interaction.guild.voiceAdapterCreator,
      selfDeaf: false, // MUST be false to receive audio
      selfMute: true,
    });

    // ponytail: state logging stays — voice connect is the flaky part; this is
    // how we see where it stalls (signalling/connecting/ready) when it fails.
    connection.on('stateChange', (o, n) => console.log(`[voice] ${o.status} -> ${n.status}`));
    connection.on('error', (e) => console.warn('[voice] error:', e.message));

    try {
      await entersState(connection, VoiceConnectionStatus.Ready, 20_000);
    } catch (e) {
      connection.destroy();
      return interaction.editReply(`Failed to connect to voice: ${e.message}`);
    }

    // Solo by default: only the inviter is consented. /ask brings in others.
    const session = {
      guildId, dir, connection, startedAt: Date.now(), tracks: new Map(),
      consentMode: true, consent: new Map([[interaction.user.id, 'accept']]),
      inviterId: interaction.user.id,
      askAll: false, // true after any resolved /ask; gates late-joiner auto-DMs
    };
    sessions.set(guildId, session);

    // Subscribe whenever anyone starts speaking — gated on consent.
    connection.receiver.speaking.on('start', (userId) => {
      const decision = session.consent.get(userId);
      console.log(`[voice] speaking: ${userId} consent=${decision ?? 'none'}`);
      if (decision !== 'accept') return;
      const member = channel.members.get(userId);
      if (member && !member.user.bot) subscribeUser(session, member);
    });

    console.log(`Recording -> ${dir} (solo: ${interaction.user.tag})`);
    return interaction.editReply(
      `🔴 Recording **#${channel.name}** — **just you** for now. ` +
      'Use `/ask user:@someone` or `/ask` (everyone here) to invite others. `/stop` when done.'
    );
  }

  if (interaction.commandName === 'ask') {
    const session = sessions.get(guildId);
    if (!session) return interaction.reply({ content: 'Not recording. Use `/join` first.', ephemeral: true });
    const channel = interaction.guild.channels.cache.get(session.connection.joinConfig.channelId);
    if (!channel) return interaction.reply({ content: 'Recorded channel not found.', ephemeral: true });

    const target = interaction.options.getUser('user');
    await interaction.deferReply(); // askConsent can block up to CONSENT_TIMEOUT_MS

    if (target) {
      const member = channel.members.get(target.id);
      if (!member) return interaction.editReply(`**${target.username}** isn't in **#${channel.name}**.`);
      if (member.user.bot) return interaction.editReply('Bots don\'t need consent.');
      session.askAll = true; // any resolved /ask enables auto-DM for later joiners too
      await askConsent(session, channel, [member], { force: true });
      const v = session.consent.get(target.id);
      return interaction.editReply(v === 'accept'
        ? `✅ **${member.displayName}** consented and is being recorded.`
        : `❌ **${member.displayName}** ${v === 'timeout' ? 'didn\'t respond' : 'declined'} — not recorded.`);
    }

    session.askAll = true; // from now on, late joiners get auto-DM'd too
    const members = [...channel.members.values()].filter((m) => !m.user.bot && !session.consent.has(m.id));
    await askConsent(session, channel, members);
    let yes = 0, no = 0;
    for (const v of session.consent.values()) v === 'accept' ? yes++ : no++;
    return interaction.editReply(
      `📨 Asked everyone in **#${channel.name}**. **${yes}** consented, **${no}** declined/no answer. ` +
      'Only consenting members are recorded.'
    );
  }

  if (interaction.commandName === 'stop') {
    const session = sessions.get(guildId);
    if (!session) return interaction.reply({ content: 'Not recording.', ephemeral: true });
    sessions.delete(guildId);
    await interaction.deferReply();
    try {
      session.connection.destroy();

      if (session.consentMode && session.consent) {
        const asked = [...session.consent.keys()];
        const audit = {
          channelId: session.connection.joinConfig.channelId,
          startedAt: new Date(session.startedAt).toISOString(),
          asked,
          consented: asked.filter((u) => session.consent.get(u) === 'accept'),
          declined:  asked.filter((u) => session.consent.get(u) === 'decline'),
          timedOut:  asked.filter((u) => session.consent.get(u) === 'timeout'),
        };
        fs.writeFileSync(path.join(session.dir, 'consent.json'), JSON.stringify(audit, null, 2));
      }

      const { dir, count, durationMs } = await finalize(session);
      const mins = (durationMs / 60000).toFixed(1);
      console.log(`Finalized ${count} track(s) in ${dir}`);
      // Transcription is intentional, not automatic — it kept failing silently
      // when triggered from /stop. Process it from the session dashboard instead.
      return interaction.editReply(
        `⏹️ Stopped. **${count}** track(s), ~${mins} min, saved to \`${path.basename(dir)}\`. ` +
        'Transcribe it from the session dashboard when you\'re ready.'
      );
    } catch (e) {
      console.error('finalize error:', e);
      return interaction.editReply(`Stopped, but finalize hit an error: ${e.message}. Raw .pcm may remain in the session folder.`);
    }
  }

  if (interaction.commandName === 'status') {
    const order = providerOrder();
    const lines = [
      `**Provider order:** \`${order.join(' → ')}\``,
      '_Read from the environment the pipeline runs with. Set keys in `recorder-bot/.env`; summarising is started from the dashboard, not from Discord._',
    ];
    for (const id of KNOWN_PROVIDERS) {
      const s2 = llmGet(id);
      const hasKey = !!s2.key || id === 'ollama';
      const pos = order.indexOf(id);
      lines.push(
        `• \`${id}\` [${pos >= 0 ? `#${pos + 1}` : '—'}] key=${hasKey ? '✅' : '❌'} model=\`${s2.model}\``
      );
    }
    return interaction.reply({ content: lines.join('\n'), ephemeral: true });
  }

  if (interaction.commandName === 'consent') {
    const action = interaction.options.getString('action', true);
    const channel = interaction.member?.voice?.channel;
    const session = sessions.get(guildId);

    if (action === 'status') {
      // Look up the prior against the recorded channel, not wherever the user
      // happens to be sitting right now — otherwise hopping to a side channel
      // mid-session makes /consent status report a different channel's decision.
      const lookupId = session?.connection.joinConfig.channelId ?? channel?.id;
      const prior = lookupId ? getPriorConsent(lookupId, interaction.user.id) : null;
      const live = session?.consent?.get(interaction.user.id) ?? null;
      const txt = (prior === null && live === null)
        ? '🟡 No prior decision for you in this channel.'
        : `📋 Cross-session: **${prior === null ? 'none' : prior ? 'accept' : 'decline'}**.` +
          (live ? ` This session: **${live}**.` : '');
      return interaction.reply({ content: txt, ephemeral: true });
    }

    if (!session) return interaction.reply({ content: 'No active recording session here.', ephemeral: true });
    if (!channel || channel.id !== session.connection.joinConfig.channelId) {
      return interaction.reply({ content: 'You must be in the recorded voice channel.', ephemeral: true });
    }
    const userId = interaction.user.id;
    if (action === 'accept') {
      session.consent.set(userId, 'accept');
      recordConsent(channel.id, userId, true);
      return interaction.reply({ content: '✅ Consent recorded. You are being recorded.', ephemeral: true });
    }
    if (action === 'deny') {
      session.consent.set(userId, 'decline');
      recordConsent(channel.id, userId, false);
      return interaction.reply({ content: '❌ Consent declined. You will not be recorded.', ephemeral: true });
    }
  }
});

// ---- boot ------------------------------------------------------------------
// ponytail: one tiny self-check, runnable via `node index.js --self-check`.
// (Defined at the top of the file, ahead of the FATAL guard, so it runs
// without a token. Tests store I/O and the finalize filter.)

client.on(Events.VoiceStateUpdate, (oldS, newS) => {
  if (oldS.channelId || !newS.channelId) return; // only fresh joins
  const session = sessions.get(newS.guild.id);
  if (!session) return;
  if (newS.channelId !== session.connection.joinConfig.channelId) return;
  if (session.consent.has(newS.id)) return;
  const prior = getPriorConsent(newS.channelId, newS.id);
  if (prior !== null) {
    session.consent.set(newS.id, prior ? 'accept' : 'decline');
    return;
  }
  // Solo session: late joiners stay unrecorded until the GM /ask's them.
  if (!session.askAll) return;
  const channel = newS.guild.channels.cache.get(newS.channelId);
  if (!channel || !newS.member) return;
  askConsent(session, channel, [newS.member]);
});

(async () => {
  await registerCommands();
  if (process.argv.includes('--register-only')) { console.log('Done (register-only).'); process.exit(0); }
  await client.login(TOKEN);
})().catch((e) => { console.error(e); process.exit(1); });

// Best-effort finalize on shutdown so a Ctrl-C / container stop mid-session
// doesn't lose what was captured.
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    console.log(`${sig} received — finalizing open sessions...`);
    for (const session of sessions.values()) {
      try { session.connection.destroy(); await finalize(session); } catch (e) { console.error(e); }
    }
    process.exit(0);
  });
}
