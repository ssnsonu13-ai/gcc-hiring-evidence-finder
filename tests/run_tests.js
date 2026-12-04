/*
 * Checks the whole app against real running copies of itself, on made-up
 * data in a temporary folder.
 *
 *   node check.js          (or: node tests/run_tests.js)
 *
 *    1 a question that matches       8 your own spreadsheet (CSV)
 *    2 a question with no match      9 dates written as numbers, settings file
 *    3 unclear wording, no dates    10 Google Sheet style link
 *    4 automatic update             11 password
 *    5 failed refresh               12 sharing and safety
 *    6 recovery                     13 demo data stays fresh
 *    7 web feed (JSON)              14 the connect and ask commands
 *
 * Nothing here touches a dashboard that is already running, your settings or
 * your own data. Every server it starts uses a free port and is stopped at the end.
 */
'use strict';
const { spawn, spawnSync, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const http = require('http');
const E = require('../engine.js');
const seed = require('../data/seed.js');
const createConnector = require('../connectors.js');

const APP = path.join(__dirname, '..');
const NODE = process.execPath;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gcc-test-'));
const results = [];
let failed = 0, skipped = 0;
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  if (!ok) failed++;
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (detail ? '  -> ' + detail : ''));
}
function skip(name, why) { skipped++; console.log('SKIP  ' + name + '  -> ' + why); }
function section(title) { console.log('\n' + title); }

