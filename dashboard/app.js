// PULSEDECK dashboard. Reads window.PULSEDECK (written beside dashboard/ by main.ts from the same
// board the gate scores) and renders the board, the filters and a detail view per protocol.
// No network, no framework: every byte it shows is in data.js.
(function () {
  'use strict';
  var D = window.PULSEDECK;
  if (!D) return;
  var rows = D.rows;
  var bySlug = {};
  rows.forEach(function (r) { bySlug[r.slug] = r; });
  var peersOf = {};
  D.categories.forEach(function (c) { peersOf[c.category] = c; });

  var state = { q: '', category: '', chain: '', tier: 'all', sort: 'rank' };

  function $(id) { return document.getElementById(id); }
  function money(v) {
    if (v >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
    if (v >= 1e6) return '$' + (v / 1e6).toFixed(1) + 'M';
    if (v >= 1e3) return '$' + (v / 1e3).toFixed(0) + 'K';
    return '$' + v;
  }
  function ageDays(listed) {
    if (!listed) return null;
    return Math.round((Date.parse(D.as_of + 'T00:00:00Z') - Date.parse(listed + 'T00:00:00Z')) / 86400000);
  }
  function ageText(listed) {
    var d = ageDays(listed);
    if (d === null) return '—';
    if (d < 60) return d + 'd';
    if (d < 730) return (d / 30.44).toFixed(1) + 'mo';
    return (d / 365.25).toFixed(1) + 'y';
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  var VCLASS = { 'PRIME TARGET': 'v-prime', 'STRONG': 'v-strong', 'WATCH': 'v-watch', 'LONG SHOT': 'v-long', 'NOT A LAUNCH': 'v-not' };

  // — header + stats —
  $('snapshot-tag').innerHTML =
    'SNAPSHOT <b>' + esc(D.as_of) + '</b> · DefiLlama protocols, frozen<br>floor $50.0M · ' +
    esc(String(D.stats.scanned)) + ' protocols scanned';
  var s = D.stats;
  $('stats').innerHTML =
    stat('', 'PRE-TOKEN TRACKED', s.pretoken, 'protocols record no token') +
    stat('', 'WATCHLIST COVERED', s.watchlist_covered + ' / ' + s.watchlist, 'the floor, fully covered') +
    stat('amber', 'AGGREGATE IMPLIED', money(s.aggregate_implied_usd), 'the board\u2019s total claim') +
    stat('ice', 'MEDIAN PEER MULTIPLE', s.median_multiple.toFixed(3) + '\u00d7', 'live set, mcap / TVL') +
    stat('amber', 'LIVE SET ASIDE', s.live_set_aside, 'tokenized \u2014 they price the board');
  function stat(cls, label, value, sub) {
    return '<div class="stat ' + cls + '"><small>' + label + '</small><b>' + value + '</b><em>' + sub + '</em></div>';
  }

  // — filter controls —
  var cats = [];
  var chains = [];
  rows.forEach(function (r) {
    if (r.category && cats.indexOf(r.category) < 0) cats.push(r.category);
    r.chains.forEach(function (c) { if (chains.indexOf(c) < 0) chains.push(c); });
  });
  cats.sort(); chains.sort();
  $('f-category').innerHTML = '<option value="">All categories</option>' + cats.map(function (c) {
    return '<option>' + esc(c) + '</option>';
  }).join('');
  $('f-chain').innerHTML = '<option value="">All chains</option>' + chains.map(function (c) {
    return '<option>' + esc(c) + '</option>';
  }).join('');
  var TIERS = [
    ['all', 'ALL'], ['prime', 'PRIME + STRONG'], ['watchlist', 'WATCHLIST 40'],
    ['early', 'EARLY FINDS'], ['products', 'NOT A LAUNCH'],
  ];
  $('chips').innerHTML = TIERS.map(function (t) {
    return '<button class="chip' + (state.tier === t[0] ? ' on' : '') + '" data-tier="' + t[0] + '">' + t[1] + '</button>';
  }).join('');
  $('chips').addEventListener('click', function (e) {
    var b = e.target.closest('[data-tier]');
    if (!b) return;
    state.tier = b.getAttribute('data-tier');
    Array.prototype.forEach.call($('chips').children, function (c) {
      c.classList.toggle('on', c.getAttribute('data-tier') === state.tier);
    });
    render();
  });
  $('q').addEventListener('input', function () { state.q = this.value.trim().toLowerCase(); render(); });
  $('f-category').addEventListener('change', function () { state.category = this.value; render(); });
  $('f-chain').addEventListener('change', function () { state.chain = this.value; render(); });
  $('f-sort').addEventListener('change', function () { state.sort = this.value; render(); });

  function tierOk(r) {
    if (state.tier === 'all') return true;
    if (state.tier === 'prime') return r.verdict === 'PRIME TARGET' || r.verdict === 'STRONG';
    if (state.tier === 'watchlist') return r.watchlist;
    if (state.tier === 'early') return !r.watchlist && r.verdict !== 'NOT A LAUNCH';
    if (state.tier === 'products') return r.verdict === 'NOT A LAUNCH';
    return true;
  }
  function filtered() {
    var out = rows.filter(function (r) {
      if (!tierOk(r)) return false;
      if (state.category && r.category !== state.category) return false;
      if (state.chain && r.chains.indexOf(state.chain) < 0) return false;
      if (state.q && r.name.toLowerCase().indexOf(state.q) < 0 && r.slug.indexOf(state.q) < 0) return false;
      return true;
    });
    var key = state.sort;
    out.sort(function (a, b) {
      if (key === 'rank') return a.rank - b.rank;
      if (key === 'conviction') return b.conviction - a.conviction || a.rank - b.rank;
      if (key === 'tvl') return b.tvl_usd - a.tvl_usd;
      if (key === 'change') return (b.change_7d === null ? -1e9 : b.change_7d) - (a.change_7d === null ? -1e9 : a.change_7d);
      if (key === 'age') return (ageDays(b.listed_at) || -1) - (ageDays(a.listed_at) || -1);
      return a.rank - b.rank;
    });
    return out;
  }

  function render() {
    var list = filtered();
    $('count').textContent = 'SHOWING ' + list.length + ' OF ' + rows.length;
    $('empty').hidden = list.length > 0;
    $('rows').innerHTML = list.map(function (r) {
      var chg = r.change_7d === null ? '<span class="flat">—</span>'
        : '<span class="' + (r.change_7d > 0 ? 'up' : r.change_7d < 0 ? 'down' : 'flat') + '">' +
          (r.change_7d > 0 ? '+' : '') + r.change_7d.toFixed(1) + '</span>';
      var chainText = r.chains.slice(0, 3).join(', ') + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '');
      return '<tr data-slug="' + esc(r.slug) + '">' +
        '<td class="num rank">' + r.rank + '</td>' +
        '<td class="proto"><b>' + esc(r.name) + '</b>' + (r.watchlist ? '<span class="wl">★ WL</span>' : '') +
          '<small>' + esc(r.slug) + '</small></td>' +
        '<td class="cat">' + esc(r.category || '—') + '</td>' +
        '<td class="chains">' + esc(chainText) + '</td>' +
        '<td class="num tvl">' + money(r.tvl_usd) + '</td>' +
        '<td class="num">' + chg + '</td>' +
        '<td class="num">' + ageText(r.listed_at) + '</td>' +
        '<td class="num">' + r.peer_multiple.toFixed(3) + '\u00d7</td>' +
        '<td class="num implied">' + money(r.implied_value_usd) + '</td>' +
        '<td><span class="conv"><span class="bar"><i style="width:' + r.conviction + '%"></i></span><b>' + r.conviction + '</b></span></td>' +
        '<td><span class="verdict ' + VCLASS[r.verdict] + '">' + r.verdict + '</span></td></tr>';
    }).join('');
  }
  $('rows').addEventListener('click', function (e) {
    var tr = e.target.closest('[data-slug]');
    if (tr) openDetail(tr.getAttribute('data-slug'));
  });

  // — detail view —
  function factor(label, value, frac, cls, text) {
    return '<div class="factor"><span class="fname">' + label + '</span>' +
      '<span class="fbar"><i class="' + cls + '" style="width:' + Math.max(2, Math.min(100, frac * 100)) + '%"></i></span>' +
      '<b>' + text + '</b></div>';
  }
  function openDetail(slug) {
    var r = bySlug[slug];
    if (!r) return;
    var peers = r.category ? peersOf[r.category] : null;
    var fallback = !(peers && peers.peers >= 3);
    var age = ageDays(r.listed_at);
    var why = esc(r.name) + ' ranks #' + r.rank + ' of ' + rows.length + ': ' + money(r.tvl_usd) +
      ' of TVL priced at the ' + (fallback
        ? 'snapshot-wide median multiple of ' + r.peer_multiple.toFixed(3) + '\u00d7 (its category has too few priced live peers to price itself)'
        : esc(r.category || '') + ' peer multiple of ' + r.peer_multiple.toFixed(3) + '\u00d7') +
      ', momentum \u00d7' + r.momentum.toFixed(3) + ' from a ' +
      (r.change_7d === null ? 'unreported' : (r.change_7d > 0 ? '+' : '') + r.change_7d.toFixed(1) + '%') +
      ' seven-day move, maturity \u00d7' + r.maturity.toFixed(3) +
      (age === null ? ' with no listing date recorded' : ' for ' + (age / 365.25).toFixed(1) + ' years with no token recorded') +
      (r.originality < 1
        ? ', and originality \u00d7' + r.originality.toFixed(2) + ' — a product of a token that already trades, so the radar discounts it hard and says so.'
        : ', at full originality \u00d71.00 — a standalone protocol with a launch still ahead of it.');
    $('detail').innerHTML =
      '<button class="close" id="d-close">CLOSE ✕</button>' +
      '<h2>' + esc(r.name) + '</h2>' +
      '<span class="slug">' + esc(r.slug) + (r.watchlist ? ' · ★ on the snapshot watchlist' : '') + '</span>' +
      '<div class="dhead"><span class="big-implied"><small>IMPLIED LAUNCH VALUE · RANK #' + r.rank + '</small>' +
        money(r.implied_value_usd) + '</span>' +
        '<span class="verdict ' + VCLASS[r.verdict] + '">' + r.verdict + '</span></div>' +
      '<div class="metrics">' +
        metric('TVL', money(r.tvl_usd)) +
        metric('CONVICTION', r.conviction + ' / 100') +
        metric('TOKENLESS AGE', ageText(r.listed_at)) +
        metric('CATEGORY', esc(r.category || '—')) +
        metric('CHAINS', esc(String(r.chains.length)) + ' · ' + esc(r.chains.slice(0, 2).join(', '))) +
        metric('LISTED', esc(r.listed_at || 'unrecorded')) +
      '</div>' +
      '<h3>HOW THE MODEL PRICES IT</h3>' +
      factor('TVL BASE', r.tvl_usd, Math.min(1, r.tvl_usd / 3e9), 'green', money(r.tvl_usd)) +
      factor('PEER MULTIPLE', r.peer_multiple, r.peer_multiple / 1.5, '', r.peer_multiple.toFixed(3) + '\u00d7') +
      factor('MOMENTUM', r.momentum, (r.momentum - 0.8) / 0.4, r.momentum >= 1 ? 'green' : 'amber', '\u00d7' + r.momentum.toFixed(3)) +
      factor('MATURITY', r.maturity, r.maturity, '', '\u00d7' + r.maturity.toFixed(3)) +
      factor('ORIGINALITY', r.originality, r.originality, r.originality < 1 ? 'red' : 'green', '\u00d7' + r.originality.toFixed(2)) +
      '<p class="note">' + (peers && peers.peers >= 3
        ? 'Peer multiple: the median market-cap/TVL of ' + peers.peers + ' live ' + esc(r.category || '') + ' protocols in the same snapshot.'
        : 'Peer multiple: ' + esc(r.category || 'this category') + ' has only ' + (peers ? peers.peers : 0) +
          ' priced live peer' + (peers && peers.peers === 1 ? '' : 's') + ' in the snapshot, so the snapshot-wide median multiple prices it instead.') + '</p>' +
      '<h3>WHY THIS RANK</h3><p class="why">' + why + '</p>' +
      '<h3>FARM PLAN — ' + r.farm_steps.length + ' STEPS</h3>' +
      '<ol class="steps">' + r.farm_steps.map(function (st) { return '<li>' + esc(st) + '</li>'; }).join('') + '</ol>' +
      '<p class="note">Costs and durations are the plan\u2019s own estimates, in the open. The protocol records no token in the snapshot; that is DefiLlama\u2019s record, not proof none exists.</p>';
    $('detail').hidden = false;
    $('scrim').hidden = false;
    $('d-close').addEventListener('click', closeDetail);
    $('detail').scrollTop = 0;
  }
  function metric(label, value) {
    return '<div class="metric"><small>' + label + '</small><b>' + value + '</b></div>';
  }
  function closeDetail() { $('detail').hidden = true; $('scrim').hidden = true; }
  $('scrim').addEventListener('click', closeDetail);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeDetail(); });

  // — deterministic staging for the handed-in screenshots —
  var params = new URLSearchParams(window.location.search);
  render();
  if (params.get('shot') === 'filtered') {
    state.tier = 'watchlist';
    Array.prototype.forEach.call($('chips').children, function (c) {
      c.classList.toggle('on', c.getAttribute('data-tier') === 'watchlist');
    });
    render();
  } else if (params.get('shot') === 'detail') {
    openDetail(params.get('slug') || rows[0].slug);
  }
})();
