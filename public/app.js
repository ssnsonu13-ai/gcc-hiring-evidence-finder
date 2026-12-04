/* Dashboard. All counting is done by GCCEngine (engine.js), the same file the server-side agent uses. */
(function () {
  'use strict';
  var E = window.GCCEngine;
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };

  var S = {
    records: [], status: null, vocab: E.VOCAB,
    filters: E.emptyFilters(), interp: null, assumed: {}, pendingClar: [],
    selected: null, freshIds: {}, connected: false, lastReceivedAt: null, clockOffset: 0, openPill: null
  };
  var EXAMPLES = [
    'Which Bengaluru GCCs in banking, financial services and insurance have evidence of hiring data engineers in the past 30 days?',
    'Which Chennai energy GCCs are hiring cybersecurity roles in the past 7 days?',
    'Banks in Pune hiring engineers recently',
    'Healthcare GCCs in Hyderabad hiring data scientists in the last 3 months'
  ];

  // ---------- data in ----------
  function receiveState(p) {
    var had = S.records.length > 0, old = {};
    S.records.forEach(function (r) { old[r.id] = JSON.stringify(r); });
    var added = 0, changed = 0;
    if (had) {
      S.freshIds = {};
      p.records.forEach(function (r) {
        if (!old[r.id]) { added++; S.freshIds[r.id] = true; }
        else if (old[r.id] !== JSON.stringify(r)) { changed++; S.freshIds[r.id] = true; }
      });
    }
    var removed = had ? Object.keys(old).length + added - p.records.length : 0;
    S.records = p.records; S.vocab = p.vocab || S.vocab;
    receiveStatus(p.status, true);
    render();
    if (had && (added || changed || removed)) {
      var bits = [];
      if (added) bits.push(added + ' new record' + (added > 1 ? 's' : ''));
      if (changed) bits.push(changed + ' changed');
      if (removed > 0) bits.push(removed + ' removed');
      toast('Source updated: ' + bits.join(', ') + '. Counts refreshed automatically.');
    }
  }
  function receiveStatus(st, skipRender) {
    S.status = st; S.lastReceivedAt = Date.now();
    S.clockOffset = Date.parse(st.serverTime) - Date.now();
    renderStatus();
    if (!skipRender && st.today !== S.today) render();
    S.today = st.today;
  }
  function connect() {
    var es = new EventSource('/api/stream');
    es.addEventListener('state', function (e) { S.connected = true; receiveState(JSON.parse(e.data)); });
    es.addEventListener('status', function (e) { S.connected = true; receiveStatus(JSON.parse(e.data)); });
    es.onerror = function () { S.connected = false; renderStatus(); };   // EventSource retries by itself
  }

  // ---------- status ----------
  function hhmmss(iso) { return iso ? new Date(iso).toLocaleTimeString('en-GB') : 'never'; }
  function age(ms) {
    var s = Math.max(0, Math.round(ms / 1000));
    if (s < 60) return s + ' s';
    if (s < 3600) return Math.floor(s / 60) + ' min ' + (s % 60) + ' s';
    return Math.floor(s / 3600) + ' h ' + Math.floor((s % 3600) / 60) + ' min';
  }
  function renderStatus() {
    var st = S.status; if (!st) return;
    var now = Date.now() + S.clockOffset;
    var ok = S.connected && !st.lastError;
    var latest = st.latestSourceRecordAt
      ? (st.latestSourceRecordAt.length > 10 ? new Date(st.latestSourceRecordAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : E.prettyDate(st.latestSourceRecordAt))
      : 'None';
    $('statusStrip').innerHTML =
      '<div><dt>Data mode</dt><dd><span id="modeBadge" class="badge ' + (st.mode === 'demo' ? 'demo' : 'live') + '">' +
        esc(st.mode === 'demo' ? 'DEMO DATA: invented companies' : st.mode.toUpperCase() + ' DATA') + '</span></dd></div>' +
      '<div><dt>Source</dt><dd>' + esc(st.sourceLabel) + ' (' + st.recordCount + ' records)</dd></div>' +
      '<div><dt>Latest source record</dt><dd>' + esc(latest) + '</dd></div>' +
      '<div><dt>Last successful sync</dt><dd><span class="dot' + (ok ? '' : ' bad') + '"></span>' +
        (st.lastSuccessAt ? hhmmss(st.lastSuccessAt) + ' (' + age(now - Date.parse(st.lastSuccessAt)) + ' ago)' : 'Never') + '</dd></div>' +
      '<div><dt>Refresh</dt><dd>Automatic, every ' + (st.pollMs / 1000) + ' s</dd></div>';
    var a = $('alert');
    if (!S.connected) {
      a.hidden = false;
      a.textContent = 'Connection to the dashboard server is lost. Showing the results last received at ' +
        new Date(S.lastReceivedAt).toLocaleTimeString('en-GB') + ' (' + age(Date.now() - S.lastReceivedAt) + ' old). Reconnecting automatically.';
    } else if (st.lastError) {
      a.hidden = false;
      a.textContent = 'Refresh failed at ' + hhmmss(st.lastError.at) + ': ' + st.lastError.message + '. Showing results from the last successful sync at ' +
        hhmmss(st.lastSuccessAt) + (st.lastSuccessAt ? ' (' + age(now - Date.parse(st.lastSuccessAt)) + ' old)' : '') + '. Retrying every ' + (st.pollMs / 1000) + ' s.';
    } else a.hidden = true;
    renderQuality(st.quality);
  }
  // Says plainly which rows of the source could not be used, so nothing goes missing silently.
  function renderQuality(ql) {
    var bits = [];
    if (ql) {
      var word = ql.rowWord || 'row';
      if (ql.rejected) {
        bits.push(ql.rejected + ' ' + word + (ql.rejected === 1 ? ' was' : 's were') + ' skipped (' +
          ql.rejectedSample.map(function (x) { return word + ' ' + x.row + ': ' + x.reason; }).join('; ') +
          (ql.rejected > ql.rejectedSample.length ? '; and ' + (ql.rejected - ql.rejectedSample.length) + ' more' : '') + ').');
      }
      if (ql.unreadableDates) {
        bits.push(ql.unreadableDates + ' ' + word + (ql.unreadableDates === 1 ? ' has' : 's have') + ' a date the app could not read (for example "' + ql.dateExample + '") and ' +
          (ql.unreadableDates === 1 ? 'is' : 'are') + ' treated as undated.' +
          (ql.numberDates ? ' Dates written only in numbers can be read two ways: write them like 2026-12-03, or run "node connect.js dates DMY" (day first) or "MDY" (month first).' : ''));
      }
      if (ql.futureDates) {
        bits.push(ql.futureDates + ' ' + word + (ql.futureDates === 1 ? ' has' : 's have') + ' a date in the future and ' + (ql.futureDates === 1 ? 'is' : 'are') + ' treated as undated.');
      }
    }
    var text = bits.length ? 'Data check: ' + bits.join(' ') : '', el = $('quality');
    if (el.textContent !== text) el.textContent = text;
    el.hidden = !bits.length;
  }

  // ---------- ask ----------
  function applyInterpretation(interp) {
    S.interp = interp;
    if (interp.status !== 'unclear') {
      S.filters = interp.filters; S.assumed = interp.assumed || {}; S.pendingClar = interp.ambiguities.slice();
      S.selected = null;
    } else { S.pendingClar = []; }
    render();
    if (S.autoOpen) { var r = result(); if (r.gccs.length) { S.selected = r.gccs[0].company; render(); } S.autoOpen = false; }
  }
  function ask(question) {
    $('q').value = question;
    fetch('/api/ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question: question }) })
      .then(function (r) { return r.json(); })
      .then(function (j) { applyInterpretation(j.interpretation); })
      .catch(function () { applyInterpretation(E.parseQuestion(question, S.vocab.extra)); });  // same code, run locally if the server is unreachable
  }
  function setFilter(patch, fromUser) {
    for (var k in patch) { S.filters[k] = patch[k]; if (fromUser) delete S.assumed[k]; }
    S.pendingClar = S.pendingClar.filter(function (c) { return !(c.field in patch); });
    render();
  }
  function toggle(field, value) {
    var a = S.filters[field].slice(), i = a.indexOf(value);
    if (i === -1) a.push(value); else a.splice(i, 1);
    var p = {}; p[field] = a; setFilter(p, true);
  }

  // ---------- render ----------
  function result() { return E.applyFilters(S.records, S.filters, S.today || E.localDateString(new Date())); }

  // ---------- filter bar ----------
  // One row does two jobs: it shows how the question was understood, and each
  // item opens a small menu so the user can change that filter directly.
  var PILLS = [
    { key: 'cities', label: 'City', any: 'Any city' },
    { key: 'sectors', label: 'Sector', any: 'Any sector' },
    { key: 'roleFamilies', label: 'Hiring for', any: 'Any role' },
    { key: 'windowDays', label: 'Posted' },
    { key: 'includeUndated', label: 'Undated records' }
  ];
  function pillValue(p, f) {
    if (p.key === 'windowDays') return f.windowDays === null ? 'Any date' : 'Past ' + f.windowDays + ' days';
    if (p.key === 'includeUndated') return f.includeUndated ? 'Included' : 'Left out';
    return f[p.key].length ? f[p.key].join(' or ') : p.any;
  }
  function opt(on, key, attrs, label, kind, extraClass) {
    return '<button type="button" class="opt' + (on ? ' on' : '') + (extraClass || '') + '" role="menuitem' + kind + '" aria-checked="' + on + '" data-k="' + esc(key) + '" ' + attrs + '>' +
      '<span class="tick" aria-hidden="true">' + (on ? '✓' : '') + '</span>' + esc(label) + '</button>';
  }
  function pillMenu(p, f) {
    var html;
    if (p.key === 'windowDays') {
      var wins = S.vocab.windows.slice();
      if (f.windowDays !== null && wins.indexOf(f.windowDays) === -1) { wins.push(f.windowDays); wins.sort(function (a, b) { return a - b; }); }
      html = wins.map(function (w) { return opt(f.windowDays === w, 'w' + w, 'data-w="' + w + '"', 'Past ' + w + ' days', 'radio'); }).join('') +
        opt(f.windowDays === null, 'wall', 'data-w="all"', 'Any date', 'radio');
    } else if (p.key === 'includeUndated') {
      html = opt(!f.includeUndated, 'u0', 'data-u="0"', 'Leave out records with no posting date', 'radio') +
        opt(f.includeUndated, 'u1', 'data-u="1"', 'Include them (cannot be confirmed as recent)', 'radio');
    } else {
      var values = S.vocab[p.key], extra = f[p.key].filter(function (v) { return values.indexOf(v) === -1; });
      html = opt(f[p.key].length === 0, p.key + '|any', 'data-any="' + p.key + '"', p.any, 'radio', ' sep') +
        values.concat(extra).map(function (v) {
          var unk = values.indexOf(v) === -1;
          return opt(f[p.key].indexOf(v) !== -1, p.key + '|' + v, 'data-f="' + p.key + '" data-v="' + esc(v) + '"', v + (unk ? ' (not in data)' : ''), 'checkbox');
        }).join('');
    }
    return '<div class="menu" role="menu" aria-label="' + esc(p.label) + '">' + html + '</div>';
  }
  function renderPills() {
    var f = S.filters;
    $('fLead').textContent = (S.interp && S.interp.status !== 'unclear') ? 'Understood as' : 'Filters';
    $('fPills').innerHTML = PILLS.map(function (p) {
      var open = S.openPill === p.key;
      var unknown = p.key === 'cities' && f.cities.some(function (c) { return S.vocab.cities.indexOf(c) === -1; });
      return '<div class="pill' + (open ? ' open' : '') + '">' +
        '<button type="button" class="pillbtn' + (S.assumed[p.key] ? ' assumed' : '') + (unknown ? ' unknown' : '') + '" data-pill="' + p.key + '" aria-haspopup="menu" aria-expanded="' + open + '">' +
        '<span class="k">' + p.label + '</span><span class="val">' + esc(pillValue(p, f)) + '</span>' +
        (S.assumed[p.key] ? '<span class="as">(assumed)</span>' : '') + (unknown ? '<span class="as">(not in data)</span>' : '') +
        '<span class="caret" aria-hidden="true">▾</span></button>' + (open ? pillMenu(p, f) : '') + '</div>';
    }).join('');
  }

  function render() {
    var f = S.filters, r = result(), today = S.today || E.localDateString(new Date());

    // filter bar ("Understood as"), notes, clarifications, answer
    renderPills();
    $('examples').hidden = !!(S.interp && S.interp.status !== 'unclear');   // examples are only needed before a question is asked
    var notes = S.interp ? S.interp.notes.map(function (n) { return '<p class="note">' + esc(n) + '</p>'; }).join('') : '';
    $('clarify').innerHTML = notes + S.pendingClar.map(function (c, i) {
      return '<div class="clar">' + esc(c.message) + '<br>' + c.options.map(function (o, j) {
        return '<button type="button" data-clar="' + i + '" data-opt="' + j + '">' + esc(o.label) + '</button>';
      }).join('') + '</div>';
    }).join('');
    $('answer').textContent = (S.interp && S.interp.status === 'unclear') ? '' : (S.interp ? E.summarize(r, f) : '');

    // KPI tiles
    $('kpis').innerHTML =
      kpi(r.gccCount, 'Matching GCCs') +
      kpi(r.datedCount, 'Dated evidence records' + (f.windowDays === null ? '' : ' (past ' + f.windowDays + ' days)')) +
      kpi(r.undatedCount, 'Undated records (' + (r.undatedIncluded ? 'included' : 'left out') + ')') +
      kpi(r.latestEvidenceDate ? E.prettyDate(r.latestEvidenceDate) : 'None', 'Most recent evidence');

    // results table
    $('resultNote').textContent = r.gccCount ? '· ' + r.recordCount + ' evidence record' + (r.recordCount === 1 ? '' : 's') + ' · click a row to see the evidence' : '';
    if (r.gccCount === 0) {
      var sug = E.relaxations(S.records, f, today);
      $('results').innerHTML = '<div class="empty"><h3>No GCCs match these filters</h3>' +
        '<p>Nothing in the source has hiring evidence for this combination' + (f.windowDays === null ? '' : ' in the past ' + f.windowDays + ' days') + '. This is a real zero, not an error: the source was read successfully.' +
        (r.outsideWindowCount ? ' ' + r.outsideWindowCount + ' matching record' + (r.outsideWindowCount === 1 ? ' is' : 's are') + ' older than the time window.' : '') +
        (r.undatedCount && !r.undatedIncluded ? ' ' + r.undatedCount + ' matching record' + (r.undatedCount === 1 ? ' has' : 's have') + ' no posting date.' : '') + '</p>' +
        (sug.length ? '<p class="sub">One change that would give results:</p>' + sug.map(function (s, i) {
          return '<button type="button" data-sug="' + i + '">' + esc(s.label) + ' → ' + s.gccCount + ' GCC' + (s.gccCount === 1 ? '' : 's') + '</button>';
        }).join('') : '<p class="sub">No single filter change gives results.</p>') + '</div>';
      S._sug = sug;
    } else {
      $('results').innerHTML = '<table><thead><tr><th>#</th><th>GCC</th><th>Sector</th><th>City</th><th class="num">Evidence records</th><th>Most recent</th></tr></thead><tbody>' +
        r.gccs.map(function (g, i) {
          var fresh = g.evidence.some(function (e) { return S.freshIds[e.id]; });
          return '<tr class="row' + (S.selected === g.company ? ' sel' : '') + (fresh ? ' fresh' : '') + '" tabindex="0" data-co="' + esc(g.company) + '">' +
            '<td>' + (i + 1) + '</td><td><b>' + esc(g.company) + '</b>' + (fresh ? '<span class="newtag">UPDATED</span>' : '') + '</td>' +
            '<td>' + esc(g.sector) + '</td>' +
            '<td>' + esc(g.cities.join(', ')) + '</td><td class="num">' + g.evidence.length + '</td>' +
            '<td>' + (g.latestDate ? E.prettyDate(g.latestDate) : 'No date') + '</td></tr>';
        }).join('') + '</tbody></table>';
    }

    // detail
    var sel = r.gccs.filter(function (g) { return g.company === S.selected; })[0];
    if (!sel) {
      $('detailTitle').textContent = 'Evidence';
      $('detail').innerHTML = '<p class="muted">' + (r.gccCount ? 'Select a GCC to see each dated evidence record and open its source.' : 'No evidence to show.') + '</p>';
    } else {
      $('detailTitle').textContent = 'Evidence for ' + sel.company + ' (' + sel.evidence.length + ')';
      $('detail').innerHTML = '<p class="sub who">' + esc(sel.sector) + ' · ' + esc(sel.cities.join(', ')) + ' · parent company in ' + esc(sel.parent_country) + '</p>' +
        sel.evidence.map(function (e) {
          var ago = e.posted_date ? E.daysBetween(today, e.posted_date) : null;
          return '<div class="ev"><div>' +
            (e.posted_date
              ? '<div class="date">' + E.prettyDate(e.posted_date) + '</div><div class="sub">' + (ago === 0 ? 'today' : ago + (ago === 1 ? ' day ago' : ' days ago')) + '</div>'
              : '<div class="date none">No date</div><div class="sub">date ' + esc(e.date_issue) + (e.date_text ? ': "' + esc(e.date_text) + '"' : '') + '</div>') + '</div>' +
            '<div><div class="t">' + esc(e.role_title) + (S.freshIds[e.id] ? '<span class="newtag">NEW</span>' : '') + '</div>' +
            '<div class="sub">' + esc(e.role_family) + (e.family_from_title ? ' (worked out from the job title)' : '') + ' · ' + esc(e.city) + ' · ' + esc(e.source_name) + '</div></div>' +
            '<div class="src">' + (e.source_url ? '<a href="' + esc(e.source_url) + '" target="_blank" rel="noopener">Open source ↗</a>' : '<span class="sub">No link</span>') +
            '<div class="sub">' + esc(e.id) + '</div></div></div>';
        }).join('');
    }

    renderCharts(r, today);
  }
  function kpi(v, l) { return '<div class="kpi"><div class="v">' + esc(v) + '</div><div class="l">' + esc(l) + '</div></div>'; }

  function renderCharts(r, today) {
    // weekly columns (dated records only)
    var span = S.filters.windowDays === null ? 119 : Math.max(S.filters.windowDays, 7);
    var weeks = Math.min(17, Math.ceil((span + 1) / 7)), buckets = [];
    for (var i = 0; i < weeks; i++) buckets.push(0);
    var beyond = 0;
    r.matched.forEach(function (e) {
      if (!e.posted_date) return;
      var w = Math.floor(E.daysBetween(today, e.posted_date) / 7);
      if (w < weeks) buckets[w]++; else beyond++;
    });
    var max = Math.max.apply(null, buckets.concat([1]));
    var cols = '', labels = '';
    for (var w = weeks - 1; w >= 0; w--) {
      var start = new Date(Date.parse(today + 'T00:00:00Z') - (w * 7 + 6) * 86400000).toISOString().slice(0, 10);
      var tip = buckets[w] + ' record' + (buckets[w] === 1 ? '' : 's') + ' posted in the week starting ' + E.prettyDate(start);
      cols += '<div class="col-bar" title="' + tip + '"><span class="n">' + (buckets[w] || '') + '</span><div class="b" style="height:' + Math.round(buckets[w] / max * 100) + 'px"></div></div>';
      labels += '<span>' + (weeks <= 9 || w % 2 === 0 ? E.prettyDate(start).replace(/ \d{4}$/, '') : '') + '</span>';
    }
    var undatedShown = r.undatedIncluded ? r.undatedCount : 0;
    $('chartWeek').innerHTML = '<div class="cols">' + cols + '</div><div class="colx">' + labels + '</div>' +
      '<p class="hint">Week starting. ' + (beyond ? beyond + ' older record' + (beyond === 1 ? '' : 's') + ' not drawn. ' : '') +
      (undatedShown ? undatedShown + ' undated record' + (undatedShown === 1 ? '' : 's') + ' cannot be placed on a time axis.' : '') + '</p>';

    $('chartCity').innerHTML = hbars(r.matched, 'city', 'cities') + '<p class="hint">Click a bar to filter.</p>';
    $('chartRole').innerHTML = hbars(r.matched, 'role_family', 'roleFamilies') + '<p class="hint">Click a bar to filter.</p>';
  }
  function hbars(rows, key, field) {
    var c = {}; rows.forEach(function (e) { c[e[key]] = (c[e[key]] || 0) + 1; });
    var ks = Object.keys(c).sort(function (a, b) { return c[b] - c[a] || (a < b ? -1 : 1); });
    if (!ks.length) return '<p class="muted">No records.</p>';
    var max = c[ks[0]];
    return ks.map(function (k) {
      return '<button type="button" class="hbar" data-f="' + field + '" data-v="' + esc(k) + '" title="' + c[k] + ' evidence records: ' + esc(k) + '">' +
        '<span>' + esc(k) + '</span><span class="track"><span class="fill" style="display:block;width:' + Math.round(c[k] / max * 100) + '%"></span></span><span class="v">' + c[k] + '</span></button>';
    }).join('');
  }

  var toastTimer;
  function toast(msg) { var t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.hidden = true; }, 8000); }

  // ---------- events ----------
  $('askForm').addEventListener('submit', function (e) { e.preventDefault(); var v = $('q').value.trim(); if (v) ask(v); });
  $('examples').innerHTML = 'Try: ' + EXAMPLES.map(function (x, i) { return '<button type="button" data-ex="' + i + '">' + esc(x.length > 58 ? x.slice(0, 56) + '…' : x) + '</button>'; }).join('');
  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-ex],[data-pill],[data-any],[data-f],[data-w],[data-u],[data-clar],[data-sug],[data-co]');
    var inPill = !!e.target.closest('.pill');
    if (!t) { if (!inPill && S.openPill) { S.openPill = null; renderPills(); } return; }   // a click elsewhere closes an open menu
    if (t.dataset.pill) { S.openPill = S.openPill === t.dataset.pill ? null : t.dataset.pill; renderPills(); refocus('[data-pill="' + t.dataset.pill + '"]'); return; }
    if (!inPill) S.openPill = null;
    var key = t.dataset.k;
    if (t.dataset.ex !== undefined) ask(EXAMPLES[+t.dataset.ex]);
    else if (t.dataset.any) { var p = {}; p[t.dataset.any] = []; setFilter(p, true); }
    else if (t.dataset.f) toggle(t.dataset.f, t.dataset.v);
    else if (t.dataset.w) setFilter({ windowDays: t.dataset.w === 'all' ? null : +t.dataset.w }, true);
    else if (t.dataset.u) setFilter({ includeUndated: t.dataset.u === '1' }, true);
    else if (t.dataset.clar !== undefined) setFilter(S.pendingClar[+t.dataset.clar].options[+t.dataset.opt].patch, true);
    else if (t.dataset.sug !== undefined) setFilter(S._sug[+t.dataset.sug].patch, true);
    else if (t.dataset.co) { S.selected = S.selected === t.dataset.co ? null : t.dataset.co; render(); }
    if (key && inPill) {            // the menu was redrawn: keep keyboard focus on the same option
      var opts = document.querySelectorAll('.menu .opt');
      for (var i = 0; i < opts.length; i++) if (opts[i].dataset.k === key) { opts[i].focus(); break; }
    }
  });
  function refocus(sel) { var el = document.querySelector(sel); if (el) el.focus(); }
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && S.openPill) { var k = S.openPill; S.openPill = null; renderPills(); refocus('[data-pill="' + k + '"]'); }
    else if (e.key === 'Enter' && e.target.dataset && e.target.dataset.co) e.target.click();
    else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && e.target.closest && e.target.closest('.pill')) {
      var items = Array.prototype.slice.call(e.target.closest('.pill').querySelectorAll('.opt'));
      if (!items.length) return;
      var at = items.indexOf(e.target), next = e.key === 'ArrowDown' ? (at + 1) % items.length : (at <= 0 ? items.length - 1 : at - 1);
      items[next].focus(); e.preventDefault();
    }
  });
  $('reset').addEventListener('click', function () { S.filters = E.emptyFilters(); S.filters.windowDays = null; S.assumed = {}; S.pendingClar = []; S.interp = null; S.selected = null; $('q').value = ''; render(); });

  // ---------- start ----------
  fetch('/api/state').then(function (r) { return r.json(); }).then(function (p) {
    S.connected = true; S.today = p.status.today; receiveState(p);
    var params = new URLSearchParams(location.search);
    if (params.get('q')) { S.autoOpen = params.get('open') === '1'; ask(params.get('q')); }
    if (params.get('live') !== '0') connect();
  }).catch(function () { connect(); });
  setInterval(renderStatus, 1000);
})();
