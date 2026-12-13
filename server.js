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

const supabase = SUPABASE_URL && SUPABASE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false } })
  : null;

if (!supabase) {
  console.warn('ATTENZIONE: SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY mancanti. Le note restano solo in memoria e si perdono al riavvio.');
}

let memoryNotes = [];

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

/* ---------- Lettura / scrittura delle note ---------- */
async function readNotes() {
  if (!supabase) return memoryNotes;
  const { data, error } = await supabase.from(TABLE).select('data').eq('id', AGENDA_ID).maybeSingle();
  if (error) throw error;
  return data && data.data && Array.isArray(data.data.notes) ? data.data.notes : [];
}

async function writeNotes(notes) {
  if (!supabase) { memoryNotes = notes; return; }
  const { error } = await supabase
    .from(TABLE)
    .upsert({ id: AGENDA_ID, data: { version: 2, notes }, updated_at: new Date().toISOString() }, { onConflict: 'id' });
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

/* Controlla e ripulisce i campi di una nota. Restituisce { note } oppure { error } */
function clean(input, base) {
  const src = Object.assign({}, base || {}, input || {});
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
    createdAt: base ? base.createdAt : new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    updatedBy: AUTHORS.includes(input && input.editor) ? input.editor : src.author
  };
  if (!isDate(note.date)) return { error: 'Data mancante o non valida' };
  if (note.time && !isTime(note.time)) return { error: 'Ora non valida' };
  if (!TYPES.includes(note.type)) return { error: 'Tipo di nota non valido' };
  if (!AUTHORS.includes(note.author)) return { error: 'Autore non valido' };
  if (!note.title && !note.text) return { error: 'Scrivi almeno un titolo o un testo' };
  if (note.link && !/^https?:\/\//i.test(note.link)) note.link = 'https://' + note.link;
  return { note };
}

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

app.get('/api/config', (req, res) => res.json({ authors: AUTHORS, types: TYPES }));

app.get('/api/notes', async (req, res) => {
  try {
    res.json({ notes: await readNotes(), database: Boolean(supabase) });
  } catch (err) { fail(res, err, 'Errore nel leggere le note'); }
});

app.post('/api/notes', async (req, res) => {
  const { note, error } = clean(req.body);
  if (error) return res.status(400).json({ error });
  try {
    await exclusive(async () => {
      const notes = await readNotes();
      await writeNotes(notes.concat(note));
    });
    res.status(201).json({ note, database: Boolean(supabase) });
  } catch (err) { fail(res, err, 'Errore nel salvare la nota'); }
});

app.put('/api/notes/:id', async (req, res) => {
  try {
    const result = await exclusive(async () => {
      const notes = await readNotes();
      const i = notes.findIndex((n) => n.id === req.params.id);
      if (i < 0) return { status: 404, body: { error: 'Nota non trovata: forse è stata eliminata' } };
      const { note, error } = clean(req.body, notes[i]);
      if (error) return { status: 400, body: { error } };
      const copy = notes.slice();
      copy[i] = note;
      await writeNotes(copy);
      return { status: 200, body: { note, database: Boolean(supabase) } };
    });
    res.status(result.status).json(result.body);
  } catch (err) { fail(res, err, 'Errore nel salvare la nota'); }
});

app.delete('/api/notes/:id', async (req, res) => {
  try {
    await exclusive(async () => {
      const notes = await readNotes();
      await writeNotes(notes.filter((n) => n.id !== req.params.id));
    });
    res.json({ ok: true });
  } catch (err) { fail(res, err, 'Errore nell\'eliminare la nota'); }
});

app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

if (require.main === module) {
  app.listen(PORT, () => console.log(`Agenda attiva sulla porta ${PORT}`));
}

module.exports = { app, clean };
