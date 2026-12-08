/* Dati di partenza (uguali al foglio): usati solo la prima volta, se il database è vuoto */
window.SEED_STATE = {
  version: 1,
  calendarStart: '2026-12-08',
  daysAhead: 60,
  rules: { episodes: 7, lungoAfter: 4, extracts: 6, extractsAfter: 3 },
  series: [
    { id: 's1', title: 'Ho mentito per 28 anni', airs21: false, start: '', lungo: 'none', estratti: '2026-12-12' },
    { id: 's2', title: 'Le sette lettere di mia madre', airs21: true, start: '2026-11-29', lungo: '', estratti: 'none' },
    { id: 's3', title: 'Chi è Leo?', airs21: true, start: '', lungo: '', estratti: '' },
    { id: 's4', title: 'Miniserie B', airs21: true, start: '', lungo: '', estratti: '' },
    { id: 's5', title: 'Miniserie C', airs21: true, start: '', lungo: '', estratti: '' },
    { id: 's6', title: 'Miniserie D', airs21: true, start: '', lungo: '', estratti: '' },
    { id: 's7', title: 'Miniserie E', airs21: true, start: '', lungo: '', estratti: '' },
    { id: 's8', title: 'Miniserie F', airs21: true, start: '', lungo: '', estratti: '' },
    { id: 's9', title: 'Miniserie G', airs21: true, start: '', lungo: '', estratti: '' },
    { id: 's10', title: 'Miniserie H', airs21: true, start: '', lungo: '', estratti: '' },
    { id: 's11', title: 'Miniserie I', airs21: true, start: '', lungo: '', estratti: '' }
  ],
  days: {
    '2026-12-08': { choice13: 'Libero', st1830: 'Pubblicato', st21: 'Pubblicato', note: '' },
    '2026-12-09': { choice13: 'Video Lungo' }
  }
};
