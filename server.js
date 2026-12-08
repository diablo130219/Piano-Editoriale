const express = require('express');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');

const PORT = process.env.PORT || 3000;
const SUPABASE_URL = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
const SUPABASE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
const STATE_ID = process.env.STATE_ID || 'principale';
const TABLE = 'planner_state';

const supabase = SUPABASE_URL && SUPABASE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false } })
  : null;

if (!supabase) {
  console.warn('ATTENZIONE: SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY mancanti. I dati restano solo in memoria e si perdono al riavvio.');
}

let memoryState = null;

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

const app = express();
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/healthz', async (req, res) => {
  if (!supabase) return res.json({ ok: true, database: false, problema: 'Variabili SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY mancanti su Render' });
  // una piccola scrittura di prova: verifica la chiave e tiene sveglio anche Supabase
  const { error } = await supabase
    .from(TABLE)
    .upsert({ id: '_controllo', data: { series: [], controllo: true }, updated_at: new Date().toISOString() }, { onConflict: 'id' });
  res.json({ ok: true, database: !error, problema: error ? describe(error) : null });
});

app.get('/api/state', async (req, res) => {
  try {
    if (!supabase) return res.json({ data: memoryState, updated_at: null, database: false });
    const { data, error } = await supabase
      .from(TABLE)
      .select('data, updated_at')
      .eq('id', STATE_ID)
      .maybeSingle();
    if (error) throw error;
    res.json({ data: data ? data.data : null, updated_at: data ? data.updated_at : null, database: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Errore nel leggere i dati', detail: describe(err) });
  }
});

app.put('/api/state', async (req, res) => {
  const state = req.body && req.body.data;
  if (!state || typeof state !== 'object' || !Array.isArray(state.series)) {
    return res.status(400).json({ error: 'Dati non validi' });
  }
  try {
    const updated_at = new Date().toISOString();
    if (!supabase) {
      memoryState = state;
      return res.json({ ok: true, updated_at, database: false });
    }
    const { error } = await supabase
      .from(TABLE)
      .upsert({ id: STATE_ID, data: state, updated_at }, { onConflict: 'id' });
    if (error) throw error;
    res.json({ ok: true, updated_at, database: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Errore nel salvare i dati', detail: describe(err) });
  }
});

app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

app.listen(PORT, () => console.log(`Piano editoriale attivo sulla porta ${PORT}`));
