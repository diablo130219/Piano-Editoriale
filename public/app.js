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
  /* Fasi della bacheca e tipo di nota che ne consegue */
  const STAGES = {
    idea: { label: 'Idea', icon: '✦', type: 'idea' },
    testo: { label: 'Testo', icon: '✍', type: 'creare' },
    voce: { label: 'Voce', icon: '🎙', type: 'creare' },
    montaggio: { label: 'Montaggio', icon: '✂', type: 'creare' },
    programmato: { label: 'Programmato', icon: '⏱', type: 'video' },
    pubblicato: { label: 'Pubblicato', icon: '▶', type: 'uscita' }
  };
  const STAGE_KEYS = Object.keys(STAGES);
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
  const BUSY_TYPES = ['uscita', 'video'];    // le idee non occupano un orario
  const DEFAULT_TAGS = ['amore', 'mistero', 'famiglia', 'leggero', 'amicizia', 'ricordi'];
  /* Dopo il finale di una miniserie: video lungo 4 giorni dopo, Short di anticipazione 3 giorni prima del lungo,
     6 estratti a partire da 3 giorni dopo il lungo */
  const AFTER = { lungoDays: 4, teaserBefore: 3, extracts: 6, extractsAfter: 3, time: '13:00' };

  let notes = [];
  let series = [];
  let bank = [];
  let month = todayIso().slice(0, 7); // mese mostrato nell'agenda mensile
  let me = localStorage.getItem(ME_KEY);
  if (!AUTHORS.includes(me)) me = AUTHORS[0];
  let editing = null;      // nota in modifica (null = nuova)
  let formType = 'uscita';
  let formAuthor = me;
  let formAssignee = '';
  let conflictOk = '';     // data+ora già confermata con "Salva comunque"
  let pendingBankId = '';  // voce della banca da segnare come usata dopo il salvataggio
  let planSeriesId = '';
  let bankKind = 'titolo';
  const filters = { types: new Set(Object.keys(TYPES)), author: '', period: 'all', q: '', hideDone: false };
  const boardFilter = { mine: false };
  const bankFilters = { kind: '', tag: '', hideUsed: false, q: '' };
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
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
  }

  async function api(method, url, body) {
    const res = await fetch(url, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.detail || json.error || 'Errore del server');
    return json;
  }

  async function load(quiet) {
    try {
      const json = await api('GET', '/api/data');
      notes = Array.isArray(json.notes) ? json.notes : [];
      series = Array.isArray(json.series) ? json.series : [];
      bank = Array.isArray(json.bank) ? json.bank : [];
      try { localStorage.setItem(CACHE_KEY, JSON.stringify({ notes, series, bank })); } catch (e) { /* ignora */ }
      if (json.database) setStatus('Sincronizzato', 'ok');
      else setStatus('Senza database', 'warn', 'Il server non ha le variabili Supabase: le note si perdono al riavvio.');
    } catch (e) {
      if (!quiet || !notes.length) {
        try {
          const c = JSON.parse(localStorage.getItem(CACHE_KEY)) || {};
          notes = c.notes || notes; series = c.series || series; bank = c.bank || bank;
        } catch (er) { /* ignora */ }
      }
      setStatus('Offline', 'err', 'Impossibile leggere le note dal server (' + e.message + '). Vedi l\'ultima copia salvata su questo dispositivo.');
    }
    renderAll();
  }

  /* Modifica rapida di una nota (trascinamento, frecce della bacheca) */
  async function patchNote(id, patch, message) {
    const n = notes.find((x) => x.id === id);
    if (!n) return;
    Object.assign(n, patch);
    renderAll();
    setStatus('Salvataggio…', 'pending');
    try {
      await api('PUT', '/api/notes/' + encodeURIComponent(id), Object.assign({ editor: me }, patch));
      if (message) toast(message);
      await load(true);
    } catch (err) {
      setStatus('Non salvato', 'err', 'Modifica non salvata: ' + err.message);
      await load(true);
    }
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
    if (n.stage && !((n.stage === 'idea' || n.stage === 'pubblicato') && STAGES[n.stage].type === n.type)) parts.push(`<span class="xtag x-stage stage-${esc(n.stage)}" title="Fase">${STAGES[n.stage].icon} ${esc(STAGES[n.stage].label)}</span>`);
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
      ['me', `Tocca a ${me}`, mine, mine ? 'Apri la bacheca →' : 'Niente in sospeso', '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>']
    ];
    $('#weekOverview').innerHTML = metrics.map(([k, label, value, caption, path]) =>
      `<article class="metric metric-${k}"${k === 'me' ? ' data-mine role="button" tabindex="0" title="Vedi in bacheca quello che tocca a te"' : ''}><div class="metric-top"><span>${esc(label)}</span><span class="metric-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg></span></div><strong>${value}</strong><small>${caption}</small></article>`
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

  /* ---------- Bacheca ---------- */
  function renderBoard() {
    $('#boardFilter').innerHTML = `
      <button type="button" class="chip-btn ${!boardFilter.mine ? 'on on-all' : ''}" data-board="all">Tutto</button>
      <button type="button" class="chip-btn ${boardFilter.mine ? 'on on-all' : ''}" data-board="mine">Tocca a ${esc(me)}</button>`;
    const today = todayIso();
    const limit = addDays(today, -14);
    const inBoard = notes.filter((n) => n.stage && (!boardFilter.mine || n.assignee === me));
    $('#board').innerHTML = STAGE_KEYS.map((k, i) => {
      let list = inBoard.filter((n) => n.stage === k);
      let older = 0;
      if (k === 'pubblicato') {
        const recent = list.filter((n) => n.date >= limit);
        older = list.length - recent.length;
        list = recent;
      }
      list = sortNotes(list, k === 'pubblicato');
      return `
      <section class="col stage-${k}" data-drop-stage="${k}">
        <header class="col-head"><span class="col-icon">${STAGES[k].icon}</span><h3>${esc(STAGES[k].label)}</h3><b class="col-count">${list.length}</b></header>
        <div class="col-body">
          ${list.map((n) => boardCard(n, i)).join('') || '<p class="col-empty">Trascina qui</p>'}
          ${older ? `<p class="col-more">+ ${older} pubblicati da più di 2 settimane (sono nell'Archivio)</p>` : ''}
          ${k === 'idea' ? '<button type="button" class="add-note" data-add-stage="idea">+ idea</button>' : ''}
        </div>
      </section>`;
    }).join('');
  }

  function boardCard(n, i) {
    const s = seriesOf(n);
    return `<article class="bcard type-${esc(n.type)}" data-id="${esc(n.id)}" tabindex="0" draggable="true">
      ${s ? `<span class="b-series">❖ ${esc(s.name)}${n.episode ? ` · Ep. ${n.episode}/${s.episodes}` : ''}</span>` : ''}
      <h4>${esc(n.title || n.text.slice(0, 80))}</h4>
      <div class="b-meta">
        <span class="b-date">${esc(shortDate(n.date))}${n.time ? ' · ' + esc(n.time) : ''}</span>
        ${n.assignee ? `<span class="xtag x-who a-${esc(n.assignee.toLowerCase())}">${esc(n.assignee)}</span>` : ''}
      </div>
      <div class="b-move">
        <button type="button" class="b-arrow" data-stage-move="-1" ${i === 0 ? 'disabled' : ''} aria-label="Fase precedente">‹</button>
        <span class="sign a-${esc(n.author.toLowerCase())}">${esc(n.author)}</span>
        <button type="button" class="b-arrow" data-stage-move="1" ${i === STAGE_KEYS.length - 1 ? 'disabled' : ''} aria-label="Fase successiva">›</button>
      </div>
    </article>`;
  }

  function moveStage(id, stage) {
    const n = notes.find((x) => x.id === id);
    if (!n || n.stage === stage) return;
    const patch = { stage, type: STAGES[stage].type };
    if (!TYPES[patch.type].done) patch.done = false;
    patchNote(id, patch, `Spostata in “${STAGES[stage].label}”`);
  }

  /* ---------- Miniserie ---------- */
  function seriesNotes(s) { return notes.filter((n) => n.series === s.id); }

  /* Le date proposte dopo il finale */
  function afterFinalePlan(s) {
    const finale = sortNotes(seriesNotes(s).filter((n) => n.episode === s.episodes)).pop();
    if (!finale) return null;
    const lungo = addDays(finale.date, AFTER.lungoDays);
    const items = [
      { plan: 'teaser', date: addDays(lungo, -AFTER.teaserBefore), time: '', title: `Short di anticipazione – ${s.name}`, text: `Anticipa il video lungo del ${longDate(lungo)}` },
      { plan: 'lungo', date: lungo, time: AFTER.time, title: `Video lungo – ${s.name}`, text: 'Tutti gli episodi uniti (almeno 8 minuti per la monetizzazione)' }
    ];
    for (let i = 1; i <= AFTER.extracts; i++) {
      items.push({ plan: `estratto-${i}`, date: addDays(lungo, AFTER.extractsAfter + i - 1), time: AFTER.time, title: `${s.name} – estratto ${i}/${AFTER.extracts}`, text: '' });
    }
    const existing = seriesNotes(s);
    items.forEach((it) => { it.exists = existing.some((n) => n.plan === it.plan); });
    return { finale, items };
  }

  function renderSeries() {
    const list = series.slice().sort((a, b) => Number(a.archived) - Number(b.archived) || (b.createdAt || '').localeCompare(a.createdAt || ''));
    if (!list.length) {
      $('#seriesList').innerHTML = '<p class="empty card">Nessuna miniserie. Aggiungi la prima qui sopra, poi collega gli episodi dalle note.</p>';
      return;
    }
    $('#seriesList').innerHTML = list.map((s) => {
      const sn = seriesNotes(s);
      const eps = [];
      let published = 0;
      for (let e = 1; e <= s.episodes; e++) {
        const ofEp = sortNotes(sn.filter((n) => n.episode === e));
        const pub = ofEp.find((n) => n.type === 'uscita' || n.stage === 'pubblicato');
        const any = ofEp[ofEp.length - 1];
        if (pub) published++;
        const state = pub ? 'pub' : any ? 'work' : 'none';
        const info = pub ? `pubblicato il ${shortDate(pub.date)}` : any ? `${any.stage ? STAGES[any.stage].label : TYPES[any.type].short} · ${shortDate(any.date)}` : 'non ancora in agenda';
        eps.push(`<button type="button" class="ep ep-${state}" ${any ? `data-id="${esc((pub || any).id)}"` : `data-new-ep="${e}" data-series="${esc(s.id)}"`} title="Ep. ${e}: ${esc(info)}"><b>${e}</b><small>${esc(pub ? shortDate(pub.date) : any ? (any.stage ? STAGES[any.stage].label : shortDate(any.date)) : '—')}</small></button>`);
      }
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
            <button type="button" class="ctrl danger" data-delete-series="${esc(s.id)}" title="Elimina la miniserie (le note restano)">✕</button>
          </div>
        </header>
        <div class="progress"><span style="width:${pct}%"></span></div>
        <div class="eps">${eps.join('')}</div>
        ${after ? `
        <div class="after">
          <h4><span class="hand-kicker small-k">dopo il finale</span> del ${esc(shortDate(after.finale.date))}</h4>
          <ul>${after.items.map((it) => `<li class="${it.exists ? 'ok' : ''}"><span class="a-date">${esc(shortDate(it.date))}${it.time ? ' · ' + it.time : ''}</span> ${esc(it.title)} ${it.exists ? '<b>✓ in agenda</b>' : ''}</li>`).join('')}</ul>
          ${missing.length ? `<button type="button" class="ctrl primary" data-after-series="${esc(s.id)}">Aggiungi ${missing.length === after.items.length ? 'tutto' : 'quelli mancanti'} in agenda</button>` : '<p class="muted small">Tutto già in agenda. Puoi spostare le date trascinando le note.</p>'}
        </div>` : `<p class="muted small after-hint">Quando in agenda c'è il finale (Ep. ${s.episodes}), qui compaiono le date per video lungo, Short di anticipazione ed estratti.</p>`}
        ${extras.length ? `<div class="series-extra"><h4>Altre note della miniserie</h4>${extras.map((n) => `<button type="button" class="mini-note type-${esc(n.type)}" data-id="${esc(n.id)}">${esc(shortDate(n.date))} · ${esc(n.title || n.text.slice(0, 50))}</button>`).join('')}</div>` : ''}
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
    $('#planInfo').textContent = 'Crea in agenda una nota "Da creare" per ogni episodio, nella fase "Testo". Gli episodi già presenti vengono saltati.';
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
      date: it.date, time: it.time, type: 'creare', stage: 'testo', author: me, editor: me,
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
      date: it.date, time: it.time, type: 'creare', stage: 'montaggio', author: me, editor: me,
      title: it.title, text: it.text, series: s.id, plan: it.plan
    }));
    if (!payload.length) return;
    try {
      await api('POST', '/api/notes/bulk', { notes: payload });
      toast(`${payload.length} note aggiunte in agenda`);
      await load(true);
    } catch (err) { setStatus('Non salvato', 'err', 'Non salvato: ' + err.message); }
  }

  /* ---------- Banca titoli e frasi ---------- */
  function allTags() {
    const set = new Set(DEFAULT_TAGS);
    bank.forEach((b) => { if (b.tag) set.add(b.tag); });
    return Array.from(set).sort();
  }

  function renderBank() {
    $('#bankKind').innerHTML = [['titolo', '❝ Titolo'], ['frase', '✒ Frase']].map(([k, l]) =>
      `<button type="button" class="seg ${k === bankKind ? 'on on-all' : ''}" data-bank-kind="${k}">${l}</button>`).join('');
    $('#bankKindFilter').innerHTML = [['', 'Tutto'], ['titolo', 'Titoli'], ['frase', 'Frasi']].map(([k, l]) =>
      `<button type="button" class="chip-btn ${bankFilters.kind === k ? 'on on-all' : ''}" data-bank-filter="${k}">${l}</button>`).join('');
    const tags = allTags();
    $('#tagList').innerHTML = tags.map((t) => `<option value="${esc(t)}">`).join('');
    const sel = $('#bankTagFilter');
    const used = Array.from(new Set(bank.map((b) => b.tag).filter(Boolean))).sort();
    sel.innerHTML = '<option value="">Tutti i generi</option>' + used.map((t) => `<option value="${esc(t)}" ${t === bankFilters.tag ? 'selected' : ''}>${esc(t)}</option>`).join('');

    const q = bankFilters.q.toLowerCase();
    const list = bank.filter((b) =>
      (!bankFilters.kind || b.kind === bankFilters.kind) &&
      (!bankFilters.tag || b.tag === bankFilters.tag) &&
      (!bankFilters.hideUsed || !b.used) &&
      (!q || `${b.text} ${b.tag}`.toLowerCase().includes(q))
    ).sort((a, b) => Number(a.used) - Number(b.used) || (b.createdAt || '').localeCompare(a.createdAt || ''));

    $('#bankList').innerHTML = list.length ? list.map((b) => `
      <article class="bank-card kind-${esc(b.kind)} ${b.used ? 'is-used' : ''}" data-bank-id="${esc(b.id)}">
        <div class="bank-top">
          <span class="tag bank-kind">${b.kind === 'titolo' ? '❝ Titolo' : '✒ Frase'}</span>
          ${b.tag ? `<span class="chip">${esc(b.tag)}</span>` : ''}
          ${b.used ? '<span class="used-mark">già usato</span>' : ''}
        </div>
        <p class="bank-text">${b.kind === 'frase' ? '“' + esc(b.text) + '”' : esc(b.text)}</p>
        <div class="bank-foot">
          <span class="sign a-${esc(b.author.toLowerCase())}">— ${esc(b.author)}</span>
          <span class="spacer"></span>
          <button type="button" class="ctrl small-btn" data-bank-copy title="Copia il testo">⧉ Copia</button>
          <button type="button" class="ctrl small-btn" data-bank-used title="${b.used ? 'Rimetti tra quelli da usare' : 'Segna come già usato'}">${b.used ? '↺ Da usare' : '✓ Usato'}</button>
          <button type="button" class="ctrl small-btn primary" data-bank-use title="Crea una nota con questo testo">Usa</button>
          <button type="button" class="ctrl small-btn danger" data-bank-del aria-label="Elimina">✕</button>
        </div>
      </article>`).join('') : `<p class="empty card">${bank.length ? 'Niente con questi filtri.' : 'La banca è vuota. Scrivi qui sopra il primo titolo o la prima frase.'}</p>`;
  }

  async function submitBank(e) {
    e.preventDefault();
    const f = $('#bankForm');
    const body = { kind: bankKind, text: f.text.value.trim(), tag: f.tag.value.trim(), author: me, editor: me };
    const err = $('#bankError');
    if (!body.text) { err.textContent = 'Scrivi il titolo o la frase.'; err.hidden = false; return; }
    err.hidden = true;
    try {
      await api('POST', '/api/bank', body);
      f.text.value = '';
      toast('Messo in banca');
      await load(true);
    } catch (er) { err.textContent = 'Non salvato: ' + er.message; err.hidden = false; }
  }

  async function onBankClick(e) {
    const card = e.target.closest('[data-bank-id]');
    if (!card) return;
    const b = bank.find((x) => x.id === card.dataset.bankId);
    if (!b) return;
    if (e.target.closest('[data-bank-copy]')) {
      try { await navigator.clipboard.writeText(b.text); toast('Copiato'); } catch (er) { toast('Copia non riuscita: seleziona il testo a mano'); }
    } else if (e.target.closest('[data-bank-used]')) {
      await api('PUT', '/api/bank/' + encodeURIComponent(b.id), { used: !b.used, editor: me }).catch((er) => setStatus('Non salvato', 'err', er.message));
      await load(true);
    } else if (e.target.closest('[data-bank-del]')) {
      if (!confirm('Eliminare questa voce dalla banca?')) return;
      await api('DELETE', '/api/bank/' + encodeURIComponent(b.id)).catch((er) => setStatus('Non salvato', 'err', er.message));
      await load(true);
    } else if (e.target.closest('[data-bank-use]')) {
      openForm(null, todayIso(), b.kind === 'titolo' ? { title: b.text, type: 'idea', stage: 'idea' } : { text: b.text, type: 'idea', stage: 'idea' });
      pendingBankId = b.id;
    }
  }

  /* ---------- Elenco ---------- */
  function renderFilters() {
    $('#typeFilter').innerHTML = Object.entries(TYPES).map(([k, t]) =>
      `<button type="button" class="chip-btn type-${k} ${filters.types.has(k) ? 'on' : ''}" data-type="${k}" aria-pressed="${filters.types.has(k)}">${t.icon} ${esc(t.short)}</button>`).join('');
  }

  function renderList() {
    const today = todayIso();
    const q = filters.q.toLowerCase();
    const list = sortNotes(notes.filter((n) =>
      filters.types.has(n.type) &&
      (!filters.author || n.author === filters.author) &&
      (filters.period === 'all' || (filters.period === 'past' ? n.date <= today : n.date >= today)) &&
      (!filters.hideDone || !(TYPES[n.type] && TYPES[n.type].done && n.done)) &&
      (!q || `${n.title} ${n.text} ${n.link} ${(seriesOf(n) || {}).name || ''}`.toLowerCase().includes(q))
    ), filters.period !== 'future');

    $('#listCount').textContent = list.length === 1 ? '1 nota' : `${list.length} note`;
    if (!list.length) { $('#list').innerHTML = '<p class="empty card">Nessuna nota con questi filtri.</p>'; return; }
    let html = '', group = '';
    for (const n of list) {
      const g = n.date.slice(0, 7);
      if (g !== group) {
        if (group) html += '</div>';
        const [y, m] = g.split('-').map(Number);
        html += `<h3 class="group-title">${MONTHS[m - 1]} ${y}</h3><div class="note-list">`;
        group = g;
      }
      html += noteCard(n, true);
    }
    $('#list').innerHTML = html + '</div>';
  }

  function renderAll() {
    const map = byDate();
    applyTheme();
    renderHero(map);
    renderMonth(map);
    renderOverview();
    renderCalendar(map);
    renderBoard();
    renderSeries();
    renderBank();
    renderFilters();
    renderList();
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
        <b>${t}</b><small>${busy.length ? 'occupato · ' + esc(who) : 'libero'}</small></button>`;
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
    $('#stageSelect').innerHTML = '<option value="">— non in bacheca</option>' +
      STAGE_KEYS.map((k) => `<option value="${k}">${STAGES[k].icon} ${esc(STAGES[k].label)}</option>`).join('');
    const active = series.filter((s) => !s.archived || (note && note.series === s.id));
    $('#seriesSelect').innerHTML = '<option value="">— nessuna</option>' +
      active.map((s) => `<option value="${esc(s.id)}">${esc(s.name)} (${s.episodes} ep.)</option>`).join('');
  }

  /* note: nota da modificare; date: giorno per una nota nuova; preset: campi già compilati per una nota nuova */
  function openForm(note, date, preset) {
    editing = note || null;
    pendingBankId = '';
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
    f.stage.value = p.stage || '';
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
    const copy = { type: n.type, time: n.time, title: n.title, text: n.text, link: '', stage: n.stage, series: n.series, assignee: n.assignee, date: n.date, copyOf: n.id };
    if (n.episode && (!s || n.episode < s.episodes)) {
      copy.episode = n.episode + 1;
      copy.date = addDays(n.date, 1);
      copy.title = n.title.replace(/(ep\.?\s*)(\d+)/i, (m, a, d) => a + (Number(d) + 1));
    } else {
      copy.episode = n.episode;
    }
    if (copy.type === 'uscita') { copy.type = 'creare'; if (copy.stage === 'pubblicato') copy.stage = 'programmato'; }
    openForm(null, copy.date, copy);
  }

  function closeForm() { $('#noteDialog').close(); editing = null; pendingBankId = ''; }
  function formError(msg) { const el = $('#formError'); el.textContent = msg; el.hidden = false; }

  async function submitForm(e) {
    e.preventDefault();
    const f = $('#noteForm');
    const body = {
      type: formType, author: formAuthor, editor: me,
      date: f.date.value, time: f.time.value,
      title: f.title.value.trim(), text: f.text.value.trim(), link: f.link.value.trim(),
      done: Boolean(TYPES[formType].done) && f.done.checked,
      stage: f.stage.value, assignee: formAssignee,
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
      if (editing) await api('PUT', '/api/notes/' + encodeURIComponent(editing.id), body);
      else await api('POST', '/api/notes', body);
      if (!editing && pendingBankId) await api('PUT', '/api/bank/' + encodeURIComponent(pendingBankId), { used: true, editor: me }).catch(() => {});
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
      await api('DELETE', '/api/notes/' + encodeURIComponent(editing.id));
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
      const zone = e.target.closest && e.target.closest('[data-drop-day], [data-drop-stage]');
      if (!zone) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      if (!zone.classList.contains('drop-over')) {
        $$('.drop-over').forEach((el) => el.classList.remove('drop-over'));
        zone.classList.add('drop-over');
      }
    });
    document.addEventListener('drop', (e) => {
      const zone = e.target.closest && e.target.closest('[data-drop-day], [data-drop-stage]');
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
      } else if (zone.dataset.dropStage) {
        moveStage(id, zone.dataset.dropStage);
      }
    });
  }

  /* ---------- Eventi ---------- */
  function onContentClick(e) {
    if (e.target.closest('a')) return;
    if (e.target.closest('#bankList') || e.target.closest('form')) return;
    const add = e.target.closest('[data-add]');
    if (add) { openForm(null, add.dataset.add); return; }
    const addStage = e.target.closest('[data-add-stage]');
    if (addStage) { openForm(null, todayIso(), { type: 'idea', stage: 'idea' }); return; }
    const mine = e.target.closest('[data-mine]');
    if (mine) { boardFilter.mine = true; showTab('bacheca'); renderBoard(); return; }
    const arrow = e.target.closest('[data-stage-move]');
    if (arrow) {
      const card = arrow.closest('[data-id]');
      const n = card && notes.find((x) => x.id === card.dataset.id);
      if (n) {
        const i = STAGE_KEYS.indexOf(n.stage) + Number(arrow.dataset.stageMove);
        if (i >= 0 && i < STAGE_KEYS.length) moveStage(n.id, STAGE_KEYS[i]);
      }
      return;
    }
    const newEp = e.target.closest('[data-new-ep]');
    if (newEp) {
      const s = series.find((x) => x.id === newEp.dataset.series);
      const ep = Number(newEp.dataset.newEp);
      openForm(null, todayIso(), { type: 'creare', stage: 'testo', time: '21:00', series: s.id, episode: ep, title: `${s.name} – Ep. ${ep}` });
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
      if (!confirm(`Eliminare la miniserie «${s.name}»? Le note restano in agenda, ma non saranno più collegate.`)) return;
      api('DELETE', '/api/series/' + encodeURIComponent(s.id)).then(() => load(true)).catch((er) => setStatus('Non salvato', 'err', er.message));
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
    $('#addFromList').addEventListener('click', () => openForm(null, todayIso()));
    $('#addToBoard').addEventListener('click', () => openForm(null, todayIso(), { type: 'idea', stage: 'idea' }));
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.matches && e.target.matches('[data-id], [data-mine]')) onContentClick(e);
    });

    // bacheca
    $('#boardFilter').addEventListener('click', (e) => {
      const b = e.target.closest('[data-board]');
      if (!b) return;
      boardFilter.mine = b.dataset.board === 'mine';
      renderBoard();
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
    $('#planForm').addEventListener('input', renderPlanPreview);
    $('#planForm').addEventListener('submit', submitPlan);
    $$('[data-close-plan]').forEach((b) => b.addEventListener('click', () => $('#planDialog').close()));

    // banca
    $('#bankForm').addEventListener('submit', submitBank);
    $('#bankKind').addEventListener('click', (e) => {
      const b = e.target.closest('[data-bank-kind]');
      if (b) { bankKind = b.dataset.bankKind; renderBank(); }
    });
    $('#bankKindFilter').addEventListener('click', (e) => {
      const b = e.target.closest('[data-bank-filter]');
      if (b) { bankFilters.kind = b.dataset.bankFilter; renderBank(); }
    });
    $('#bankTagFilter').addEventListener('change', (e) => { bankFilters.tag = e.target.value; renderBank(); });
    $('#bankHideUsed').addEventListener('change', (e) => { bankFilters.hideUsed = e.target.checked; renderBank(); });
    let bt;
    $('#bankSearch').addEventListener('input', (e) => { clearTimeout(bt); bt = setTimeout(() => { bankFilters.q = e.target.value.trim(); renderBank(); }, 150); });
    $('#bankList').addEventListener('click', onBankClick);

    // archivio
    $('#typeFilter').addEventListener('click', (e) => {
      const b = e.target.closest('[data-type]');
      if (!b) return;
      const k = b.dataset.type;
      if (filters.types.has(k) && filters.types.size === 1) filters.types = new Set(Object.keys(TYPES));
      else if (filters.types.size === Object.keys(TYPES).length) filters.types = new Set([k]);
      else if (filters.types.has(k)) filters.types.delete(k);
      else filters.types.add(k);
      renderFilters();
      renderList();
    });
    $('#authorFilter').innerHTML += AUTHORS.map((a) => `<option value="${a}">Solo ${a}</option>`).join('');
    $('#authorFilter').addEventListener('change', (e) => { filters.author = e.target.value; renderList(); });
    $('#periodFilter').addEventListener('change', (e) => { filters.period = e.target.value; renderList(); });
    $('#hideDone').addEventListener('change', (e) => { filters.hideDone = e.target.checked; renderList(); });
    let t;
    $('#search').addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(() => { filters.q = e.target.value.trim(); renderList(); }, 150); });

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
    // scegliendo una fase, il tipo si adegua (si può comunque cambiare dopo)
    $('#stageSelect').addEventListener('change', (e) => {
      if (e.target.value) { formType = STAGES[e.target.value].type; renderChoices(); }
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

    bindDrag();

    // aggiorna da solo per vedere le note dell'altra
    const quiet = () => !document.hidden && !$('#noteDialog').open && !$('#planDialog').open && !document.body.classList.contains('is-dragging');
    setInterval(() => { if (quiet()) load(true); }, REFRESH_MS);
    document.addEventListener('visibilitychange', () => { if (quiet()) load(true); });
  }

  renderLegend();
  bind();
  renderAll();
  load();
})();
