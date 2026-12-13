(function () {
  'use strict';

  const $ = (sel, el) => (el || document).querySelector(sel);
  const $$ = (sel, el) => Array.from((el || document).querySelectorAll(sel));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const AUTHORS = ['Monica', 'Giulia'];
  const TYPES = {
    uscita: { label: 'Uscita pubblicata', short: 'Uscita', icon: '▶' },
    video: { label: 'Video registrato', short: 'Video fatto', icon: '●' },
    idea: { label: 'Idea / da fare', short: 'Idea', icon: '✦' }
  };
  const MONTHS = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
  const WEEKDAYS = ['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato'];
  const ME_KEY = 'agenda-autrice';
  const CACHE_KEY = 'agenda-note-copia';
  const REFRESH_MS = 30000;

  let notes = [];
  let me = localStorage.getItem(ME_KEY);
  if (!AUTHORS.includes(me)) me = AUTHORS[0];
  let selected = todayIso();
  let month = selected.slice(0, 7);
  let editing = null; // nota in modifica (null = nuova)
  let formType = 'uscita';
  let formAuthor = me;
  const filters = { types: new Set(Object.keys(TYPES)), author: '', period: 'all', q: '', hideDone: false };

  /* ---------- Date ---------- */
  function todayIso() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function toDate(iso) { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); }
  function iso(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
  function longDate(s) { const d = toDate(s); return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`; }
  function weekday(s) { return WEEKDAYS[toDate(s).getDay()]; }
  function stamp(t) {
    if (!t) return '';
    const d = new Date(t);
    return `${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)} alle ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  /* ---------- Stato salvataggio ---------- */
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
  function notesOn(date) { return sortNotes(notes.filter((n) => n.date === date)); }

  function noteCard(n, showDate) {
    const t = TYPES[n.type] || TYPES.idea;
    const edited = n.updatedBy && n.updatedAt && n.updatedAt !== n.createdAt && n.updatedBy !== n.author
      ? ` · modificata da ${esc(n.updatedBy)}` : '';
    return `<article class="note type-${esc(n.type)} ${n.done ? 'is-done' : ''}" data-id="${esc(n.id)}" tabindex="0">
      <div class="note-top">
        <span class="tag type-${esc(n.type)}">${t.icon} ${esc(t.short)}${n.type === 'idea' && n.done ? ' · fatta' : ''}</span>
        ${showDate ? `<span class="note-date">${esc(weekday(n.date).slice(0, 3))} ${esc(longDate(n.date))}</span>` : ''}
        ${n.time ? `<span class="note-time">${esc(n.time)}</span>` : ''}
        <span class="author a-${esc(n.author.toLowerCase())}" title="Scritta da ${esc(n.author)}">${esc(n.author)}</span>
      </div>
      ${n.title ? `<h3>${esc(n.title)}</h3>` : ''}
      ${n.text ? `<p class="note-text">${esc(n.text)}</p>` : ''}
      ${n.link ? `<a class="note-link" href="${esc(n.link)}" target="_blank" rel="noopener noreferrer">${esc(n.link.replace(/^https?:\/\//, ''))}</a>` : ''}
      ${edited ? `<p class="muted small">${edited.slice(3)}</p>` : ''}
    </article>`;
  }

  /* ---------- Intestazione ---------- */
  function renderWho() {
    $('#whoButtons').innerHTML = AUTHORS.map((a) =>
      `<button type="button" class="who-btn a-${a.toLowerCase()} ${a === me ? 'active' : ''}" data-who="${a}" aria-pressed="${a === me}">${a}</button>`).join('');
  }

  function renderLegend() {
    $('#legend').innerHTML = Object.entries(TYPES).map(([k, t]) =>
      `<span class="legend-item"><i class="dot type-${k}"></i>${esc(t.label)}</span>`).join('');
  }

  /* ---------- Calendario ---------- */
  function renderCalendar() {
    const [y, m] = month.split('-').map(Number);
    $('#monthTitle').textContent = `${MONTHS[m - 1]} ${y}`;
    const first = new Date(y, m - 1, 1);
    const start = new Date(first);
    start.setDate(1 - ((first.getDay() + 6) % 7));
    const today = todayIso();
    const byDate = {};
    for (const n of notes) (byDate[n.date] = byDate[n.date] || []).push(n);

    let html = '';
    for (let i = 0; i < 42; i++) {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      const key = iso(d);
      const list = sortNotes(byDate[key] || []);
      const out = d.getMonth() !== m - 1;
      if (i === 35 && out) break; // niente sesta riga vuota
      const shown = list.slice(0, 3).map((n) =>
        `<span class="mini type-${esc(n.type)} ${n.done ? 'is-done' : ''}"><b class="ini a-${esc(n.author.toLowerCase())}">${esc(n.author[0])}</b>${esc(n.title || n.text || TYPES[n.type].short)}</span>`).join('');
      const more = list.length > 3 ? `<span class="more">+${list.length - 3}</span>` : '';
      const dots = list.map((n) => `<i class="dot type-${esc(n.type)}"></i>`).join('');
      html += `<button type="button" class="cell ${out ? 'out' : ''} ${key === today ? 'today' : ''} ${key === selected ? 'sel' : ''}" data-date="${key}" aria-label="${d.getDate()} ${MONTHS[d.getMonth()]}: ${list.length} note">
        <span class="num">${d.getDate()}</span>
        <span class="minis">${shown}${more}</span>
        <span class="dots">${dots}</span>
      </button>`;
    }
    $('#calGrid').innerHTML = html;
  }

  function renderDay() {
    $('#dayWeekday').textContent = weekday(selected).toUpperCase() + (selected === todayIso() ? ' · OGGI' : '');
    $('#dayTitle').textContent = longDate(selected);
    const list = notesOn(selected);
    $('#dayNotes').innerHTML = list.length
      ? list.map((n) => noteCard(n, false)).join('')
      : '<p class="empty">Nessuna nota in questo giorno.<br>Premi <b>+ Nota</b> per aggiungerne una.</p>';
  }

  /* ---------- Elenco ---------- */
  function renderFilters() {
    $('#typeFilter').innerHTML = Object.entries(TYPES).map(([k, t]) =>
      `<button type="button" class="chip type-${k} ${filters.types.has(k) ? 'on' : ''}" data-type="${k}" aria-pressed="${filters.types.has(k)}">${t.icon} ${esc(t.short)}</button>`).join('');
  }

  function renderList() {
    const today = todayIso();
    const q = filters.q.toLowerCase();
    const list = sortNotes(notes.filter((n) =>
      filters.types.has(n.type) &&
      (!filters.author || n.author === filters.author) &&
      (filters.period === 'all' || (filters.period === 'past' ? n.date <= today : n.date >= today)) &&
      (!filters.hideDone || !(n.type === 'idea' && n.done)) &&
      (!q || `${n.title} ${n.text} ${n.link}`.toLowerCase().includes(q))
    ), filters.period !== 'future');

    $('#listCount').textContent = list.length === 1 ? '1 nota' : `${list.length} note`;
    if (!list.length) {
      $('#list').innerHTML = '<p class="empty card">Nessuna nota con questi filtri.</p>';
      return;
    }
    let html = '';
    let group = '';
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
    renderWho();
    renderCalendar();
    renderDay();
    renderFilters();
    renderList();
  }

  /* ---------- Modulo nota ---------- */
  function renderChoices() {
    $('#typeChoice').innerHTML = Object.entries(TYPES).map(([k, t]) =>
      `<button type="button" class="seg type-${k} ${k === formType ? 'on' : ''}" data-ftype="${k}" aria-pressed="${k === formType}">${t.icon} ${esc(t.label)}</button>`).join('');
    $('#authorChoice').innerHTML = AUTHORS.map((a) =>
      `<button type="button" class="seg a-${a.toLowerCase()} ${a === formAuthor ? 'on' : ''}" data-fauthor="${a}" aria-pressed="${a === formAuthor}">${a}</button>`).join('');
    $('#doneWrap').hidden = formType !== 'idea';
  }

  function openForm(note, date) {
    editing = note || null;
    const f = $('#noteForm');
    f.reset();
    formType = note ? note.type : 'uscita';
    formAuthor = note ? note.author : me;
    f.date.value = note ? note.date : (date || selected);
    f.time.value = note ? note.time || '' : '';
    f.title.value = note ? note.title || '' : '';
    f.text.value = note ? note.text || '' : '';
    f.link.value = note ? note.link || '' : '';
    f.done.checked = Boolean(note && note.done);
    $('#formTitle').textContent = note ? 'Modifica nota' : 'Nuova nota';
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
      type: formType,
      author: formAuthor,
      editor: me,
      date: f.date.value,
      time: f.time.value,
      title: f.title.value.trim(),
      text: f.text.value.trim(),
      link: f.link.value.trim(),
      done: formType === 'idea' && f.done.checked
    };
    if (!body.date) return formError('Scegli una data.');
    if (!body.title && !body.text) return formError('Scrivi almeno un titolo o una nota.');
    const btn = $('#saveNote');
    btn.disabled = true;
    setStatus('Salvataggio…', 'pending');
    try {
      const json = editing
        ? await api('PUT', '/api/notes/' + encodeURIComponent(editing.id), body)
        : await api('POST', '/api/notes', body);
      selected = json.note.date;
      month = selected.slice(0, 7);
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
  function shiftMonth(n) {
    const [y, m] = month.split('-').map(Number);
    const d = new Date(y, m - 1 + n, 1);
    month = iso(d).slice(0, 7);
    renderCalendar();
  }

  function openNoteFrom(e) {
    if (e.target.closest('a')) return;
    const card = e.target.closest('.note');
    if (!card) return;
    const n = notes.find((x) => x.id === card.dataset.id);
    if (n) openForm(n);
  }

  function bind() {
    $$('.tab').forEach((t) => t.addEventListener('click', () => {
      $$('.tab').forEach((x) => x.classList.toggle('active', x === t));
      $$('.panel').forEach((p) => { p.hidden = p.id !== 'tab-' + t.dataset.tab; });
    }));

    $('#whoButtons').addEventListener('click', (e) => {
      const b = e.target.closest('[data-who]');
      if (!b) return;
      me = b.dataset.who;
      try { localStorage.setItem(ME_KEY, me); } catch (er) { /* ignora */ }
      renderWho();
    });

    $('#prevMonth').addEventListener('click', () => shiftMonth(-1));
    $('#nextMonth').addEventListener('click', () => shiftMonth(1));
    $('#goToday').addEventListener('click', () => { selected = todayIso(); month = selected.slice(0, 7); renderCalendar(); renderDay(); });

    $('#calGrid').addEventListener('click', (e) => {
      const c = e.target.closest('.cell');
      if (!c) return;
      if (c.dataset.date === selected && window.matchMedia('(min-width: 900px)').matches) { openForm(null, selected); return; }
      selected = c.dataset.date;
      if (selected.slice(0, 7) !== month) month = selected.slice(0, 7);
      renderCalendar();
      renderDay();
      if (!window.matchMedia('(min-width: 900px)').matches) $('.day-card').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    $('#addOnDay').addEventListener('click', () => openForm(null, selected));
    $('#addFromList').addEventListener('click', () => openForm(null, todayIso()));
    $('#dayNotes').addEventListener('click', openNoteFrom);
    $('#list').addEventListener('click', openNoteFrom);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.classList && e.target.classList.contains('note')) openNoteFrom(e);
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
