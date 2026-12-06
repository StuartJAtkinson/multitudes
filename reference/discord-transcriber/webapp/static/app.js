const listView = document.getElementById('list-view');
const detailView = document.getElementById('detail-view');
const tbody = document.querySelector('#session-table tbody');
const emptyHint = document.getElementById('empty-hint');
let pollTimer = null;
let currentDetailId = null;

const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

function canTranscribe(s) { return s.transcribeState === 'idle' || s.transcribeState === 'error'; }
function canSummarise(s) { return s.transcribeState === 'done' && (s.analyseState === 'idle' || s.analyseState === 'error'); }
// Clean is independent of every other step — it doesn't need a transcript to
// exist, so it's available as soon as the session has audio tracks.
function canClean(s) { return s.cleanState === 'idle' || s.cleanState === 'error'; }
function anyRunning(s) { return s.transcribeState === 'running' || s.analyseState === 'running' || s.cleanState === 'running'; }
function isRunning(s) { return anyRunning(s); }

function fmtClock(iso) {
  if (!iso) return '?';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '?';
  const pad = n => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function fmtDateLong(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()} ${fmtClock(iso)}`;
}
// Seconds from t=0 -> HH:MM:SS, same as fmt_ts in merge_transcripts.py.
// ponytail: wraps past 24h, no session runs that long.
function fmtElapsed(sec) { return new Date(Math.round(sec || 0) * 1000).toISOString().slice(11, 19); }
function isoToLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function localInputToIso(value) {
  if (!value) return null;
  const d = new Date(value);
  return isNaN(d.getTime()) ? null : d.toISOString();
}

// Date gutter: a Year/Month/Day cell on the left spans every row that shares
// the key, and its label sits rotated 90° so a single column holds a long
// string without taking width. Card-collection's Printings table is exactly
// this — see app/index.html:SetList() — and the rowspan pattern is the part
// worth borrowing. Each pipeline step gets its own column (STEPS / stepCell).
async function loadSessions() {
  const res = await fetch('/api/sessions');
  const sessions = await res.json();
  tbody.innerHTML = '';
  emptyHint.hidden = sessions.length > 0;

  // Gutter groups by codeAt (the directory name, "2026-07-23T21-28-49"), NOT by
  // startedAt. The row pill uses startedAt (which the user can override for the
  // VTT/DDB chat window) but the table is "what was recorded and when", which
  // is what the id already says.
  const spans = { year: new Map(), month: new Map(), day: new Map() };
  for (const s of sessions) {
    const d = s.codeAt ? new Date(s.codeAt) : null;
    if (!d || isNaN(d.getTime())) continue;
    const y = String(d.getFullYear());
    const m = `${y}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const day = `${m}-${String(d.getDate()).padStart(2, '0')}`;
    spans.year.set(y, (spans.year.get(y) || 0) + 1);
    spans.month.set(m, (spans.month.get(m) || 0) + 1);
    spans.day.set(day, (spans.day.get(day) || 0) + 1);
  }
  const seen = { year: new Set(), month: new Set(), day: new Set() };
  const gutterCell = (key, label, spanMap, seenSet) => {
    if (seenSet.has(key)) return '';
    seenSet.add(key);
    return `<td rowspan="${spanMap.get(key) || 1}" class="col-date"><div class="gutter-label">${label}</div></td>`;
  };

  for (const s of sessions) {
    const tr = document.createElement('tr');
    const codeD = s.codeAt ? new Date(s.codeAt) : null;
    const codeValid = codeD && !isNaN(codeD.getTime());
    const timeCell = codeValid ? `<td class="col-when">${fmtClock(s.codeAt)}</td>` : '';
    let dateCells = '';
    if (codeValid) {
      const y = String(codeD.getFullYear());
      const m = `${y}-${String(codeD.getMonth() + 1).padStart(2, '0')}`;
      const day = `${m}-${String(codeD.getDate()).padStart(2, '0')}`;
      dateCells =
        gutterCell(y, y, spans.year, seen.year) +
        gutterCell(m, MONTHS[codeD.getMonth()], spans.month, seen.month) +
        gutterCell(day, String(codeD.getDate()), spans.day, seen.day);
    } else {
      dateCells = `<td colspan="3" class="col-date col-date-unknown"><div class="gutter-label">?</div></td>`;
    }

    tr.innerHTML = `
      ${dateCells}
      ${timeCell}
      <td class="col-session">
        <button class="session-link" title="Open session detail">${escapeHtml(s.id)}</button>
        <span class="source-tag">${s.source === 'mic' ? 'mic' : 'discord'}</span>
      </td>
      <td class="col-capture">${renderCapture(s)}</td>
      <td class="col-window">${renderWindow(s)}</td>
      ${stepCell('clean', s)}
      ${stepCell('transcribe', s)}
      ${stepCell('vtt', s)}
      ${stepCell('analyse', s)}
    `;

    tr.querySelector('.session-link').addEventListener('click', () => showDetail(s.id));
    wireActions(tr, s);
    wireWindow(tr, s);
    wireCapture(tr, s);
    tbody.appendChild(tr);
  }

  clearTimeout(pollTimer);
  if (sessions.some(anyRunning) || (currentDetailId && !detailView.hidden)) {
    pollTimer = setTimeout(() => {
      loadSessions();
      if (currentDetailId && !detailView.hidden) showDetail(currentDetailId);
    }, 5000);
  }
}

