const express = require('express');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');

const PORT = process.env.PORT || 3000;
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const STATE_ID = process.env.STATE_ID || 'principale';
const TABLE = 'planner_state';

const supabase = SUPABASE_URL && SUPABASE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false } })
  : null;

if (!supabase) {
  console.warn('ATTENZIONE: SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY mancanti. I dati restano solo in memoria e si perdono al riavvio.');
}

let memoryState = null;

const app = express();
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/healthz', (req, res) => res.json({ ok: true, database: !!supabase }));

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
    res.status(500).json({ error: 'Errore nel leggere i dati' });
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
    res.status(500).json({ error: 'Errore nel salvare i dati' });
  }
});

app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

app.listen(PORT, () => console.log(`Piano editoriale attivo sulla porta ${PORT}`));
