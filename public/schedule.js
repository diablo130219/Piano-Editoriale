/* Logica della programmazione: usata dal browser e testabile con Node */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Schedule = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const DAY = 86400000;

  function parse(iso) {
    if (!iso) return null;
    const [y, m, d] = iso.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  }
  function fmt(t) {
    return new Date(t).toISOString().slice(0, 10);
  }
  function add(iso, n) {
    return fmt(parse(iso) + n * DAY);
  }
  function diff(a, b) {
    return Math.round((parse(a) - parse(b)) / DAY);
  }

  const DEFAULT_RULES = {
    episodes: 7,        // episodi di una miniserie
    lungoAfter: 4,      // giorni dopo il finale per il video lungo
    extracts: 6,        // estratti per video lungo
    extractsAfter: 3    // giorni dopo il lungo per il primo estratto
  };

  function ruleValue(item, rules, key) {
    const value = item && item[key];
    return value !== undefined && value !== null && value !== '' && Number.isInteger(Number(value)) && Number(value) >= (key === 'episodes' ? 1 : 0)
      ? Number(value) : (rules && rules[key] != null ? Number(rules[key]) : DEFAULT_RULES[key]);
  }

  /* Calcola le date di ogni miniserie */
  function computeSeries(state) {
    const r = Object.assign({}, DEFAULT_RULES, state.rules || {});
    let prevFinale = null;
    return state.series.map((s) => {
      const out = { id: s.id, source: 'series', title: s.title || 'Senza titolo', airs21: s.airs21 !== false };
      for (const key of Object.keys(DEFAULT_RULES)) out[key] = ruleValue(s, r, key);
      if (out.airs21) {
        out.start = s.start || (prevFinale ? add(prevFinale, 1) : null);
        out.startAuto = !s.start;
        out.finale = out.start ? add(out.start, out.episodes - 1) : null;
        if (out.finale) prevFinale = out.finale;
      } else {
        out.start = null;
        out.finale = null;
      }
      if (s.lungo === 'none') out.lungo = null;
      else if (s.lungo) out.lungo = s.lungo;
      else out.lungo = out.finale ? add(out.finale, out.lungoAfter) : null;
      out.lungoAuto = !s.lungo;

      if (s.estratti === 'none') out.estratti = null;
      else if (s.estratti) out.estratti = s.estratti;
      else out.estratti = out.lungo ? add(out.lungo, Math.max(1, out.extractsAfter)) : null;
      out.estrattiAuto = !s.estratti;
      return out;
    });
  }

  /* Coda degli estratti: per data di disponibilità, a parità vale l'ordine delle miniserie */
  function buildQueue(series, rules) {
    const r = Object.assign({}, DEFAULT_RULES, rules || {});
    const withDate = series
      .map((s, i) => ({ s, i }))
      .filter((x) => x.s.estratti)
      .sort((a, b) => (a.s.estratti < b.s.estratti ? -1 : a.s.estratti > b.s.estratti ? 1 : a.i - b.i));
    const queue = [];
    withDate.forEach(({ s }) => {
      const count = ruleValue(s, r, "extracts");
      for (let k = 1; k <= count; k++) {
        const key = JSON.stringify(['extract', s.source || 'series', s.id, k]);
        queue.push({ key, seriesId: s.id, title: s.title, n: k, of: count, from: s.estratti });
      }
    });
    return queue;
  }

  function weekIndex(iso, anchorMonday) {
    return Math.floor(diff(iso, anchorMonday) / 7);
  }

  function mondayOf(iso) {
    const wd = (new Date(parse(iso)).getUTCDay() + 6) % 7; // 0 = lunedì
    return add(iso, -wd);
  }

  /* Calendario giorno per giorno */
  function computeCalendar(state, fromIso, toIso, legacy = false) {
    const r = Object.assign({}, DEFAULT_RULES, state.rules || {});
    const series = computeSeries(state);
    const standalone = (Array.isArray(state.longVideos) ? state.longVideos : []).filter(v => v.date).map(v => ({
      id: v.id, source: 'long', title: v.title, extracts: ruleValue(v, r, 'extracts'),
      estratti: add(v.date, Math.max(1, ruleValue(v, r, 'extractsAfter')))
    }));
    const queue = buildQueue([...series, ...standalone], r);
    const days = state.days || {};
    const anchor = mondayOf(state.calendarStart || fromIso);
    const statuses = state.slot13Statuses || {};
    const startCal = state.calendarStart || fromIso;
    const pinned = new Map();
    const pending = queue.filter(extract => {
      const entry = statuses[extract.key];
      const date = entry && entry.date;
      if (legacy || !entry || !isFixedStatus(entry.status) || !date || date < startCal || pinned.has(date)) return true;
      pinned.set(date, extract);
      return false;
    });
    let qi = 0;
    const out = [];
    for (let d = startCal; d <= toIso; d = add(d, 1)) {
      const day = days[d] || {};
      const compilations = series.filter(s => s.lungo === d);
      const lungoSeries = compilations[0];
      const longVideos = (Array.isArray(state.longVideos) ? state.longVideos : []).filter(v => v.date === d).sort((a,b) => a.time.localeCompare(b.time));
      const manual13 = longVideos.find(v => v.time === "13:00");
      let auto;
      const reserved = pinned.get(d);
      if (reserved) auto = 'Estratto';
      else if (lungoSeries || manual13) auto = 'Video Lungo';
      else if (qi < pending.length && pending[qi].from <= d) auto = 'Estratto';
      else auto = 'Libero';
      const choice = day.choice13 || '';
      const format = reserved ? 'Estratto' : (choice || auto);

      let content = '';
      let extract = null;
      let linked = null;
      if (format === 'Video Lungo') {
        const s = lungoSeries || null;
        content = s ? `Video lungo della miniserie «${s.title}»` : manual13 ? manual13.title : 'Video lungo: imposta la data nella scheda Miniserie';
        linked = s ? s.id : null;
      } else if (format === 'Estratto') {
        extract = reserved || (qi < pending.length && pending[qi].from <= d ? pending[qi++] : null);
        if (extract) {
          content = `Estratto ${extract.n}/${extract.of} – ${extract.title}`;
          linked = extract.seriesId;
        } else content = 'Nessun estratto in coda';
      }

      const airing = series.find((s) => s.airs21 && s.start && s.start <= d && s.finale >= d) || null;
      const ep = airing ? diff(d, airing.start) + 1 : null;

      if (d >= fromIso) {
        const compilationInSlot = format === 'Video Lungo' && lungoSeries;
        const key13 = extract ? extract.key : (compilationInSlot ? compilationKey(lungoSeries.id) : null);
        const extraCompilations = compilations.filter(s => s !== compilationInSlot).map(s => {
          const key = compilationKey(s.id);
          return { key, title: s.title, status: statuses[key]?.status || '' };
        });
        const count13 = compilations.length + longVideos.filter(v => v.time === '13:00').length + (extract ? 1 : 0);
        out.push({
          date: d,
          weekday: new Date(parse(d)).getUTCDay(),
          week: weekIndex(d, anchor),
          choice13: choice,
          auto13: auto,
          format13: format,
          content13: content,
          linked13: linked,
          manual13Id: format === "Video Lungo" && !lungoSeries && manual13 ? manual13.id : null,
          longVideos,
          extraCompilations,
          key13,
          fixed13: Boolean(reserved),
          conflict13: count13 > 1,
          legacy13: !legacy ? (state.unmatched13Statuses || {})[d] || '' : '',
          notify13: format === 'Estratto' ? 'OFF' : format === 'Libero' ? '—' : 'ON',
          st13: legacy ? day.st13 || '' : (key13 && statuses[key13]?.status) || '',
          title1830: day.title1830 || '',
          st1830: day.st1830 || '',
          series21: airing ? airing.title : '',
          ep21: ep ? `Ep. ${ep}/${airing.episodes}${ep === airing.episodes ? ' (finale)' : ''}` : '',
          st21: day.st21 || '',
          note: day.note || ''
        });
      }
    }
    return { days: out, series, queue };
  }

  function compilationKey(id) { return JSON.stringify(['compilation', id]); }
  function isFixedStatus(status) { return status === 'Programmato' || status === 'Pubblicato'; }

  // Convert the view as it was before any edits. Old labels with no identifiable
  // content stay separate and must never be copied to a newly occupied date.
  function migrateSlot13(state, fallbackDate) {
    if (state.slot13Statuses && typeof state.slot13Statuses === 'object') return;
    const oldDates = Object.keys(state.days || {}).filter(date =>
      /^\d{4}-\d{2}-\d{2}$/.test(date) && state.days[date]?.st13).sort();
    const statuses = {};
    const unmatched = {};
    if (oldDates.length) {
      const first = state.calendarStart || oldDates[0] || fallbackDate;
      const snapshot = computeCalendar(state, first, oldDates[oldDates.length - 1], true);
      const byDate = new Map(snapshot.days.map(d => [d.date, d]));
      for (const date of oldDates) {
        const slot = byDate.get(date);
        const status = state.days[date].st13;
        if (slot?.key13) statuses[slot.key13] = { date, status };
        else unmatched[date] = status;
      }
    }
    state.slot13Statuses = statuses;
    state.unmatched13Statuses = unmatched;
  }
  return { migrateSlot13, ruleValue, computeSeries, buildQueue, computeCalendar, add, diff, parse, fmt, mondayOf, DEFAULT_RULES };
});
