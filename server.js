const express = require('express');
const path = require('path');
const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');
const Planner = require('./public/planner');

const PORT = process.env.PORT || 3000;
const SUPABASE_URL = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
const SUPABASE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
const AGENDA_ID = process.env.AGENDA_ID || 'agenda';
const TABLE = 'planner_state';

const AUTHORS = ['Monica', 'Giulia'];
const TYPES = ['uscita', 'video', 'idea', 'creare'];
const DONE_TYPES = ['idea', 'creare']; // si possono spuntare come fatte
const STAGES = ['idea', 'testo', 'voce', 'montaggio', 'programmato', 'pubblicato']; // fasi della bacheca
const BANK_KINDS = ['titolo', 'frase'];

/* Ogni chiamata a Supabase ha un tempo massimo: se Supabase non risponde, la richiesta finisce con un errore
   invece di restare appesa per sempre (e bloccare in coda tutte le modifiche dopo). */
const DB_TIMEOUT_MS = Number(process.env.DB_TIMEOUT_MS) || 10000;
function fetchWithTimeout(url, opts) {
  const o = Object.assign({}, opts);
  const t = AbortSignal.timeout(DB_TIMEOUT_MS);
  o.signal = o.signal && AbortSignal.any ? AbortSignal.any([o.signal, t]) : t;
  return fetch(url, o);
}

const supabase = SUPABASE_URL && SUPABASE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: fetchWithTimeout }
    })
  : null;

if (!supabase) {
  console.warn('ATTENZIONE: SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY mancanti. I dati restano solo in memoria e si perdono al riavvio.');
}

let memoryState = { notes: [], series: [], bank: [], sent: {} };

/* Spiega in italiano gli errori più comuni di Supabase */
function describe(err) {
  const msg = (err && (err.message || err.hint || err.details)) || String(err);
  const code = err && err.code;
  if (code === '42501' || /row-level security|permission denied/i.test(msg)) {
    return 'Chiave sbagliata: in SUPABASE_SERVICE_ROLE_KEY serve la Secret key (sb_secret_…) o la service_role, non la publishable/anon.';
  }
  if (code === '42P01' || code === 'PGRST205' || /does not exist|could not find the table/i.test(msg)) {
    return 'Tabella planner_state non trovata: esegui supabase.sql nel SQL Editor di Supabase.';
  }
  if (/invalid api key|jwt|unauthorized|401/i.test(msg)) {
    return 'Chiave non valida: ricopia SUPABASE_SERVICE_ROLE_KEY da Supabase (Project Settings → API Keys).';
  }
  if (/abort|timeout|timed out/i.test(msg) || (err && (err.name === 'TimeoutError' || err.name === 'AbortError'))) {
    return 'Supabase non ha risposto in tempo: riprova tra poco (se capita spesso, controlla che il progetto Supabase non sia in pausa).';
  }
  if (/fetch failed|ENOTFOUND|getaddrinfo|invalid url/i.test(msg)) {
    return 'Indirizzo Supabase non raggiungibile: controlla SUPABASE_URL (https://xxxx.supabase.co, senza / finale).';
  }
  return msg;
}

/* ---------- Lettura / scrittura di tutti i dati ---------- */
function normalize(data) {
  const d = data && typeof data === 'object' ? data : {};
  return {
    notes: Array.isArray(d.notes) ? d.notes : [],
    series: Array.isArray(d.series) ? d.series : [],
    bank: Array.isArray(d.bank) ? d.bank : [],
    sent: d.sent && typeof d.sent === 'object' && !Array.isArray(d.sent) ? d.sent : {} // promemoria WhatsApp già inviati
  };
}

async function readState() {
  if (!supabase) return normalize(memoryState);
  const { data, error } = await supabase.from(TABLE).select('data').eq('id', AGENDA_ID).maybeSingle();
  if (error) throw error;
  return normalize(data && data.data);
}

async function writeState(state) {
  const clean = Object.assign({ version: 3 }, normalize(state));
  if (!supabase) { memoryState = clean; return; }
  const { error } = await supabase
    .from(TABLE)
    .upsert({ id: AGENDA_ID, data: clean, updated_at: new Date().toISOString() }, { onConflict: 'id' });
  if (error) throw error;
}

