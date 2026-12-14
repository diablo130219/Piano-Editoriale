const express = require('express');
const path = require('path');
const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');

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

const supabase = SUPABASE_URL && SUPABASE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false } })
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

/* ---------- Le 13:00: un solo video al giorno ----------
   Per i video lunghi "diretti" (quelli che diventano miniserie):
   - il video lungo resta nel giorno scelto; se a quell'ora c'è già un altro video, slitta al primo giorno libero;
   - gli episodi partono solo dopo la fine della miniserie del video lungo precedente;
   - se il giorno di un episodio è già occupato a quell'ora (per esempio dal video lungo del lunedì),
     l'episodio slitta al giorno dopo e con lui tutti quelli che seguono.
   Gli spostamenti sono solo in avanti e non toccano le note già uscite.
   Restituisce i nomi dei video lunghi le cui note sono state spostate. */
function reflowLong(state, editor) {
  const longs = state.series.filter((x) => x.kind === 'lungo' && x.origin === 'diretto' && !x.archived)
    .sort((a, b) => (a.longDate || '').localeCompare(b.longDate || '') || (a.createdAt || '').localeCompare(b.createdAt || ''));
  const changed = new Set();
  const now = new Date().toISOString();
  const byId = new Map(state.notes.map((n) => [n.id, n]));
  const move = (n, date, sr) => {
    if (n.date === date) return;
    const m = Object.assign({}, n, { date, updatedAt: now, updatedBy: editor || n.updatedBy });
    byId.set(n.id, m);
    changed.add(sr.name);
  };
  // occupato: c'è un altro video (non un'idea) allo stesso giorno e alla stessa ora, che non sia di questa serie
  // le note dei video lunghi diretti non ancora sistemati non contano: verranno messe in coda dopo
  const pending = new Set(longs.map((x) => x.id));
  const busy = (date, time, sid) => Boolean(time) && Array.from(byId.values()).some((n) =>
    n.date === date && n.time === time && n.series !== sid && !pending.has(n.series) && n.type !== 'idea' && !(n.type === 'creare' && n.done));
  let prevEnd = null;
  for (const sr of longs) {
    pending.delete(sr.id);
    const mine = () => Array.from(byId.values()).filter((n) => n.series === sr.id);
    const longNote = mine().find((n) => n.plan === 'lungo');
    if (longNote && longNote.type !== 'uscita') {
      let d = longNote.date;
      while (busy(d, longNote.time, sr.id)) d = addDaysIso(d, 1);
      move(longNote, d, sr);
      if (sr.longDate !== d) state.series = state.series.map((x) => (x.id === sr.id ? Object.assign({}, x, { longDate: d, updatedAt: now }) : x));
    }
    const eps = mine().filter((n) => n.episode).sort((a, b) => a.episode - b.episode || a.date.localeCompare(b.date));
    let minDate = prevEnd ? addDaysIso(prevEnd, 1) : null;
    const lnow = mine().find((n) => n.plan === 'lungo');
    if (lnow && (!minDate || addDaysIso(lnow.date, 1) > minDate)) minDate = addDaysIso(lnow.date, 1);
    for (const ep0 of eps) {
      const ep = byId.get(ep0.id);
      if (ep.type === 'uscita') { minDate = addDaysIso(ep.date, sr.every || 1); continue; }
      let d = minDate && ep.date < minDate ? minDate : ep.date;
      while (busy(d, ep.time, sr.id)) d = addDaysIso(d, 1);
      move(ep, d, sr);
      minDate = addDaysIso(d, sr.every || 1);
    }
    const end = mine().filter((n) => n.episode).reduce((m, n) => (n.date > m ? n.date : m), '');
    if (end && (!prevEnd || end > prevEnd)) prevEnd = end;
  }
  state.notes = state.notes.map((n) => byId.get(n.id) || n);
  return Array.from(changed);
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

app.get('/healthz', async (req, res) => {
  if (!supabase) return res.json({ ok: true, database: false, problema: 'Variabili SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY mancanti su Render' });
  // una piccola scrittura di prova: verifica la chiave e tiene sveglio anche Supabase
  const { error } = await supabase
    .from(TABLE)
    .upsert({ id: '_controllo', data: { controllo: true }, updated_at: new Date().toISOString() }, { onConflict: 'id' });
  res.json({ ok: true, database: !error, problema: error ? describe(error) : null });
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
      const queued = reflowLong(state, req.body.editor);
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
        const shifted = name === 'notes' && !(req.body && req.body.soloQuesta) ? cascade(state, before, item, req.body && req.body.editor) : 0;
        const queued = name === 'notes' || name === 'series' ? reflowLong(state, req.body && req.body.editor) : [];
        await writeState(state);
        return { status: 200, body: { item, note: item, shifted, queued, database: Boolean(supabase) }, before, series: state.series };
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
        await writeState(state);
        return { old, series: state.series, removedNotes };
      });
      res.json({ ok: true, removedNotes: gone.removedNotes });
    } catch (err) { fail(res, err, `Errore nell'eliminare: ${label}`); }
  });
}

app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Agenda attiva sulla porta ${PORT}`);
  });
}

module.exports = { app, cleanNote, cleanSeries, cleanBank };