/* Split vs app is the difference between speaker attribution being ground truth
   and being guesswork, so it gets its own column rather than being buried in
   the track count. "single" is an inference the server refuses to resolve —
   one track is either a solo split session or an unlabelled whole-app capture
   — so it's clickable to say which. */
const CAPTURE_MODES = {
  split:  { label: 'split',  cls: 'cap-split',  title: 'One FLAC per speaker — attribution is ground truth' },
  app:    { label: 'app',    cls: 'cap-app',    title: 'Whole-app mixed capture — no per-speaker attribution' },
  mic:    { label: 'mic',    cls: 'cap-mic',    title: 'Local microphone session' },
  single: { label: 'single?', cls: 'cap-single', title: 'One track — click to say whether this was split or whole-app' },
  none:   { label: '—',      cls: 'cap-none',   title: 'No audio tracks' },
};
const CAPTURE_CYCLE = ['split', 'app', 'mic'];

function renderCapture(s) {
  const m = CAPTURE_MODES[s.captureMode] || CAPTURE_MODES.none;
  if (s.captureMode === 'none') return `<span class="cap ${m.cls}" title="${m.title}">${m.label}</span>`;
  return `<button class="cap cap-btn ${m.cls}" title="${m.title} (click to change)">${m.label}</button>`;
}

function wireCapture(tr, s) {
  const btn = tr.querySelector('.cap-btn');
  if (!btn) return;
  btn.addEventListener('click', async () => {
    const i = CAPTURE_CYCLE.indexOf(s.captureMode);
    const next = CAPTURE_CYCLE[(i + 1) % CAPTURE_CYCLE.length];
    btn.disabled = true;
    await fetch(`/api/sessions/${s.id}/meta`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ captureMode: next }),
    });
    loadSessions();
  });
}

function renderWindow(s) {
  const a = fmtClock(s.startedAt);
  const b = fmtClock(s.endedAt);
  const both = (s.startedAt || s.endedAt)
    ? `<button class="window-edit" title="Click to edit">${a} &rarr; ${b}</button>`
    : `<button class="window-edit window-edit-missing">set start / end</button>`;
  return both;
}

/* One column per step, and the button lives IN that step's column on the rows
   where it hasn't been done yet — the same shape as card-collection's
   DraftCell, which puts Draft in the booster column beside the pack it opens
   rather than in an actions lane of its own. Three answers per cell, exactly
   like DraftCell: a step you can run gets a button, a step you can't run yet
   says why in one quiet word, a step already done gets a tick. */
