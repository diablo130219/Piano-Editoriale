(function () {
  'use strict';

  const $ = (sel, el) => (el || document).querySelector(sel);
  const $$ = (sel, el) => Array.from((el || document).querySelectorAll(sel));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const AUTHORS = ['Monica', 'Giulia'];
  const TYPES = {
    uscita: { label: 'Uscita pubblicata', short: 'Uscita', icon: '▶', one: 'uscita', many: 'uscite' },
    video: { label: 'Video registrato', short: 'Video fatto', icon: '●', one: 'video', many: 'video' },
    idea: { label: 'Idea', short: 'Idea', icon: '✦', one: 'idea', many: 'idee', done: 'realizzata', check: 'Idea già realizzata' },
    creare: { label: 'Da creare', short: 'Creare', icon: '✎', one: 'da creare', many: 'da creare', done: 'fatto', check: 'Già creato' }
  };
  const MONTHS = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
  const WD_LONG = ['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato'];
  const WD_SHORT = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'];
  const ME_KEY = 'agenda-autrice';
  const CACHE_KEY = 'agenda-dati-copia';
  const VIEW_KEY = 'agenda-vista';
  const REFRESH_MS = 30000;
  const QUOTES = [
    'Ogni storia comincia tra le righe.',
    'Quello che non diciamo, lo scriviamo.',
    'Una frase alla volta, un giorno alla volta.',
    'Dietro ogni video, una pagina di noi.',
    'Le storie più belle si leggono piano.',
    'Scriviamo oggi quello che domani emozionerà.',
    'Ci sono parole che aspettano solo la voce giusta.',
    'Ogni lettera ha un segreto. Ogni giorno, una pagina.',
    'Il finale si scrive insieme.',
    'Anche le idee piccole meritano una pagina.'
  ];
  const SLOTS = ['13:00', '18:30', '21:00']; // orari di pubblicazione soliti
  const SLOT_USE = { '13:00': 'video lungo', '18:30': 'autoconclusivo', '21:00': 'miniserie inedita' };
  const BUSY_TYPES = ['uscita', 'video'];    // le idee non occupano un orario
  /* Dopo il finale di una miniserie: video lungo 4 giorni dopo, Short di anticipazione 3 giorni prima del lungo,
     6 estratti a partire da 3 giorni dopo il lungo */
  const AFTER = { lungoDays: 4, teaserBefore: 3, extracts: 6, extractsAfter: 3, time: '13:00' };

  let notes = [];
  let series = [];
  let month = todayIso().slice(0, 7); // mese mostrato nell'agenda mensile
  let me = localStorage.getItem(ME_KEY);
  if (!AUTHORS.includes(me)) me = AUTHORS[0];
  let editing = null;      // nota in modifica (null = nuova)
  let formType = 'uscita';
  let formAuthor = me;
  let formAssignee = '';
  let conflictOk = '';     // data+ora già confermata con "Salva comunque"
  let planSeriesId = '';
  let longAssignee = 'Giulia'; // chi cura la miniserie di un video lungo
  let longEditId = '';         // video lungo in modifica
  let longOrigin = (() => { try { return localStorage.getItem('agenda-tipo-lungo') === 'diretto' ? 'diretto' : 'miniserie'; } catch (e) { return 'miniserie'; } })(); // 'miniserie' = nato da una miniserie delle 21, 'diretto' = diventa miniserie
  const view = { showPast: false, daysAhead: 60 };
  try { Object.assign(view, JSON.parse(localStorage.getItem(VIEW_KEY)) || {}); } catch (e) { /* ignora */ }

  /* ---------- Date ---------- */
  function iso(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
  function todayIso() { return iso(new Date()); }
  function toDate(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
  function addDays(s, n) { const d = toDate(s); d.setDate(d.getDate() + n); return iso(d); }
  function mondayOf(s) { const d = toDate(s); return addDays(s, -((d.getDay() + 6) % 7)); }
  function longDate(s) { const d = toDate(s); return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`; }
  function shortDate(s) { const d = toDate(s); return `${WD_SHORT[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)}`; }
  function weekRange(mon) {
    const a = toDate(mon), b = toDate(addDays(mon, 6));
    const cap = (x) => x.charAt(0).toUpperCase() + x.slice(1);
    return a.getMonth() === b.getMonth()
      ? `${a.getDate()} – ${b.getDate()} ${cap(MONTHS[b.getMonth()])}`
      : `${a.getDate()} ${cap(MONTHS[a.getMonth()]).slice(0, 3)} – ${b.getDate()} ${cap(MONTHS[b.getMonth()]).slice(0, 3)}`;
  }
  function stamp(t) {
    if (!t) return '';
    const d = new Date(t);
    return `${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)} alle ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  /* ---------- Server ---------- */
  function setStatus(text, cls, detail) {
    const el = $('#saveState');
    el.className = 'save ' + (cls || '');
    $('b', el).textContent = text;
    el.title = detail || text;
    const banner = $('#errorBanner');
    if (detail && (cls === 'err' || cls === 'warn')) { banner.textContent = '⚠️ ' + detail; banner.hidden = false; }
    else banner.hidden = true;
  }

  let toastTimer;
  function toast(msg, ms) {
    const el = $('#toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, ms || 2600);
  }

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const BUSY = [502, 503, 504];

  /* Le letture si riprovano da sole se il server si sta riavviando o risvegliando (502/503/504).
     I salvataggi no, per non creare note doppie: mostrano un messaggio chiaro. */
  async function api(method, url, body) {
    const tries = method === 'GET' ? 4 : 1;
    let last;
    for (let i = 0; i < tries; i++) {
      if (i) await wait([0, 3000, 8000, 15000][i]);
      let res;
      try {
        res = await fetch(url, {
          method,
          cache: 'no-store',
          headers: body ? { 'Content-Type': 'application/json' } : undefined,
          body: body ? JSON.stringify(body) : undefined
        });
      } catch (e) {
        last = new Error('connessione assente o server che si sta risvegliando');
        continue;
      }
      const json = await res.json().catch(() => ({}));
      if (res.ok) return json;
      if (BUSY.includes(res.status)) {
        last = new Error('il server si sta riavviando o risvegliando, errore ' + res.status + (method === 'GET' ? '' : ': riprova tra un minuto'));
        continue;
      }
      throw new Error(json.detail || json.error || ('Errore del server ' + res.status));
    }
    throw last;
  }

  let retryTimer;
  async function load(quiet) {
    try {
      const json = await api('GET', '/api/data');
      notes = Array.isArray(json.notes) ? json.notes : [];
      series = Array.isArray(json.series) ? json.series : [];
      try { localStorage.setItem(CACHE_KEY, JSON.stringify({ notes, series })); } catch (e) { /* ignora */ }
      if (json.database) setStatus('Sincronizzato', 'ok');
      else setStatus('Senza database', 'warn', 'Il server non ha le variabili Supabase: le note si perdono al riavvio.');
    } catch (e) {
      if (!quiet || !notes.length) {
        try {
          const c = JSON.parse(localStorage.getItem(CACHE_KEY)) || {};
          notes = c.notes || notes; series = c.series || series;
        } catch (er) { /* ignora */ }
      }
      setStatus('Offline', 'err', 'Impossibile leggere le note dal server (' + e.message + '). Vedi l\'ultima copia salvata su questo dispositivo: riprovo da sola tra poco.');
      // riprova presto invece di aspettare il prossimo aggiornamento
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => { if (!document.hidden) load(true); }, 20000);
    }
    renderAll();
  }

  /* Modifica rapida di una nota (trascinamento) */
  async function patchNote(id, patch, message) {
    const n = notes.find((x) => x.id === id);
    if (!n) return;
    Object.assign(n, patch);
    renderAll();
    setStatus('Salvataggio…', 'pending');
    try {
      const r = await api('PUT', '/api/notes/' + encodeURIComponent(id), Object.assign({ editor: me }, patch));
      const extra = (r.shifted ? ` · slittati anche ${r.shifted === 1 ? '1 episodio' : r.shifted + ' episodi'} dopo` : '') + queuedMsg(r.queued);
      if (message || extra) toast((message || 'Salvato') + extra, extra ? 5000 : 2600);
      await load(true);
    } catch (err) {
      setStatus('Non salvato', 'err', 'Modifica non salvata: ' + err.message);
      await load(true);
    }
  }

  function queuedMsg(q) {
    return q && q.length ? ` · ${q.length === 1 ? 'la miniserie' : 'le miniserie'} ${q.map((x) => '«' + x + '»').join(', ')} ${q.length === 1 ? 'parte' : 'partono'} dopo la fine della precedente` : '';
  }

  /* ---------- Pezzi comuni ---------- */
  function sortNotes(list, desc) {
    return list.slice().sort((a, b) => {
      const k = (a.date + (a.time || '99:99')).localeCompare(b.date + (b.time || '99:99'));
      return (desc ? -k : k) || (a.createdAt || '').localeCompare(b.createdAt || '');
    });
  }
  function byDate() {
    const out = {};
    for (const n of notes) (out[n.date] = out[n.date] || []).push(n);
    for (const k in out) out[k] = sortNotes(out[k]);
    return out;
  }
  function seriesOf(n) { return n.series ? series.find((s) => s.id === n.series) : null; }
  function isOpen(n) { return n.type !== 'uscita' && !n.done && n.stage !== 'pubblicato'; }

  function typeTag(n) {
    const t = TYPES[n.type] || TYPES.idea;
    return `<span class="tag type-${esc(n.type)}">${t.icon} ${esc(t.short)}${t.done && n.done ? ' · ' + t.done : ''}</span>`;
  }
  function editedBy(n) {
    return n.updatedBy && n.updatedAt && n.updatedAt !== n.createdAt && n.updatedBy !== n.author
      ? `<p class="muted small edited">modificata da ${esc(n.updatedBy)}</p>` : '';
  }
  function linkHtml(n) {
    return n.link ? `<a class="note-link" href="${esc(n.link)}" target="_blank" rel="noopener noreferrer">↗ ${esc(n.link.replace(/^https?:\/\/(www\.)?/, ''))}</a>` : '';
  }
  /* Etichette extra: miniserie, fase, a chi tocca */
  function extraTags(n) {
    const s = seriesOf(n);
    const parts = [];
    if (s) parts.push(`<span class="xtag x-series" title="Miniserie">❖ ${esc(s.name)}${n.episode ? ` · Ep. ${n.episode}/${s.episodes}` : ''}</span>`);
    else if (n.episode) parts.push(`<span class="xtag x-series">Ep. ${n.episode}</span>`);
    if (n.assignee && isOpen(n)) parts.push(`<span class="xtag x-who a-${esc(n.assignee.toLowerCase())}">tocca a ${esc(n.assignee)}</span>`);
    return parts.length ? `<div class="xtags">${parts.join('')}</div>` : '';
  }

  /* Firma a mano in fondo alla nota */
  function signature(n) {
    return `<p class="sign a-${esc(n.author.toLowerCase())}" title="Scritta da ${esc(n.author)}">— ${esc(n.author)}</p>`;
  }

  /* Nota nella lista dei giorni e nell'elenco */
  function noteCard(n, showDate) {
    return `<article class="note type-${esc(n.type)} ${n.done ? 'is-done' : ''}" data-id="${esc(n.id)}" tabindex="0" draggable="true">
      <div class="note-top">
        ${typeTag(n)}
        ${showDate ? `<span class="note-date">${esc(WD_SHORT[toDate(n.date).getDay()])} ${esc(longDate(n.date))}</span>` : ''}
        ${n.time ? `<span class="note-time">${esc(n.time)}</span>` : ''}
      </div>
      ${n.title ? `<h4>${esc(n.title)}</h4>` : ''}
      ${n.text ? `<p class="note-text">${esc(n.text)}</p>` : ''}
      ${extraTags(n)}
      ${linkHtml(n)}
      ${editedBy(n)}
      ${signature(n)}
    </article>`;
  }

  /* ---------- Chi scrive: colori ---------- */
  function applyTheme() {
    document.body.classList.toggle('theme-monica', me === 'Monica');
    document.body.classList.toggle('theme-giulia', me === 'Giulia');
    $('#greeting').textContent = `Ciao ${me}`;
    const doy = Math.floor((toDate(todayIso()) - new Date(toDate(todayIso()).getFullYear(), 0, 0)) / 86400000);
    $('#dailyQuote').textContent = `“${QUOTES[doy % QUOTES.length]}”`;
    $('#whoButtons').innerHTML = AUTHORS.map((a) =>
      `<button type="button" class="who-btn a-${a.toLowerCase()} ${a === me ? 'active' : ''}" data-who="${a}" aria-pressed="${a === me}"><span class="who-avatar">${a[0]}</span><span class="who-name">${a}</span></button>`).join('');
  }

  function renderLegend() {
    $('#legend').innerHTML = Object.entries(TYPES).map(([k, t]) =>
      `<span class="chip type-${k}">${t.icon} ${esc(t.label)}</span>`).join('');
  }

  /* ---------- Oggi in primo piano ---------- */
  function renderHero(map) {
    const today = todayIso();
    const d = toDate(today);
    const list = map[today] || [];
    const tiles = list.map((n) => `
      <article class="tile type-${esc(n.type)} ${n.done ? 'is-done' : ''}" data-id="${esc(n.id)}" tabindex="0" draggable="true">
        <div class="tile-head">${typeTag(n)}${n.time ? `<span class="tile-time">${esc(n.time)}</span>` : ''}</div>
        <div class="tile-body">
          ${n.title ? `<h4>${esc(n.title)}</h4>` : ''}
          ${n.text ? `<p class="note-text">${esc(n.text)}</p>` : ''}
          ${extraTags(n)}
          ${linkHtml(n)}
        </div>
        <div class="tile-foot">${signature(n)}</div>
      </article>`).join('');
    $('#todayHero').innerHTML = `
      <div class="hero-date">
        <span class="k">la pagina di oggi</span>
        <span class="d">${d.getDate()}</span>
        <span class="m">${WD_LONG[d.getDay()]} · ${MONTHS[d.getMonth()]} ${d.getFullYear()}</span>
      </div>
      <div class="hero-tiles">
        ${tiles}
        <button type="button" class="tile tile-add" data-add="${today}">
          <span class="plus">+</span>
          <span>${list.length ? 'Scrivi un\'altra riga' : 'Pagina ancora bianca.<br>Scrivi la prima riga'}</span>
        </button>
      </div>`;
  }

  /* ---------- Agenda mensile ---------- */
  function renderMonth(map) {
    const [y, m] = month.split('-').map(Number);
    $('#monthTitle').textContent = `${MONTHS[m - 1]} ${y}`;
    const first = new Date(y, m - 1, 1);
    const start = new Date(y, m - 1, 1 - ((first.getDay() + 6) % 7));
    const today = todayIso();
    let html = '';
    const counts = { uscita: 0, video: 0, idea: 0, creare: 0 };
    for (let i = 0; i < 42; i++) {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      const out = d.getMonth() !== m - 1;
      if (i === 35 && out) break;
      const key = iso(d);
      const list = map[key] || [];
      if (!out) list.forEach((n) => { counts[n.type] = (counts[n.type] || 0) + 1; });
      const types = Object.keys(TYPES).filter((t) => list.some((n) => n.type === t));
      const who = AUTHORS.filter((a) => list.some((n) => n.author === a));
      const title = list.length ? list.map((n) => `${n.time ? n.time + ' ' : ''}${TYPES[n.type].short}: ${n.title || n.text} (${n.author})`).join('\n') : 'Nessuna nota';
      html += `<button type="button" class="mday${out ? ' out' : ''}${key === today ? ' today' : ''}${list.length ? ' has' : ''}${key < today ? ' past' : ''}" data-goto="${key}" title="${esc(title)}">
        <span class="mnum">${d.getDate()}</span>
        <span class="mdots">${types.map((t) => `<i class="dot type-${t}"></i>`).join('')}</span>
        ${who.length ? `<span class="mwho">${who.map((a) => `<b class="a-${a.toLowerCase()}">${a[0]}</b>`).join('')}</span>` : ''}
      </button>`;
    }
    $('#monthGrid').innerHTML = html;
    $('#monthFoot').innerHTML = Object.entries(TYPES).map(([k]) =>
      `<span class="mcount"><i class="dot type-${k}"></i><b>${counts[k] || 0}</b> ${esc(counts[k] === 1 ? TYPES[k].one : TYPES[k].many)}</span>`).join('');
  }

  /* Porta la lista dei giorni al giorno scelto nel mese */
  function goToDay(day) {
    const today = todayIso();
    let changed = false;
    if (day < mondayOf(today) && !view.showPast) { view.showPast = true; $('#showPast').checked = true; changed = true; }
    const ahead = Math.round((toDate(day) - toDate(today)) / 86400000);
    if (ahead > view.daysAhead) {
      const opt = [30, 60, 90, 180].find((v) => v >= ahead) || 180;
      if (ahead <= 180) { view.daysAhead = opt; $('#daysAhead').value = String(opt); changed = true; }
    }
    if (changed) { saveView(); renderCalendar(byDate()); }
    const row = document.getElementById('d-' + day);
    if (!row) { openForm(null, day); return; }
    row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    row.classList.remove('flash');
    void row.offsetWidth;
    row.classList.add('flash');
  }

  /* ---------- Riepilogo ---------- */
  function renderOverview() {
    const today = todayIso();
    const from = addDays(today, -6);
    const week = notes.filter((n) => n.date >= from && n.date <= today);
    const mine = notes.filter((n) => n.assignee === me && isOpen(n)).length;
    const metrics = [
      ['uscita', 'Uscite pubblicate', week.filter((n) => n.type === 'uscita').length, 'Negli ultimi 7 giorni', '<path d="m9 7 8 5-8 5z"/><rect x="3" y="4" width="18" height="16" rx="3"/>'],
      ['video', 'Video registrati', week.filter((n) => n.type === 'video').length, 'Negli ultimi 7 giorni', '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3.5" fill="currentColor"/>'],
      ['creare', 'Da creare', notes.filter((n) => n.type === 'creare' && !n.done).length, 'Ancora da fare', '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13 7 4 4M4 20l3-1"/>'],
      ['idea', 'Idee', notes.filter((n) => n.type === 'idea' && !n.done).length, 'Ancora da realizzare', '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2V16h5v-.1c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z"/>'],
      ['me', `Tocca a ${me}`, mine, mine ? 'Ancora da fare' : 'Niente in sospeso', '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>']
    ];
    $('#weekOverview').innerHTML = metrics.map(([k, label, value, caption, path]) =>
      `<article class="metric metric-${k}"><div class="metric-top"><span>${esc(label)}</span><span class="metric-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg></span></div><strong>${value}</strong><small>${caption}</small></article>`
    ).join('');
  }

  /* ---------- Giorni, scendendo ---------- */
  function renderCalendar(map) {
    const today = todayIso();
    let from = mondayOf(today);
    if (view.showPast) {
      const firstNote = notes.reduce((m, n) => (n.date < m ? n.date : m), today);
      from = mondayOf(firstNote < addDays(today, -60) ? addDays(today, -60) : firstNote);
    }
    const to = addDays(today, Number(view.daysAhead) || 60);

    const weeks = [];
    for (let day = from; day <= to; day = addDays(day, 1)) {
      const mon = mondayOf(day);
      let w = weeks[weeks.length - 1];
      if (!w || w.monday !== mon) { w = { monday: mon, days: [] }; weeks.push(w); }
      w.days.push(day);
    }

    $('#calendar').innerHTML = weeks.map((w) => {
      const counts = { uscita: 0, video: 0, idea: 0, creare: 0 };
      w.days.forEach((day) => (map[day] || []).forEach((n) => { counts[n.type] = (counts[n.type] || 0) + 1; }));
      const idx = Math.round((toDate(w.monday) - toDate('2026-01-05')) / (7 * 86400000));
      return `
      <section class="week w${((idx % 4) + 4) % 4}">
        <header class="week-head">
          <div class="week-title"><span class="week-bar"></span><h3>${weekRange(w.monday)}</h3></div>
          <div class="week-meta">
            ${Object.entries(counts).filter(([, c]) => c).map(([k, c]) => `<span class="chip type-${k}">${c} ${esc(c === 1 ? TYPES[k].one : TYPES[k].many)}</span>`).join('')}
          </div>
        </header>
        <div class="grid-head"><div>Giorno</div><div>Annotazioni <span class="hint">· trascina una nota su un altro giorno per spostarla</span></div></div>
        ${w.days.map((day) => rowHtml(day, map[day] || [], today)).join('')}
      </section>`;
    }).join('');
  }

  function rowHtml(day, list, today) {
    const d = toDate(day);
    const wd = d.getDay();
    return `
      <div class="drow${day === today ? ' today' : ''}${day < today ? ' past' : ''}${wd === 0 || wd === 6 ? ' weekend' : ''}" id="d-${day}" data-drop-day="${day}">
        <div class="c-day">
          <div class="day-id"><span class="dnum">${d.getDate()}</span><span class="dname">${WD_SHORT[wd]}</span></div>
          ${day === today ? '<span class="today-badge">Oggi</span>' : ''}
        </div>
        <div class="c-notes">
          ${list.map((n) => noteCard(n, false)).join('')}
          <button type="button" class="add-note" data-add="${day}" aria-label="Aggiungi nota al ${longDate(day)}">+ scrivi</button>
        </div>
      </div>`;
  }

  /* ---------- Miniserie ---------- */
  function seriesNotes(s) { return notes.filter((n) => n.series === s.id); }

  /* Il primo lunedì dopo un giorno: il video lungo di Monica esce sempre il lunedì alle 13:00 */
  function nextMonday(day) {
    const wd = toDate(day).getDay(); // 0 domenica … 1 lunedì
    return addDays(day, ((8 - wd) % 7) || 7);
  }

  /* Le 13:00 (o l'ora data) di quel giorno sono già prese da un altro video? */
  function slotOccupant(date, time, exceptSeries) {
    if (!time) return null;
    return notes.find((n) => n.date === date && n.time === time && n.series !== exceptSeries &&
      n.type !== 'idea' && !(n.type === 'creare' && n.done)) || null;
  }
  function slotBusy(date, time, exceptSeries) { return Boolean(slotOccupant(date, time, exceptSeries)); }

  /* Le date proposte dopo il finale */
  function afterFinalePlan(s) {
    const finale = sortNotes(seriesNotes(s).filter((n) => n.episode === s.episodes)).pop();
    if (!finale) return null;
    const lungo = nextMonday(finale.date);
    const items = [
      { plan: 'teaser', date: addDays(lungo, -AFTER.teaserBefore), time: '', title: `Short di anticipazione – ${s.name}`, text: `Anticipa il video lungo del ${longDate(lungo)}` },
      { plan: 'lungo', date: lungo, time: AFTER.time, title: `Video lungo – ${s.name}`, text: 'Tutti gli episodi uniti (almeno 8 minuti per la monetizzazione)' }
    ];
    const existing = seriesNotes(s);
    items.forEach((it) => { const n = existing.find((m) => m.plan === it.plan); it.exists = Boolean(n); if (n) { it.date = n.date; it.time = n.time || ''; } });
    return { finale, items };
  }

  /* Caselle degli episodi: pubblicato, in lavorazione, mancante */
  function epsGrid(s) {
    const sn = seriesNotes(s);
    const eps = [];
    let published = 0;
    for (let e = 1; e <= s.episodes; e++) {
      const ofEp = sortNotes(sn.filter((n) => n.episode === e));
      const pub = ofEp.find((n) => n.type === 'uscita' || n.stage === 'pubblicato');
      const any = ofEp[ofEp.length - 1];
      if (pub) published++;
      const state = pub ? 'pub' : any ? 'work' : 'none';
      const info = pub ? `pubblicato il ${shortDate(pub.date)}` : any ? `${TYPES[any.type].short} · ${shortDate(any.date)}` : 'non ancora in agenda';
      eps.push(`<button type="button" class="ep ep-${state}" ${any ? `data-id="${esc((pub || any).id)}"` : `data-new-ep="${e}" data-series="${esc(s.id)}"`} title="Ep. ${e}: ${esc(info)}"><b>${e}</b><small>${esc(pub ? shortDate(pub.date) : any ? shortDate(any.date) : '—')}</small></button>`);
    }
    return { eps, published };
  }

  function renderSeries() {
    const list = series.filter((s) => s.kind !== 'lungo').slice().sort((a, b) => Number(a.archived) - Number(b.archived) || (b.createdAt || '').localeCompare(a.createdAt || ''));
    if (!list.length) {
      $('#seriesList').innerHTML = '<p class="empty card">Nessuna miniserie. Aggiungi la prima qui sopra, poi collega gli episodi dalle note.</p>';
      return;
    }
    $('#seriesList').innerHTML = list.map((s) => {
      const sn = seriesNotes(s);
      const { eps, published } = epsGrid(s);
      const pct = Math.round((published / s.episodes) * 100);
      const after = afterFinalePlan(s);
      const missing = after ? after.items.filter((it) => !it.exists) : [];
      const extras = sortNotes(sn.filter((n) => !n.episode));
      return `
      <article class="series-card ${s.archived ? 'is-archived' : ''}" data-series-id="${esc(s.id)}">
        <header class="series-head">
          <div>
            <h3>${esc(s.name)}</h3>
            <p class="muted small">${s.episodes} episodi · ${published} pubblicati${s.archived ? ' · archiviata' : ''}</p>
          </div>
          <div class="series-actions">
            <button type="button" class="ctrl" data-plan-series="${esc(s.id)}">Pianifica episodi</button>
            <button type="button" class="ctrl" data-archive-series="${esc(s.id)}">${s.archived ? 'Riattiva' : 'Archivia'}</button>
            <button type="button" class="ctrl danger" data-delete-series="${esc(s.id)}" title="Elimina la miniserie e le sue note in agenda">✕</button>
          </div>
        </header>
        <div class="progress"><span style="width:${pct}%"></span></div>
        <div class="eps">${eps.join('')}</div>
        ${after ? `
        <div class="after">
          <h4><span class="hand-kicker small-k">dopo il finale</span> del ${esc(shortDate(after.finale.date))}</h4>
          <ul>${after.items.map((it) => `<li class="${it.exists ? 'ok' : ''}"><span class="a-date">${esc(shortDate(it.date))}${it.time ? ' · ' + it.time : ''}</span> ${esc(it.title)} ${it.exists ? '<b>✓ in agenda</b>' : ''}</li>`).join('')}</ul>
          ${missing.length ? `<button type="button" class="ctrl primary" data-after-series="${esc(s.id)}">Aggiungi ${missing.length === after.items.length ? 'tutto' : 'quelli mancanti'} in agenda</button>` : '<p class="muted small">Tutto già in agenda. Puoi spostare le date trascinando le note.</p>'}
        </div>` : `<p class="muted small after-hint">Quando in agenda c'è il finale (Ep. ${s.episodes}), qui compaiono le date del video lungo (il lunedì dopo, alle 13:00) e dello Short di anticipazione.</p>`}
        ${extras.length ? `<div class="series-extra"><h4>Altre note della miniserie</h4>${extras.map((n) => `<button type="button" class="mini-note type-${esc(n.type)}" data-id="${esc(n.id)}">${esc(shortDate(n.date))} · ${esc(n.title || n.text.slice(0, 50))}</button>`).join('')}</div>` : ''}
      </article>`;
    }).join('');
  }

  /* ---------- Video lunghi ---------- */
  function isDerived(s) { return s.kind === 'lungo' && (s.origin ? s.origin !== 'diretto' : Boolean(s.source)); }

  /* Le date dei video lunghi diretti le calcola planner.js: è lo stesso calcolo che fa il server.
     "extra" è una scheda in prova (quella del modulo, non ancora salvata) che prende il posto di quella vera. */
  function planWith(extra) {
    const list = extra ? series.filter((x) => x.id !== extra.id).concat(extra) : series;
    let all = notes;
    // la scheda del modulo non ha ancora la nota del video lungo: la conto come se ci fosse già
    if (extra && !extra.archived && !isDerived(extra) && !notes.some((n) => n.series === extra.id && n.plan === 'lungo')) {
      all = notes.concat({ id: '_lungo_' + extra.id, series: extra.id, plan: 'lungo', date: extra.longDate, time: extra.longTime || '', type: 'creare', title: '', text: '' });
    }
    return window.Planner.plan({ notes: all, series: list });
  }

  /* Il video lungo e gli episodi della sua miniserie, con le date calcolate */
  function longItems(s, planned) {
    const today = todayIso();
    const longItem = { plan: 'lungo', date: s.longDate, time: s.longTime || '', title: `Video lungo – ${s.name}`, type: s.longDate <= today ? 'uscita' : 'creare', assignee: s.assignee || '' };
    if (isDerived(s)) {
      // nato da una miniserie: la nota del video lungo sta nella miniserie di origine, niente episodi dopo
      const home = s.source || s.id;
      longItem.series = home;
      longItem.note = notes.find((n) => n.series === home && n.plan === 'lungo') || null;
      return [longItem];
    }
    const P = planned || planWith(s.archived ? null : s);
    const slot = P.slots[s.id] || { eps: [] };
    longItem.date = slot.long || s.longDate;
    // il video lungo resta sempre nel giorno scelto: segnala solo se a quell'ora c'è già qualcosa
    // (contando gli episodi delle altre miniserie nel giorno in cui finiranno, non dove sono adesso)
    longItem.conflict = longItem.time ? notes.find((n) => n.series !== s.id && n.time === longItem.time && n.type !== 'idea' &&
      !(n.type === 'creare' && n.done) && (P.dates[n.id] !== undefined ? P.dates[n.id] : n.date) === longItem.date) || null : null;
    const items = [longItem];
    slot.eps.forEach((ep) => items.push({ episode: ep.episode, date: ep.date, time: ep.time || s.partsTime || '', title: `${s.name} – Ep. ${ep.episode}`, type: 'creare', assignee: s.assignee || '', skipped: ep.skipped || [] }));
    items.waitedFor = slot.waitedFor || null;
    const sn = seriesNotes(s);
    items.forEach((it) => { it.note = sn.find((n) => (it.plan ? n.plan === it.plan : n.episode === it.episode)) || null; });
    return items;
  }

  /* Il giorno proposto per un video lungo nato da una miniserie: 4 giorni dopo il finale */
  function derivedDate(sourceId) {
    const src = series.find((x) => x.id === sourceId);
    if (!src) return '';
    const fin = sortNotes(seriesNotes(src).filter((n) => n.episode === src.episodes)).pop();
    return fin ? nextMonday(fin.date) : '';
  }

  /* Una nota già in agenda nel giorno e all'ora del video lungo, non collegata a niente:
     è il video lungo scritto a mano prima (per esempio prima di creare la scheda) e va usata quella */
  function existingLongNote(s, it) {
    return notes.find((n) => n.date === it.date && (!it.time || n.time === it.time) && !n.series && !n.episode &&
      n.type !== 'idea') || null;
  }

  /* Collega il video lungo scritto a mano e, solo se richiesto, mette in agenda le note che mancano.
     Le date le calcola il server: qui non si sposta niente. */
  async function syncLong(s, createMissing) {
    const items = longItems(s);
    const L = items[0];
    let linked = 0;
    const mine = L && L.plan && !L.note ? existingLongNote(s, L) : null;
    if (mine) {
      await api('PUT', '/api/notes/' + encodeURIComponent(mine.id), { editor: me, soloQuesta: true, series: L.series || s.id, plan: 'lungo', assignee: L.assignee });
      linked = 1;
      L.note = mine;
    }
    let created = 0, queued = [];
    if (createMissing) {
      const missing = items.filter((it) => !it.note).map((it) => ({
        date: it.date, time: it.time, type: it.type, author: me, editor: me, title: it.title,
        series: it.series || s.id, episode: it.episode || null, plan: it.plan || '', assignee: it.assignee,
        text: it.plan ? (isDerived(s) ? 'Gli episodi della miniserie uniti in un unico video' : `Da qui nasce la miniserie in ${s.episodes} episodi`) : ''
      }));
      if (missing.length) {
        const bulk = await api('POST', '/api/notes/bulk', { notes: missing });
        created = missing.length; queued = bulk.queued || [];
      }
    }
    return { created, linked, queued };
  }

  function longFormValues() {
    const f = $('#longForm');
    return {
      kind: 'lungo', origin: longOrigin, source: longOrigin === 'miniserie' ? f.source.value : '',
      name: f.name.value.trim(), longDate: f.longDate.value, longTime: f.longTime.value,
      episodes: Number(f.episodes.value) || 6, after: f.after.value === '' ? 3 : Number(f.after.value),
      every: Number(f.every.value) || 1, partsTime: f.partsTime.value, assignee: longAssignee, editor: me, author: me
    };
  }

  function renderLongForm() {
    $('#longOrigin').innerHTML = [['miniserie', '❖ Dalla miniserie delle 21', 'episodi uniti, niente episodi dopo'], ['diretto', '▶ Diretto → diventa miniserie', 'episodi alle 13:00']].map(([k, l, d]) =>
      `<button type="button" class="seg ${k === longOrigin ? 'on on-all' : ''}" data-long-origin="${k}"><b>${l}</b><small>${d}</small></button>`).join('');
    $('#longForm').classList.toggle('derived', longOrigin === 'miniserie');
    const srcSel = $('#longSource');
    const cur = srcSel.value;
    const inedite = series.filter((x) => x.kind !== 'lungo' && (!x.archived || x.id === cur));
    srcSel.innerHTML = '<option value="">— scegli la miniserie —</option>' + inedite.map((x) => `<option value="${esc(x.id)}">${esc(x.name)} (${x.episodes} ep.)</option>`).join('');
    srcSel.value = cur;
    $('#toAgendaLabel').textContent = longEditId
      ? 'Rimetti in agenda anche le note che mancano (per esempio quelle eliminate)'
      : longOrigin === 'miniserie' ? 'Metti subito in agenda il video lungo' : 'Metti subito in agenda il video lungo e tutti gli episodi';
    $('#longAssignee').innerHTML = [''].concat(AUTHORS).map((p) =>
      `<button type="button" class="seg ${p ? 'a-' + p.toLowerCase() : 'on-all'} ${p === longAssignee ? 'on' : ''}" data-long-who="${p}">${p || 'Nessuna'}</button>`).join('');
    const v = longFormValues();
    if (!v.longDate) { $('#longPreview').innerHTML = ''; return; }
    if (longOrigin === 'miniserie') {
      const src = series.find((x) => x.id === v.source);
      $('#longPreview').innerHTML = `<span class="lp-step lp-long">▶ <b>${esc(shortDate(v.longDate))}</b>${v.longTime ? ' ' + v.longTime : ''} · video lungo${v.assignee ? ` di ${esc(v.assignee)}` : ''}</span>
        <span class="lp-step">${src ? `❖ episodi uniti di «${esc(src.name)}»` : '❖ scegli la miniserie da cui nasce'}</span>
        <span class="lp-step">niente episodi dopo</span>`;
      return;
    }
    const editingS = longEditId ? series.find((x) => x.id === longEditId) : null;
    // la scheda come sarà dopo il salvataggio (con "Modifica" di data o ritmo gli spostamenti a mano si azzerano)
    const fake = Object.assign({}, editingS || {}, { id: longEditId || '_nuovo', createdAt: editingS ? editingS.createdAt : '~', origin: 'diretto', archived: false }, v);
    if (!editingS || editingS.longDate !== v.longDate || Number(editingS.after) !== v.after || Number(editingS.every || 1) !== v.every) fake.pauses = {};
    const P = planWith(fake);
    const items = longItems(fake, P);
    const L = items[0], first = items[1], last = items[items.length - 1];
    const notes13 = [];
    // cosa si sposta delle altre miniserie salvando questa scheda
    notes.filter((n) => n.series !== fake.id && P.dates[n.id] && P.dates[n.id] !== n.date).slice(0, 4).forEach((n) => {
      notes13.push(`«${n.title || 'nota'}» passa da ${shortDate(n.date)} a ${shortDate(P.dates[n.id])}`);
    });
    if (items.waitedFor) notes13.push(`la miniserie aspetta la fine di «${items.waitedFor.name}» (${shortDate(items.waitedFor.end)})`);
    items.forEach((it) => (it.skipped || []).forEach((sk) => {
      notes13.push(`${shortDate(sk.date)} alle ${it.time} c'è già «${sk.note.title || sk.note.text.slice(0, 40)}» (${sk.note.author}): l'Ep. ${it.episode} passa al giorno dopo`);
    }));
    const c = L.conflict && (!L.note || L.conflict.id !== L.note.id) ? L.conflict : null;
    $('#longPreview').innerHTML = `<span class="lp-step lp-long">▶ <b>${esc(shortDate(L.date))}</b>${v.longTime ? ' ' + v.longTime : ''} · video lungo${v.assignee ? ` di ${esc(v.assignee)}` : ''}</span>
      <span class="lp-arrow">→</span>
      <span class="lp-step lp-parts">❖ <b>${esc(shortDate(first ? first.date : addDays(v.longDate, v.after)))}</b>${v.partsTime ? ' ' + v.partsTime : ''} · parte la miniserie</span>
      <span class="lp-arrow">→</span>
      <span class="lp-step">finale Ep. ${v.episodes} · <b>${esc(shortDate(last.date))}</b></span>
      ${c ? (!c.series && !c.episode && c.type !== 'idea'
        ? `<span class="lp-linked">✓ ${esc(shortDate(L.date))} alle ${esc(L.time)} c'è già «${esc(c.title || c.text.slice(0, 40))}»: la uso come questo video lungo, senza crearne un'altra</span>`
        : `<span class="lp-conflict">⚠️ ${esc(shortDate(L.date))} alle ${esc(L.time)} c'è già «${esc(c.title || c.text.slice(0, 40))}» (${esc(c.author)}): il video lungo resta comunque in quel giorno</span>`) : ''}
      ${notes13.length ? `<ul class="lp-wait-list">${notes13.map((t) => `<li>↻ ${esc(t)}</li>`).join('')}</ul>` : ''}`;
  }

  function resetLongForm() {
    const f = $('#longForm');
    f.reset();
    longEditId = '';
    // resta il tipo scelto l'ultima volta (diretto = di solito Giulia, dalla miniserie = Monica)
    longAssignee = longOrigin === 'diretto' ? 'Giulia' : 'Monica';
    f.longDate.value = todayIso();
    f.firstDate.value = addDays(f.longDate.value, 3);
    $('#longFormTitle').textContent = 'Nuovo video lungo';
    $('#longSubmit').textContent = '+ Aggiungi video lungo';
    $('#longCancel').hidden = true;
    $('#longError').hidden = true;
    renderLongForm();
  }

  function editLong(id) {
    const s = series.find((x) => x.id === id);
    if (!s) return;
    const f = $('#longForm');
    longEditId = id;
    f.name.value = s.name; f.longDate.value = s.longDate; f.longTime.value = s.longTime || '';
    f.episodes.value = s.episodes; f.after.value = s.after == null ? 3 : s.after; f.every.value = s.every || 1;
    f.firstDate.value = addDays(s.longDate, s.after == null ? 3 : s.after);
    f.partsTime.value = s.partsTime || ''; longAssignee = s.assignee || '';
    longOrigin = s.origin === 'diretto' ? 'diretto' : 'miniserie';
    renderLongForm();
    f.source.value = s.source || '';
    f.toAgenda.checked = false;
    $('#longFormTitle').textContent = `Modifica «${s.name}»`;
    $('#longSubmit').textContent = 'Salva e aggiorna l\'agenda';
    $('#longCancel').hidden = false;
    renderLongForm();
    f.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function submitLong(e) {
    e.preventDefault();
    const v = longFormValues();
    const err = $('#longError');
    if (!v.name) { err.textContent = 'Scrivi il titolo del video lungo.'; err.hidden = false; return; }
    if (!v.longDate) { err.textContent = 'Scegli il giorno di uscita.'; err.hidden = false; return; }
    if (v.origin === 'miniserie' && !v.source) { err.textContent = 'Scegli la miniserie delle 21 da cui nasce il video lungo.'; err.hidden = false; return; }
    const toAgenda = $('#longForm').toAgenda.checked;
    const btn = $('#longSubmit');
    btn.disabled = true;
    try {
      const editing = Boolean(longEditId);
      const json = editing
        ? await api('PUT', '/api/series/' + encodeURIComponent(longEditId), v)
        : await api('POST', '/api/series', v);
      await load(true);
      let msg = editing ? 'Video lungo aggiornato' : 'Video lungo aggiunto';
      if (json.removed) msg += ` · ${json.removed} episodi in più tolti dall'agenda`;
      if (json.shifted) msg += ` · ${json.shifted === 1 ? '1 nota spostata' : json.shifted + ' note spostate'}`;
      const s = series.find((x) => x.id === json.item.id) || json.item;
      const r = await syncLong(s, toAgenda);
      if (r.created) msg += ` · ${r.created} note in agenda`;
      if (r.linked) msg += ' · collegato il video lungo che era già in agenda';
      msg += queuedMsg((json.queued || []).concat(r.queued).filter((x, k, arr) => x !== s.name && arr.indexOf(x) === k));
      await load(true);
      toast(msg);
      resetLongForm();
    } catch (er) {
      err.textContent = 'Non salvato: ' + er.message; err.hidden = false;
    } finally { btn.disabled = false; }
  }

  function derivedCard(s, today) {
    const it = longItems(s)[0];
    const ln = it.note;
    const src = series.find((x) => x.id === s.source);
    const srcEps = src ? epsGrid(src) : null;
    const state = ln ? (ln.type === 'uscita' && ln.date <= today ? '✓ uscito' : '✓ in agenda') : 'non in agenda';
    return `
      <article class="series-card long-card ${s.assignee ? 'owner-' + s.assignee.toLowerCase() : ''} ${s.archived ? 'is-archived' : ''}">
        <header class="series-head">
          <div>
            <span class="hand-kicker small-k">video lungo${s.assignee ? ' di ' + esc(s.assignee) : ''}</span>
            <h3>${esc(s.name)}</h3>
          </div>
          <div class="series-actions">
            <button type="button" class="ctrl" data-long-edit="${esc(s.id)}">Modifica</button>
            <button type="button" class="ctrl" data-archive-series="${esc(s.id)}">${s.archived ? 'Riattiva' : 'Archivia'}</button>
            <button type="button" class="ctrl danger" data-delete-series="${esc(s.id)}" title="Elimina il video lungo e le sue note in agenda">✕</button>
          </div>
        </header>
        <div class="long-flow">
          <div class="flow-step flow-source">
            <small>Nasce dalla miniserie delle 21</small><b>${src ? esc(src.name) : '—'}</b><em>${src ? `${srcEps.published} episodi su ${src.episodes} usciti` : 'miniserie non trovata'}</em>
          </div>
          <span class="flow-arrow">→ episodi uniti →</span>
          <button type="button" class="flow-step flow-long ${ln ? 'has' : ''}" ${ln ? `data-id="${esc(ln.id)}"` : ''}>
            <small>Video lungo · 13:00</small><b>${esc(shortDate(ln ? ln.date : s.longDate))}${s.longTime ? ' · ' + esc(s.longTime) : ''}</b><em>${state}</em>
          </button>
        </div>
        <p class="muted small">Video lungo nato da una miniserie: non ha episodi dopo.</p>
        ${ln ? '' : `<button type="button" class="ctrl primary" data-long-agenda="${esc(s.id)}">Metti in agenda il video lungo</button>`}
      </article>`;
  }

  function renderLong() {
    const list = series.filter((s) => s.kind === 'lungo')
      .sort((a, b) => Number(a.archived) - Number(b.archived) || (b.longDate || '').localeCompare(a.longDate || ''));
    if (!list.length) {
      $('#longList').innerHTML = '<p class="empty card">Nessun video lungo. Aggiungi il primo qui sopra: l\'agenda calcola da sola quando parte la miniserie.</p>';
      return;
    }
    const today = todayIso();
    $('#longList').innerHTML = list.map((s) => {
      if (isDerived(s)) return derivedCard(s, today);
      const items = longItems(s);
      const longIt = items[0];
      const ln = longIt.note;
      const longState = ln && ln.type === 'uscita' ? (ln.date <= today ? '✓ uscito' : '✓ in agenda') : ln ? '✓ in agenda' : 'non in agenda';
      const { eps, published } = epsGrid(s);
      const pct = Math.round((published / s.episodes) * 100);
      const missing = items.filter((it) => !it.note).length;
      const first = items[1];
      return `
      <article class="series-card long-card ${s.assignee ? 'owner-' + s.assignee.toLowerCase() : ''} ${s.archived ? 'is-archived' : ''}">
        <header class="series-head">
          <div>
            <span class="hand-kicker small-k">video lungo${s.assignee ? ' di ' + esc(s.assignee) : ''}</span>
            <h3>${esc(s.name)}</h3>
          </div>
          <div class="series-actions">
            <button type="button" class="ctrl" data-long-edit="${esc(s.id)}">Modifica</button>
            <button type="button" class="ctrl" data-archive-series="${esc(s.id)}">${s.archived ? 'Riattiva' : 'Archivia'}</button>
            <button type="button" class="ctrl danger" data-delete-series="${esc(s.id)}" title="Elimina il video lungo e le sue note in agenda">✕</button>
          </div>
        </header>
        <div class="long-flow">
          <button type="button" class="flow-step flow-long ${ln ? 'has' : ''}" ${ln ? `data-id="${esc(ln.id)}"` : ''}>
            <small>Video lungo</small><b>${esc(shortDate(s.longDate))}${s.longTime ? ' · ' + esc(s.longTime) : ''}</b><em>${longState}</em>
          </button>
          <span class="flow-arrow">→ ${(() => { const d = Math.round((toDate(first.note ? first.note.date : first.date) - toDate(s.longDate)) / 86400000); return d === 1 ? '1 giorno' : d + ' giorni'; })()} →</span>
          <div class="flow-step flow-parts">
            <small>Miniserie · ${s.episodes} episodi${items.waitedFor ? ` · in coda dopo «${esc(items.waitedFor.name)}»` : ''}</small><b>dal ${esc(shortDate(first.note ? first.note.date : first.date))}${s.partsTime ? ' · ' + esc(s.partsTime) : ''}</b><em>${s.assignee ? 'se ne occupa ' + esc(s.assignee) : 'nessuna assegnata'}${s.every > 1 ? ` · ogni ${s.every} giorni` : ''}</em>
          </div>
        </div>
        <div class="progress"><span style="width:${pct}%"></span></div>
        <p class="muted small">${published} episodi su ${s.episodes} pubblicati</p>
        <div class="eps">${eps.join('')}</div>
        ${missing ? `<button type="button" class="ctrl primary" data-long-agenda="${esc(s.id)}">Metti in agenda ${missing === items.length ? 'tutto' : `i ${missing} mancanti`}</button>` : '<p class="muted small">Tutto in agenda. Se cambi la data con “Modifica” o sposti una nota, le altre non ancora uscite si spostano da sole.</p>'}
      </article>`;
    }).join('');
  }

  function openPlan(id) {
    const s = series.find((x) => x.id === id);
    if (!s) return;
    planSeriesId = id;
    const f = $('#planForm');
    const sn = seriesNotes(s);
    const firstMissing = Array.from({ length: s.episodes }, (_, i) => i + 1).find((e) => !sn.some((n) => n.episode === e)) || 1;
    f.start.value = todayIso();
    f.time.value = '21:00';
    f.from.value = firstMissing;
    f.from.max = s.episodes;
    f.every.value = 1;
    $('#planTitle').textContent = `Pianifica «${s.name}»`;
    $('#planInfo').textContent = 'Crea in agenda una nota "Da creare" per ogni episodio. Gli episodi già presenti vengono saltati.';
    $('#planError').hidden = true;
    renderPlanPreview();
    $('#planDialog').showModal();
  }

  function planItems() {
    const s = series.find((x) => x.id === planSeriesId);
    const f = $('#planForm');
    if (!s || !f.start.value) return [];
    const from = Math.max(1, Math.min(s.episodes, Number(f.from.value) || 1));
    const every = Math.max(1, Number(f.every.value) || 1);
    const sn = seriesNotes(s);
    const out = [];
    for (let e = from, k = 0; e <= s.episodes; e++, k++) {
      out.push({ episode: e, date: addDays(f.start.value, k * every), time: f.time.value, exists: sn.some((n) => n.episode === e) });
    }
    return out;
  }

  function renderPlanPreview() {
    const items = planItems();
    $('#planPreview').innerHTML = items.length
      ? items.map((it) => `<span class="${it.exists ? 'skip' : ''}">Ep. ${it.episode} · ${esc(shortDate(it.date))}${it.time ? ' ' + it.time : ''}${it.exists ? ' (c\'è già)' : ''}</span>`).join('')
      : '';
  }

  async function submitPlan(e) {
    e.preventDefault();
    const s = series.find((x) => x.id === planSeriesId);
    const items = planItems().filter((it) => !it.exists);
    if (!s || !items.length) { $('#planError').textContent = 'Non c\'è nessun episodio nuovo da creare.'; $('#planError').hidden = false; return; }
    const payload = items.map((it) => ({
      date: it.date, time: it.time, type: 'creare', author: me, editor: me,
      title: `${s.name} – Ep. ${it.episode}`, series: s.id, episode: it.episode
    }));
    try {
      await api('POST', '/api/notes/bulk', { notes: payload });
      $('#planDialog').close();
      toast(`${payload.length} episodi aggiunti in agenda`);
      await load(true);
    } catch (err) {
      $('#planError').textContent = 'Non salvato: ' + err.message;
      $('#planError').hidden = false;
    }
  }

  async function addAfterFinale(id) {
    const s = series.find((x) => x.id === id);
    const after = s && afterFinalePlan(s);
    if (!after) return;
    const payload = after.items.filter((it) => !it.exists).map((it) => ({
      date: it.date, time: it.time, type: 'creare', author: me, editor: me,
      title: it.title, text: it.text, series: s.id, plan: it.plan, assignee: it.plan === 'lungo' ? 'Monica' : ''
    }));
    if (!payload.length) return;
    try {
      await api('POST', '/api/notes/bulk', { notes: payload });
      // il video lungo derivato compare anche nella sezione Video lunghi
      const lungo = after.items.find((it) => it.plan === 'lungo');
      if (lungo && !lungo.exists && !series.some((x) => x.kind === 'lungo' && x.source === s.id)) {
        await api('POST', '/api/series', { kind: 'lungo', origin: 'miniserie', source: s.id, name: s.name, episodes: s.episodes, longDate: lungo.date, longTime: lungo.time, assignee: 'Monica', editor: me, author: me });
      }
      toast(`${payload.length} note aggiunte in agenda`);
      await load(true);
    } catch (err) { setStatus('Non salvato', 'err', 'Non salvato: ' + err.message); }
  }

  function renderAll() {
    const map = byDate();
    applyTheme();
    renderHero(map);
    renderMonth(map);
    renderOverview();
    renderCalendar(map);
    renderSeries();
    renderLong();
    if ($('#longOrigin').innerHTML) renderLongForm(); // aggiorna l'elenco delle miniserie nel modulo
  }

  /* ---------- Modulo nota ---------- */
  /* Note che occupano già lo stesso giorno e orario (esclusa quella che si sta modificando) */
  function busyAt(date, time) {
    if (!date || !time) return [];
    return notes.filter((n) => n.date === date && n.time === time && BUSY_TYPES.includes(n.type) && (!editing || n.id !== editing.id));
  }

  function freeSlots(date) { return SLOTS.filter((t) => !busyAt(date, t).length); }

  function renderTimeHelp() {
    const f = $('#noteForm');
    const date = f.date.value, time = f.time.value;
    const relevant = BUSY_TYPES.includes(formType);
    $('#slotButtons').innerHTML = SLOTS.map((t) => {
      const busy = busyAt(date, t);
      const who = busy.length ? busy.map((n) => n.author).filter((a, i, arr) => arr.indexOf(a) === i).join(' e ') : '';
      return `<button type="button" class="slot-btn ${t === time ? 'on' : ''} ${busy.length && relevant ? 'busy' : ''}" data-slot="${t}" title="${busy.length ? 'Già occupato da ' + esc(who) : 'Libero'}">
        <b>${t}</b><em>${SLOT_USE[t]}</em><small>${busy.length ? 'occupato · ' + esc(who) : 'libero'}</small></button>`;
    }).join('');

    const box = $('#timeWarning');
    const busy = relevant ? busyAt(date, time) : [];
    if (!busy.length) { box.hidden = true; box.innerHTML = ''; return; }
    const free = freeSlots(date).filter((t) => t !== time);
    box.innerHTML = `<strong>⚠️ Alle ${esc(time)} del ${esc(longDate(date))} c'è già:</strong>
      <ul>${busy.map((n) => `<li>${typeTag(n)} <b>${esc(n.title || n.text.slice(0, 60))}</b> — ${esc(n.author)}</li>`).join('')}</ul>
      ${free.length
        ? `<div class="warn-actions"><span>Spostala a un orario libero:</span>${free.map((t) => `<button type="button" class="ctrl small-btn" data-slot="${t}">${t}</button>`).join('')}</div>`
        : '<p class="small">Gli orari soliti di questo giorno sono tutti occupati.</p>'}`;
    box.hidden = false;
  }

  function renderChoices() {
    $('#typeChoice').innerHTML = Object.entries(TYPES).map(([k, t]) =>
      `<button type="button" class="seg type-${k} ${k === formType ? 'on' : ''}" data-ftype="${k}" aria-pressed="${k === formType}">${t.icon} ${esc(t.label)}</button>`).join('');
    $('#authorChoice').innerHTML = AUTHORS.map((a) =>
      `<button type="button" class="seg a-${a.toLowerCase()} ${a === formAuthor ? 'on' : ''}" data-fauthor="${a}" aria-pressed="${a === formAuthor}">${a}</button>`).join('');
    $('#assigneeChoice').innerHTML = [''].concat(AUTHORS).map((a) =>
      `<button type="button" class="seg ${a ? 'a-' + a.toLowerCase() : 'on-all'} ${a === formAssignee ? 'on' : ''}" data-fassignee="${a}" aria-pressed="${a === formAssignee}">${a || 'Nessuna'}</button>`).join('');
    $('#doneWrap').hidden = !TYPES[formType].done;
    if (TYPES[formType].done) $('#doneLabel').textContent = TYPES[formType].check;
    renderTimeHelp();
  }

  function fillSelects(note) {
    const active = series.filter((s) => !s.archived || (note && note.series === s.id));
    $('#seriesSelect').innerHTML = '<option value="">— nessuna</option>' +
      active.map((s) => `<option value="${esc(s.id)}">${s.kind === 'lungo' ? 'Video lungo: ' : ''}${esc(s.name)} (${s.episodes} ep.)</option>`).join('');
  }

  /* note: nota da modificare; date: giorno per una nota nuova; preset: campi già compilati per una nota nuova */
  function openForm(note, date, preset) {
    editing = note || null;
    const p = note || preset || {};
    const f = $('#noteForm');
    f.reset();
    fillSelects(note);
    formType = p.type || 'uscita';
    formAuthor = note ? note.author : me;
    formAssignee = p.assignee || '';
    f.date.value = p.date || date || todayIso();
    f.time.value = p.time || '';
    conflictOk = '';
    $('#saveNote').textContent = 'Salva';
    f.title.value = p.title || '';
    f.text.value = p.text || '';
    f.link.value = p.link || '';
    f.series.value = p.series || '';
    f.episode.value = p.episode || '';
    f.done.checked = Boolean(p.done);
    $('#formTitle').textContent = note ? 'Riscrivi la pagina' : (preset && preset.copyOf ? 'Copia della pagina' : `Nuova pagina · ${longDate(f.date.value)}`);
    $('#deleteNote').hidden = !note;
    $('#duplicateNote').hidden = !note;
    $('#formError').hidden = true;
    $('#formMeta').textContent = note
      ? `Creata da ${note.author}${note.createdAt ? ' il ' + stamp(note.createdAt) : ''}` +
        (note.updatedAt && note.updatedAt !== note.createdAt ? ` · ultima modifica ${note.updatedBy ? 'di ' + note.updatedBy + ' ' : ''}il ${stamp(note.updatedAt)}` : '')
      : (preset && preset.copyOf ? 'Controlla data e titolo, poi salva.' : '');
    renderChoices();
    if (!$('#noteDialog').open) $('#noteDialog').showModal();
    setTimeout(() => f.title.focus(), 30);
  }

  /* Duplica: con un episodio propone il successivo, il giorno dopo */
  function duplicateCurrent() {
    if (!editing) return;
    const n = editing;
    const s = seriesOf(n);
    const copy = { type: n.type, time: n.time, title: n.title, text: n.text, link: '', series: n.series, assignee: n.assignee, date: n.date, copyOf: n.id };
    if (n.episode && (!s || n.episode < s.episodes)) {
      copy.episode = n.episode + 1;
      copy.date = addDays(n.date, 1);
      copy.title = n.title.replace(/(ep\.?\s*)(\d+)/i, (m, a, d) => a + (Number(d) + 1));
    } else {
      copy.episode = n.episode;
    }
    if (copy.type === 'uscita') copy.type = 'creare';
    openForm(null, copy.date, copy);
  }

  function closeForm() { $('#noteDialog').close(); editing = null; }
  function formError(msg) { const el = $('#formError'); el.textContent = msg; el.hidden = false; }

  async function submitForm(e) {
    e.preventDefault();
    const f = $('#noteForm');
    const body = {
      type: formType, author: formAuthor, editor: me,
      date: f.date.value, time: f.time.value,
      title: f.title.value.trim(), text: f.text.value.trim(), link: f.link.value.trim(),
      done: Boolean(TYPES[formType].done) && f.done.checked,
      assignee: formAssignee,
      series: f.series.value, episode: f.episode.value ? Number(f.episode.value) : null
    };
    if (!body.date) return formError('Scegli una data.');
    if (!body.title && !body.text) return formError('Scrivi almeno un titolo o una nota.');
    const key = body.date + ' ' + body.time;
    if (BUSY_TYPES.includes(body.type) && busyAt(body.date, body.time).length && conflictOk !== key) {
      renderTimeHelp();
      conflictOk = key;
      $('#saveNote').textContent = 'Salva comunque';
      $('#timeWarning').scrollIntoView({ behavior: 'smooth', block: 'center' });
      return formError(`Quell'orario è già occupato. Scegli un orario libero oppure premi di nuovo per salvare comunque.`);
    }
    const btn = $('#saveNote');
    btn.disabled = true;
    setStatus('Salvataggio…', 'pending');
    try {
      if (editing) {
        const r = await api('PUT', '/api/notes/' + encodeURIComponent(editing.id), body);
        if (r.shifted || (r.queued && r.queued.length)) toast(`Salvata${r.shifted ? ` · slittati anche ${r.shifted === 1 ? '1 episodio' : r.shifted + ' episodi'} dopo, per mantenere il ritmo` : ''}${queuedMsg(r.queued)}`, 6000);
      } else await api('POST', '/api/notes', body);
      closeForm();
      await load(true);
    } catch (err) {
      formError('Non salvata: ' + err.message);
      setStatus('Non salvato', 'err');
    } finally {
      btn.disabled = false;
    }
  }

  async function deleteCurrent() {
    if (!editing) return;
    if (!confirm('Eliminare questa nota? Non si può annullare.')) return;
    setStatus('Salvataggio…', 'pending');
    try {
      await api('DELETE', '/api/notes/' + encodeURIComponent(editing.id) + '?da=' + encodeURIComponent(me));
      closeForm();
      await load(true);
    } catch (err) {
      formError('Non eliminata: ' + err.message);
      setStatus('Non salvato', 'err');
    }
  }

  /* ---------- Trascinamento ---------- */
  let dragId = '';
  function bindDrag() {
    document.addEventListener('dragstart', (e) => {
      const card = e.target.closest && e.target.closest('[data-id][draggable="true"]');
      if (!card) return;
      dragId = card.dataset.id;
      e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('text/plain', dragId); } catch (er) { /* ignora */ }
      card.classList.add('dragging');
      document.body.classList.add('is-dragging');
    });
    document.addEventListener('dragend', () => {
      dragId = '';
      $$('.dragging').forEach((el) => el.classList.remove('dragging'));
      $$('.drop-over').forEach((el) => el.classList.remove('drop-over'));
      document.body.classList.remove('is-dragging');
    });
    document.addEventListener('dragover', (e) => {
      if (!dragId) return;
      const zone = e.target.closest && e.target.closest('[data-drop-day]');
      if (!zone) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      if (!zone.classList.contains('drop-over')) {
        $$('.drop-over').forEach((el) => el.classList.remove('drop-over'));
        zone.classList.add('drop-over');
      }
    });
    document.addEventListener('drop', (e) => {
      const zone = e.target.closest && e.target.closest('[data-drop-day]');
      if (!zone || !dragId) return;
      e.preventDefault();
      const id = dragId;
      const n = notes.find((x) => x.id === id);
      if (!n) return;
      if (zone.dataset.dropDay) {
        const day = zone.dataset.dropDay;
        if (day !== n.date) {
          const clash = n.time && BUSY_TYPES.includes(n.type) && notes.some((x) => x.id !== id && x.date === day && x.time === n.time && BUSY_TYPES.includes(x.type));
          patchNote(id, { date: day }, `Spostata a ${shortDate(day)}${clash ? ` · attenzione: alle ${n.time} c'è già un'altra uscita` : ''}`);
        }
      }
    });
  }

  /* ---------- Eventi ---------- */
  function onContentClick(e) {
    if (e.target.closest('a')) return;
    if (e.target.closest('form')) return;
    const add = e.target.closest('[data-add]');
    if (add) { openForm(null, add.dataset.add); return; }
    const newEp = e.target.closest('[data-new-ep]');
    if (newEp) {
      const s = series.find((x) => x.id === newEp.dataset.series);
      const ep = Number(newEp.dataset.newEp);
      const it = s.kind === 'lungo' ? longItems(s).find((x) => x.episode === ep) : null;
      openForm(null, it ? it.date : todayIso(), { type: 'creare', time: it ? it.time : '21:00', series: s.id, episode: ep, assignee: it ? it.assignee : '', title: `${s.name} – Ep. ${ep}` });
      return;
    }
    const longEdit = e.target.closest('[data-long-edit]');
    if (longEdit) { editLong(longEdit.dataset.longEdit); return; }
    const longAg = e.target.closest('[data-long-agenda]');
    if (longAg) {
      const s = series.find((x) => x.id === longAg.dataset.longAgenda);
      longAg.disabled = true;
      syncLong(s, true).then((r) => { toast(`${r.created} note aggiunte in agenda`); return load(true); })
        .catch((er) => setStatus('Non salvato', 'err', 'Non salvato: ' + er.message));
      return;
    }
    const plan = e.target.closest('[data-plan-series]');
    if (plan) { openPlan(plan.dataset.planSeries); return; }
    const after = e.target.closest('[data-after-series]');
    if (after) { addAfterFinale(after.dataset.afterSeries); return; }
    const arch = e.target.closest('[data-archive-series]');
    if (arch) {
      const s = series.find((x) => x.id === arch.dataset.archiveSeries);
      api('PUT', '/api/series/' + encodeURIComponent(s.id), { archived: !s.archived, editor: me }).then(() => load(true)).catch((er) => setStatus('Non salvato', 'err', er.message));
      return;
    }
    const del = e.target.closest('[data-delete-series]');
    if (del) {
      const s = series.find((x) => x.id === del.dataset.deleteSeries);
      // conta le note che spariranno dall'agenda insieme alla scheda
      const linked = notes.filter((n) => n.series === s.id ||
        (s.kind === 'lungo' && isDerived(s) && s.source && n.series === s.source && n.plan === 'lungo'));
      const what = s.kind === 'lungo' ? 'il video lungo' : 'la miniserie';
      const msg = linked.length
        ? `Eliminare ${what} «${s.name}» e le sue ${linked.length === 1 ? 'nota' : linked.length + ' note'} in agenda?\n\nNon si può annullare.`
        : `Eliminare ${what} «${s.name}»?`;
      if (!confirm(msg)) return;
      api('DELETE', '/api/series/' + encodeURIComponent(s.id) + '?conNote=1')
        .then((r) => { toast(`Eliminato${r.removedNotes ? ` · tolte ${r.removedNotes} note dall'agenda` : ''}`); if (longEditId === s.id) resetLongForm(); return load(true); })
        .catch((er) => setStatus('Non salvato', 'err', er.message));
      return;
    }
    const card = e.target.closest('[data-id]');
    if (!card) return;
    const n = notes.find((x) => x.id === card.dataset.id);
    if (n) openForm(n);
  }

  function showTab(name) {
    $$('.tab').forEach((x) => x.classList.toggle('active', x.dataset.tab === name));
    $$('.panel').forEach((p) => { p.hidden = p.id !== 'tab-' + name; });
    window.scrollTo({ top: 0 });
  }

  function saveView() { try { localStorage.setItem(VIEW_KEY, JSON.stringify(view)); } catch (e) { /* ignora */ } }

  function bind() {
    $$('.tab').forEach((t) => t.addEventListener('click', () => showTab(t.dataset.tab)));

    $('#whoButtons').addEventListener('click', (e) => {
      const b = e.target.closest('[data-who]');
      if (!b) return;
      me = b.dataset.who;
      try { localStorage.setItem(ME_KEY, me); } catch (er) { /* ignora */ }
      renderAll();
    });

    $('#showPast').checked = Boolean(view.showPast);
    $('#daysAhead').value = String(view.daysAhead);
    $('#showPast').addEventListener('change', (e) => { view.showPast = e.target.checked; saveView(); renderCalendar(byDate()); });
    $('#daysAhead').addEventListener('change', (e) => { view.daysAhead = Number(e.target.value); saveView(); renderCalendar(byDate()); });
    $('#goToday').addEventListener('click', () => {
      const row = document.getElementById('d-' + todayIso());
      if (row) row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });

    $('#prevMonth').addEventListener('click', () => { const [y, m] = month.split('-').map(Number); month = iso(new Date(y, m - 2, 1)).slice(0, 7); renderMonth(byDate()); });
    $('#nextMonth').addEventListener('click', () => { const [y, m] = month.split('-').map(Number); month = iso(new Date(y, m, 1)).slice(0, 7); renderMonth(byDate()); });
    $('#monthGrid').addEventListener('click', (e) => {
      const b = e.target.closest('[data-goto]');
      if (b) goToDay(b.dataset.goto);
    });
    $('main').addEventListener('click', onContentClick);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.matches && e.target.matches('[data-id]')) onContentClick(e);
    });

    // miniserie
    $('#seriesForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target;
      const err = $('#seriesError');
      try {
        await api('POST', '/api/series', { name: f.name.value.trim(), episodes: Number(f.episodes.value) || 7, editor: me, author: me });
        f.name.value = '';
        err.hidden = true;
        toast('Miniserie aggiunta');
        await load(true);
      } catch (er) { err.textContent = 'Non salvata: ' + er.message; err.hidden = false; }
    });
    $('#longForm').addEventListener('submit', submitLong);
    $('#longForm').addEventListener('input', renderLongForm);
    $('#longAssignee').addEventListener('click', (e) => {
      const b = e.target.closest('[data-long-who]');
      if (b) { longAssignee = b.dataset.longWho; renderLongForm(); }
    });
    $('#longCancel').addEventListener('click', resetLongForm);
    const lf = $('#longForm');
    const syncFirst = () => { if (lf.longDate.value) lf.firstDate.value = addDays(lf.longDate.value, Number(lf.after.value) || 0); };
    lf.longDate.addEventListener('input', syncFirst);
    lf.after.addEventListener('input', syncFirst);
    lf.firstDate.addEventListener('input', () => {
      if (!lf.longDate.value || !lf.firstDate.value) return;
      const d = Math.round((toDate(lf.firstDate.value) - toDate(lf.longDate.value)) / 86400000);
      lf.after.value = Math.max(0, d);
      if (d < 0) lf.firstDate.value = lf.longDate.value;
      renderLongForm();
    });
    $('#longOrigin').addEventListener('click', (e) => {
      const b = e.target.closest('[data-long-origin]');
      if (b) {
        longOrigin = b.dataset.longOrigin;
        try { localStorage.setItem('agenda-tipo-lungo', longOrigin); } catch (e) { /* niente */ }
        // il video lungo dalla miniserie delle 21 è di Monica (lunedì 13:00), quello diretto di Giulia
        if (!longEditId) longAssignee = longOrigin === 'miniserie' ? 'Monica' : 'Giulia';
        renderLongForm();
      }
    });
    $('#longSource').addEventListener('change', (e) => {
      // propone il giorno: 4 giorni dopo il finale della miniserie scelta
      const d = derivedDate(e.target.value);
      const f = $('#longForm');
      if (d) f.longDate.value = d;
      const src = series.find((x) => x.id === e.target.value);
      if (src && !f.name.value.trim()) f.name.value = src.name;
      renderLongForm();
    });
    $('#planForm').addEventListener('input', renderPlanPreview);
    $('#planForm').addEventListener('submit', submitPlan);
    $$('[data-close-plan]').forEach((b) => b.addEventListener('click', () => $('#planDialog').close()));

    // modulo nota
    const onTimeChange = () => {
      conflictOk = '';
      $('#saveNote').textContent = 'Salva';
      $('#formError').hidden = true;
      renderTimeHelp();
    };
    $('#noteForm').time.addEventListener('input', onTimeChange);
    $('#noteForm').date.addEventListener('input', onTimeChange);
    $('#noteDialog').addEventListener('click', (e) => {
      const b = e.target.closest('[data-slot]');
      if (!b) return;
      $('#noteForm').time.value = b.dataset.slot;
      onTimeChange();
    });
    $('#typeChoice').addEventListener('click', (e) => {
      const b = e.target.closest('[data-ftype]');
      if (b) { formType = b.dataset.ftype; renderChoices(); }
    });
    $('#authorChoice').addEventListener('click', (e) => {
      const b = e.target.closest('[data-fauthor]');
      if (b) { formAuthor = b.dataset.fauthor; renderChoices(); }
    });
    $('#assigneeChoice').addEventListener('click', (e) => {
      const b = e.target.closest('[data-fassignee]');
      if (b) { formAssignee = b.dataset.fassignee; renderChoices(); }
    });
    // scegliendo miniserie ed episodio, propone il titolo se è vuoto
    const suggestTitle = () => {
      const f = $('#noteForm');
      const s = series.find((x) => x.id === f.series.value);
      if (s && f.episode.value && !f.title.value.trim()) f.title.value = `${s.name} – Ep. ${f.episode.value}`;
    };
    $('#seriesSelect').addEventListener('change', suggestTitle);
    $('#noteForm').episode.addEventListener('change', suggestTitle);
    $('#noteForm').addEventListener('submit', submitForm);
    $('#closeForm').addEventListener('click', closeForm);
    $('#cancelForm').addEventListener('click', closeForm);
    $('#deleteNote').addEventListener('click', deleteCurrent);
    $('#duplicateNote').addEventListener('click', duplicateCurrent);
    $('#noteDialog').addEventListener('click', (e) => { if (e.target === $('#noteDialog')) closeForm(); });

    // azzera il calendario
    $('#resetOpen').addEventListener('click', () => {
      $('#resetForm').reset();
      $('#resetGo').disabled = true;
      $('#resetError').hidden = true;
      $('#resetDialog').showModal();
    });
    $$('[data-close-reset]').forEach((b) => b.addEventListener('click', () => $('#resetDialog').close()));
    $('#resetForm').addEventListener('input', () => { $('#resetGo').disabled = $('#resetForm').conferma.value.trim() !== 'AZZERA'; });
    $('#resetForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = $('#resetForm');
      try {
        const r = await api('POST', '/api/azzera', { conferma: f.conferma.value.trim(), tutto: f.tutto.checked });
        $('#resetDialog').close();
        toast(`Calendario azzerato: ${r.note} note cancellate${r.serie ? `, ${r.serie} miniserie e video lunghi` : ''}`, 5000);
        await load(true);
      } catch (er) { $('#resetError').textContent = 'Non azzerato: ' + er.message; $('#resetError').hidden = false; }
    });

    bindDrag();

    // aggiorna da solo per vedere le note dell'altra
    const quiet = () => !document.hidden && !$('#noteDialog').open && !$('#planDialog').open && !document.body.classList.contains('is-dragging');
    setInterval(() => { if (quiet()) load(true); }, REFRESH_MS);
    document.addEventListener('visibilitychange', () => { if (quiet()) load(true); });
  }

  renderLegend();
  bind();
  resetLongForm();
  renderAll();
  load();
})();
