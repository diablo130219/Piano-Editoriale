(function () {
  const S = window.Schedule;
  const LOCAL_KEY = 'piano-editoriale-backup';
  const STATUSES = ['', 'Da fare', 'Montato', 'Programmato', 'Pubblicato'];
  const CHOICES = [['', 'Auto'], ['Video Lungo', 'Video Lungo'], ['Estratto', 'Estratto'], ['Libero', 'Libero']];
  const WEEKDAYS = ['Domenica', 'Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato'];
  const MONTHS = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];

  let state = null;
  let saveTimer = null;

  const $ = (sel, el = document) => el.querySelector(sel);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function todayIso() {
    const n = new Date();
    return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
  }
  function niceDate(iso) {
    if (!iso) return '—';
    const [y, m, d] = iso.split('-').map(Number);
    return `${d} ${MONTHS[m - 1]}${y !== new Date().getFullYear() ? ' ' + y : ''}`;
  }
  function slug(s) {
    return s === 'Video Lungo' ? 'lungo' : s === 'Estratto' ? 'estratto' : 'libero';
  }
  function statusClass(s) {
    return 'st-' + (s ? s.toLowerCase().replace(/\s/g, '') : 'vuoto');
  }

  /* ---------- Salvataggio ---------- */
  function setSaveLabel(text, cls) {
    const el = $('#saveState');
    el.textContent = text;
    el.className = 'save ' + (cls || '');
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
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Errore');
      setSaveLabel(json.database ? 'Salvato' : 'Salvato (senza database)', json.database ? 'ok' : 'warn');
    } catch (e) {
      setSaveLabel('Non salvato – riprovo', 'err');
      clearTimeout(saveTimer);
      saveTimer = setTimeout(save, 5000);
    }
  }
  async function load() {
    try {
      const res = await fetch('/api/state');
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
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
      setSaveLabel('Offline – copia locale', 'err');
    }
    state.days = state.days || {};
    state.rules = Object.assign({}, S.DEFAULT_RULES, state.rules || {});
  }

  function dayData(date) {
    if (!state.days[date]) state.days[date] = {};
    return state.days[date];
  }

  /* ---------- Calendario ---------- */
  function selectHtml(options, value, attrs, cls) {
    return `<select ${attrs} class="${cls || ''}">` + options.map(([v, l]) =>
      `<option value="${esc(v)}"${v === value ? ' selected' : ''}>${esc(l)}</option>`).join('') + '</select>';
  }
  function statusSelect(field, date, value) {
    return selectHtml(STATUSES.map((s) => [s, s || 'Stato…']), value, `data-date="${date}" data-field="${field}"`, 'status ' + statusClass(value));
  }

  function renderCalendar() {
    const today = todayIso();
    const showPast = $('#showPast').checked;
    const start = state.calendarStart || today;
    const from = showPast ? start : (today > start ? today : start);
    const to = S.add(today > start ? today : start, Number(state.daysAhead || 60));
    const { days } = S.computeCalendar(state, from, to);

    const html = days.map((d) => {
      const isToday = d.date === today;
      const isMonday = d.weekday === 1;
      const choiceLabel = d.choice13 ? '' : ` (${d.auto13})`;
      const choiceOpts = CHOICES.map(([v, l]) => [v, v ? l : 'Auto' + choiceLabel]);
      return `
      ${isMonday || d === days[0] ? `<div class="week-label w${((d.week % 4) + 4) % 4}">Settimana dal ${niceDate(S.mondayOf(d.date))}</div>` : ''}
      <article class="day w${((d.week % 4) + 4) % 4}${isToday ? ' today' : ''}" id="d-${d.date}">
        <div class="day-head">
          <div><span class="wd">${WEEKDAYS[d.weekday]}</span> <span class="dt">${niceDate(d.date)}</span>${isToday ? '<span class="badge">Oggi</span>' : ''}</div>
          <input class="note" placeholder="Nota…" value="${esc(d.note)}" data-date="${d.date}" data-field="note">
        </div>
        <div class="slot">
          <div class="time">13:00</div>
          <div class="slot-main">
            <div class="row">
              ${selectHtml(choiceOpts, d.choice13, `data-date="${d.date}" data-field="choice13"`, 'pill-select f-' + slug(d.format13))}
              <span class="notify n-${d.notify13 === 'ON' ? 'on' : d.notify13 === 'OFF' ? 'off' : 'na'}" title="Notifiche iscritti">🔔 ${d.notify13}</span>
            </div>
            <div class="content">${esc(d.content13) || '<span class="muted">Nessun contenuto</span>'}</div>
          </div>
          ${d.format13 !== 'Libero' ? statusSelect('st13', d.date, d.st13) : '<span></span>'}
        </div>
        <div class="slot">
          <div class="time">18:30</div>
          <div class="slot-main">
            <span class="tag t-auto">Autoconclusivo</span>
            <input class="title-input" placeholder="Titolo…" value="${esc(d.title1830)}" data-date="${d.date}" data-field="title1830">
          </div>
          ${statusSelect('st1830', d.date, d.st1830)}
        </div>
        <div class="slot">
          <div class="time">21:00</div>
          <div class="slot-main">
            ${d.series21 ? `<span class="tag t-mini">${esc(d.ep21)}</span><div class="content">${esc(d.series21)}</div>` : '<span class="muted">Pausa – nessuna miniserie</span>'}
          </div>
          ${d.series21 ? statusSelect('st21', d.date, d.st21) : '<span></span>'}
        </div>
      </article>`;
    }).join('');
    $('#calendar').innerHTML = html || '<p class="muted">Nessun giorno da mostrare.</p>';
  }

  /* ---------- Miniserie ---------- */
  function dateModeHtml(s, field, computed, autoLabel) {
    const v = s[field] || '';
    const mode = v === 'none' ? 'none' : v ? 'date' : 'auto';
    return `
      <div class="dm">
        ${selectHtml([['auto', `Auto${computed ? ': ' + niceDate(computed) : ''}`], ['date', 'Scegli data'], ['none', autoLabel]], mode, `data-id="${s.id}" data-mode="${field}"`)}
        ${mode === 'date' ? `<input type="date" value="${esc(v)}" data-id="${s.id}" data-date-field="${field}">` : ''}
      </div>`;
  }

  function renderSeries() {
    const computed = S.computeSeries(state);
    $('#seriesList').innerHTML = state.series.map((s, i) => {
      const c = computed[i];
      const airs = s.airs21 !== false;
      return `
      <div class="series-card" data-id="${s.id}">
        <div class="series-top">
          <span class="num">${i + 1}</span>
          <input class="series-title" value="${esc(s.title)}" placeholder="Titolo miniserie" data-id="${s.id}" data-sfield="title">
          <div class="series-actions">
            <button class="icon" data-move="up" data-id="${s.id}" title="Su" ${i === 0 ? 'disabled' : ''}>↑</button>
            <button class="icon" data-move="down" data-id="${s.id}" title="Giù" ${i === state.series.length - 1 ? 'disabled' : ''}>↓</button>
            <button class="icon danger" data-del="${s.id}" title="Elimina">✕</button>
          </div>
        </div>
        <div class="series-grid">
          <div class="cell">
            <label class="check"><input type="checkbox" data-id="${s.id}" data-sfield="airs21" ${airs ? 'checked' : ''}> Va in onda alle 21:00</label>
            ${airs ? `
              <div class="dm">
                <span class="lbl">Inizio</span>
                <input type="date" value="${esc(s.start || '')}" data-id="${s.id}" data-sfield="start">
                ${s.start ? `<button class="link" data-clear="${s.id}">auto</button>` : `<span class="auto">auto: ${niceDate(c.start)}</span>`}
              </div>
              <div class="dm"><span class="lbl">Finale</span><span>${niceDate(c.finale)}</span></div>` : '<p class="muted small">Già pubblicata: niente episodi alle 21:00.</p>'}
          </div>
          <div class="cell">
            <span class="lbl">Video Lungo 13:00</span>
            ${dateModeHtml(s, 'lungo', s.lungo ? null : c.lungo, 'Nessun lungo')}
          </div>
          <div class="cell">
            <span class="lbl">Estratti 13:00</span>
            ${dateModeHtml(s, 'estratti', s.estratti ? null : c.estratti, 'Nessun estratto')}
          </div>
        </div>
      </div>`;
    }).join('');
  }

  function renderRules() {
    document.querySelectorAll('[data-rule]').forEach((el) => { el.value = state.rules[el.dataset.rule]; });
    $('#daysAhead').value = String(state.daysAhead || 60);
  }

  function renderAll() {
    renderCalendar();
    renderSeries();
    renderRules();
  }

  function findSeries(id) { return state.series.find((s) => s.id === id); }

  /* ---------- Eventi ---------- */
  function bind() {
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

    const cal = $('#calendar');
    cal.addEventListener('change', (e) => {
      const { date, field } = e.target.dataset;
      if (!date || !field) return;
      dayData(date)[field] = e.target.value;
      scheduleSave();
      if (field === 'choice13' || field.startsWith('st')) renderCalendar();
    });
    cal.addEventListener('input', (e) => {
      const { date, field } = e.target.dataset;
      if (!date || !(field === 'title1830' || field === 'note')) return;
      dayData(date)[field] = e.target.value;
      scheduleSave();
    });

    const list = $('#seriesList');
    list.addEventListener('input', (e) => {
      const { id, sfield } = e.target.dataset;
      if (id && sfield === 'title') { findSeries(id).title = e.target.value; scheduleSave(); renderCalendar(); }
    });
    list.addEventListener('change', (e) => {
      const t = e.target;
      const s = findSeries(t.dataset.id);
      if (!s) return;
      if (t.dataset.sfield === 'airs21') s.airs21 = t.checked;
      else if (t.dataset.sfield === 'start') s.start = t.value || '';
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
      if (b.dataset.clear) { findSeries(b.dataset.clear).start = ''; }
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
      const n = state.series.length + 1;
      state.series.push({ id: 's' + Date.now(), title: 'Nuova miniserie ' + n, airs21: true, start: '', lungo: '', estratti: '' });
      scheduleSave();
      renderAll();
      const cards = document.querySelectorAll('.series-card');
      const last = cards[cards.length - 1];
      if (last) { last.scrollIntoView({ behavior: 'smooth' }); $('.series-title', last).select(); }
    });

    document.querySelectorAll('[data-rule]').forEach((el) => el.addEventListener('change', () => {
      const v = parseInt(el.value, 10);
      if (Number.isNaN(v)) return;
      state.rules[el.dataset.rule] = v;
      scheduleSave();
      renderAll();
    }));
  }

  /* ---------- Avvio ---------- */
  (async function init() {
    bind();
    await load();
    renderAll();
    const el = document.getElementById('d-' + todayIso());
    if (el) el.scrollIntoView({ block: 'start' });
  })();
})();
