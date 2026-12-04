/*
 * GCC Hiring Evidence Finder - shared engine.
 *
 * This one file holds ALL question-interpretation and filter logic. The server
 * (agent, API, CLI) loads it with require(); the dashboard loads the very same
 * file with a <script> tag. Because there is only one implementation, the
 * agent's answer, the dashboard totals, the charts and the detail view cannot
 * disagree with each other.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GCCEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---- Vocabulary -------------------------------------------------------
  var CITIES = [
    ['Bengaluru', /\b(bengaluru|bangalore|blr)\b/],
    ['Hyderabad', /\b(hyderabad|hyd)\b/],
    ['Pune', /\bpune\b/],
    ['Chennai', /\b(chennai|madras)\b/],
    ['Gurugram', /\b(gurugram|gurgaon)\b/],
    ['Mumbai', /\b(mumbai|bombay)\b/],
    ['Noida', /\bnoida\b/]
  ];
  var CITY_GROUPS = [
    ['Delhi NCR', /\b(delhi[- ]?ncr|ncr|delhi)\b/, ['Gurugram', 'Noida']]
  ];
  var SECTORS = [
    ['BFSI', /\b(bfsi|banking|banks?|financial services|financial|insurance|insurers?|fintech|payments)\b/],
    ['Retail & Consumer', /\b(retail|retailers?|consumer|cpg|fmcg)\b/],
    ['Healthcare & Life Sciences', /\b(healthcare|health care|pharma|pharmaceuticals?|life sciences?|medical)\b/],
    ['Technology', /\b(technology|software companies|tech)\b/],
    ['Manufacturing & Automotive', /\b(manufacturing|automotive|auto|industrial)\b/],
    ['Energy', /\b(energy|oil|gas|utilities)\b/],
    ['Telecom', /\b(telecom|telecommunications)\b/]
  ];
  var ROLES = [
    ['Data Engineering', /\bdata engineer(s|ing)?\b|\betl\b|\bdata platform\b/],
    ['Data Science & ML', /\bdata scien(ce|tists?)\b|\bmachine learning\b|\bml\b|\bai\b|\bgenai\b/],
    ['Software Engineering', /\bsoftware (engineer(s|ing)?|developers?)\b|\bdevelopers?\b|\bsde\b|\bfull[- ]?stack\b|\bbackend\b|\bfrontend\b/],
    ['Cloud & DevOps', /\bcloud\b|\bdevops\b|\bsre\b|\bsite reliability\b|\bplatform engineer(s|ing)?\b/],
    ['Cybersecurity', /\bcyber ?security\b|\bsecurity\b|\binfosec\b/],
    ['Product Management', /\bproduct (managers?|management|owners?)\b/],
    ['Risk & Compliance', /\brisk\b|\bcompliance\b|\baml\b|\bkyc\b/],
    ['Finance Operations', /\bfinance op(eration)?s\b|\baccounting\b|\bfp&a\b|\baccounts payable\b/]
  ];
  var ENGINEERING_FAMILIES = ['Data Engineering', 'Software Engineering', 'Cloud & DevOps'];
  var DATA_FAMILIES = ['Data Engineering', 'Data Science & ML'];
  var DEFAULT_WINDOW = 30;
  var WINDOW_CHOICES = [7, 30, 90];

  var VOCAB = {
    cities: CITIES.map(function (c) { return c[0]; }),
    sectors: SECTORS.map(function (s) { return s[0]; }),
    roleFamilies: ROLES.map(function (r) { return r[0]; }),
    windows: WINDOW_CHOICES
  };

  // ---- Dates ------------------------------------------------------------
  function isIsoDate(s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    var d = new Date(s + 'T00:00:00Z');
    return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }
  function daysBetween(today, date) {
    return Math.round((Date.parse(today + 'T00:00:00Z') - Date.parse(date + 'T00:00:00Z')) / 86400000);
  }
  function localDateString(d) {
    var y = d.getFullYear(), m = d.getMonth() + 1, day = d.getDate();
    return y + '-' + (m < 10 ? '0' : '') + m + '-' + (day < 10 ? '0' : '') + day;
  }
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function prettyDate(s) {
    if (!s) return 'No date';
    return parseInt(s.slice(8, 10), 10) + ' ' + MONTHS[parseInt(s.slice(5, 7), 10) - 1] + ' ' + s.slice(0, 4);
  }

  var MONTH_NUMBER = {
    jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6,
    jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12
  };
  var NUMERIC_DATE = /^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})$/;
  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  // Reads the date spellings people actually type and returns YYYY-MM-DD, or
  // null when the date cannot be read with certainty.
  //   2026-12-03   2026/12/03   3 Dec 2026   03-Dec-2026   Dec 3, 2026
  // 03/04/2026 can mean 3 April or 4 March, so all-number dates are read only
  // when the order has been stated (dateOrder 'DMY' or 'MDY'). Otherwise they
  // count as unreadable and the record is treated as undated, never as recent.
  function readDate(value, dateOrder) {
    var s = clean(value), m, y, mo, d;
    if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/)) || (m = s.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})(?: .*)?$/))) {
      y = +m[1]; mo = +m[2]; d = +m[3];
    } else if ((m = s.match(/^(\d{1,2})[ \-]([A-Za-z]{3,9})\.?,?[ \-](\d{4})$/))) {
      d = +m[1]; mo = MONTH_NUMBER[m[2].toLowerCase()]; y = +m[3];
    } else if ((m = s.match(/^([A-Za-z]{3,9})\.? (\d{1,2}),? (\d{4})$/))) {
      mo = MONTH_NUMBER[m[1].toLowerCase()]; d = +m[2]; y = +m[3];
    } else if ((dateOrder === 'DMY' || dateOrder === 'MDY') && (m = s.match(NUMERIC_DATE))) {
      d = +m[dateOrder === 'DMY' ? 1 : 2]; mo = +m[dateOrder === 'DMY' ? 2 : 1]; y = +m[3];
    } else return null;
    if (!mo) return null;
    var iso = y + '-' + pad2(mo) + '-' + pad2(d);
    return isIsoDate(iso) ? iso : null;
  }

  // Looks at all-number dates such as 25/11/2026 and says which order they
  // point to. This is only used to give the person a tip. The app never picks
  // the order by itself.
  function dateOrderHint(values) {
    var dmy = 0, mdy = 0, count = 0, example = null;
    (values || []).forEach(function (v) {
      var m = clean(v).match(NUMERIC_DATE);
      if (!m) return;
      count++;
      if (!example) example = m[0];
      if (+m[1] > 12 && +m[2] <= 12) dmy++;
      else if (+m[2] > 12 && +m[1] <= 12) mdy++;
    });
    return { count: count, example: example, suggests: dmy && !mdy ? 'DMY' : (mdy && !dmy ? 'MDY' : null) };
  }

  // ---- Standard labels ----------------------------------------------------
  function clean(v) { return String(v === null || v === undefined ? '' : v).replace(/\s+/g, ' ').trim(); }
  function isBlank(v) { return clean(v) === ''; }

  // Finds the standard label for a spelling found in a source ("Bangalore" is
  // "Bengaluru", "Banking" is "BFSI"), but only when exactly one standard
  // label fits. Returns null otherwise, so the app never guesses between two.
  function matchLabel(table, value, prepare) {
    var low = clean(value).toLowerCase(), i, hits = [];
    if (!low) return null;
    for (i = 0; i < table.length; i++) if (table[i][0].toLowerCase() === low) return table[i][0];
    var probe = ' ' + (prepare ? prepare(low) : low) + ' ';
    for (i = 0; i < table.length; i++) if (table[i][1].test(probe)) hits.push(table[i][0]);
    return hits.length === 1 ? hits[0] : null;
  }
  // A spelling with no single standard label is kept as written and becomes a
  // label of its own (for example a city such as Kochi).
  function canonicalCity(v) { return matchLabel(CITIES, v) || clean(v); }
  function canonicalSector(v) { return matchLabel(SECTORS, v, function (s) { return s.replace(/fintech/g, 'financial'); }) || clean(v); }
  function canonicalRole(v) { return matchLabel(ROLES, v) || clean(v); }

  // Works out the role family from a job title when the source gives no
  // family. The part before the first comma, dash or bracket is the main
  // title: "Senior Data Engineer, Cloud Platform" is a data engineer. If no
  // single family fits, the answer is "Unclassified", not a guess.
  var UNCLASSIFIED = 'Unclassified';
  function familyFromTitle(title) {
    var whole = clean(title), main = clean(whole.split(/[,(\[|]| - | – | — /)[0]);
    return matchLabel(ROLES, main) || matchLabel(ROLES, whole) || UNCLASSIFIED;
  }

  // Only normal web links, or pages on this same site, are ever turned into a
  // clickable link. Anything else (for example "javascript:...") is dropped.
  function safeLink(v) {
    var s = clean(v);
    if (/^https?:\/\/[^\s"'<>]+$/i.test(s)) return s;
    if (/^\/(?![\/\\])[^\s"'<>]*$/.test(s)) return s;
    return null;
  }

  // ---- Record normalisation ---------------------------------------------
  // Returns { record } or { rejected: reason }. A record with a missing,
  // unreadable or future date is KEPT but marked undated, so it can never be
  // counted as "posted in the past N days".
  // options.dateOrder: 'DMY' or 'MDY' when the source writes dates as numbers.
  function normalizeRecord(raw, today, options) {
    if (!raw || typeof raw !== 'object') return { rejected: 'not a record' };
    var need = ['id', 'company', 'city', 'sector'];
    for (var i = 0; i < need.length; i++) if (isBlank(raw[need[i]])) return { rejected: 'missing ' + need[i] };
    if (isBlank(raw.role_family) && isBlank(raw.role_title)) return { rejected: 'missing role_family' };

    var fromTitle = isBlank(raw.role_family);
    var family = fromTitle ? familyFromTitle(raw.role_title) : canonicalRole(raw.role_family);

    var posted = null, issue = null;
    if (isBlank(raw.posted_date)) issue = 'missing';
    else {
      var iso = readDate(raw.posted_date, options && options.dateOrder);
      if (!iso) issue = 'unreadable';
      else if (daysBetween(today, iso) < 0) issue = 'in the future';
      else posted = iso;
    }
    var updated = clean(raw.updated_at);
    return {
      record: {
        id: clean(raw.id),
        company: clean(raw.company),
        parent_country: clean(raw.parent_country) || 'Unknown',
        city: canonicalCity(raw.city),
        sector: canonicalSector(raw.sector),
        role_family: family,
        family_from_title: fromTitle,
        role_title: clean(raw.role_title) || family,
        posted_date: posted,
        date_issue: issue,
        date_text: issue === 'unreadable' || issue === 'in the future' ? clean(raw.posted_date).slice(0, 40) : null,
        source_name: clean(raw.source_name) || 'Source not named',
        source_url: safeLink(raw.source_url),
        updated_at: /^\d{4}-\d{2}-\d{2}/.test(updated) ? updated : null
      }
    };
  }

  // The same name typed with different capitals or spacing ("Acme Bank",
  // "ACME  bank") is one name. The first spelling seen is the one shown.
  function unifyLabels(records) {
    ['company', 'city', 'sector', 'role_family'].forEach(function (field) {
      var first = {};
      records.forEach(function (r) {
        var key = 'k:' + clean(r[field]).toLowerCase();
        if (first[key] === undefined) first[key] = r[field]; else r[field] = first[key];
      });
    });
    return records;
  }

  // Labels found in the data that the built-in lists do not have, so that the
  // filters and the question reader follow whatever the connected source holds.
  function extraVocab(records) {
    var fields = { cities: 'city', sectors: 'sector', roleFamilies: 'role_family' }, out = {};
    Object.keys(fields).forEach(function (k) {
      var seen = {}, list = [];
      (records || []).forEach(function (r) {
        var v = r[fields[k]];
        if (v && VOCAB[k].indexOf(v) === -1 && !seen['k:' + v]) { seen['k:' + v] = true; list.push(v); }
      });
      out[k] = list.sort();
    });
    return out;
  }
  function vocabFor(records) {
    var x = extraVocab(records);
    return {
      cities: VOCAB.cities.concat(x.cities), sectors: VOCAB.sectors.concat(x.sectors),
      roleFamilies: VOCAB.roleFamilies.concat(x.roleFamilies), windows: VOCAB.windows, extra: x
    };
  }

  // ---- Question interpretation (the "agent") ----------------------------
  function emptyFilters() {
    return { cities: [], sectors: [], roleFamilies: [], windowDays: DEFAULT_WINDOW, includeUndated: false };
  }
  function uniq(a) { return a.filter(function (v, i) { return a.indexOf(v) === i; }); }
  function escapeRx(s) { return s.replace(/[.*+?^${}()|[\]\\\/\-]/g, '\\$&'); }

  // extra (optional): labels that exist only in the connected data, as
  // returned by extraVocab(records). They are recognised by their own name.
  function parseQuestion(text, extra) {
    var original = String(text || '').trim();
    var q = ' ' + original.toLowerCase().replace(/[?!.,;:()"]/g, ' ').replace(/\s+/g, ' ') + ' ';
    var f = emptyFilters();
    var assumed = {};      // field -> true when the agent chose the value, not the user
    var notes = [];        // plain-English statements about the interpretation
    var ambiguities = [];  // questions back to the user, each with clickable options
    var recognised = 0;
    var x = extra || {};

    function matchExtras(labels, into) {
      (labels || []).forEach(function (label) {
        var name = clean(label), found;
        if (name.length < 2 || into.indexOf(label) !== -1) return;
        if (name.length <= 3 && name === name.toUpperCase()) {
          // Short capital labels such as IT or HR must be typed in capitals, so the word "it" is not read as IT.
          found = new RegExp('(^|[^A-Za-z0-9])' + escapeRx(name) + '([^A-Za-z0-9]|$)').test(original);
        } else {
          var needle = clean(name.toLowerCase().replace(/[?!.,;:()"]/g, ' '));
          found = needle.length >= 2 && new RegExp('(^|[^a-z0-9])' + escapeRx(needle) + '(s|es)?([^a-z0-9]|$)').test(q);
        }
        if (found) { into.push(label); recognised++; }
      });
    }

    // Cities
    CITIES.forEach(function (c) { if (c[1].test(q)) { f.cities.push(c[0]); recognised++; } });
    CITY_GROUPS.forEach(function (g) {
      if (g[1].test(q)) {
        f.cities = uniq(f.cities.concat(g[2])); recognised++;
        notes.push('"' + g[0] + '" was read as ' + g[2].join(' and ') + ', the NCR cities in the data.');
      }
    });
    matchExtras(x.cities, f.cities);

    // Sectors ("fintech" must not also trigger "tech")
    var qSector = q.replace(/fintech/g, 'financial');
    SECTORS.forEach(function (s) { if (s[1].test(qSector)) { f.sectors.push(s[0]); recognised++; } });
    matchExtras(x.sectors, f.sectors);

    // Roles
    ROLES.forEach(function (r) { if (r[1].test(q)) { f.roleFamilies.push(r[0]); recognised++; } });
    matchExtras(x.roleFamilies, f.roleFamilies);
    if (f.roleFamilies.length === 0) {
      if (/\bengineer(s|ing)?\b/.test(q)) {
        f.roleFamilies = ENGINEERING_FAMILIES.slice(); assumed.roleFamilies = true; recognised++;
        ambiguities.push({
          field: 'roleFamilies',
          message: '"Engineers" could mean several role families. I have included all engineering families. Which did you mean?',
          options: ENGINEERING_FAMILIES.map(function (r) { return { label: r + ' only', patch: { roleFamilies: [r] } }; })
            .concat([{ label: 'Keep all three', patch: { roleFamilies: ENGINEERING_FAMILIES.slice() } }])
        });
      } else if (/\bdata (roles?|people|talent|teams?|jobs?|hiring)\b/.test(q)) {
        f.roleFamilies = DATA_FAMILIES.slice(); assumed.roleFamilies = true; recognised++;
        ambiguities.push({
          field: 'roleFamilies',
          message: '"Data roles" could mean data engineering or data science. I have included both. Which did you mean?',
          options: DATA_FAMILIES.map(function (r) { return { label: r + ' only', patch: { roleFamilies: [r] } }; })
            .concat([{ label: 'Keep both', patch: { roleFamilies: DATA_FAMILIES.slice() } }])
        });
      }
    }

    // Time window
    var m, unit = { day: 1, week: 7, month: 30, year: 365 };
    if ((m = q.match(/\b(\d{1,3})\s*(day|week|month|year)s?\b/))) {
      f.windowDays = parseInt(m[1], 10) * unit[m[2]];
      if (m[2] !== 'day') notes.push('"' + m[1] + ' ' + m[2] + (m[1] === '1' ? '' : 's') + '" was read as ' + f.windowDays + ' days.');
    } else if (/\b(past|last|this|previous) week\b/.test(q)) { f.windowDays = 7; }
    else if (/\b(past|last|this|previous) month\b/.test(q)) { f.windowDays = 30; notes.push('"Month" was read as 30 days.'); }
    else if (/\b(past|last|this|previous) quarter\b/.test(q)) { f.windowDays = 90; notes.push('"Quarter" was read as 90 days.'); }
    else if (/\b(past|last|this|previous) year\b/.test(q)) { f.windowDays = 365; notes.push('"Year" was read as 365 days.'); }
    else if (/\b(any ?time|all time|ever|regardless of date)\b/.test(q)) { f.windowDays = null; }
    else if (/\b(recent|recently|lately|latest|currently|right now|these days|new)\b/.test(q)) {
      f.windowDays = DEFAULT_WINDOW; assumed.windowDays = true;
      ambiguities.push({
        field: 'windowDays',
        message: 'You did not give an exact time window. I have assumed the past ' + DEFAULT_WINDOW + ' days. Change it?',
        options: WINDOW_CHOICES.map(function (d) { return { label: 'Past ' + d + ' days', patch: { windowDays: d } }; })
      });
    } else {
      f.windowDays = DEFAULT_WINDOW; assumed.windowDays = true;
      notes.push('No time window was stated, so the default of the past ' + DEFAULT_WINDOW + ' days is used.');
    }

    if (/\b(undated|no date|without (a )?dates?|missing dates?)\b/.test(q)) {
      f.includeUndated = true;
      notes.push('Records with no posting date are included because you asked for them.');
    }

    // Places the data does not know about: keep them as a filter so the answer
    // is an honest "no records", never a silently ignored word.
    var known = CITIES.map(function (c) { return c[1]; })
      .concat(CITY_GROUPS.map(function (g) { return g[1]; }))
      .concat(SECTORS.map(function (s) { return s[1]; }))
      .concat(ROLES.map(function (r) { return r[1]; }));
    var stop = /^(india|the|past|last|this|gcc|gccs|bfsi|it|ai|ml|q[1-4]|january|february|march|april|may|june|july|august|september|october|november|december|which|what|who|show|list|find|any|all|global|capability|centres?|centers?)$/;
    var extraWords = [];
    ['cities', 'sectors', 'roleFamilies'].forEach(function (k) {
      (x[k] || []).forEach(function (v) { extraWords.push(' ' + clean(v).toLowerCase() + ' '); });
    });
    var re = /\b(?:in|at|across|around|near)\s+([A-Z][A-Za-z]{2,})/g, pm;
    while ((pm = re.exec(original))) {
      var cand = pm[1], low = ' ' + cand.toLowerCase() + ' ';
      if (stop.test(cand.toLowerCase())) continue;
      if (known.some(function (rx) { return rx.test(low); })) continue;
      if (extraWords.some(function (w) { return w.indexOf(low) !== -1; })) continue;   // a word of a label that IS in the data
      if (f.cities.indexOf(cand) === -1) {
        f.cities.push(cand); recognised++;
        notes.push('"' + cand + '" is not a city in the current data. It is kept as a filter, so expect no matches unless the source adds it.');
      }
    }

    f.cities = uniq(f.cities); f.sectors = uniq(f.sectors); f.roleFamilies = uniq(f.roleFamilies);

    var status = 'ok';
    if (recognised === 0) {
      status = 'unclear';
      notes = ['I could not find a city, sector or role in that question, so the filters were left unchanged. ' +
        'Try naming at least one, for example "BFSI GCCs in Bengaluru hiring data engineers in the past 30 days".'];
      ambiguities = [];
    } else {
      if (f.roleFamilies.length === 0) notes.push('No role was named, so hiring evidence for every role family is included.');
      if (ambiguities.length) status = 'needs_clarification';
    }
    return { question: original, status: status, filters: f, assumed: assumed, notes: notes, ambiguities: ambiguities };
  }

  // ---- Filtering (used by agent, totals, charts and detail view) --------
  function applyFilters(records, filters, today) {
    var f = filters || emptyFilters();
    var base = records.filter(function (r) {
      return (f.cities.length === 0 || f.cities.indexOf(r.city) !== -1) &&
        (f.sectors.length === 0 || f.sectors.indexOf(r.sector) !== -1) &&
        (f.roleFamilies.length === 0 || f.roleFamilies.indexOf(r.role_family) !== -1);
    });
    var dated = base.filter(function (r) { return !!r.posted_date; });
    var undated = base.filter(function (r) { return !r.posted_date; });
    var inWindow = dated.filter(function (r) {
      return f.windowDays === null || daysBetween(today, r.posted_date) <= f.windowDays;
    });
    var matched = f.includeUndated ? inWindow.concat(undated) : inWindow;

    var byCompany = {}, order = [];
    matched.forEach(function (r) {
      if (!byCompany[r.company]) {
        byCompany[r.company] = { company: r.company, sector: r.sector, parent_country: r.parent_country, cities: [], evidence: [], datedCount: 0, undatedCount: 0, latestDate: null };
        order.push(r.company);
      }
      var g = byCompany[r.company];
      g.evidence.push(r);
      if (g.cities.indexOf(r.city) === -1) g.cities.push(r.city);
      if (r.posted_date) { g.datedCount++; if (!g.latestDate || r.posted_date > g.latestDate) g.latestDate = r.posted_date; }
      else g.undatedCount++;
    });
    var gccs = order.map(function (c) { return byCompany[c]; });
    gccs.forEach(function (g) {
      g.evidence.sort(function (a, b) {
        if (!a.posted_date && !b.posted_date) return a.id < b.id ? -1 : 1;
        if (!a.posted_date) return 1;
        if (!b.posted_date) return -1;
        return a.posted_date < b.posted_date ? 1 : a.posted_date > b.posted_date ? -1 : (a.id < b.id ? -1 : 1);
      });
    });
    gccs.sort(function (a, b) {
      if (b.evidence.length !== a.evidence.length) return b.evidence.length - a.evidence.length;
      if ((b.latestDate || '') !== (a.latestDate || '')) return (b.latestDate || '') > (a.latestDate || '') ? 1 : -1;
      return a.company < b.company ? -1 : 1;
    });
    var latest = null;
    inWindow.forEach(function (r) { if (!latest || r.posted_date > latest) latest = r.posted_date; });
    return {
      matched: matched, gccs: gccs,
      gccCount: gccs.length, recordCount: matched.length,
      datedCount: inWindow.length,
      undatedCount: undated.length, undatedIncluded: !!f.includeUndated,
      outsideWindowCount: dated.length - inWindow.length,
      latestEvidenceDate: latest
    };
  }

  // When nothing matches, say which single change would produce results.
  function relaxations(records, filters, today) {
    var out = [];
    function tryPatch(label, patch) {
      var f2 = {}; for (var k in filters) f2[k] = filters[k]; for (var p in patch) f2[p] = patch[p];
      var n = applyFilters(records, f2, today).gccCount;
      if (n > 0) out.push({ label: label, patch: patch, gccCount: n });
    }
    if (filters.cities.length) tryPatch('Any city', { cities: [] });
    if (filters.sectors.length) tryPatch('Any sector', { sectors: [] });
    if (filters.roleFamilies.length) tryPatch('Any role', { roleFamilies: [] });
    if (filters.windowDays !== null) {
      WINDOW_CHOICES.forEach(function (d) { if (d > filters.windowDays) tryPatch('Past ' + d + ' days', { windowDays: d }); });
      tryPatch('Any date', { windowDays: null });
    }
    if (!filters.includeUndated) tryPatch('Include undated records', { includeUndated: true });
    return out;
  }

  function windowLabel(d) { return d === null ? 'any date' : 'the past ' + d + ' days'; }

  function describeFilters(f) {
    return {
      cities: f.cities.length ? f.cities.join(' or ') : 'Any city',
      sectors: f.sectors.length ? f.sectors.join(' or ') : 'Any sector',
      roleFamilies: f.roleFamilies.length ? 'Hiring: ' + f.roleFamilies.join(' or ') : 'Hiring: any role',
      windowDays: f.windowDays === null ? 'Posted: any date' : 'Posted in past ' + f.windowDays + ' days',
      includeUndated: f.includeUndated ? 'Undated records included' : 'Undated records excluded'
    };
  }

  // The agent's written answer. Deterministic: it only restates counts that
  // applyFilters produced, so it cannot contradict the table beneath it.
  function summarize(result, filters) {
    var parts = [];
    if (result.gccCount === 0) {
      parts.push('No GCCs match. There is no hiring evidence posted in ' + windowLabel(filters.windowDays) + ' for this combination of filters.');
    } else {
      var lead = result.gccs.slice(0, 3).map(function (g) { return g.company + ' (' + g.evidence.length + ')'; }).join(', ');
      parts.push(result.gccCount + (result.gccCount === 1 ? ' GCC matches' : ' GCCs match') + ', backed by ' +
        result.datedCount + ' dated evidence record' + (result.datedCount === 1 ? '' : 's') +
        (filters.windowDays === null ? '' : ' from ' + windowLabel(filters.windowDays)) +
        (result.latestEvidenceDate ? ' (most recent: ' + prettyDate(result.latestEvidenceDate) + ')' : '') + '.');
      parts.push('Most evidence: ' + lead + '.');
    }
    if (result.undatedCount > 0) {
      parts.push(result.undatedIncluded
        ? result.undatedCount + ' record' + (result.undatedCount === 1 ? '' : 's') + ' with no posting date ' + (result.undatedCount === 1 ? 'is' : 'are') + ' included at your request and cannot be confirmed as recent.'
        : result.undatedCount + ' further record' + (result.undatedCount === 1 ? ' has' : 's have') + ' no posting date and ' + (result.undatedCount === 1 ? 'is' : 'are') + ' left out, because ' + (result.undatedCount === 1 ? 'it' : 'they') + ' cannot be confirmed as recent.');
    }
    return parts.join(' ');
  }

  return {
    VOCAB: VOCAB, DEFAULT_WINDOW: DEFAULT_WINDOW, UNCLASSIFIED: UNCLASSIFIED,
    emptyFilters: emptyFilters, parseQuestion: parseQuestion, applyFilters: applyFilters,
    relaxations: relaxations, summarize: summarize, describeFilters: describeFilters,
    normalizeRecord: normalizeRecord, daysBetween: daysBetween, localDateString: localDateString,
    prettyDate: prettyDate, isIsoDate: isIsoDate,
    readDate: readDate, dateOrderHint: dateOrderHint, safeLink: safeLink,
    canonicalCity: canonicalCity, canonicalSector: canonicalSector, canonicalRole: canonicalRole,
    familyFromTitle: familyFromTitle, unifyLabels: unifyLabels, extraVocab: extraVocab, vocabFor: vocabFor
  };
});
