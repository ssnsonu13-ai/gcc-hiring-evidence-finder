/*
 * Connects the app to your own data, and checks that the data can be read.
 *
 *   node connect.js                     show what is connected now, and check it
 *   node connect.js "<link or file>"    connect a Google Sheet link, a CSV or JSON link, or a file on this computer
 *   node connect.js demo                go back to the built-in demo data
 *   node connect.js dates DMY           read dates like 03/04/2026 as day/month/year
 *                                       (MDY = month first, off = do not read such dates)
 *
 * The choice is saved in settings.json, next to this file. Restart the app afterwards.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const E = require('./engine.js');
const createConnector = require('./connectors.js');

const settingsFile = createConnector.settingsPath(process.env);
const arg = process.argv[2], arg2 = process.argv[3];

function save(s) { fs.writeFileSync(settingsFile, JSON.stringify(s, null, 2) + '\n'); }
function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
function tally(records, field, standard) {
  const counts = {};
  records.forEach(r => { counts[r[field]] = (counts[r[field]] || 0) + 1; });
  return Object.keys(counts).sort((a, b) => counts[b] - counts[a] || (a < b ? -1 : 1))
    .map(k => k + (standard.indexOf(k) === -1 && k !== E.UNCLASSIFIED ? '*' : '') + ' ' + counts[k]);
}

// Reads the source once and prints what the app makes of it. Returns true when at least one row can be used.
async function check(settings) {
  const s = Object.assign({}, settings);
  s.CONNECTOR = s.FEED_URL ? 'http' : 'file';
  const connector = createConnector(s);
  const dateOrder = createConnector.dateOrderOf(s);
  console.log('Source: ' + connector.label + (connector.mode === 'demo' ? '  (demo data: invented companies)' : ''));
  if (connector.url) console.log('Link used: ' + connector.url);

  let loaded;
  try { loaded = await createConnector.loadRecords(connector, dateOrder); }
  catch (e) { console.log('\nPROBLEM: ' + e.message + '.'); return false; }

  const { total, good, rejected } = loaded, word = connector.rowWord;
  console.log('\nRead ' + plural(total, word) + '.');
  console.log('  ' + plural(good.length, word) + ' can be used.');
  if (rejected.length) {
    console.log('  ' + plural(rejected.length, word) + (rejected.length === 1 ? ' was' : ' were') + ' skipped:');
    rejected.slice(0, 10).forEach(x => console.log('      ' + word + ' ' + x.row + ': ' + x.reason));
    if (rejected.length > 10) console.log('      and ' + (rejected.length - 10) + ' more');
  }
  const unreadable = good.filter(r => r.date_issue === 'unreadable');
  if (unreadable.length) {
    console.log('  ' + plural(unreadable.length, word) + (unreadable.length === 1 ? ' has' : ' have') + ' a date the app could not read (for example "' +
      unreadable[0].date_text + '"). ' + (unreadable.length === 1 ? 'It counts' : 'They count') + ' as undated.');
    const hint = E.dateOrderHint(unreadable.map(r => r.date_text));
    if (hint.count) {
      console.log('      Dates written only in numbers can be read two ways. Either write them like 2026-12-03,');
      console.log('      or tell the app the order:  node connect.js dates DMY   (day first)   or   node connect.js dates MDY   (month first)');
      if (hint.suggests) console.log('      Your dates look like ' + (hint.suggests === 'DMY' ? 'day first (DMY)' : 'month first (MDY)') + '.');
    }
  }
  const future = good.filter(r => r.date_issue === 'in the future').length;
  if (future) console.log('  ' + plural(future, word) + (future === 1 ? ' has' : ' have') + ' a date in the future and ' + (future === 1 ? 'counts' : 'count') + ' as undated.');
  const missing = good.filter(r => r.date_issue === 'missing').length;
  if (missing) console.log('  ' + plural(missing, word) + (missing === 1 ? ' has' : ' have') + ' no date and ' + (missing === 1 ? 'counts' : 'count') + ' as undated.');
  if (dateOrder) console.log('  Dates like 03/04/2026 are read as ' + (dateOrder === 'DMY' ? 'day/month/year' : 'month/day/year') + '.');

  if (good.length) {
    const dated = good.filter(r => r.posted_date).map(r => r.posted_date).sort();
    console.log('\nWhat the app found:');
    console.log('  Companies:      ' + new Set(good.map(r => r.company)).size);
    console.log('  Cities:         ' + tally(good, 'city', E.VOCAB.cities).join(', '));
    console.log('  Sectors:        ' + tally(good, 'sector', E.VOCAB.sectors).join(', '));
    console.log('  Role families:  ' + tally(good, 'role_family', E.VOCAB.roleFamilies).join(', '));
    console.log('  Dated rows:     ' + dated.length + (dated.length ? ' (newest ' + E.prettyDate(dated[dated.length - 1]) + ', oldest ' + E.prettyDate(dated[0]) + ')' : ''));
    const x = E.extraVocab(good);
    if (x.cities.length + x.sectors.length + x.roleFamilies.filter(r => r !== E.UNCLASSIFIED).length) {
      console.log('  * a name of your own, not one of the app\'s standard names. It works as its own filter. Check it is not a typing mistake.');
    }
    if (good.some(r => r.role_family === E.UNCLASSIFIED)) {
      console.log('  Unclassified = the job title did not point to one role family. Add a role_family column to set it yourself.');
    }
  } else if (total === 0) {
    console.log('\nThe source is empty: it has column names but no rows yet.');
  } else {
    console.log('\nPROBLEM: no ' + word + ' could be used. The first row must hold the column names, and each row needs at least: company, city, sector and a role_title.');
  }
  return good.length > 0 || total === 0;
}

function usage() {
  console.log([
    'Connect the app to your own data.',
    '',
    '  node connect.js                     show what is connected now, and check it',
    '  node connect.js "<link or file>"    connect a Google Sheet link, a CSV or JSON link, or a file on this computer',
    '  node connect.js demo                go back to the built-in demo data',
    '  node connect.js dates DMY           read dates like 03/04/2026 as day/month/year (MDY = month first, off = stop)'
  ].join('\n'));
}

(async () => {
  let current;
  try { current = createConnector.readSettingsFile(process.env); }
  catch (e) { console.log('PROBLEM: ' + e.message); process.exit(1); }

  if (arg === 'help' || arg === '--help' || arg === '-h') { usage(); return; }

  if (!arg) {
    const ok = await check(current);
    console.log(ok ? '\nTo start the app:  node server.js' : '\nTo go back to the demo data:  node connect.js demo');
    process.exit(ok ? 0 : 1);
  }

  if (arg === 'demo') {
    const next = Object.assign({}, current);
    ['FEED_URL', 'DATA_FILE', 'CONNECTOR', 'FEED_FORMAT', 'FEED_LABEL', 'FEED_FIELD_MAP', 'FEED_RECORDS_PATH', 'DATA_MODE', 'DATE_ORDER'].forEach(k => delete next[k]);
    if (Object.keys(next).length) save(next); else { try { fs.unlinkSync(settingsFile); } catch (e) { /* nothing was saved */ } }
    console.log('Back on the built-in demo data. Restart the app:  node server.js');
    return;
  }

  if (arg === 'dates') {
    const v = String(arg2 || '').toUpperCase();
    if (v !== 'DMY' && v !== 'MDY' && v !== 'OFF') { console.log('Use:  node connect.js dates DMY   (day first)   or   MDY   (month first)   or   off'); process.exit(1); }
    const next = Object.assign({}, current);
    if (v === 'OFF') delete next.DATE_ORDER; else next.DATE_ORDER = v;
    save(next);
    console.log(v === 'OFF' ? 'Dates like 03/04/2026 will be treated as unreadable.\n' : 'Dates like 03/04/2026 will be read as ' + (v === 'DMY' ? 'day/month/year' : 'month/day/year') + '.\n');
    await check(next);
    console.log('\nRestart the app to use this:  node server.js');
    return;
  }

  // Anything else is a link or a file to connect.
  const next = Object.assign({}, current);
  ['FEED_URL', 'DATA_FILE', 'CONNECTOR', 'FEED_FORMAT', 'DATE_ORDER'].forEach(k => delete next[k]);
  if (/^https?:\/\//i.test(arg)) next.FEED_URL = arg.trim();
  else {
    const file = path.resolve(arg);
    if (!fs.existsSync(file)) {
      console.log('PROBLEM: there is no file at ' + file + '\nGive a web link that starts with https://, or the full path of a .csv or .json file.');
      process.exit(1);
    }
    next.DATA_FILE = file;
  }
  let ok = false;
  try { ok = await check(next); } catch (e) { console.log('\nPROBLEM: ' + e.message + '.'); }
  if (!ok) { console.log('\nNothing was changed. The app still uses what it used before.'); process.exit(1); }
  save(next);
  console.log('\nSaved. Start (or restart) the app:  node server.js');
})();