const sleep = ms => new Promise(r => setTimeout(r, ms));
const getJson = async (u, headers) => (await fetch(u, { headers: headers || {} })).json();
const askQ = async (q, base) => (await fetch(base + '/api/ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question: q }) })).json();
async function waitFor(fn, ms, label) {
  const t0 = Date.now();
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('Timed out: ' + label); await sleep(100); }
}
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

// Every server is started with only the settings the test gives it.
const OUR_KEYS = ['CONNECTOR', 'DATA_FILE', 'DATA_MODE', 'FEED_URL', 'FEED_FORMAT', 'FEED_RECORDS_PATH', 'FEED_FIELD_MAP', 'FEED_TOKEN', 'FEED_LABEL',
  'POLL_MS', 'PORT', 'HOST', 'DATE_ORDER', 'DASHBOARD_PASSWORD', 'SETTINGS_FILE', 'RENDER', 'RAILWAY_ENVIRONMENT', 'FLY_APP_NAME', 'DYNO', 'K_SERVICE'];
function cleanEnv(extra) {
  const e = Object.assign({}, process.env);
  OUR_KEYS.forEach(k => delete e[k]);
  return Object.assign(e, { SETTINGS_FILE: path.join(tmp, 'no-settings.json') }, extra || {});
}
const children = [], listeners = [];
function startServer(env) {
  const child = spawn(NODE, ['server.js'], { cwd: APP, env: cleanEnv(env), stdio: ['ignore', 'ignore', 'pipe'] });
  child.errors = '';
  child.stderr.on('data', d => { child.errors += d; });
  child.on('exit', () => { child.gone = true; });
  children.push(child);
  return child;
}
async function serverReady(base, child, headers) {
  return waitFor(async () => {
    if (child && child.gone) throw new Error('the test server stopped: ' + child.errors.trim());
    try { const s = await getJson(base + '/api/state', headers); return s.status && (s.status.recordCount > 0 || s.status.lastError) ? s : null; } catch (e) { return null; }
  }, 10000, 'server start at ' + base);
}
// Listens to live updates the way the browser does.
function subscribe(base, headers) {
  const sub = { state: null, status: null, states: 0 };
  sub.ready = new Promise((resolve, reject) => {
    sub.req = http.get(base + '/api/stream', { headers: headers || {} }, res => {
      if (res.statusCode !== 200) { reject(new Error('the live stream answered ' + res.statusCode)); return; }
      let buf = '';
      res.on('data', chunk => {
        buf += chunk;
        let i;
        while ((i = buf.indexOf('\n\n')) !== -1) {
          const block = buf.slice(0, i); buf = buf.slice(i + 2);
          const ev = (block.match(/^event: (.*)$/m) || [])[1], data = (block.match(/^data: (.*)$/m) || [])[1];
          if (ev === 'state') { sub.state = JSON.parse(data); sub.state._at = Date.now(); sub.states++; resolve(); }
          if (ev === 'status') sub.status = JSON.parse(data);
        }
      });
    });
    sub.req.on('error', reject);
  });
  listeners.push(sub);
  return sub;
}
// Independent recount, deliberately NOT using engine.applyFilters.
function recount(raw, today, city, sector, family, days) {
  const cut = new Date(today + 'T00:00:00Z').getTime() - days * 86400000;
  const hits = raw.filter(r => r.city === city && r.sector === sector && r.role_family === family && r.posted_date && new Date(r.posted_date + 'T00:00:00Z').getTime() >= cut);
  return { records: hits.length, gccs: new Set(hits.map(r => r.company)).size, undated: raw.filter(r => r.city === city && r.sector === sector && r.role_family === family && !r.posted_date).length };
}
function daysAgo(n) { const d = new Date(); d.setDate(d.getDate() - n); return d; }
const iso = n => E.localDateString(daysAgo(n));
const pad = n => (n < 10 ? '0' : '') + n;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

(async () => {
  const feeds = [];
  try {
    // ------------------------------------------------------------------ demo data, sections 1 to 6
    const dataFile = path.join(tmp, 'records.json');
    execFileSync(NODE, [path.join(APP, 'data', 'seed.js'), dataFile]);
    const PORT = await freePort(), BASE = 'http://127.0.0.1:' + PORT;
    const server = startServer({ PORT: String(PORT), DATA_FILE: dataFile, DATA_MODE: 'demo', POLL_MS: '1000' });
    await serverReady(BASE, server);
    const raw = JSON.parse(fs.readFileSync(dataFile, 'utf8')).records;
    const state0 = await getJson(BASE + '/api/state');
    const today = state0.status.today;

    section('1. A question that matches');
    const Q1 = 'Which Bengaluru GCCs in banking, financial services and insurance have evidence of hiring data engineers in the past 30 days?';
    const a1 = await askQ(Q1, BASE);
    const exp = recount(raw, today, 'Bengaluru', 'BFSI', 'Data Engineering', 30);
    const f1 = a1.interpretation.filters;
    check('1a question is interpreted as Bengaluru + BFSI + Data Engineering + 30 days',
      JSON.stringify([f1.cities, f1.sectors, f1.roleFamilies, f1.windowDays]) === JSON.stringify([['Bengaluru'], ['BFSI'], ['Data Engineering'], 30]),
      JSON.stringify(f1));
    check('1b agent counts equal an independent recount of the raw records',
      a1.counts.gccs === exp.gccs && a1.counts.records === exp.records && exp.gccs > 0,
      'agent ' + a1.counts.gccs + ' GCCs / ' + a1.counts.records + ' records; recount ' + exp.gccs + ' / ' + exp.records);
    const dash = E.applyFilters(state0.records, f1, today);   // what the dashboard computes in the browser
    const listed = a1.results.reduce((n, g) => n + g.evidence.length, 0);
    check('1c dashboard totals, listed evidence rows and agent counts are identical',
      dash.gccCount === a1.counts.gccs && dash.recordCount === a1.counts.records && listed === a1.counts.records,
      'dashboard ' + dash.gccCount + ' / ' + dash.recordCount + '; evidence rows listed ' + listed);
    const ev = a1.results.flatMap(g => g.evidence);
    check('1d every evidence record has a date inside the window and a source link',
      ev.every(e => e.posted_date && E.daysBetween(today, e.posted_date) <= 30 && e.source_url));
    const srcRes = await fetch(BASE + ev[0].source_url);
    check('1e a source link opens', srcRes.status === 200 && (await srcRes.text()).includes(ev[0].id), ev[0].source_url);

    section('2. A question with no match');
    const a2 = await askQ('Which Chennai energy GCCs are hiring cybersecurity roles in the past 7 days?', BASE);
    check('2a no-match query returns an explicit zero', a2.counts.gccs === 0 && a2.counts.records === 0 && /^No GCCs match/.test(a2.answer), a2.answer);
    check('2b zero result comes with suggested filter changes', Array.isArray(a2.suggestions) && a2.suggestions.length > 0, a2.suggestions.map(s => s.label + '=' + s.gccCount).join(', '));
    const a2b = await askQ('BFSI GCCs in Mysuru hiring data engineers', BASE);
    check('2c unknown city is kept as a filter, flagged, and gives zero', a2b.counts.gccs === 0 && a2b.interpretation.notes.some(n => n.includes('Mysuru')));

    section('3. Unclear wording and missing dates');
    const a3 = await askQ('banks in Bengaluru hiring engineers recently', BASE);
    check('3a ambiguous role and time window produce clarifying questions', a3.interpretation.status === 'needs_clarification' && a3.interpretation.ambiguities.length === 2,
      a3.interpretation.ambiguities.map(x => x.field).join(', '));
    check('3b undated records are counted separately and left out by default', a1.counts.undated === exp.undated && exp.undated > 0, a1.counts.undated + ' undated, excluded');
    const withUndated = E.applyFilters(state0.records, Object.assign({}, f1, { includeUndated: true }), today);
    check('3c including undated records adds exactly that many', withUndated.recordCount === a1.counts.records + exp.undated, withUndated.recordCount + ' records');
    const a3d = await askQ('hello there', BASE);
    check('3d a question with nothing recognisable is reported as unclear', a3d.interpretation.status === 'unclear' && !a3d.counts);

    section('4. Automatic update');
    const live = subscribe(BASE);
    await live.ready;
    const before = live.states;
    const tWrite = Date.now();
    const added = JSON.parse(execFileSync(NODE, [path.join(APP, 'tools', 'add_record.js'), dataFile], { env: cleanEnv() }).toString());
    await waitFor(() => live.states > before, 6000, 'pushed update');
    const delay = live.state._at - tWrite;
    check('4a open stream receives the new record with no reload', live.state.records.some(r => r.id === added.added), 'pushed ' + delay + ' ms after the source file was written (source checked every 1000 ms in this test)');
    const a4 = await askQ(Q1, BASE);
    const pushed = E.applyFilters(live.state.records, f1, today);
    check('4b counts moved by exactly one GCC and one record, agent and dashboard agree',
      a4.counts.gccs === exp.gccs + 1 && a4.counts.records === exp.records + 1 && pushed.gccCount === a4.counts.gccs && pushed.recordCount === a4.counts.records,
      exp.gccs + ' -> ' + a4.counts.gccs + ' GCCs, ' + exp.records + ' -> ' + a4.counts.records + ' records');
    check('4c "latest source record" time moved to the new record', live.state.status.latestSourceRecordAt === added.writtenAt, live.state.status.latestSourceRecordAt);

    section('5. Failed refresh');
    const good = fs.readFileSync(dataFile, 'utf8');
    const s5 = await getJson(BASE + '/api/state');
    fs.writeFileSync(dataFile, '{"records": [ this is not valid json');
    const bad = await waitFor(async () => { const s = await getJson(BASE + '/api/state'); return s.status.lastError ? s : null; }, 6000, 'failure to be reported');
    check('5a failed refresh is reported', !!bad.status.lastError, bad.status.lastError.message);
    check('5b last good results are preserved during the failure', bad.records.length === s5.records.length && bad.status.version === s5.status.version, bad.records.length + ' records still served');
    await sleep(1500);
    const bad2 = await getJson(BASE + '/api/state');
    check('5c last-successful-sync time stops advancing, so the age shown grows', bad2.status.lastSuccessAt === bad.status.lastSuccessAt && Date.parse(bad2.status.lastAttemptAt) > Date.parse(bad2.status.lastSuccessAt),
      'last success ' + bad2.status.lastSuccessAt + ', last attempt ' + bad2.status.lastAttemptAt);
    const a5 = await askQ(Q1, BASE);
    check('5d the agent still answers from the last good data', a5.counts.gccs === a4.counts.gccs);
    check('5e the failure is pushed to open dashboards', !!(live.status && live.status.lastError));

    section('6. Recovery');
    fs.writeFileSync(dataFile, good);
    const rec = await waitFor(async () => { const s = await getJson(BASE + '/api/state'); return !s.status.lastError ? s : null; }, 6000, 'recovery');
    check('6 refresh recovers by itself once the source is readable', rec.records.length === s5.records.length && !rec.status.lastError);

    // ------------------------------------------------------------------ 7. JSON web feed
    section('7. Web feed in JSON');
    const feedRows = [
      { ref: 'F-1', employer: { name: 'Feed Test Bank GCC' }, loc: 'Bangalore', industry: 'BFSI', family: 'Data Engineering', title: 'Data Engineer', published: iso(0), link: 'https://example.com/job/1' },
      { ref: 'F-2', employer: { name: 'Feed Test Bank GCC' }, loc: 'Bangalore', industry: 'BFSI', family: 'Data Engineering', title: 'Data Engineer', published: null, link: 'https://example.com/job/2' },
      { ref: 'F-3', loc: 'Pune', industry: 'BFSI', family: 'Data Engineering' }
    ];
    const FEED_PORT = await freePort();
    feeds.push(http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'application/json' }); r.end(JSON.stringify({ data: { items: feedRows } })); }).listen(FEED_PORT, '127.0.0.1'));
    const PORT2 = await freePort(), B2 = 'http://127.0.0.1:' + PORT2;
    const server2 = startServer({
      PORT: String(PORT2), CONNECTOR: 'http', FEED_URL: 'http://127.0.0.1:' + FEED_PORT + '/jobs', FEED_RECORDS_PATH: 'data.items', POLL_MS: '1000',
      FEED_FIELD_MAP: JSON.stringify({ id: 'ref', company: 'employer.name', city: 'loc', sector: 'industry', role_family: 'family', role_title: 'title', posted_date: 'published', source_url: 'link' })
    });
    const s7 = await serverReady(B2, server2);
    const a7 = await askQ('BFSI GCCs in Bengaluru hiring data engineers in the past 30 days', B2);
    check('7 web feed with different field names is mapped, labelled live, and its incomplete record skipped',
      s7.status.mode === 'live' && s7.records.length === 2 && s7.status.rejectedCount === 1 && s7.records[0].city === 'Bengaluru' && a7.counts.gccs === 1 && a7.counts.records === 1 && a7.counts.undated === 1,
      'mode ' + s7.status.mode + ', ' + s7.records.length + ' accepted, ' + s7.status.rejectedCount + ' skipped');

    // ------------------------------------------------------------------ 8. Your own spreadsheet
    section('8. Your own spreadsheet (CSV file)');
    let n = 1; while (daysAgo(n).getDate() <= 12) n++;                         // a recent day that can only be read as day/month
    const dNum = daysAgo(n), numeric = pad(dNum.getDate()) + '/' + pad(dNum.getMonth() + 1) + '/' + dNum.getFullYear();
    const d5 = daysAgo(5), worded = d5.getDate() + ' ' + MON[d5.getMonth()] + ' ' + d5.getFullYear();
    const csvLines = [
      'Company Name,Location,Industry,Job Title,Date Posted,Link,Source',                                                    // row 1: column names in everyday words
      '"Acme Bank, India",Bangalore,Banking,Senior Data Engineer,' + iso(2) + ',https://example.com/jobs/1,Careers page',      // row 2
      '"ACME BANK, india",Bengaluru,BFSI,"Data Engineer II",' + worded + ',https://example.com/jobs/2,Careers page',          // row 3: same company, other capitals
      'Skyline Aero GCC,Kochi,Aerospace,Avionics Software Engineer,' + iso(3) + ',https://example.com/jobs/3,Job board',       // row 4: a city and a sector of its own
      'Skyline Aero GCC,Kochi,Aerospace,Cloud Security Engineer,' + numeric + ',javascript:alert(1),Job board',                // row 5: number-only date, unsafe link
      ',Pune,BFSI,Data Engineer,' + iso(1) + ',https://example.com/jobs/5,Careers page',                                       // row 6: no company
      'Northwind Retail Hub,,Retail,Product Manager,' + iso(1) + ',https://example.com/jobs/6,Careers page',                   // row 7: no city
      'Skyline Aero GCC,Kochi,Aerospace,Avionics Software Engineer,' + iso(3) + ',https://example.com/jobs/3,Job board',       // row 8: repeat of row 4
      '',                                                                                                                      // row 9: blank
      'Northwind Retail Hub,Pune,Retail,Product Manager,' + iso(-6) + ',/relative/page,Careers page',                          // row 10: date in the future
      'Northwind Retail Hub,Pune,Retail,"Store Systems Lead\n(second line)",,https://example.com/jobs/8,Careers page'          // row 11: a cell with a line break, no date
    ];
    const csvText = '﻿' + csvLines.join('\r\n') + '\r\n';
    const csvFile = path.join(tmp, 'my gcc list.csv'), csvFile2 = path.join(tmp, 'second list.csv');
    fs.writeFileSync(csvFile, csvText); fs.writeFileSync(csvFile2, csvText);
    const PORT3 = await freePort(), B3 = 'http://127.0.0.1:' + PORT3;
    const server3 = startServer({ PORT: String(PORT3), DATA_FILE: csvFile, POLL_MS: '1000' });
    const s8 = await serverReady(B3, server3);
    const ql = s8.status.quality;
    const byRow = t => s8.records.find(r => r.role_title.indexOf(t) === 0);
    check('8a column names in everyday words, quoted commas and Windows line endings are read correctly',
      s8.records.length === 6 && s8.records.some(r => r.company === 'Acme Bank, India') && byRow('Store Systems Lead').role_title === 'Store Systems Lead (second line)',
      s8.records.length + ' usable rows');
    check('8b rows that cannot be used are skipped and named with their row number',
      ql.rejected === 3 && JSON.stringify(ql.rejectedSample) === JSON.stringify([{ row: 6, reason: 'missing company' }, { row: 7, reason: 'missing city' }, { row: 8, reason: 'the same as an earlier row' }]),
      ql.rejectedSample.map(x => 'row ' + x.row + ': ' + x.reason).join('; '));
    const a8 = await askQ('Which banks in Bengaluru are hiring data engineers in the past 30 days?', B3);
    check('8c everyday spellings are standardised (Bangalore, Banking, a job title) and one company typed two ways is counted once',
      a8.counts.gccs === 1 && a8.counts.records === 2 && a8.results[0].company === 'Acme Bank, India',
      a8.counts.gccs + ' GCC, ' + a8.counts.records + ' records');
    const a8d = await askQ('Aerospace GCCs in Kochi in the past 90 days', B3);
    const f8 = a8d.interpretation.filters;
    check('8d a city and a sector that exist only in your data become filters and are understood in questions',
      JSON.stringify([f8.cities, f8.sectors]) === JSON.stringify([['Kochi'], ['Aerospace']]) && a8d.counts.gccs === 1 && a8d.counts.records === 1 && a8d.counts.undated === 1 &&
      !a8d.interpretation.notes.some(x => x.includes('not a city')) && s8.vocab.cities.includes('Kochi') && s8.vocab.sectors.includes('Aerospace'),
      JSON.stringify(f8.cities) + ' ' + JSON.stringify(f8.sectors));
    const numRow = byRow('Cloud Security Engineer');
    check('8e a date written only in numbers is not guessed: it counts as undated, with a tip',
      numRow.posted_date === null && numRow.date_issue === 'unreadable' && ql.unreadableDates === 1 && ql.dateExample === numeric && ql.numberDates === 1 && ql.suggestedDateOrder === 'DMY',
      '"' + numeric + '" left undated; tip suggests ' + ql.suggestedDateOrder);
    check('8f an unsafe link is never turned into a link; normal links are kept',
      numRow.source_url === null && byRow('Senior Data Engineer').source_url === 'https://example.com/jobs/1' && byRow('Product Manager').source_url === '/relative/page');
    const demoPage = await fetch(B3 + '/demo-source/' + encodeURIComponent(s8.records[0].id));
    check('8g your own file is labelled LIVE, and demo stand-in pages are switched off', s8.status.mode === 'live' && demoPage.status === 404, 'mode ' + s8.status.mode);
    check('8h a job title with no clear family is marked Unclassified, a future date counts as undated',
      numRow.role_family === 'Unclassified' && numRow.family_from_title === true && byRow('Avionics').role_family === 'Software Engineering' &&
      byRow('Product Manager').date_issue === 'in the future' && ql.futureDates === 1);
    const live3 = subscribe(B3);
    await live3.ready;
    const before3 = live3.states;
    fs.appendFileSync(csvFile, 'Harbor Telecom Centre,Chennai,Telecom,DevOps Engineer,' + iso(0) + ',https://example.com/jobs/9,Careers page\r\n');
    await waitFor(() => live3.states > before3, 6000, 'spreadsheet update');
    check('8i adding a row to the spreadsheet reaches the open dashboard by itself',
      live3.state.records.length === 7 && live3.state.records.some(r => r.company === 'Harbor Telecom Centre' && r.role_family === 'Cloud & DevOps'), live3.state.records.length + ' rows');

    // ------------------------------------------------------------------ 9. Number dates and the settings file
    section('9. Dates written as numbers, and the settings file');
    const settingsB = path.join(tmp, 'settings-b.json');
    const PORT4 = await freePort(), B4 = 'http://127.0.0.1:' + PORT4;
    fs.writeFileSync(settingsB, JSON.stringify({ DATA_FILE: csvFile2, DATE_ORDER: 'DMY', POLL_MS: 1000, PORT: PORT4 }));
    const server4 = startServer({ SETTINGS_FILE: settingsB });
    const s9 = await serverReady(B4, server4);
    const numRow9 = s9.records.find(r => r.role_title === 'Cloud Security Engineer');
    check('9a settings saved in a settings file are used', s9.records.length === 6 && s9.status.sourceLabel === 'Local file: second list.csv', s9.status.sourceLabel);
    check('9b once the order is stated (day first), number dates are read', numRow9.posted_date === E.localDateString(dNum) && s9.status.quality.unreadableDates === 0 && s9.status.quality.dateOrder === 'DMY',
      '"' + numeric + '" read as ' + numRow9.posted_date);
    const rd = E.readDate;
    check('9c dates are read in the common spellings, and impossible dates are refused',
      rd('2026-12-03') === '2026-12-03' && rd('2026/12/03') === '2026-12-03' && rd('3 Dec 2026') === '2026-12-03' && rd('03-Dec-2026') === '2026-12-03' &&
      rd('Dec 3, 2026') === '2026-12-03' && rd('3 December 2026') === '2026-12-03' && rd('2026-12-03T10:15:00Z') === '2026-12-03' &&
      rd('03/04/2026') === null && rd('03/04/2026', 'DMY') === '2026-04-03' && rd('03/04/2026', 'MDY') === '2026-03-04' &&
      rd('31/02/2026', 'DMY') === null && rd('2026-02-30') === null && rd('soon') === null);

    // ------------------------------------------------------------------ 10. Google Sheet style link
    section('10. Google Sheet style link (CSV over the web)');
    const sheetCsv = ['company,city,sector,role_title,posted_date,source_url',
      'Feed Sheet Bank GCC,Bangalore,BFSI,Data Engineer,' + iso(1) + ',https://example.com/s/1',
      'Feed Sheet Bank GCC,Pune,BFSI,Risk Analyst,' + iso(2) + ',https://example.com/s/2',
      'Feed Sheet Retail Hub,Chennai,Retail,Product Owner,' + iso(3) + ',https://example.com/s/3'].join('\n');
    let sheetBody = sheetCsv, sheetType = 'text/csv; charset=utf-8';
    const SHEET_PORT = await freePort();
    feeds.push(http.createServer((q, r) => {
      if (q.url.indexOf('/sheet/export') === 0) { r.writeHead(302, { location: '/files/sheet.csv' }); return r.end(); }   // Google answers with a redirect too
      r.writeHead(200, { 'content-type': sheetType }); r.end(sheetBody);
    }).listen(SHEET_PORT, '127.0.0.1'));
    const PORT5 = await freePort(), B5 = 'http://127.0.0.1:' + PORT5;
    const server5 = startServer({ PORT: String(PORT5), FEED_URL: 'http://127.0.0.1:' + SHEET_PORT + '/sheet/export?format=csv', POLL_MS: '1000' });
    const s10 = await serverReady(B5, server5);
    const a10 = await askQ('banks hiring risk roles in Pune in the past 7 days', B5);
    check('10a a CSV link is followed through its redirect and read, with no extra settings',
      s10.status.mode === 'live' && s10.status.connector === 'http' && s10.records.length === 3 && s10.status.quality.rowWord === 'row' && a10.counts.gccs === 1 && a10.counts.records === 1,
      s10.records.length + ' rows from ' + s10.status.sourceLabel);
    sheetBody = '<!DOCTYPE html><html><head><title>Sign in</title></head><body>Sign in to continue</body></html>'; sheetType = 'text/html; charset=utf-8';
    const s10b = await waitFor(async () => { const s = await getJson(B5 + '/api/state'); return s.status.lastError ? s : null; }, 6000, 'private-sheet failure');
    check('10b a sheet that is not shared (a sign-in page comes back) is reported in plain words, and the last good rows stay',
      /web page instead of a table/.test(s10b.status.lastError.message) && s10b.records.length === 3, s10b.status.lastError.message);
    sheetBody = sheetCsv; sheetType = 'text/csv; charset=utf-8';
    const s10c = await waitFor(async () => { const s = await getJson(B5 + '/api/state'); return !s.status.lastError ? s : null; }, 6000, 'sheet recovery');
    check('10c it recovers by itself when the sheet is shared again', s10c.records.length === 3);
    const sc = createConnector.sheetCsvUrl;
    check('10d a link copied from a Google Sheet is turned into its CSV link',
      sc('https://docs.google.com/spreadsheets/d/1AbC_dEf-123/edit?gid=42#gid=42') === 'https://docs.google.com/spreadsheets/d/1AbC_dEf-123/export?format=csv&gid=42' &&
      sc('https://docs.google.com/spreadsheets/d/1AbC_dEf-123/edit?usp=sharing') === 'https://docs.google.com/spreadsheets/d/1AbC_dEf-123/export?format=csv' &&
      sc('https://docs.google.com/spreadsheets/d/e/2PACX-abc/pubhtml') === 'https://docs.google.com/spreadsheets/d/e/2PACX-abc/pub?output=csv' &&
      sc('https://docs.google.com/spreadsheets/d/e/2PACX-abc/pub?gid=0&single=true&output=csv') === 'https://docs.google.com/spreadsheets/d/e/2PACX-abc/pub?gid=0&single=true&output=csv' &&
      sc('https://example.com/data.csv') === 'https://example.com/data.csv');
    const semi = createConnector.parseCsv('a;b;c\r\n1;"x;y";"say ""hi"""\r\n\r\n2;;3');
    check('10e the table reader copes with semicolons, quotes inside quotes and blank lines',
      JSON.stringify(semi) === JSON.stringify([{ line: 1, cells: ['a', 'b', 'c'] }, { line: 2, cells: ['1', 'x;y', 'say "hi"'] }, { line: 4, cells: ['2', '', '3'] }]));

    // ------------------------------------------------------------------ 11. Password
    section('11. Password');
    const PASS = 'test-only-' + Math.random().toString(36).slice(2, 10);       // made up for this run, used nowhere else
    const PORT6 = await freePort(), B6 = 'http://127.0.0.1:' + PORT6;
    const auth = p => ({ authorization: 'Basic ' + Buffer.from('anyone:' + p).toString('base64') });
    const server6 = startServer({ PORT: String(PORT6), DATA_FILE: dataFile, DATA_MODE: 'demo', POLL_MS: '1000', DASHBOARD_PASSWORD: PASS });
    await serverReady(B6, server6, auth(PASS));
    const noPass = await fetch(B6 + '/api/state'), noPassPage = await fetch(B6 + '/'), wrong = await fetch(B6 + '/api/state', { headers: auth('not-the-password') });
    check('11a with a password set, nothing is shown without it', noPass.status === 401 && noPassPage.status === 401 && /^Basic /.test(noPass.headers.get('www-authenticate') || '') && !(await noPass.text()).includes('records'));
    check('11b a wrong password is refused', wrong.status === 401);
    const right = await fetch(B6 + '/api/state', { headers: auth(PASS) });
    const live6 = subscribe(B6, auth(PASS));
    await live6.ready;
    check('11c the right password opens the dashboard and its live updates', right.status === 200 && (await right.json()).records.length > 0 && live6.state.records.length > 0);
    const health = await fetch(B6 + '/healthz');
    check('11d the "are you alive" address answers without the password and shows no data', health.status === 200 && (await health.text()) === '{"ok":true}');

    // ------------------------------------------------------------------ 12. Sharing and safety
    section('12. Sharing and safety');
    const sneaky = ['/..%2f..%2fserver.js', '/%2e%2e/server.js', '/public/../server.js', '/..%5c..%5cserver.js', '/server.js', '/settings.json', '/data/seed.js', '/..'];
    let leaked = [];
    for (const u of sneaky) {
      const r = await new Promise(resolve => {       // sent raw, so the address is not tidied up before it reaches the server
        http.get({ host: '127.0.0.1', port: PORT, path: u }, res => { let b = ''; res.on('data', c => { b += c; }); res.on('end', () => resolve({ status: res.statusCode, body: b })); }).on('error', () => resolve({ status: 0, body: '' }));
      });
      if (r.status === 200 && !/<title>GCC Hiring Evidence Finder<\/title>/.test(r.body)) leaked.push(u);
      if (/createServer|require\(/.test(r.body)) leaked.push(u + ' (code)');
    }
    const engineRes = await fetch(BASE + '/engine.js');
    check('12a only the dashboard\'s own files can be fetched', leaked.length === 0 && engineRes.status === 200, leaked.join(', ') || sneaky.length + ' attempts refused');
    const page = await fetch(BASE + '/');
    const csp = page.headers.get('content-security-policy') || '';
    check('12b pages are sent with safety headers', csp.includes("default-src 'self'") && page.headers.get('x-content-type-options') === 'nosniff' && page.headers.get('referrer-policy') === 'no-referrer');
    const del = await fetch(BASE + '/api/state', { method: 'DELETE' });
    check('12c the app only answers read requests', del.status === 405);
    const PORT7 = await freePort();
    const server7 = startServer({ PORT: String(PORT7), HOST: '127.0.0.2', DATA_FILE: dataFile, DATA_MODE: 'demo', POLL_MS: '1000' });
    let onOther = false;
    try { await waitFor(async () => { if (server7.gone) throw new Error('gone'); try { return (await fetch('http://127.0.0.2:' + PORT7 + '/healthz')).status === 200; } catch (e) { return false; } }, 8000, 'HOST'); onOther = true; } catch (e) { /* not available here */ }
    if (!onOther) skip('12d the HOST setting decides which address the app listens on', 'this computer has no second local address to try it with');
    else {
      let onDefault = true;
      try { await fetch('http://127.0.0.1:' + PORT7 + '/healthz'); } catch (e) { onDefault = false; }
      check('12d the HOST setting decides which address the app listens on', !onDefault, 'answers on 127.0.0.2 only');
    }
    check('12e links: only web links and same-site pages are allowed',
      E.safeLink('https://example.com/a?b=1') === 'https://example.com/a?b=1' && E.safeLink(' HTTP://example.com ') === 'HTTP://example.com' && E.safeLink('/demo-source/REC-1') === '/demo-source/REC-1' &&
      E.safeLink('javascript:alert(1)') === null && E.safeLink(' JaVaScRiPt:alert(1)') === null && E.safeLink('data:text/html,x') === null && E.safeLink('//evil.example') === null &&
      E.safeLink('example.com') === null && E.safeLink('https://exa mple.com') === null && E.safeLink('') === null);

    // ------------------------------------------------------------------ 13. Demo data
    section('13. Demo data stays fresh');
    const staleFile = path.join(tmp, 'stale-demo.json');
    fs.writeFileSync(staleFile, JSON.stringify({ _generated: '2020-01-01', records: [] }));
    seed.ensureFresh(staleFile);
    const remade = JSON.parse(fs.readFileSync(staleFile, 'utf8'));
    check('13a demo data made on an earlier day is remade for today', remade._generated === E.localDateString(new Date()) && remade.records.length === 143, remade.records.length + ' records dated ' + remade._generated);
    const future = new Date(2027, 2, 15, 12, 0, 0), futureDay = E.localDateString(future);
    const futureRecords = seed.build(future).records.map(r => E.normalizeRecord(r, futureDay).record);
    const futureAnswer = E.applyFilters(futureRecords, E.parseQuestion(Q1).filters, futureDay);
    check('13b the example question gives the same answer whatever day the demo is made', futureAnswer.gccCount === 5 && futureAnswer.recordCount === 9 && futureAnswer.undatedCount === 2, futureAnswer.gccCount + ' GCCs / ' + futureAnswer.recordCount + ' records on ' + futureDay);

    // ------------------------------------------------------------------ 14. Commands
    section('14. The connect and ask commands');
    const settingsC = path.join(tmp, 'settings-c.json');
    const run = args => spawnSync(NODE, args, { cwd: APP, env: cleanEnv({ SETTINGS_FILE: settingsC }), encoding: 'utf8' });
    const c1 = run(['connect.js', csvFile2]);
    const saved1 = fs.existsSync(settingsC) ? JSON.parse(fs.readFileSync(settingsC, 'utf8')) : {};
    check('14a "node connect.js <file>" checks the file, reports on it and saves the choice',
      c1.status === 0 && saved1.DATA_FILE === csvFile2 && /6 rows can be used/.test(c1.stdout) && /row 7: missing city/.test(c1.stdout) && /Kochi\* 2/.test(c1.stdout) && /day first \(DMY\)/.test(c1.stdout),
      (c1.stdout.match(/Read .*/) || [''])[0]);
    const c2 = run(['connect.js', path.join(tmp, 'no-such-file.csv')]);
    const saved2 = JSON.parse(fs.readFileSync(settingsC, 'utf8'));
    check('14b a wrong file name is refused and nothing is changed', c2.status === 1 && saved2.DATA_FILE === csvFile2);
    const c3 = run(['connect.js', 'dates', 'DMY']);
    check('14c "node connect.js dates DMY" saves how to read number dates', c3.status === 0 && JSON.parse(fs.readFileSync(settingsC, 'utf8')).DATE_ORDER === 'DMY' && !/could not read/.test(c3.stdout));
    const ag = run(['agent.js', 'Which banks in Bengaluru are hiring data engineers in the past 30 days?']);
    check('14d "node agent.js" answers the same question from the command line', ag.status === 0 && /1 GCC matches, backed by 2 dated evidence records/.test(ag.stdout), (ag.stdout.match(/\d+ GCCs? match[^.]*\./) || [''])[0]);
    const c4 = run(['connect.js', 'demo']);
    check('14e "node connect.js demo" goes back to the demo data', c4.status === 0 && !fs.existsSync(settingsC));
  } catch (err) {
    check('the check ran to the end', false, String(err && err.stack || err));
  } finally {
    listeners.forEach(l => { try { l.req.destroy(); } catch (e) { /* ignore */ } });
    children.forEach(c => { try { c.kill(); } catch (e) { /* ignore */ } });
    feeds.forEach(f => { try { f.close(); } catch (e) { /* ignore */ } });
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }
  const total = results.length, line = '='.repeat(60);
  console.log('\n' + line);
  if (failed === 0) {
    console.log('RESULT: ALL GOOD. ' + total + ' of ' + total + ' checks passed.' + (skipped ? ' (' + skipped + ' could not be tried on this computer.)' : ''));
    console.log('The app is working properly on this computer.');
  } else {
    console.log('RESULT: PROBLEM. ' + failed + ' of ' + total + ' checks failed.');
    console.log('Look for the lines above that start with FAIL.');
  }
  console.log(line);
  process.exit(failed ? 1 : 0);
})();