const STEPS = {
  clean: {
    label: 'Clean', endpoint: 'clean',
    state: s => s.cleanState, error: s => s.cleanError,
    can: canClean,
    title: 'Gate low-level noise on every track',
    blocked: () => null,   // clean never waits on anything: it only needs audio
  },
  transcribe: {
    label: 'Transcribe', endpoint: 'transcribe',
    state: s => s.transcribeState, error: s => s.transcribeError,
    can: canTranscribe,
    title: 'Run WhisperX over the tracks',
    blocked: () => null,
  },
  vtt: {
    label: 'Pull log', endpoint: 'vtt',
    state: s => s.vttState, error: s => s.vttError,
    can: s => s.vttState === 'idle' || s.vttState === 'error',
    title: 'Clip the VTT chat log to this session window',
    blocked: s => s.startedAt ? null : 'no window',
    // A pull that succeeded with zero events means the window is wrong, not
    // that the step failed — say so instead of showing a bare tick.
    doneLabel: s => s.vttCount === 0 ? '0 events' : (s.vttCount != null ? `${s.vttCount}` : '✓'),
  },
  analyse: {
    label: 'Summarise', endpoint: 'summarise',
    state: s => s.analyseState, error: s => s.analyseError,
    can: canSummarise,
    title: 'Run the LLM summary pipeline',
    blocked: s => s.transcribeState === 'done' ? null : 'needs transcript',
  },
};

function stepCell(key, s) {
  const step = STEPS[key];
  const state = step.state(s);
  const err = step.error(s);
  if (state === 'running')
    return `<td class="col-step"><span class="step-running">⏳ running…</span></td>`;
  if (step.can(s)) {
    // An errored step still offers the button — that IS the retry — but says so,
    // with the first line of the failure on hover.
    const retry = state === 'error';
    return `<td class="col-step">
      <button class="step-btn step-${key}${retry ? ' step-retry' : ''}"
        data-step="${key}" title="${escapeHtml(retry ? (err || '').split('\n')[0] : step.title)}"
        >${retry ? '↻ Retry' : '▶ ' + step.label}</button></td>`;
  }
  const why = step.blocked(s);
  if (why) return `<td class="col-step"><span class="step-blocked">${why}</span></td>`;
  const done = step.doneLabel ? step.doneLabel(s) : '✓';
  const zero = done === '0 events';
  return `<td class="col-step"><span class="step-done${zero ? ' step-zero' : ''}"
    title="${step.label} done">${done}</span></td>`;
}

function wireActions(tr, s) {
  for (const btn of tr.querySelectorAll('.step-btn')) {
    btn.addEventListener('click', async () => {
      btn.disabled = true;   // the job is async; a second click would 409
      await fetch(`/api/sessions/${s.id}/${STEPS[btn.dataset.step].endpoint}`, { method: 'POST' });
      loadSessions();
    });
  }
}

// Window editor: clicking the "14:02 → 16:47" pill swaps it for two
// datetime-local inputs + Save/Cancel. Commits to /api/sessions/<id>/meta, which
// is also the source of truth for the VTT/DDB chat-pull window.
function wireWindow(tr, s) {
  const cell = tr.querySelector('.col-window');
  const btn = cell.querySelector('.window-edit');
  btn.addEventListener('click', () => {
    cell.innerHTML = `
      <div class="window-edit-fields">
        <input type="datetime-local" class="win-start" value="${isoToLocalInput(s.startedAt)}">
        <input type="datetime-local" class="win-end" value="${isoToLocalInput(s.endedAt)}">
        <button class="win-save">Save</button>
        <button class="win-cancel">×</button>
      </div>`;
    cell.querySelector('.win-save').addEventListener('click', async () => {
      const startedAt = localInputToIso(cell.querySelector('.win-start').value);
      const endedAt = localInputToIso(cell.querySelector('.win-end').value);
      await fetch(`/api/sessions/${s.id}/meta`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ startedAt, endedAt }),
      });
      loadSessions();
    });
    cell.querySelector('.win-cancel').addEventListener('click', () => loadSessions());
  });
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str || '';
  return div.innerHTML;
}

