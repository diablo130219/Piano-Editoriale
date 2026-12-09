(function () {
  const S = window.Schedule;
  const LOCAL_KEY = 'piano-editoriale-backup';
  const STATUSES = ['', 'Da fare', 'Montato', 'Programmato', 'Pubblicato'];
  const WD_SHORT = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'];
  const WD_LONG = ['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato'];
  const MONTHS = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
  const MON_SHORT = MONTHS.map((m) => m.slice(0, 3));

  let state = null;
  let saveTimer = null;

  const $ = (sel, el = document) => el.querySelector(sel);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function todayIso() {
    const n = new Date();
    return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
  }
  function parts(iso) { const [y, m, d] = iso.split('-').map(Number); return { y, m, d }; }
  function niceDate(iso) {
    if (!iso) return '—';
    const { y, m, d } = parts(iso);
    return `${d} ${MON_SHORT[m - 1]}${y !== new Date().getFullYear() ? ' ' + y : ''}`;
  }
  function weekRange(mondayIso) {
    const a = parts(mondayIso);
    const b = parts(S.add(mondayIso, 6));
    return a.m === b.m ? `${a.d} – ${b.d} ${MONTHS[b.m - 1]}` : `${a.d} ${MON_SHORT[a.m - 1]} – ${b.d} ${MON_SHORT[b.m - 1]}`;
  }
  const fmtClass = (f) => (f === 'Video Lungo' ? 'f-lungo' : f === 'Estratto' ? 'f-estratto' : 'f-libero');
  const stClass = (s) => 'st-' + (s ? s.toLowerCase().replace(/\s/g, '') : 'vuoto');
  const wk = (n) => 'w' + (((n % 4) + 4) % 4);

  /* ---------- Salvataggio ---------- */
  function setSaveLabel(text, cls, detail) {
    const el = $('#saveState');
    el.className = 'save ' + (cls || '');
    $('b', el).textContent = text;
    el.title = detail || text;
    const banner = $('#errorBanner');
    if (detail && cls === 'err') { banner.textContent = '⚠️ ' + detail; banner.hidden = false; }
    else banner.hidden = true;
  }
  function scheduleSave() {
    try { localStorage.setItem(LOCAL_KEY, JSON.stringify(state)); } catch (e) { /* ignora */ }
    setSaveLabel('Salvataggio…', 'pending');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 700);
  }
  async function save() {
    try {
      const res = await fetch('/api/state', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: state })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.detail || json.error || 'Errore del server');
      setSaveLabel(json.database ? 'Salvato' : 'Senza database', json.database ? 'ok' : 'warn',
        json.database ? '' : 'Il server non ha le variabili Supabase: i dati si perdono al riavvio.');
    } catch (e) {
      setSaveLabel('Non salvato', 'err', 'Salvataggio non riuscito: ' + e.message);
      clearTimeout(saveTimer);
      saveTimer = setTimeout(save, 8000);
    }
  }
  async function load() {
    try {
      const res = await fetch('/api/state');
      const json = await res.json();
      if (!res.ok) throw new Error(json.detail || json.error);
      if (json.data) {
        state = json.data;
        setSaveLabel(json.database ? 'Salvato' : 'Senza database', json.database ? 'ok' : 'warn');
      } else {
        state = JSON.parse(JSON.stringify(window.SEED_STATE));
        await save();
      }
    } catch (e) {
      let backup = null;
      try { backup = JSON.parse(localStorage.getItem(LOCAL_KEY)); } catch (er) { /* ignora */ }
      state = backup || JSON.parse(JSON.stringify(window.SEED_STATE));
      setSaveLabel('Offline', 'err', 'Impossibile leggere i dati dal server: ' + e.message + '. Sto usando la copia salvata su questo dispositivo.');
    }
    state.days = state.days || {};
    state.longVideos = Array.isArray(state.longVideos) ? state.longVideos : [];
    state.rules = Object.assign({}, S.DEFAULT_RULES, state.rules || {});
    S.migrateSlot13(state, todayIso());
  }
  function dayData(date) {
    if (!state.days[date]) state.days[date] = {};
    return state.days[date];
  }

  /* ---------- Pezzi riutilizzabili ---------- */
  function select(options, value, attrs, cls) {
    return `<select ${attrs} class="${cls || ''}">` + options.map(([v, l]) =>
      `<option value="${esc(v)}"${v === value ? ' selected' : ''}>${esc(l)}</option>`).join('') + '</select>';
  }
  function statusSel(field, date, value) {
    return select(STATUSES.map((s) => [s, s || 'Stato']), value, `data-date="${date}" data-field="${field}" aria-label="Stato"`, 'status ' + stClass(value));
  }
  function formatSel(d) {
    const opts = [['', `Auto · ${d.auto13}`], ['Video Lungo', 'Video Lungo'], ['Estratto', 'Estratto'], ['Libero', 'Libero']];
    return select(opts, d.choice13, `data-date="${d.date}" data-field="choice13" aria-label="Formato 13:00"${d.fixed13 ? ' disabled title="Cambia lo stato per sbloccare la data"' : ''}`, 'fmt ' + fmtClass(d.format13));
  }
  function bell(n) {
    const cls = n === 'ON' ? 'on' : n === 'OFF' ? 'off' : '';
    return `<span class="bell ${cls}" title="Notifiche iscritti"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></svg> ${n}</span>`;
  }
  function epTag(d) {
    return `<span class="ep${/finale/.test(d.ep21) ? ' finale' : ''}">${esc(d.ep21)}</span>`;
  }

  function longStatus(v) {
    return select(STATUSES.map(s => [s,s || 'Stato']), v.status || '', `data-long-status="${esc(v.id)}" aria-label="Stato video lungo"`, 'status ' + stClass(v.status));
  }
  function status13(key, date, value) {
    return select(STATUSES.map(s => [s, s || 'Stato']), value,
      `data-slot13-key="${esc(key)}" data-date="${date}" aria-label="Stato contenuto delle 13:00"`, 'status ' + stClass(value));
  }
  function extras(d) {
    const videos = (d.longVideos || []).filter(v => v.id !== d.manual13Id);
    const cards = [
      ...videos.map(v => `<div class="long-extra"><span class="chip f-lungo">Video lungo · ${esc(v.time)}</span><strong>${esc(v.title)}</strong>${longStatus(v)}</div>`),
      ...d.extraCompilations.map(v => `<div class="long-extra"><span class="chip f-lungo">Video da miniserie · 13:00</span><strong>${esc(v.title)}</strong>${status13(v.key, d.date, v.status)}</div>`)
    ];
    return cards.length ? `<div class="long-extras">${cards.join('')}</div>` : '';
  }
  function slot13Status(d) {
    const v = (d.longVideos || []).find(v => v.id === d.manual13Id);
    return v ? longStatus(v) : d.key13 ? status13(d.key13, d.date, d.st13) : '';
  }
  function slotWarnings(d) {
    return [
      d.conflict13 ? 'Più contenuti alle 13:00: controlla le date in YouTube Studio.' : '',
      d.legacy13 ? `Vecchio stato non abbinato: ${d.legacy13}. Verifica in YouTube Studio.` : ''
    ].filter(Boolean).map(message => `<p class="slot-warning">${esc(message)}</p>`).join('');
  }
  /* ---------- Oggi ---------- */
  function renderHero(d) {
    const el = $('#todayHero');
    if (!d) { el.innerHTML = ''; el.hidden = true; return; }
    el.hidden = false;
    const { d: dd, m } = parts(d.date);
    el.innerHTML = `
      <div class="hero-date">
        <span class="k">Programma di oggi</span>
        <span class="d">${dd}</span>
        <span class="m">${WD_LONG[d.weekday]} · ${MONTHS[m - 1]}</span>
      </div>
      <div class="tile t13">
        <div class="tile-head"><span class="tile-time">13:00</span>${bell(d.notify13)}</div>
        <div>${formatSel(d)}</div>
        <div class="tile-caption">CONTENUTO A ROTAZIONE</div><div class="tile-body">${esc(d.content13) || '<span class="muted">Nessun contenuto</span>'}</div>
        <div class="tile-foot">${d.format13 !== 'Libero' ? slot13Status(d) : ''}</div>
        ${slotWarnings(d)}
      </div>
      <div class="tile t1830">
        <div class="tile-head"><span class="tile-time">18:30</span>${bell('ON')}</div>
        <div class="tile-caption">SHORT AUTOCONCLUSIVO</div><input class="title-input" aria-label="Titolo autoconclusivo" placeholder="Titolo autoconclusivo…" value="${esc(d.title1830)}" data-date="${d.date}" data-field="title1830">
        <div class="tile-foot">${statusSel('st1830', d.date, d.st1830)}</div>
      </div>
      <div class="tile t21">
        <div class="tile-head"><span class="tile-time">21:00</span>${d.series21 ? epTag(d) : ''}</div>
        <div class="tile-caption">EPISODIO MINISERIE</div><div class="tile-body">${d.series21 ? esc(d.series21) : '<span class="muted">Pausa</span>'}</div>
        <div class="tile-foot">${d.series21 ? statusSel('st21', d.date, d.st21) : ''}</div>
      </div>${extras(d)}`;
  }

  /* ---------- Calendario ---------- */
  function rowHtml(d, today) {
    const { d: dd } = parts(d.date);
    const weekend = d.weekday === 0 || d.weekday === 6;
    return `
      <div class="drow${d.date === today ? ' today' : ''}${d.date < today ? ' past' : ''}${weekend ? ' weekend' : ''}" id="d-${d.date}">
        <div class="c-day">
          <div class="day-id"><span class="dnum">${dd}</span><span class="dname">${WD_SHORT[d.weekday]}</span></div>
          ${d.date === today ? '<span class="today-badge">Oggi</span>' : ''}
          <input class="note" placeholder="+ nota" value="${esc(d.note)}" data-date="${d.date}" data-field="note">
        </div>
        <div class="c-slot s13">
          <span class="slot-label">13:00</span>
          <div class="slot-top">${formatSel(d)}${bell(d.notify13)}</div>
          <div class="slot-text${d.content13 ? '' : ' empty'}">${esc(d.content13) || 'Nessun contenuto'}</div>
          ${d.format13 !== 'Libero' ? `<div class="slot-foot">${slot13Status(d)}</div>` : ''}
          ${slotWarnings(d)}
        </div>
        <div class="c-slot s1830">
          <span class="slot-label">18:30</span>
          <input class="title-input" placeholder="Titolo autoconclusivo…" value="${esc(d.title1830)}" data-date="${d.date}" data-field="title1830">
          <div class="slot-foot">${statusSel('st1830', d.date, d.st1830)}</div>
        </div>
        <div class="c-slot s21">
          <span class="slot-label">21:00</span>
          ${d.series21
            ? `<div class="slot-top">${epTag(d)}</div><div class="slot-text">${esc(d.series21)}</div><div class="slot-foot">${statusSel('st21', d.date, d.st21)}</div>`
            : '<div class="slot-text empty">Pausa</div>'}
        </div>
        ${extras(d)}
      </div>`;
  }

  function renderCalendar() {
    const today = todayIso();
    const showPast = $('#showPast').checked;
    const start = state.calendarStart || today;
    const base = today > start ? today : start;
    const from = showPast ? start : S.mondayOf(base) < start ? start : S.mondayOf(base);
    const to = S.add(base, Number(state.daysAhead || 60));
    const { days } = S.computeCalendar(state, from, to);

    renderHero(days.find((d) => d.date === today));
    // Riepilogo derivato esclusivamente dal calendario, senza modificare i dati.
    const upcoming = days.filter(d => d.date >= base && d.date < S.add(base, 7));
    const slots = upcoming.flatMap(d => [
      ...(d.key13 ? [d.st13] : []),
      ...d.extraCompilations.map(v => v.status),
      ...(d.longVideos || []).map(v => v.status || ''),
      d.st1830, ...(d.series21 ? [d.st21] : [])
    ]);
    const done = slots.filter(s => s === 'Pubblicato').length;
    const ready = slots.filter(s => s === 'Programmato' || s === 'Montato').length;
    const metrics = [
      ['calendar', 'Uscite previste', slots.length, 'Nei prossimi 7 giorni'],
      ['check', 'Pubblicate', done, 'Contenuti già online'],
      ['clock', 'Pronte o programmate', ready, 'Montate o pianificate'],
      ['layers', 'Da completare', slots.length - done - ready, 'Contenuti ancora da preparare']
    ];
    const paths = {
      calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4M17 3v4M3 10h18"/>',
      check: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
      clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
      layers: '<path d="m12 3 9 5-9 5-9-5 9-5ZM3 12l9 5 9-5M3 16l9 5 9-5"/>'
    };
    $('#weekOverview').innerHTML = metrics.map(([key,label,value,caption]) =>
      `<article class="metric metric-${key}"><div class="metric-top"><span>${label}</span><span class="metric-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[key]}</svg></span></div><strong>${value}</strong><small>${caption}</small></article>`
    ).join('');


    const weeks = [];
    days.forEach((d) => {
      const mon = S.mondayOf(d.date);
      let w = weeks[weeks.length - 1];
      if (!w || w.monday !== mon) { w = { monday: mon, index: d.week, days: [] }; weeks.push(w); }
      w.days.push(d);
    });

    $('#calendar').innerHTML = weeks.map((w) => {
      const lunghi = w.days.reduce((n,d) => n + (d.format13 === 'Video Lungo' && !d.manual13Id ? 1 : 0) + (d.longVideos || []).length, 0);
      const estratti = w.days.filter((d) => d.format13 === 'Estratto').length;
      return `
      <section class="week ${wk(w.index)}">
        <header class="week-head">
          <div class="week-title"><span class="week-bar"></span><h3>${weekRange(w.monday)}</h3></div>
          <div class="week-meta">
            ${lunghi ? `<span class="chip f-lungo">${lunghi} ${lunghi === 1 ? 'lungo' : 'lunghi'}</span>` : ''}
            ${estratti ? `<span class="chip f-estratto">${estratti} estratti</span>` : ''}
          </div>
        </header>
        <div class="grid-head">
          <div>Giorno</div>
          <div><span class="dot t13"></span>13:00 · Rotazione</div>
          <div><span class="dot t1830"></span>18:30 · Autoconclusivo</div>
          <div><span class="dot t21"></span>21:00 · Miniserie</div>
        </div>
        ${w.days.map((d) => rowHtml(d, today)).join('')}
      </section>`;
    }).join('') || '<p class="muted">Nessun giorno da mostrare.</p>';
  }

  /* ---------- Miniserie ---------- */
  function dateMode(s, field, computed, noneLabel) {
    const v = s[field] || '';
    const mode = v === 'none' ? 'none' : v ? 'date' : 'auto';
    return `
      <div class="dm">
        ${select([['auto', `Auto${computed ? ' · ' + niceDate(computed) : ''}`], ['date', 'Scegli data'], ['none', noneLabel]], mode, `data-id="${s.id}" data-mode="${field}"`)}
        ${mode === 'date' ? `<input type="date" value="${esc(v)}" data-id="${s.id}" data-date-field="${field}">` : ''}
      </div>`;
  }

  function overrideField(s, key, label, min, max) {
    return `<label class="override-field">${label}<input type="number" min="${min}" max="${max}" step="1" data-id="${esc(s.id)}" data-srule="${key}" value="${esc(s[key] ?? '')}" placeholder="${state.rules[key]}"></label>`;
  }
  function renderSeries() {
    const computed = S.computeSeries(state);
    $('#seriesList').innerHTML = state.series.map((s, i) => {
      const c = computed[i];
      const airs = s.airs21 !== false;
      return `
      <div class="series-card">
        <div class="series-top">
          <span class="num">${i + 1}</span>
          <input class="series-title" value="${esc(s.title)}" placeholder="Titolo miniserie" data-id="${s.id}" data-sfield="title">
          <div class="series-actions">
            <button class="icon" data-move="up" data-id="${s.id}" title="Sposta su" ${i === 0 ? 'disabled' : ''}>↑</button>
            <button class="icon" data-move="down" data-id="${s.id}" title="Sposta giù" ${i === state.series.length - 1 ? 'disabled' : ''}>↓</button>
            <button class="icon danger" data-del="${s.id}" title="Elimina">✕</button>
          </div>
        </div>
        <p class="series-hint muted small">Numeri personalizzati · lascia vuoto per usare le regole generali.</p>
        <div class="series-grid">
          <div class="cell">
            <div class="cell-title"><span class="dot t21" style="width:8px;height:8px;border-radius:3px;display:inline-block"></span>21:00 · Episodi</div>
            <label class="check"><input type="checkbox" data-id="${s.id}" data-sfield="airs21" ${airs ? 'checked' : ''}> Va in onda alle 21:00</label>
            ${overrideField(s, "episodes", "Numero episodi", 1, 30)}
            ${airs ? `
              <div class="dm">
                <span class="lbl">Inizio</span>
                <input type="date" value="${esc(s.start || '')}" data-id="${s.id}" data-sfield="start">
                ${s.start ? `<button class="link" data-clear="${s.id}">torna ad auto</button>` : `<span class="auto">auto · ${niceDate(c.start)}</span>`}
              </div>
              <div class="dm"><span class="lbl">Finale</span><span class="val">${niceDate(c.finale)}</span></div>`
            : '<p class="muted small">Già uscita: niente episodi alle 21:00.</p>'}
          </div>
          <div class="cell">
            <div class="cell-title"><span class="chip f-lungo" style="padding:2px 8px">13:00</span>Video Lungo</div>
            ${overrideField(s, "lungoAfter", "Attesa dal finale (giorni)", 0, 30)}
            ${dateMode(s, 'lungo', s.lungo ? null : c.lungo, 'Nessun lungo')}
          </div>
          <div class="cell">
            <div class="cell-title"><span class="chip f-estratto" style="padding:2px 8px">13:00</span>Estratti</div>
            ${overrideField(s, "extracts", "Numero Shorts estratti", 0, 20)}
            ${overrideField(s, "extractsAfter", "Attesa dal lungo (giorni)", 0, 30)}
            ${dateMode(s, 'estratti', s.estratti ? null : c.estratti, 'Nessun estratto')}
          </div>
        </div>
      </div>`;
    }).join('');
  }

  function renderRules() {
    document.querySelectorAll('[data-rule]').forEach((el) => { el.value = state.rules[el.dataset.rule]; });
    document.querySelectorAll('[data-rule-preview]').forEach(el => { el.textContent = state.rules[el.dataset.rulePreview]; });
    $('#longExtracts').placeholder = state.rules.extracts;
    $('#longExtractsAfter').placeholder = state.rules.extractsAfter;
    $('#daysAhead').value = String(state.daysAhead || 60);
  }
  let editingLong = null;
  function resetLongForm() {
    editingLong = null;
    $('#longForm').reset();
    $('#longDate').value = todayIso();
    $('#longSubmit').textContent = '+ Aggiungi video';
    $('#longCancel').hidden = true;
  }
  function renderLongVideos() {
    const sorted = [...state.longVideos].sort((a,b) => (a.date+a.time).localeCompare(b.date+b.time));
    $('#longList').innerHTML = sorted.length ? sorted.map(v => `<article class="long-card"><div class="long-date"><strong>${esc(niceDate(v.date))}</strong><small>${esc(v.time)}</small></div><div class="long-info"><span class="eyebrow">VIDEO LUNGO</span><h3>${esc(v.title)}</h3>${longStatus(v)}<p class="muted small">${S.ruleValue(v,state.rules,"extracts")} Shorts · attesa ${S.ruleValue(v,state.rules,"extractsAfter")} giorni</p></div><div class="long-actions"><button class="ctrl" data-long-edit="${esc(v.id)}">Modifica</button><button class="icon danger" title="Elimina video" aria-label="Elimina video" data-long-delete="${esc(v.id)}">✕</button></div></article>`).join('') : '<p class="long-empty">Nessun video lungo indipendente. Aggiungi il primo con il modulo qui sopra.</p>';
    $('#linkedLongList').innerHTML = S.computeSeries(state).filter(s => s.lungo).map(s => `<article class="long-card"><div class="long-date"><strong>${esc(niceDate(s.lungo))}</strong><small>13:00</small></div><div class="long-info"><span class="eyebrow">DA MINISERIE</span><h3>${esc(s.title)}</h3><p class="muted small">${s.estratti ? s.extracts : 0} Shorts · attesa ${s.extractsAfter} giorni</p></div><button class="ctrl" data-edit-linked>Miniserie</button></article>`).join('') || '<p class="muted">Nessun video da miniserie pianificato.</p>';
  }
  function renderAll() { renderCalendar(); renderSeries(); renderRules(); renderLongVideos(); }
  function findSeries(id) { return state.series.find((s) => s.id === id); }

  /* ---------- Eventi ---------- */
  function onDayChange(e) {
    const { date, field, slot13Key } = e.target.dataset;
    if (date && slot13Key) {
      const status = e.target.value;
      if (status) state.slot13Statuses[slot13Key] = { date, status };
      else delete state.slot13Statuses[slot13Key];
      scheduleSave();
      renderCalendar();
      return;
    }
    if (!date || !field) return;
    dayData(date)[field] = e.target.value;
    scheduleSave();
    if (field === 'choice13' || field.startsWith('st')) renderCalendar();
  }
  function onDayInput(e) {
    const { date, field } = e.target.dataset;
    if (!date || !(field === 'title1830' || field === 'note')) return;
    dayData(date)[field] = e.target.value;
    // tiene allineati hero e calendario senza ridisegnare (non perde il cursore)
    document.querySelectorAll(`[data-date="${date}"][data-field="${field}"]`).forEach((el) => { if (el !== e.target) el.value = e.target.value; });
    scheduleSave();
  }

  function bind() {
    $('#longForm').addEventListener('submit', e => {
      e.preventDefault();
      if (!state) return;
      const title = $('#longTitle').value.trim(), date = $('#longDate').value, time = $('#longTime').value;
      if (!title || !date || !time) return;
      if (date < (state.calendarStart || todayIso())) { alert('Scegli una data non precedente all’inizio del calendario.'); return; }
      const existing = state.longVideos.find(v => v.id === editingLong);
      const video = existing || {id:'v'+Date.now(),status:''};
      Object.assign(video, {title,date,time});
      for (const [key, selector] of [['extracts','#longExtracts'], ['extractsAfter','#longExtractsAfter']]) {
        const input = $(selector);
        if (input.value === '') delete video[key]; else video[key] = Number(input.value);
      }
      if (!existing) state.longVideos.push(video);
      scheduleSave(); resetLongForm(); renderAll();
    });
    $('#longCancel').addEventListener('click', resetLongForm);
    $('#longList').addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      const v = state.longVideos.find(v => v.id === (b.dataset.longEdit || b.dataset.longDelete));
      if (!v) return;
      if (b.dataset.longEdit) {
        editingLong = v.id; $('#longTitle').value = v.title; $('#longDate').value = v.date; $('#longTime').value = v.time;
        $('#longExtracts').value = v.extracts ?? ''; $('#longExtractsAfter').value = v.extractsAfter ?? '';
        $('#longSubmit').textContent = 'Salva modifiche' ; $('#longCancel').hidden = false; $('#longTitle').focus();
      } else if (confirm('Eliminare questo video lungo?')) {
        state.longVideos = state.longVideos.filter(x => x.id !== v.id);
        if (editingLong === v.id) resetLongForm();
        scheduleSave(); renderAll();
      }
    });
    $('#linkedLongList').addEventListener('click', e => {
      if (e.target.closest('[data-edit-linked]')) $('[data-tab="miniserie"]').click();
    });
    document.addEventListener('change', e => {
      if (!e.target.dataset.longStatus || !state) return;
      const v = state.longVideos.find(v => v.id === e.target.dataset.longStatus);
      if (v) { v.status = e.target.value; scheduleSave(); renderCalendar(); renderLongVideos(); }
    });

    document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
      document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('active', p.id === t.dataset.tab));
      window.scrollTo(0, 0);
    }));

    $('#goToday').addEventListener('click', () => {
      const el = document.getElementById('d-' + todayIso());
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    $('#showPast').addEventListener('change', renderCalendar);
    $('#daysAhead').addEventListener('change', (e) => { state.daysAhead = Number(e.target.value); scheduleSave(); renderCalendar(); });

    ['#calendar', '#todayHero'].forEach((sel) => {
      $(sel).addEventListener('change', onDayChange);
      $(sel).addEventListener('input', onDayInput);
    });

    const list = $('#seriesList');
    list.addEventListener('input', (e) => {
      const { id, sfield } = e.target.dataset;
      if (id && sfield === 'title') { findSeries(id).title = e.target.value; scheduleSave(); renderCalendar(); renderLongVideos(); }
    });
    list.addEventListener('change', (e) => {
      const t = e.target;
      const s = findSeries(t.dataset.id);
      if (!s) return;
      if (t.dataset.sfield === 'airs21') s.airs21 = t.checked;
      else if (t.dataset.sfield === 'start') s.start = t.value || '';
      else if (t.dataset.srule) {
        if (!t.checkValidity()) { t.reportValidity(); renderSeries(); return; }
        if (t.value === '') delete s[t.dataset.srule]; else s[t.dataset.srule] = Number(t.value);
      }
      else if (t.dataset.mode) {
        const f = t.dataset.mode;
        s[f] = t.value === 'none' ? 'none' : t.value === 'date' ? (s[f] && s[f] !== 'none' ? s[f] : todayIso()) : '';
      } else if (t.dataset.dateField) s[t.dataset.dateField] = t.value || '';
      else return;
      scheduleSave();
      renderAll();
    });
    list.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.clear) findSeries(b.dataset.clear).start = '';
      else if (b.dataset.move) {
        const i = state.series.findIndex((s) => s.id === b.dataset.id);
        const j = b.dataset.move === 'up' ? i - 1 : i + 1;
        if (j < 0 || j >= state.series.length) return;
        [state.series[i], state.series[j]] = [state.series[j], state.series[i]];
      } else if (b.dataset.del) {
        const s = findSeries(b.dataset.del);
        if (!confirm(`Eliminare «${s.title}»?`)) return;
        state.series = state.series.filter((x) => x.id !== b.dataset.del);
      } else return;
      scheduleSave();
      renderAll();
    });

    $('#addSeries').addEventListener('click', () => {
      state.series.push({ id: 's' + Date.now(), title: 'Nuova miniserie', airs21: true, start: '', lungo: '', estratti: '' });
      scheduleSave();
      renderAll();
      const cards = document.querySelectorAll('.series-card');
      const last = cards[cards.length - 1];
      if (last) { last.scrollIntoView({ behavior: 'smooth' }); $('.series-title', last).select(); }
    });

    document.querySelectorAll('[data-rule]').forEach((el) => el.addEventListener('change', () => {
      const v = parseInt(el.value, 10);
      if (!el.checkValidity() || !Number.isInteger(v)) { el.value = state.rules[el.dataset.rule]; return; }
      state.rules[el.dataset.rule] = v;
      scheduleSave();
      renderAll();
    }));
  }

  (async function init() {
    bind();
    await load();
    resetLongForm();
    renderAll();
  })();
})();