/* Le modifiche passano una alla volta, così due persone che scrivono insieme non si cancellano a vicenda */
let queue = Promise.resolve();
function exclusive(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

function isDate(v) { return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v); }
function isTime(v) { return typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v); }
function clip(v, n) { return typeof v === 'string' ? v.trim().slice(0, n) : ''; }
function intIn(v, min, max) {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : NaN;
}
function editorOf(input, fallback) { return AUTHORS.includes(input && input.editor) ? input.editor : fallback; }

/* ---------- Controlli dei dati in arrivo ---------- */
function cleanNote(input, base) {
  const src = Object.assign({}, base || {}, input || {});
  const now = new Date().toISOString();
  const note = {
    id: base ? base.id : crypto.randomUUID(),
    date: src.date,
    time: src.time ? src.time : '',
    type: src.type,
    title: clip(src.title, 200),
    text: clip(src.text, 5000),
    link: clip(src.link, 500),
    author: src.author,
    done: DONE_TYPES.includes(src.type) ? Boolean(src.done) : false,
    stage: src.stage || '',
    series: clip(src.series, 60),
    episode: intIn(src.episode, 1, 99),
    assignee: src.assignee || '',
    plan: clip(src.plan, 40),
    createdAt: base ? base.createdAt : now,
    updatedAt: now,
    updatedBy: editorOf(input, src.author)
  };
  if (!isDate(note.date)) return { error: 'Data mancante o non valida' };
  if (note.time && !isTime(note.time)) return { error: 'Ora non valida' };
  if (!TYPES.includes(note.type)) return { error: 'Tipo di nota non valido' };
  if (!AUTHORS.includes(note.author)) return { error: 'Autore non valido' };
  if (note.stage && !STAGES.includes(note.stage)) return { error: 'Fase non valida' };
  if (note.assignee && !AUTHORS.includes(note.assignee)) return { error: 'Persona assegnata non valida' };
  if (Number.isNaN(note.episode)) return { error: 'Numero di episodio non valido (1-99)' };
  if (!note.title && !note.text) return { error: 'Scrivi almeno un titolo o un testo' };
  if (note.link && !/^https?:\/\//i.test(note.link)) note.link = 'https://' + note.link;
  return { item: note };
}

/* spostamenti fatti a mano sugli episodi di un video lungo: { "3": 1 } = l'Ep. 3 un giorno più tardi del previsto */
function cleanPauses(p) {
  const out = {};
  if (p && typeof p === 'object') {
    for (const [k, v] of Object.entries(p)) {
      const kk = Number(k), vv = Number(v);
      if (Number.isInteger(kk) && kk >= 1 && kk <= 30 && Number.isInteger(vv) && vv >= -60 && vv <= 60 && vv !== 0) out[kk] = vv;
    }
  }
  return out;
}

function cleanSeries(input, base) {
  const src = Object.assign({}, base || {}, input || {});
  const now = new Date().toISOString();
  const s = {
    id: base ? base.id : crypto.randomUUID(),
    name: clip(src.name, 120),
    episodes: intIn(src.episodes, 1, 30) || 7,
    notes: clip(src.notes, 1000),
    archived: Boolean(src.archived),
    author: AUTHORS.includes(src.author) ? src.author : editorOf(input, AUTHORS[0]),
    // "lungo" = video lungo da cui nasce una miniserie a puntate
    kind: src.kind === 'lungo' ? 'lungo' : 'miniserie',
    // per un video lungo: "miniserie" = episodi uniti di una miniserie delle 21 (niente episodi dopo),
    // "diretto" = storia completa che poi diventa una miniserie alle 13
    origin: src.kind === 'lungo' ? (src.origin === 'diretto' || (!src.origin && !src.source) ? 'diretto' : 'miniserie') : '',
    source: clip(src.source, 60),
    longDate: src.longDate || '',
    longTime: src.longTime || '',
    after: intIn(src.after, 0, 30),
    every: intIn(src.every, 1, 14),
    partsTime: src.partsTime || '',
    assignee: src.assignee || '',
    pauses: cleanPauses(src.pauses),
    createdAt: base ? base.createdAt : now,
    updatedAt: now
  };
  if (!s.name) return { error: s.kind === 'lungo' ? 'Scrivi il titolo del video lungo' : 'Dai un nome alla miniserie' };
  if (s.kind === 'lungo') {
    if (!isDate(s.longDate)) return { error: 'Data di uscita del video lungo mancante' };
    if (s.longTime && !isTime(s.longTime)) return { error: 'Ora del video lungo non valida' };
    if (s.partsTime && !isTime(s.partsTime)) return { error: 'Ora degli episodi non valida' };
    if (Number.isNaN(s.after) || Number.isNaN(s.every)) return { error: 'Giorni non validi' };
    if (s.after === null) s.after = 3;
    if (s.every === null) s.every = 1;
    if (s.assignee && !AUTHORS.includes(s.assignee)) return { error: 'Persona non valida' };
  }
  if (Number.isNaN(intIn(src.episodes, 1, 30))) return { error: 'Numero di episodi non valido (1-30)' };
  return { item: s };
}

function cleanBank(input, base) {
  const src = Object.assign({}, base || {}, input || {});
  const now = new Date().toISOString();
  const b = {
    id: base ? base.id : crypto.randomUUID(),
    kind: src.kind,
    text: clip(src.text, 500),
    tag: clip(src.tag, 40).toLowerCase(),
    author: src.author,
    used: Boolean(src.used),
    createdAt: base ? base.createdAt : now,
    updatedAt: now
  };
  if (!BANK_KINDS.includes(b.kind)) return { error: 'Scegli se è un titolo o una frase' };
  if (!AUTHORS.includes(b.author)) return { error: 'Autore non valido' };
  if (!b.text) return { error: 'Scrivi il titolo o la frase' };
  return { item: b };
}

/* ---------- Episodi che slittano insieme ----------
   Se una nota di una miniserie (o di un video lungo) cambia giorno, gli episodi che vengono dopo
   e non sono ancora usciti si spostano degli stessi giorni: il ritmo resta quello di prima. */
function addDaysIso(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}
function daysBetween(a, b) {
  const p = (x) => { const [y, m, d] = x.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((p(b) - p(a)) / 86400000);
}
function cascade(state, before, after, editor) {
  if (!after.series || before.date === after.date || !isDate(before.date)) return 0;
  const delta = daysBetween(before.date, after.date);
  const s = state.series.find((x) => x.id === after.series);
  // solo il video lungo "diretto" trascina i suoi episodi; quello nato da una miniserie no
  const isLong = after.plan === 'lungo' && s && s.kind === 'lungo';
  if (after.plan === 'lungo' && !isLong) {
    // video lungo nato da una miniserie: aggiorna solo la data sulla sua scheda
    const now0 = new Date().toISOString();
    state.series = state.series.map((x) => (x.kind === 'lungo' && x.origin === 'miniserie' && x.source === after.series ? Object.assign({}, x, { longDate: after.date, updatedAt: now0 }) : x));
    return 0;
  }
  if (!isLong && !after.episode) return 0;
  if (s && Planner.isDirect(s)) return 0; // i video lunghi diretti li calcola applyPlan
  let moved = 0;
  const now = new Date().toISOString();
  state.notes = state.notes.map((n) => {
    if (n.id === after.id || n.series !== after.series || !n.episode || n.type === 'uscita') return n;
    if (!isLong && n.episode <= after.episode) return n;
    moved++;
    return Object.assign({}, n, { date: addDaysIso(n.date, delta), updatedAt: now, updatedBy: editor || n.updatedBy });
  });
  // tiene aggiornata la scheda del video lungo
  if (s && s.kind === 'lungo') {
    state.series = state.series.map((x) => {
      if (x.id !== s.id) return x;
      if (isLong) return Object.assign({}, x, { longDate: after.date, updatedAt: now });
      if (after.episode === 1) return Object.assign({}, x, { after: Math.max(0, daysBetween(x.longDate, after.date)), updatedAt: now });
      return x;
    });
  }
  return moved;
}

/* ---------- Le 13:00: date dei video lunghi diretti e delle loro miniserie ----------
   Le calcola public/planner.js da capo, dalle schede: qui si mettono le note nei giorni giusti.
   Restituisce quante note sono state spostate e di quali video lunghi. */
function applyPlan(state, editor, exceptId, touched) {
  const { dates, slots } = Planner.plan(state);
  const now = new Date().toISOString();
  const names = new Set(touched || []);
  let moved = 0;
  state.notes = state.notes.map((n) => {
    if (dates[n.id] === undefined || dates[n.id] === n.date) return n;
    if (n.id !== exceptId) {
      moved++;
      if (n.series) names.add(n.series);
    }
    return Object.assign({}, n, { date: dates[n.id], updatedAt: now, updatedBy: editor || n.updatedBy });
  });
  // "in coda": le miniserie toccate adesso che aspettano la fine di quella precedente
  const queued = state.series.filter((s) => names.has(s.id) && slots[s.id] && slots[s.id].waitedFor).map((s) => s.name);
  return { moved, queued };
}

/* Una nota di un video lungo diretto spostata a mano: la scheda se lo ricorda */
function rememberManualMove(state, before, after) {
  const s = after.series && state.series.find((x) => x.id === after.series);
  if (!s || !Planner.isDirect(s) || before.date === after.date) return;
  const now = new Date().toISOString();
  if (after.plan === 'lungo') {
    // spostare il video lungo sposta la scheda (e quindi tutta la sua miniserie)
    state.series = state.series.map((x) => (x.id === s.id ? Object.assign({}, x, { longDate: after.date, updatedAt: now }) : x));
    return;
  }
  if (!after.episode) return;
  const slot = (Planner.plan(state).slots[s.id] || { eps: [] }).eps.find((e) => e.episode === after.episode);
  if (!slot || slot.published) return;
  const pauses = Object.assign({}, s.pauses || {});
  pauses[after.episode] = Planner.daysBetween(slot.base, after.date);
  if (!pauses[after.episode]) delete pauses[after.episode];
  state.series = state.series.map((x) => (x.id === s.id ? Object.assign({}, x, { pauses, updatedAt: now }) : x));
}

/* Dopo "Modifica" di un video lungo diretto: orari, persona ed episodi in più/in meno */
function applySeriesEdit(state, before, after) {
  if (!Planner.isDirect(after)) return 0;
  const now = new Date().toISOString();
  const datesChanged = before.longDate !== after.longDate || before.after !== after.after || before.every !== after.every;
  if (datesChanged && after.pauses && Object.keys(after.pauses).length) {
    // con "Modifica" valgono le impostazioni del modulo: gli spostamenti a mano si azzerano
    state.series = state.series.map((x) => (x.id === after.id ? Object.assign({}, x, { pauses: {} }) : x));
  }
  const count = state.notes.length;
  // con meno episodi, quelli in più (non ancora usciti) spariscono dall'agenda
  state.notes = state.notes.filter((n) => !(n.series === after.id && n.episode > after.episodes && n.type !== 'uscita'));
  const removed = count - state.notes.length;
  state.notes = state.notes.map((n) => {
    if (n.series !== after.id || n.type === 'uscita') return n;
    const patch = {};
    if (n.plan === 'lungo' && after.longTime && n.time !== after.longTime && before.longTime !== after.longTime) patch.time = after.longTime;
    if (n.episode && after.partsTime && n.time !== after.partsTime && before.partsTime !== after.partsTime) patch.time = after.partsTime;
    if ((before.assignee || '') !== (after.assignee || '') && (n.assignee || '') !== (after.assignee || '')) patch.assignee = after.assignee || '';
    return Object.keys(patch).length ? Object.assign({}, n, patch, { updatedAt: now }) : n;
  });
  return removed;
}

const COLLECTIONS = {
  notes: { clean: cleanNote, label: 'Nota' },
  series: { clean: cleanSeries, label: 'Miniserie' },
  bank: { clean: cleanBank, label: 'Voce della banca' }
};

/* Dati da mostrare (senza la memoria interna degli invii) */
function publicState(state) { const { sent, ...rest } = state; return rest; }

function fail(res, err, what) {
  console.error(err);
  res.status(500).json({ error: what, detail: describe(err) });
}

const app = express();
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

/* Controllo di Render: risponde subito, senza toccare il database.
   Prima qui c'era una scrittura su Supabase: se Supabase rallentava, Render credeva il server morto,
   lo riavviava e intanto la pagina riceveva l'errore 502. */
app.get('/healthz', (req, res) => res.json({ ok: true, database: Boolean(supabase) }));

/* Controllo del database da aprire a mano (o da un servizio tipo cron-job.org per tenere sveglio Supabase) */
app.get('/api/stato-db', async (req, res) => {
  if (!supabase) return res.json({ ok: true, database: false, problema: 'Variabili SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY mancanti su Render' });
  try {
    const { error } = await supabase.from(TABLE).select('id').eq('id', AGENDA_ID).maybeSingle();
    res.json({ ok: !error, database: !error, problema: error ? describe(error) : null });
  } catch (err) {
    res.json({ ok: false, database: false, problema: describe(err) });
  }
});

app.get('/api/config', (req, res) => res.json({ authors: AUTHORS, types: TYPES, stages: STAGES }));

/* Tutti i dati insieme: note, miniserie e banca */
app.get('/api/data', async (req, res) => {
  try {
    res.json(Object.assign(publicState(await readState()), { database: Boolean(supabase) }));
  } catch (err) { fail(res, err, 'Errore nel leggere i dati'); }
});

/* Copia di sicurezza da scaricare */
app.get('/api/export', async (req, res) => {
  try {
    const state = publicState(await readState());
    const day = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Disposition', `attachment; filename="agenda-tra-le-righe-${day}.json"`);
    res.type('application/json').send(JSON.stringify(Object.assign({ app: 'Agenda Tra le Righe', esportato: new Date().toISOString() }, state), null, 2));
  } catch (err) { fail(res, err, 'Errore nel preparare la copia'); }
});

/* Azzera il calendario: cancella tutte le note (e, se richiesto, anche miniserie e video lunghi) */
app.post('/api/azzera', async (req, res) => {
  const body = req.body || {};
  if (body.conferma !== 'AZZERA') return res.status(400).json({ error: 'Per azzerare scrivi AZZERA' });
  try {
    const out = await exclusive(async () => {
      const state = await readState();
      const removed = { note: state.notes.length, serie: body.tutto ? state.series.length : 0 };
      state.notes = [];
      if (body.tutto) state.series = [];
      await writeState(state);
      return removed;
    });
    res.json(Object.assign({ ok: true }, out));
  } catch (err) { fail(res, err, 'Errore nell\'azzerare il calendario'); }
});

/* Compatibilità con la versione precedente */
app.get('/api/notes', async (req, res) => {
  try {
    res.json({ notes: (await readState()).notes, database: Boolean(supabase) });
  } catch (err) { fail(res, err, 'Errore nel leggere le note'); }
});

/* Più note insieme (episodi di una miniserie, video lungo ed estratti) */
app.post('/api/notes/bulk', async (req, res) => {
  const list = req.body && Array.isArray(req.body.notes) ? req.body.notes : null;
  if (!list || !list.length || list.length > 40) return res.status(400).json({ error: 'Elenco di note non valido' });
  const items = [];
  for (const input of list) {
    const { item, error } = cleanNote(input);
    if (error) return res.status(400).json({ error });
    items.push(item);
  }
  try {
    const series = await exclusive(async () => {
      const state = await readState();
      state.notes = state.notes.concat(items);
      const { queued } = applyPlan(state, req.body.editor, null, items.map((n) => n.series).filter(Boolean));
      await writeState(state);
      return { series: state.series, queued, notes: state.notes.filter((n) => items.some((it) => it.id === n.id)) };
    });
    res.status(201).json({ notes: series.notes, queued: series.queued, database: Boolean(supabase) });
  } catch (err) { fail(res, err, 'Errore nel salvare le note'); }
});

/* Crea, modifica ed elimina per ogni raccolta */
for (const [name, { clean, label }] of Object.entries(COLLECTIONS)) {
  app.post(`/api/${name}`, async (req, res) => {
    const { item, error } = clean(req.body);
    if (error) return res.status(400).json({ error });
    try {
      const series = await exclusive(async () => {
        const state = await readState();
        state[name] = state[name].concat(item);
        applyPlan(state, req.body && req.body.editor);
        await writeState(state);
        return state.series;
      });
      res.status(201).json({ item, note: item, database: Boolean(supabase) });
    } catch (err) { fail(res, err, `Errore nel salvare: ${label}`); }
  });

  app.put(`/api/${name}/:id`, async (req, res) => {
    try {
      const result = await exclusive(async () => {
        const state = await readState();
        const i = state[name].findIndex((n) => n.id === req.params.id);
        if (i < 0) return { status: 404, body: { error: `${label} non trovata: forse è stata eliminata` } };
        const { item, error } = clean(req.body, state[name][i]);
        if (error) return { status: 400, body: { error } };
        const before = state[name][i];
        state[name] = state[name].slice();
        state[name][i] = item;
        // spostando un episodio (o il video lungo) slittano anche quelli dopo, se non si chiede il contrario
        const editor = req.body && req.body.editor;
        let shifted = 0;
        if (name === 'notes' && !(req.body && req.body.soloQuesta)) {
          shifted = cascade(state, before, item, editor);   // miniserie delle 21 e video lunghi nati da una miniserie
          rememberManualMove(state, before, item);            // video lunghi diretti
        }
        const removed = name === 'series' ? applySeriesEdit(state, before, item) : 0;
        const planned = applyPlan(state, editor, item.id, [name === 'series' ? item.id : item.series].filter(Boolean));
        const fresh = state[name].find((x) => x.id === item.id) || item;
        await writeState(state);
        return { status: 200, body: { item: fresh, note: fresh, shifted: shifted + planned.moved, queued: planned.queued, removed, database: Boolean(supabase) }, before, series: state.series };
      });
      res.status(result.status).json(result.body);
    } catch (err) { fail(res, err, `Errore nel salvare: ${label}`); }
  });

  app.delete(`/api/${name}/:id`, async (req, res) => {
    try {
      const gone = await exclusive(async () => {
        const state = await readState();
        const old = state[name].find((n) => n.id === req.params.id);
        state[name] = state[name].filter((n) => n.id !== req.params.id);
        let removedNotes = 0;
        if (name === 'series' && old) {
          // le note della miniserie o del video lungo: con ?conNote=1 si cancellano dall'agenda, altrimenti restano scollegate
          const own = (n) => n.series === old.id ||
            (old.kind === 'lungo' && old.origin === 'miniserie' && old.source && n.series === old.source && n.plan === 'lungo');
          if (req.query.conNote === '1') {
            const before = state.notes.length;
            state.notes = state.notes.filter((n) => !own(n));
            removedNotes = before - state.notes.length;
          } else {
            state.notes = state.notes.map((n) => (n.series === old.id ? Object.assign({}, n, { series: '', episode: null }) : n));
          }
          // un video lungo nato da questa miniserie resta, ma senza origine
          state.series = state.series.map((x) => (x.source === old.id ? Object.assign({}, x, { source: '' }) : x));
        }
        applyPlan(state, req.query.da);
        await writeState(state);
        return { old, series: state.series, removedNotes };
      });
      res.json({ ok: true, removedNotes: gone.removedNotes });
    } catch (err) { fail(res, err, `Errore nell'eliminare: ${label}`); }
  });
}

app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

/* Un errore imprevisto viene scritto nei log ma non spegne il server (un server spento = 502) */
process.on('unhandledRejection', (err) => console.error('Errore non gestito:', err));
process.on('uncaughtException', (err) => console.error('Eccezione non gestita:', err));

if (require.main === module) {
  const server = app.listen(PORT, () => {
    console.log(`Agenda attiva sulla porta ${PORT}`);
  });
  // Render tiene aperte le connessioni più a lungo dei 5 secondi di Node: se Node le chiude per primo,
  // la richiesta che arriva in quell'istante riceve un 502. Così le tiene aperte più di Render.
  server.keepAliveTimeout = 120000;
  server.headersTimeout = 125000;
}

module.exports = { app, cleanNote, cleanSeries, cleanBank, applyPlan };
