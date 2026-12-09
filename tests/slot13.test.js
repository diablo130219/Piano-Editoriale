const assert = require('node:assert/strict');
const S = require('../public/schedule');
const extract = (kind, id, n) => JSON.stringify(['extract', kind, id, n]);
const compilation = id => JSON.stringify(['compilation', id]);
const date = n => '2026-12-' + String(n).padStart(2, '0');
const long = (id, day, time = '13:00', extracts = 0) => ({ id, title: id, date: date(day), time, extracts, extractsAfter: 3 });
const fixture = () => ({ calendarStart: date(7), days: {}, series: [], longVideos: [long('A', 7, '17:00', 3)] });
const row = (state, day, first = 7) => S.computeCalendar(state, date(first), date(20)).days.find(d => d.date === date(day));

{
  const state = fixture();
  state.days[date(10)] = { st13: 'Programmato', st1830: 'Pubblicato' };
  state.days[date(11)] = { st13: 'Montato' };
  S.migrateSlot13(state);
  assert.equal(row(state, 10).st13, 'Programmato');
  state.longVideos.push(long('B', 10), long('C', 11));
  assert.equal(row(state, 10, 10).key13, extract('long', 'A', 1));
  assert.equal(row(state, 10).st13, 'Programmato');
  assert.equal(row(state, 10).st1830, 'Pubblicato');
  assert.equal(row(state, 10).fixed13, true);
  assert.equal(row(state, 10).conflict13, true);
  assert.equal(row(state, 10).manual13Id, null);
  assert.equal(row(state, 11).manual13Id, 'C');
  assert.equal(row(state, 11).st13, '');
  assert.equal(row(state, 12).key13, extract('long', 'A', 2));
  assert.equal(row(state, 12).st13, 'Montato');
  assert.equal(row(state, 13).key13, extract('long', 'A', 3));
  assert.equal(row(state, 13).st13, '');
  assert.equal(row(JSON.parse(JSON.stringify(state)), 10).key13, row(state, 10).key13);
  delete state.slot13Statuses[extract('long', 'A', 1)];
  S.migrateSlot13(state);
  assert.equal(row(state, 10).manual13Id, 'B');
  assert.equal(row(state, 12).key13, extract('long', 'A', 1));
  assert.equal(row(state, 12).st13, '');
  assert.equal(row(state, 13).st13, 'Montato');
}
{
  const state = fixture();
  state.days[date(8)] = { st13: 'Pubblicato' };
  S.migrateSlot13(state);
  state.longVideos.push(long('B', 8));
  assert.equal(row(state, 8).legacy13, 'Pubblicato');
  assert.equal(row(state, 8).st13, '');
}
{
  const state = fixture();
  state.series = [{ id: 'A', title: 'Serie A', airs21: false, lungo: date(10), extracts: 1 }, { id: 'C', title: 'Serie C', airs21: false, lungo: date(10), extracts: 0 }];
  S.migrateSlot13(state);
  state.slot13Statuses[compilation('C')] = { date: date(10), status: 'Montato' };
  assert.equal(row(state, 10).key13, compilation('A'));
  assert.equal(row(state, 10).extraCompilations[0].status, 'Montato');
  assert.equal(row(state, 10).conflict13, true);
  assert.equal(row(state, 11).key13, extract('long', 'A', 1));
  assert.equal(row(state, 14).key13, extract('series', 'A', 1));
}
{
  const state = fixture();
  S.migrateSlot13(state);
  state.slot13Statuses[extract('long', 'A', 1)] = { date: date(10), status: 'Pubblicato' };
  state.longVideos[0].date = date(12);
  assert.equal(row(state, 10).st13, 'Pubblicato');
  assert.equal(row(state, 10).conflict13, false);
  assert.equal(row(state, 15).key13, extract('long', 'A', 2));
}
console.log('Test 13:00: OK');
