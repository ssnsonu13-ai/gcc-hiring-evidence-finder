/*
 * Where the records come from. A connector is
 *   { kind, mode, label, rowWord, defaultPollMs, fetch() }
 * and fetch() resolves to a list of raw records, or throws an error that is
 * worded for the person looking at the dashboard, not for a developer.
 *
 *   file  - a file on this computer: JSON, or CSV (the format Excel and
 *           Google Sheets save). With no file named, the built-in demo data.
 *   http  - a link that returns CSV or JSON: a Google Sheet, a licensed data
 *           feed, an export from your CRM, an internal service.
 *
 * Settings come from settings.json (written by "node connect.js") and from
 * environment variables. Environment variables win. See README.md.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const E = require('./engine.js');
const seed = require('./data/seed.js');

const FIELDS = ['id', 'company', 'parent_country', 'city', 'sector', 'role_family', 'role_title', 'posted_date', 'source_name', 'source_url', 'updated_at'];
const SETTINGS_FILE = path.join(__dirname, 'settings.json');
const PAGE_NOT_TABLE = 'the link returned a web page instead of a table. If this is a Google Sheet, open Share, choose "Anyone with the link", and try again';

// ---- Settings ----------------------------------------------------------------
function settingsPath(env) { return env && env.SETTINGS_FILE ? path.resolve(String(env.SETTINGS_FILE)) : SETTINGS_FILE; }

function readSettingsFile(env) {
  let text;
  try { text = fs.readFileSync(settingsPath(env), 'utf8'); } catch (e) { return {}; }      // no file: nothing saved yet
  try {
    const json = JSON.parse(text);
    return json && typeof json === 'object' && !Array.isArray(json) ? json : {};
  } catch (e) {
    throw new Error('settings.json is not valid. Fix it, or delete it to go back to the demo data.');
  }
}

// settings.json first, then environment variables on top.
function loadSettings(env) {
  const fromEnv = env || {};
  const merged = Object.assign({}, readSettingsFile(fromEnv), fromEnv);
  if (!merged.CONNECTOR) {
    const decides = fromEnv.FEED_URL || fromEnv.DATA_FILE ? fromEnv : merged;   // a source named on the command line wins
    merged.CONNECTOR = decides.FEED_URL ? 'http' : 'file';
    if (decides === fromEnv && !fromEnv.FEED_URL) delete merged.FEED_URL;
  }
  return merged;
}

function fieldMap(env) {
  const m = env.FEED_FIELD_MAP;
  if (!m) return null;
  if (typeof m === 'object') return m;
  try { return JSON.parse(m); } catch (e) { throw new Error('FEED_FIELD_MAP is not valid JSON'); }
}

function dig(obj, dotted) {
  if (!dotted) return obj;
  return String(dotted).split('.').reduce((o, k) => (o === undefined || o === null ? undefined : o[k]), obj);
}

// ---- CSV -----------------------------------------------------------------------
// Reads CSV text into rows. Handles quoted cells, commas and line breaks
// inside quotes, Windows line endings and the invisible mark Excel puts at
// the start of a file. "line" is the row number as a spreadsheet shows it.
function parseCsv(text) {
  let i = text.charCodeAt(0) === 0xFEFF ? 1 : 0;
  const nl = text.indexOf('\n', i);
  const firstLine = text.slice(i, nl === -1 ? text.length : nl);
  const count = ch => firstLine.split(ch).length - 1;
  // A comma, unless the first line clearly uses semicolons or tabs instead.
  const sep = count(';') > count(',') && count(';') >= count('\t') ? ';' : (count('\t') > count(',') ? '\t' : ',');

  const rows = [];
  let cells = [], cell = '', quoted = false, started = false, line = 1;
  const endCell = () => { cells.push(cell); cell = ''; started = false; };
  const endRow = () => {
    endCell();
    if (cells.some(c => c.trim() !== '')) rows.push({ line, cells });      // blank rows are skipped
    cells = []; line++;
  };
  for (; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"' && !started) { quoted = true; started = true; }
    else if (c === sep) endCell();
    else if (c === '\n') endRow();
    else if (c === '\r') { if (text[i + 1] === '\n') i++; endRow(); }
    else { cell += c; started = true; }
  }
  if (started || cell !== '' || cells.length) endRow();
  return rows;
}

// Column names people are likely to type, for each field the app uses.
const HEADER_NAMES = {
  id: ['id', 'record id', 'ref', 'reference'],
  company: ['company', 'company name', 'gcc', 'gcc name', 'employer', 'organisation', 'organization'],
  parent_country: ['parent country', 'hq country', 'headquarters', 'country'],
  city: ['city', 'location'],
  sector: ['sector', 'industry'],
  role_family: ['role family', 'job family', 'function'],
  role_title: ['role title', 'job title', 'title', 'position', 'designation', 'role'],
  posted_date: ['posted date', 'date posted', 'posted on', 'posted', 'date'],
  source_name: ['source name', 'source'],
  source_url: ['source url', 'source link', 'job link', 'link', 'url'],
  updated_at: ['updated at', 'last updated', 'updated']
};
const headerKey = h => String(h).toLowerCase().replace(/[_\-]+/g, ' ').replace(/\s+/g, ' ').trim();
const looksLikeWebPage = text => /^\s*(<!doctype html|<html[\s>])/i.test(text.slice(0, 300));

function rowsFromCsv(text, map) {
  if (looksLikeWebPage(text)) throw new Error(PAGE_NOT_TABLE);
  const rows = parseCsv(text);
  if (!rows.length) return [];
  const header = rows[0].cells.map(headerKey);
  const col = {};
  FIELDS.forEach(f => {
    const names = map && map[f] ? [headerKey(map[f])] : HEADER_NAMES[f];
    for (const name of names) {
      const at = header.indexOf(name);
      if (at !== -1) { col[f] = at; break; }
    }
  });
  if (col.company === undefined) {
    throw new Error('the table has no "company" column. Its first row must hold the column names, for example: company, city, sector, role_title, posted_date, source_url');
  }
  return rows.slice(1).map(r => {
    const o = { _row: r.line };
    FIELDS.forEach(f => { if (col[f] !== undefined) o[f] = (r.cells[col[f]] || '').trim(); });
    return o;
  });
}

// ---- JSON ----------------------------------------------------------------------
function numbered(list) {
  return list.map((row, i) => (row && typeof row === 'object' ? Object.assign({ _row: i + 1 }, row) : row));
}
function rowsFromJsonFile(text) {
  let json;
  try { json = JSON.parse(text); }
  catch (e) { throw new Error('the source file could not be read because it is not valid JSON'); }
  const rows = Array.isArray(json) ? json : json && json.records;
  if (!Array.isArray(rows)) throw new Error('the source file has no "records" list');
  return numbered(rows);
}
function rowsFromJsonFeed(text, env, map) {
  if (looksLikeWebPage(text)) throw new Error(PAGE_NOT_TABLE);
  let json;
  try { json = JSON.parse(text); }
  catch (e) { throw new Error('the feed did not return valid JSON'); }
  const rows = dig(json, env.FEED_RECORDS_PATH || '');
  if (!Array.isArray(rows)) throw new Error('the feed has no record list at "' + (env.FEED_RECORDS_PATH || '(root)') + '"');
  return rows.map((row, i) => {
    const r = { _row: i + 1 };
    FIELDS.forEach(f => { r[f] = dig(row, (map && map[f]) || f); });
    return r;
  });
}

// A row with no id gets one made from its own contents, so it stays the same
// row from one refresh to the next. Two identical rows get the same id, and
// the second is then reported as a repeat.
function fillIds(rows) {
  rows.forEach(r => {
    if (!r || typeof r !== 'object') return;
    if (r.id !== undefined && r.id !== null && String(r.id).trim() !== '') return;
    const key = ['company', 'city', 'sector', 'role_family', 'role_title', 'posted_date', 'source_url']
      .map(f => String(r[f] === undefined || r[f] === null ? '' : r[f]).trim().toLowerCase()).join('|');
    if (key.replace(/\|/g, '') === '') return;                   // an empty row: left without an id, and rejected later
    r.id = 'R-' + crypto.createHash('sha1').update(key).digest('hex').slice(0, 10);
    r._autoId = true;
  });
  return rows;
}

// ---- File connector --------------------------------------------------------------
function fileConnector(env) {
  const isDemo = !env.DATA_FILE;
  const file = path.resolve(String(env.DATA_FILE || seed.DEMO_FILE));
  const name = path.basename(file);
  const csv = String(env.FEED_FORMAT || '').toLowerCase() === 'csv' || /\.(csv|tsv)$/i.test(name);
  const map = fieldMap(env);
  let demoDay = null, demoMemory = null;
  return {
    kind: 'file',
    // The built-in data, and any file whose name starts with "demo" or "sample", is labelled DEMO.
    mode: String(env.DATA_MODE || (isDemo || /^(demo|sample)/i.test(name) ? 'demo' : 'live')).toLowerCase(),
    label: 'Local file: ' + name,
    rowWord: csv ? 'row' : 'record',
    defaultPollMs: 2000,
    async fetch() {
      if (isDemo) {
        // Remake the demo data once a day, so its dates never go stale.
        const today = E.localDateString(new Date());
        if (demoDay !== today) { demoMemory = seed.ensureFresh(file); demoDay = today; }
        if (demoMemory) return numbered(demoMemory);
      }
      let text;
      try { text = await fs.promises.readFile(file, 'utf8'); }
      catch (e) { throw new Error('the source file could not be opened (' + (e.code || 'read error') + ')'); }
      return fillIds(csv ? rowsFromCsv(text, map) : rowsFromJsonFile(text));
    }
  };
}

// ---- Web connector ---------------------------------------------------------------
// Turns the link copied from a Google Sheet (the address bar, the Share box or
// "Publish to web") into the link that returns the same sheet as CSV.
// Any other link is returned unchanged.
function sheetCsvUrl(url) {
  const m = url.match(/^https:\/\/docs\.google\.com\/spreadsheets\/d\/(e\/)?([A-Za-z0-9_-]+)/i);
  if (!m) return url;
  const gid = (url.match(/[?&#]gid=(\d+)/) || [])[1];
  if (m[1]) {                                                    // a "Publish to web" link
    if (/[?&]output=csv/i.test(url)) return url;
    return 'https://docs.google.com/spreadsheets/d/e/' + m[2] + '/pub?output=csv' + (gid ? '&gid=' + gid + '&single=true' : '');
  }
  if (/\/export\?/i.test(url) && /[?&]format=csv/i.test(url)) return url;
  if (/\/gviz\//i.test(url)) return url;
  return 'https://docs.google.com/spreadsheets/d/' + m[2] + '/export?format=csv' + (gid ? '&gid=' + gid : '');
}

function httpConnector(env) {
  if (!env.FEED_URL) throw new Error('CONNECTOR=http needs FEED_URL');
  const url = sheetCsvUrl(String(env.FEED_URL).trim());
  let parsed;
  try { parsed = new URL(url); } catch (e) { throw new Error('FEED_URL is not a complete web link. It should start with https://'); }
  if (!/^https?:$/.test(parsed.protocol)) throw new Error('FEED_URL must start with https:// or http://');
  const map = fieldMap(env);
  const format = String(env.FEED_FORMAT || '').toLowerCase();      // "csv", "json", or empty to work it out
  const isSheet = /(^|\.)docs\.google\.com$/i.test(parsed.hostname);
  const headers = { accept: format === 'json' ? 'application/json' : 'text/csv, application/json;q=0.9, */*;q=0.5' };
  if (env.FEED_TOKEN) headers.authorization = 'Bearer ' + env.FEED_TOKEN;
  const connector = {
    kind: 'http',
    mode: String(env.DATA_MODE || 'live').toLowerCase(),
    label: String(env.FEED_LABEL || (isSheet ? 'Google Sheet' : 'Web feed: ' + parsed.host)),
    rowWord: format === 'json' ? 'record' : 'row',
    defaultPollMs: isSheet ? 60000 : 30000,
    url,
    async fetch() {
      let res, text;
      try { res = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(15000) }); }
      catch (e) { throw new Error(e && e.name === 'TimeoutError' ? 'the feed did not answer within 15 seconds' : 'the feed could not be reached'); }
      if (res.status === 401 || res.status === 403) {
        throw new Error('the feed refused access (HTTP ' + res.status + ')' + (isSheet ? '. In the Google Sheet, open Share and choose "Anyone with the link"' : ''));
      }
      if (!res.ok) throw new Error('the feed answered with an error (HTTP ' + res.status + ')');
      try { text = await res.text(); } catch (e) { throw new Error('the feed stopped answering part way through'); }
      if (text.length > 30e6) throw new Error('the feed is too large for this app (over 30 MB)');
      const type = String(res.headers.get('content-type') || '').toLowerCase();
      let csv;
      if (format === 'csv' || format === 'json') csv = format === 'csv';
      else if (type.includes('json')) csv = false;
      else if (type.includes('csv') || type.includes('tab-separated')) csv = true;
      else csv = !/^\s*[\[{]/.test(text);                          // JSON record lists start with [ or {
      connector.rowWord = csv ? 'row' : 'record';
      return fillIds(csv ? rowsFromCsv(text, map) : rowsFromJsonFeed(text, env, map));
    }
  };
  return connector;
}

