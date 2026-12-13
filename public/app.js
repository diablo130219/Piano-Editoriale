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
  const CACHE_KEY = 'agenda-note-copia';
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

  let notes = [];
  let month = todayIso().slice(0, 7); // mese mostrato nell'agenda mensile
  let me = localStorage.getItem(ME_KEY);
  if (!AUTHORS.includes(me)) me = AUTHORS[0];
  let editing = null; // nota in modifica (null = nuova)
  let formType = 'uscita';
  let formAuthor = me;
  let conflictOk = ''; // data+ora già confermata con "Salva comunque"
  const filters = { types: new Set(Object.keys(TYPES)), author: '', period: 'all', q: '', hideDone: false };
  const view = { showPast: false, daysAhead: 60 };
  try { Object.assign(view, JSON.parse(localStorage.getItem(VIEW_KEY)) || {}); } catch (e) { /* ignora */ }

  /* ---------- Date ---------- */
  function iso(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
  function todayIso() { return iso(new Date()); }
  function toDate(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
  function addDays(s, n) { const d = toDate(s); d.setDate(d.getDate() + n); return iso(d); }
  function mondayOf(s) { const d = toDate(s); return addDays(s, -((d.getDay() + 6) % 7)); }
  function longDate(s) { const d = toDate(s); return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`; }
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
      const json = await api('GET', '/api/notes');
      notes = Array.isArray(json.notes) ? json.notes : [];
      try { localStorage.setItem(CACHE_KEY, JSON.stringify(notes)); } catch (e) { /* ignora */ }
      if (json.database) setStatus('Sincronizzato', 'ok');
      else setStatus('Senza database', 'warn', 'Il server non ha le variabili Supabase: le note si perdono al riavvio.');
    } catch (e) {
      if (!quiet || !notes.length) {
        try { notes = JSON.parse(localStorage.getItem(CACHE_KEY)) || notes; } catch (er) { /* ignora */ }
      }
      setStatus('Offline', 'err', 'Impossibile leggere le note dal server (' + e.message + '). Vedi l\'ultima copia salvata su questo dispositivo.');
    }
    renderAll();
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
  function typeTag(n) {
    const t = TYPES[n.type] || TYPES.idea;
    return `<span class="tag type-${esc(n.type)}">${t.icon} ${esc(t.short)}${t.done && n.done ? ' · ' + t.done : ''}</span>`;
  }
  function authorTag(n) {
    return `<span class="author a-${esc(n.author.toLowerCase())}" title="Scritta da ${esc(n.author)}"><b>${esc(n.author[0])}</b>${esc(n.author)}</span>`;
  }
  function editedBy(n) {
    return n.updatedBy && n.updatedAt && n.updatedAt !== n.createdAt && n.updatedBy !== n.author
      ? `<p class="muted small edited">modificata da ${esc(n.updatedBy)}</p>` : '';
  }
  function linkHtml(n) {
    return n.link ? `<a class="note-link" href="${esc(n.link)}" target="_blank" rel="noopener noreferrer">↗ ${esc(n.link.replace(/^https?:\/\/(www\.)?/, ''))}</a>` : '';
  }

  /* Firma a mano in fondo alla nota */
  function signature(n) {
    return `<p class="sign a-${esc(n.author.toLowerCase())}" title="Scritta da ${esc(n.author)}">— ${esc(n.author)}</p>`;
  }

  /* Nota nella lista dei giorni e nell'elenco */
  function noteCard(n, showDate) {
    return `<article class="note type-${esc(n.type)} ${n.done ? 'is-done' : ''}" data-id="${esc(n.id)}" tabindex="0">
      <div class="note-top">
        ${typeTag(n)}
        ${showDate ? `<span class="note-date">${esc(WD_SHORT[toDate(n.date).getDay()])} ${esc(longDate(n.date))}</span>` : ''}
        ${n.time ? `<span class="note-time">${esc(n.time)}</span>` : ''}
      </div>
      ${n.title ? `<h4>${esc(n.title)}</h4>` : ''}
      ${n.text ? `<p class="note-text">${esc(n.text)}</p>` : ''}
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
      <article class="tile type-${esc(n.type)} ${n.done ? 'is-done' : ''}" data-id="${esc(n.id)}" tabindex="0">
        <div class="tile-head">${typeTag(n)}${n.time ? `<span class="tile-time">${esc(n.time)}</span>` : ''}</div>
        <div class="tile-body">
          ${n.title ? `<h4>${esc(n.title)}</h4>` : ''}
          ${n.text ? `<p class="note-text">${esc(n.text)}</p>` : ''}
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
    $('#monthFoot').innerHTML = Object.entries(TYPES).map(([k, t]) =>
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
    const metrics = [
      ['uscita', 'Uscite pubblicate', week.filter((n) => n.type === 'uscita').length, 'Negli ultimi 7 giorni', '<path d="m9 7 8 5-8 5z"/><rect x="3" y="4" width="18" height="16" rx="3"/>'],
      ['video', 'Video registrati', week.filter((n) => n.type === 'video').length, 'Negli ultimi 7 giorni', '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3.5" fill="currentColor"/>'],
      ['creare', 'Da creare', notes.filter((n) => n.type === 'creare' && !n.done).length, 'Ancora da fare', '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13 7 4 4M4 20l3-1"/>'],
      ['idea', 'Idee', notes.filter((n) => n.type === 'idea' && !n.done).length, 'Ancora da realizzare', '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2V16h5v-.1c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z"/>'],
      ['me', `Note di ${me}`, week.filter((n) => n.author === me).length, 'Negli ultimi 7 giorni', '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13 7 4 4"/>']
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
    for (let day = from, i = 0; day <= to; day = addDays(day, 1), i++) {
      const mon = mondayOf(day);
      let w = weeks[weeks.length - 1];
      if (!w || w.monday !== mon) { w = { monday: mon, days: [] }; weeks.push(w); }
      w.days.push(day);
    }

    $('#calendar').innerHTML = weeks.map((w, wi) => {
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
        <div class="grid-head"><div>Giorno</div><div>Annotazioni</div></div>
        ${w.days.map((day) => rowHtml(day, map[day] || [], today)).join('')}
      </section>`;
    }).join('');
  }

  function rowHtml(day, list, today) {
    const d = toDate(day);
    const wd = d.getDay();
    return `
      <div class="drow${day === today ? ' today' : ''}${day < today ? ' past' : ''}${wd === 0 || wd === 6 ? ' weekend' : ''}" id="d-${day}">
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
      (!q || `${n.title} ${n.text} ${n.link}`.toLowerCase().includes(q))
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
    $('#doneWrap').hidden = !TYPES[formType].done;
    if (TYPES[formType].done) $('#doneLabel').textContent = TYPES[formType].check;
    renderTimeHelp();
  }

  function openForm(note, date) {
    editing = note || null;
    const f = $('#noteForm');
    f.reset();
    formType = note ? note.type : 'uscita';
    formAuthor = note ? note.author : me;
    f.date.value = note ? note.date : (date || todayIso());
    f.time.value = note ? note.time || '' : '';
    conflictOk = '';
    $('#saveNote').textContent = 'Salva';
    f.title.value = note ? note.title || '' : '';
    f.text.value = note ? note.text || '' : '';
    f.link.value = note ? note.link || '' : '';
    f.done.checked = Boolean(note && note.done);
    $('#formTitle').textContent = note ? 'Riscrivi la pagina' : `Nuova pagina · ${longDate(f.date.value)}`;
    $('#deleteNote').hidden = !note;
    $('#formError').hidden = true;
    $('#formMeta').textContent = note
      ? `Creata da ${note.author}${note.createdAt ? ' il ' + stamp(note.createdAt) : ''}` +
        (note.updatedAt && note.updatedAt !== note.createdAt ? ` · ultima modifica ${note.updatedBy ? 'di ' + note.updatedBy + ' ' : ''}il ${stamp(note.updatedAt)}` : '')
      : '';
    renderChoices();
    $('#noteDialog').showModal();
    setTimeout(() => f.title.focus(), 30);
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
      done: Boolean(TYPES[formType].done) && f.done.checked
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

  /* ---------- Eventi ---------- */
  function onContentClick(e) {
    if (e.target.closest('a')) return;
    const add = e.target.closest('[data-add]');
    if (add) { openForm(null, add.dataset.add); return; }
    const card = e.target.closest('[data-id]');
    if (!card) return;
    const n = notes.find((x) => x.id === card.dataset.id);
    if (n) openForm(n);
  }

  function saveView() { try { localStorage.setItem(VIEW_KEY, JSON.stringify(view)); } catch (e) { /* ignora */ } }

  function bind() {
    $$('.tab').forEach((t) => t.addEventListener('click', () => {
      $$('.tab').forEach((x) => x.classList.toggle('active', x === t));
      $$('.panel').forEach((p) => { p.hidden = p.id !== 'tab-' + t.dataset.tab; });
      window.scrollTo({ top: 0 });
    }));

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
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.matches && e.target.matches('[data-id]')) onContentClick(e);
    });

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
    $('#noteForm').addEventListener('submit', submitForm);
    $('#closeForm').addEventListener('click', closeForm);
    $('#cancelForm').addEventListener('click', closeForm);
    $('#deleteNote').addEventListener('click', deleteCurrent);
    $('#noteDialog').addEventListener('click', (e) => { if (e.target === $('#noteDialog')) closeForm(); });

    // aggiorna da solo per vedere le note dell'altra
    setInterval(() => { if (!document.hidden && !$('#noteDialog').open) load(true); }, REFRESH_MS);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('#noteDialog').open) load(true); });
  }

  renderLegend();
  bind();
  renderAll();
  load();
})();
