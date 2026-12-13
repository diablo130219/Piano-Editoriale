/* Notifiche sul telefono, per ognuna delle due. Si attivano con le variabili su Render:
   - ntfy (app gratuita):            NTFY_MONICA_TOPIC, NTFY_GIULIA_TOPIC  (facoltativi: NTFY_SERVER, NTFY_TOKEN)
   - WhatsApp tramite CallMeBot:     WA_MONICA_PHONE + WA_MONICA_KEY, WA_GIULIA_PHONE + WA_GIULIA_KEY
   Se una persona ha più canali attivi, il messaggio arriva su tutti. */

const TZ = 'Europe/Rome';
const AUTHORS = ['Monica', 'Giulia'];
const LEAD = Number(process.env.PROMEMORIA_MINUTI || 30);     // minuti di anticipo per il promemoria
const MORNING_HOUR = Number(process.env.RIEPILOGO_ORA || 8);   // ora del riepilogo del mattino
const APP_URL = (process.env.APP_URL || 'https://piano-editoriale.onrender.com').replace(/\/+$/, '');
const NTFY_SERVER = (process.env.NTFY_SERVER || 'https://ntfy.sh').replace(/\/+$/, '');
const EDIT_QUIET_MS = 10 * 60 * 1000; // non ripetere l'avviso di modifica della stessa nota prima di 10 minuti

const TYPE_LABEL = { uscita: '▶ Uscita', video: '● Video registrato', idea: '✦ Idea', creare: '✎ Da creare' };
const STAGE_LABEL = { idea: 'Idea', testo: 'Testo', voce: 'Voce', montaggio: 'Montaggio', programmato: 'Programmato', pubblicato: 'Pubblicato' };
const MONTHS = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
const WD = ['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato'];