async function showDetail(id) {
  const res = await fetch(`/api/sessions/${id}`);
  if (!res.ok) return;
  const s = await res.json();
  currentDetailId = id;
  listView.hidden = true;
  detailView.hidden = false;

  document.getElementById('detail-title').textContent = id;
  const mark = (name, state) =>
    `${{ done: '✓', running: '⏳', error: '⚠' }[state] || '●'} ${name}`;
  document.getElementById('detail-status').textContent = [
    mark('Clean', s.cleanState),
    mark('Transcribe', s.transcribeState),
    mark('Summarise', s.analyseState),
  ].join('   ');

  const transcribeBtn = document.getElementById('transcribe-btn');
  transcribeBtn.hidden = !canTranscribe(s);
  transcribeBtn.onclick = async () => {
    await fetch(`/api/sessions/${id}/transcribe`, { method: 'POST' });
    showDetail(id);
  };

  const summariseBtn = document.getElementById('summarise-btn');
  summariseBtn.hidden = !canSummarise(s);
  summariseBtn.onclick = async () => {
    await fetch(`/api/sessions/${id}/summarise`, { method: 'POST' });
    showDetail(id);
  };

  document.getElementById('detail-summary').innerHTML = s.summary
    ? `<h3>Summary</h3><p>${escapeHtml(s.summary.summary)}</p>`
    : '';

  const events = s.summary && s.summary.events;
  document.getElementById('detail-timeline').innerHTML = events && events.length
    ? '<h3>Timeline</h3><ol class="timeline">' +
      events.map((e) => `<li><strong>${escapeHtml(e.time)}</strong> — ${escapeHtml(e.description)}</li>`).join('') +
      '</ol>'
    : '';

  document.getElementById('detail-tracks').innerHTML = s.tracks.length
    ? '<h3>Speakers</h3>' + s.tracks.map((t) =>
        `<div class="track"><span>${escapeHtml(t)}</span><audio controls src="/api/sessions/${id}/audio/${t}"></audio></div>`
      ).join('')
    : '';

  const segments = s.transcript && s.transcript.segments;
  document.getElementById('detail-transcript').innerHTML = segments && segments.length
    ? '<h3>Transcript</h3>' + segments.map((seg) =>
        `<p><strong>[${fmtElapsed(seg.start)}] ${escapeHtml(seg.speaker)}:</strong> ${escapeHtml(seg.text)}</p>`
      ).join('')
    : '<h3>Transcript</h3><p><em>Not transcribed yet.</em></p>';

  clearTimeout(pollTimer);
  if (isRunning(s)) {
    pollTimer = setTimeout(() => showDetail(id), 5000);
  }
}

document.getElementById('back-btn').addEventListener('click', () => {
  currentDetailId = null;
  detailView.hidden = true;
  listView.hidden = false;
  loadSessions();
});

// ---- standalone mic recording ----
let mediaRecorder = null;
let currentMicId = null;
let recTimerInterval = null;
let recStartTime = 0;
const recordBtn = document.getElementById('record-btn');
const recordTimerEl = document.getElementById('record-timer');

recordBtn.addEventListener('click', async () => {
  if (mediaRecorder && mediaRecorder.state === 'recording') {
    recordBtn.disabled = true; // re-enabled in onstop, once fully stopped
    mediaRecorder.stop();
    return;
  }

  // Disabled buttons don't fire click events, so this closes the double-click
  // race: a second click while getUserMedia/mic-start is still pending used to
  // spawn a second, untracked MediaRecorder that "Stop" could never reach.
  recordBtn.disabled = true;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const startRes = await fetch('/api/mic/start', { method: 'POST' });
    const { id } = await startRes.json();
    currentMicId = id;

    mediaRecorder = new MediaRecorder(stream, { mimeType: 'audio/webm;codecs=opus' });
    mediaRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) fetch(`/api/mic/chunk/${currentMicId}`, { method: 'POST', body: e.data });
    };
    mediaRecorder.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      clearInterval(recTimerInterval);
      recordTimerEl.textContent = '';
      recordBtn.textContent = 'Record my mic';
      await fetch(`/api/mic/stop/${currentMicId}`, { method: 'POST' });
      recordBtn.disabled = false;
      loadSessions();
    };

    mediaRecorder.start(3000); // 3s chunks uploaded as they're captured, so a crash loses at most 3s
    recStartTime = Date.now();
    recTimerInterval = setInterval(() => {
      recordTimerEl.textContent = fmtElapsed((Date.now() - recStartTime) / 1000);
    }, 1000);
    recordBtn.textContent = 'Stop recording';
    recordBtn.disabled = false;
  } catch (e) {
    console.error('mic start failed:', e);
    recordBtn.disabled = false;
  }
});

// The column-header action: one whole chat log, clipped into every session's
// own window. Per-row buttons do the same for a single row.
document.getElementById('vtt-pull-all').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  btn.textContent = 'pulling…';
  try {
    await fetch('/api/vtt/pull-all', { method: 'POST' });
  } finally {
    btn.disabled = false;
    btn.textContent = 'pull all';
    loadSessions();
  }
});

loadSessions();