function createConnector(env) {
  const kind = String(env.CONNECTOR || (env.FEED_URL ? 'http' : 'file')).toLowerCase();
  if (kind === 'file') return fileConnector(env);
  if (kind === 'http') return httpConnector(env);
  throw new Error('Unknown CONNECTOR "' + kind + '". Use file or http.');
}

// ---- One way of reading a source -------------------------------------------------
// The server, the command-line agent and connect.js all read a source through
// this one function, so they always agree on which rows count.
function dateOrderOf(settings) {
  const v = String((settings && settings.DATE_ORDER) || '').toUpperCase();
  return v === 'DMY' || v === 'MDY' ? v : null;
}
async function loadRecords(connector, dateOrder) {
  const raw = await connector.fetch();
  const today = E.localDateString(new Date());
  const good = [], rejected = [], seen = new Set();
  raw.forEach((row, i) => {
    const at = row && row._row ? row._row : i + 1;
    const n = E.normalizeRecord(row, today, { dateOrder });
    if (n.rejected) rejected.push({ row: at, reason: n.rejected });
    else if (seen.has(n.record.id)) rejected.push({ row: at, reason: row._autoId ? 'the same as an earlier ' + connector.rowWord : 'duplicate id ' + n.record.id });
    else { seen.add(n.record.id); good.push(n.record); }
  });
  E.unifyLabels(good);
  return { total: raw.length, good, rejected, today };
}

module.exports = createConnector;
Object.assign(createConnector, {
  loadSettings, readSettingsFile, settingsPath, dateOrderOf, loadRecords,
  parseCsv, rowsFromCsv, sheetCsvUrl, fillIds, FIELDS, HEADER_NAMES
});