/* Canali attivi per una persona */
function channels(name) {
  const up = name.toUpperCase();
  const out = [];
  const topic = (process.env[`NTFY_${up}_TOPIC`] || '').trim().replace(/^https?:\/\/[^/]+\//, '');
  if (topic) out.push({ kind: 'ntfy', topic });
  const phone = (process.env[`WA_${up}_PHONE`] || '').replace(/\s+/g, '');
  const key = (process.env[`WA_${up}_KEY`] || '').trim();
  if (phone && key) out.push({ kind: 'whatsapp', phone, key });
  return out;
}
function configured() { return Object.fromEntries(AUTHORS.map((a) => [a.toLowerCase(), channels(a).map((c) => c.kind)])); }
function anyConfigured() { return AUTHORS.some((a) => channels(a).length); }

/* Prima riga = titolo della notifica; il resto = testo. Toglie gli asterischi di WhatsApp per ntfy. */
function splitMessage(text) {
  const plain = text.replace(/\*([^*\n]+)\*/g, '$1');
  const lines = plain.split('\n');
  const title = lines.shift().trim();
  return { title, body: lines.join('\n').trim() || title };
}
async function deliver(c, text, opts) {
  if (c.kind === 'ntfy') {
    // pubblicazione in JSON: titolo e testo con accenti ed emoji arrivano senza problemi
    const { title, body } = splitMessage(text);
    const headers = { 'Content-Type': 'application/json' };
    if (process.env.NTFY_TOKEN) headers.Authorization = `Bearer ${process.env.NTFY_TOKEN}`;
    const payload = { topic: c.topic, title, message: body.replace(APP_URL, '').trim() || title, tags: [opts.tag || 'memo'], priority: opts.priority || 3, click: APP_URL };
    const res = await fetch(`${NTFY_SERVER}/`, { method: 'POST', headers, body: JSON.stringify(payload) });
    return { ok: res.ok, status: res.status, detail: res.ok ? '' : (await res.text()).slice(0, 200) };
  }
  const url = `https://api.callmebot.com/whatsapp.php?phone=${encodeURIComponent(c.phone)}&apikey=${encodeURIComponent(c.key)}&text=${encodeURIComponent(text)}`;
  const res = await fetch(url);
  const body = await res.text();
  return { ok: res.ok && !/error|invalid|not allowed|full/i.test(body.slice(0, 400)), status: res.status, detail: body.slice(0, 200) };
}

/* ---------- Invio, uno alla volta ---------- */
let chain = Promise.resolve();
const log = [];
function send(to, text, opts = {}) {
  const list = channels(to);
  if (!list.length) return Promise.resolve({ ok: false, reason: 'non configurato' });
  const run = chain.then(async () => {
    let anyOk = false;
    for (const c of list) {
      try {
        const r = await deliver(c, text, opts);
        anyOk = anyOk || r.ok;
        log.unshift({ at: new Date().toISOString(), to, via: c.kind, ok: r.ok, status: r.status });
        if (!r.ok) console.warn(`Notifica ${c.kind} a ${to} non inviata (${r.status}): ${r.detail}`);
      } catch (err) {
        log.unshift({ at: new Date().toISOString(), to, via: c.kind, ok: false, error: err.message });
        console.warn(`Notifica ${c.kind} a ${to} non inviata: ${err.message}`);
      }
    }
    log.length = Math.min(log.length, 30);
    await new Promise((r) => setTimeout(r, list.some((c) => c.kind === 'whatsapp') ? 1500 : 200)); // un po' di respiro
    return { ok: anyOk };
  });
  chain = run.catch(() => {});
  return run;
}

/* ---------- Date in ora italiana ---------- */
function romeNow(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false
  }).formatToParts(now).map((p) => [p.type, p.value]));
  const hour = Number(parts.hour) % 24;
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour, minutes: hour * 60 + Number(parts.minute) };
}
function dayIndex(iso) { const [y, m, d] = iso.split('-').map(Number); return Date.UTC(y, m - 1, d) / 86400000; }
function niceDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${WD[wd]} ${d} ${MONTHS[m - 1]}`;
}
/* minuti che mancano all'orario della nota (negativi se già passato) */
function minutesUntil(note, now) {
  if (!note.time) return null;
  const [h, mi] = note.time.split(':').map(Number);
  return (dayIndex(note.date) - dayIndex(now.date)) * 1440 + (h * 60 + mi) - now.minutes;
}

/* ---------- Testi dei messaggi ---------- */
function title(n) { return n.title || (n.text || '').slice(0, 80) || 'Senza titolo'; }
function seriesLine(n, series) {
  const s = n.series && series.find((x) => x.id === n.series);
  return s ? `\n❖ ${s.name}${n.episode ? ` · Ep. ${n.episode}/${s.episodes}` : ''}` : '';
}
function describe(n, series) {
  return `${TYPE_LABEL[n.type] || ''} · *${title(n)}*\n📅 ${niceDate(n.date)}${n.time ? ' alle ' + n.time : ''}${seriesLine(n, series)}`;
}
function isOpen(n) { return n.type !== 'uscita' && !n.done && n.stage !== 'pubblicato'; }
function others(editor) { return AUTHORS.filter((a) => a !== editor); }

/* ---------- Avvisi quando una delle due cambia qualcosa ---------- */
const lastEdit = new Map(); // "idNota:destinataria" -> momento dell'ultimo avviso di modifica

function changeSummary(before, after) {
  const parts = [];
  if (before.date !== after.date || before.time !== after.time) parts.push(`spostata a ${niceDate(after.date)}${after.time ? ' alle ' + after.time : ''}`);
  if (before.stage !== after.stage && after.stage) parts.push(`passata in fase «${STAGE_LABEL[after.stage]}»`);
  if (before.type !== after.type) parts.push(`ora è ${TYPE_LABEL[after.type]}`);
  if (!before.done && after.done) parts.push('segnata come fatta ✅');
  if (before.title !== after.title || before.text !== after.text) parts.push('testo modificato');
  return parts.length ? parts.join(', ') : 'modificata';
}

function onNoteChange(kind, before, after, editor, series = []) {
  if (!anyConfigured()) return;
  const who = AUTHORS.includes(editor) ? editor : (after || before || {}).author;
  const n = after || before;
  const done = new Set();

  // "tocca a te": quando una nota viene assegnata all'altra
  if (after && after.assignee && after.assignee !== who && isOpen(after) && (!before || before.assignee !== after.assignee)) {
    send(after.assignee, `👉 *Tocca a te, ${after.assignee}!*\n${who} ti ha assegnato:\n${describe(after, series)}${after.stage ? `\nFase: ${STAGE_LABEL[after.stage]}` : ''}\n\n${APP_URL}`, { tag: 'point_right', priority: 4 });
    done.add(after.assignee);
  }

  for (const to of others(who)) {
    if (done.has(to)) continue;
    if (kind === 'update') {
      const k = `${n.id}:${to}`;
      const last = lastEdit.get(k) || 0;
      if (Date.now() - last < EDIT_QUIET_MS) continue;
      lastEdit.set(k, Date.now());
      send(to, `✏️ ${who} ha modificato una nota: ${changeSummary(before, after)}\n${describe(after, series)}\n\n${APP_URL}`, { tag: 'pencil2' });
    } else if (kind === 'create') {
      send(to, `📝 ${who} ha scritto una nuova nota\n${describe(after, series)}${after.text && after.title ? `\n«${after.text.slice(0, 160)}»` : ''}\n\n${APP_URL}`);
    } else if (kind === 'delete') {
      send(to, `🗑 ${who} ha eliminato la nota\n${describe(before, series)}`, { tag: 'wastebasket' });
    }
  }
}

function onBulkCreate(items, editor, series = []) {
  if (!anyConfigured() || !items.length) return;
  const who = AUTHORS.includes(editor) ? editor : items[0].author;
  const list = items.slice(0, 10).map((n) => `• ${niceDate(n.date)}${n.time ? ' ' + n.time : ''} – ${title(n)}`).join('\n');
  for (const to of others(who)) {
    send(to, `📝 ${who} ha aggiunto ${items.length} note in agenda:\n${list}${items.length > 10 ? `\n… e altre ${items.length - 10}` : ''}\n\n${APP_URL}`);
  }
}

/* ---------- Promemoria e riepilogo del mattino ----------
   Calcola cosa inviare adesso e segna in "sent" cosa è già partito, così niente arriva due volte. */
function plan(state, nowDate = new Date()) {
  const now = romeNow(nowDate);
  const sent = state.sent || {};
  const out = [];
  if (!anyConfigured()) return { now, out, sent };

  // promemoria prima delle uscite (tutte le note con orario, tranne le idee)
  for (const n of state.notes) {
    if (!n.time || n.type === 'idea' || n.done) continue;
    const m = minutesUntil(n, now);
    if (m === null || m > LEAD || m < -5) continue;
    const key = `rem:${n.id}:${n.date}T${n.time}`;
    if (sent[key]) continue;
    sent[key] = new Date().toISOString();
    const notReady = n.type !== 'uscita' && n.type !== 'video' && !['programmato', 'pubblicato'].includes(n.stage);
    const text = `⏰ *${m <= 0 ? 'Adesso' : `Tra ${m} minuti`}* (alle ${n.time})\n${describe(n, state.series)}` +
      (notReady ? `\n⚠️ Non risulta ancora pronta${n.stage ? ` (fase: ${STAGE_LABEL[n.stage]})` : ''}` : '') +
      (n.assignee && isOpen(n) ? `\n👉 Tocca a ${n.assignee}` : '') + `\n\n${APP_URL}`;
    AUTHORS.forEach((to) => out.push({ to, text, opts: { tag: 'alarm_clock', priority: 4 } }));
  }

  // riepilogo del mattino, una volta al giorno
  const mkey = `morning:${now.date}`;
  if (now.hour >= MORNING_HOUR && now.hour < 12 && !sent[mkey]) {
    sent[mkey] = new Date().toISOString();
    const today = state.notes.filter((n) => n.date === now.date)
      .sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99'));
    for (const to of AUTHORS) {
      const mine = state.notes.filter((n) => n.assignee === to && isOpen(n))
        .sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
      const lines = today.length
        ? today.map((n) => `• ${n.time || '—'} · ${TYPE_LABEL[n.type]} · ${title(n)}${n.author !== to ? ` (${n.author})` : ''}`).join('\n')
        : 'Pagina ancora bianca: oggi non c\'è niente in agenda.';
      const todo = mine.length
        ? `\n\n👉 *Tocca a te* (${mine.length}):\n` + mine.slice(0, 6).map((n) => `• ${title(n)} – ${niceDate(n.date)}`).join('\n') + (mine.length > 6 ? `\n… e altre ${mine.length - 6}` : '')
        : '';
      out.push({ to, opts: { tag: 'sunny' }, text: `☀️ *Buongiorno ${to}!* Oggi è ${niceDate(now.date)}.\n\n${lines}${todo}\n\n${APP_URL}` });
    }
  }

  // pulizia: tiene la memoria degli invii degli ultimi 10 giorni
  const limit = Date.now() - 10 * 86400000;
  for (const k of Object.keys(sent)) if (Date.parse(sent[k]) < limit) delete sent[k];
  return { now, out, sent };
}

module.exports = { send, configured, anyConfigured, onNoteChange, onBulkCreate, plan, romeNow, minutesUntil, log, AUTHORS };
