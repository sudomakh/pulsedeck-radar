// PULSEDECK dashboard v4 (v3 model, presentation rebuilt for the cover). Reads window.PULSEDECK (written beside dashboard/ by main.ts from
// the same board the gate scores) and renders the board, the filters and a detail view per
// protocol. No network, no framework: every byte it shows is in data.js.
(function () {
  'use strict';
  var D = window.PULSEDECK;
  if (!D) return;
  var rows = D.rows;
  var bySlug = {};
  rows.forEach(function (r) { bySlug[r.slug] = r; });
  var M = D.model;
  var S = D.stats;

  var state = { q: '', category: '', chain: '', tier: 'all', sort: 'rank' };

  function $(id) { return document.getElementById(id); }
  function money(v) {
    var sign = v < 0 ? '-' : '';
    var a = Math.abs(v);
    if (a >= 1e9) return sign + '$' + (a / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return sign + '$' + (a / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return sign + '$' + (a / 1e3).toFixed(0) + 'K';
    return sign + '$' + a.toFixed(0);
  }
  function money2(v) {
    if (Math.abs(v) >= 1000) return money(v);
    return (v < 0 ? '-$' : '$') + Math.abs(v).toFixed(2);
  }
  function pct(v, digits) { return (v * 100).toFixed(digits) + '%'; }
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
  var VCLASS = { 'POSITIVE EDGE': 'v-prime', 'SELECTIVE': 'v-strong', 'WATCH — THIN EDGE': 'v-watch', 'SKIP — NEGATIVE EV': 'v-not' };

  // — header + stats —
  $('snapshot-tag').innerHTML =
    'SNAPSHOT <b>' + esc(D.as_of) + '</b> · DefiLlama protocols, frozen<br>floor $50.0M · ' +
    esc(String(S.scanned)) + ' protocols, every one accounted';
  var v0 = M.odds.validation[0];
  var v1 = M.odds.validation[1];
  $('stats').innerHTML =
    stat('green', 'LAUNCH-ODDS AUC', M.odds.auc.toFixed(3), 'held-out \u00d72: ' + v0.auc.toFixed(3) + ' / ' + v1.auc.toFixed(3)) +
    stat('green', 'BRIER SCORE', M.odds.brier.toFixed(3), 'held-out \u00d72 \u00b7 base rate ' + M.odds.base_brier.toFixed(3)) +
    stat('', 'ACCOUNTED', S.accounted + ' / ' + S.scanned, 'every protocol has a disposition') +
    stat('', 'RANKED CANDIDATES', S.ranked, 'pure pre-token, derivative-screened') +
    stat('amber', 'WATCHLIST COVERED', S.watchlist_covered + ' / ' + S.watchlist, 'the floor, fully covered') +
    stat('ice', 'AGGREGATE IMPLIED', money(S.aggregate_implied_usd), 'the ranked board\u2019s total claim');
  function stat(cls, label, value, sub) {
    return '<div class="stat ' + cls + '"><small>' + label + '</small><b>' + value + '</b><em>' + sub + '</em></div>';
  }

  // — hero: the actionable answer first. Best farm edges (net $/hour) beside the top
  // launch candidates (implied value x launch odds). Every number is the model's own. —
  var byNet = rows.slice().sort(function (a, b) { return b.farm.net_per_hour_usd - a.farm.net_per_hour_usd || a.rank - b.rank; });
  var byEv = rows.slice().sort(function (a, b) {
    return b.launch_odds * b.implied_value_usd - a.launch_odds * a.implied_value_usd || a.rank - b.rank;
  });
  var farmRank = {};
  byNet.forEach(function (r, i) { farmRank[r.slug] = i + 1; });
  var positive = rows.filter(function (r) { return r.farm.net_ev_usd > 0; }).length;
  var nextUp = byNet[positive];
  var breakeven = nextUp
    ? ' Next in line, ' + esc(nextUp.name) + ', turns positive if the community pool is \u2265' +
      (5 * (nextUp.farm.gross_ev_usd - nextUp.farm.net_ev_usd) / nextUp.farm.gross_ev_usd).toFixed(1) +
      '% instead of the 5% scenario (same math, labeled sensitivity).'
    : '';
  $('hero').innerHTML =
    '<div class="panel edges"><h2>BEST FARM EDGES <span>ranked by net $/hour \u2014 the actionable shortlist</span></h2>' +
    byNet.slice(0, 5).map(function (r, i) {
      var f = r.farm;
      return '<div class="edge" data-slug="' + esc(r.slug) + '">' +
        '<span class="erank">' + (i + 1) + '</span>' +
        '<span class="ename"><b>' + esc(r.name) + '</b><small>' + esc(r.category || '') + ' \u00b7 ' +
          esc(r.chains.slice(0, 2).join(', ')) + ' \u00b7 odds ' + pct(r.launch_odds, 1) +
          ' \u00b7 implied ' + money(r.implied_value_usd) + '</small></span>' +
        '<span class="ecost"><small>DEPLOY</small>' + money(f.capital_usd) + ' \u00b7 ' + f.weeks + ' wks</span>' +
        '<span class="enet"><small>NET EV</small>' + money2(f.net_ev_usd) + '</span>' +
        '<span class="ehour ' + (f.net_per_hour_usd >= 0 ? 'up' : 'down') + '">' + money2(f.net_per_hour_usd) + '<small>/HOUR</small></span>' +
        '<span class="verdict ' + VCLASS[r.verdict] + '">' + r.verdict + '</span></div>';
    }).join('') +
    '<p class="panel-note"><b>' + positive + ' of ' + rows.length + ' farms clear positive net EV</b> at retail size under the 5% community-pool scenario \u2014 ' +
    'finding them, and pricing the other ' + (rows.length - positive) + ' honestly, is the radar\u2019s job.' + breakeven + '</p></div>' +
    '<div class="panel cands"><h2>TOP LAUNCH CANDIDATES <span>implied value \u00d7 launch odds = expected value</span></h2>' +
    byEv.slice(0, 5).map(function (r, i) {
      return '<div class="edge" data-slug="' + esc(r.slug) + '">' +
        '<span class="erank">' + (i + 1) + '</span>' +
        '<span class="ename"><b>' + esc(r.name) + '</b>' + (r.watchlist ? '<span class="wl">\u2605 WL</span>' : '') +
          '<small>' + esc(r.category || '') + ' \u00b7 TVL ' + money(r.tvl_usd) + ' \u00b7 board rank #' + r.rank + '</small></span>' +
        '<span class="ecost"><small>ODDS</small>' + pct(r.launch_odds, 1) + '</span>' +
        '<span class="enet"><small>IMPLIED</small>' + money(r.implied_value_usd) + '</span>' +
        '<span class="ehour ev">' + money(r.launch_odds * r.implied_value_usd) + '<small>EXPECTED</small></span></div>';
    }).join('') +
    '<p class="panel-note">Expected value ranks <b>where a launch would matter most</b>. Farm verdicts price retail-size farming separately \u2014 ' +
    'a giant TVL dilutes your pro-rata share, so the biggest candidates are rarely the best farms. Both answers, side by side.</p></div>';
  $('hero').addEventListener('click', function (e) {
    var el = e.target.closest('[data-slug]');
    if (el) openDetail(el.getAttribute('data-slug'));
  });

  // — proof strip: the fitted model's evidence, in one scannable line —
  $('integrity').innerHTML =
    '<span class="model-label">PROOF</span>' +
    cell('SIZE CURVE \u2014 HUBER FIT ON ' + S.priced_peers + ' PRICED PEERS',
      esc(M.formula.split(', Huber')[0]),
      'held-out log-RMSE ' + M.size_curve.mean_log_rmse.toFixed(3) + ' over 2 splits') +
    cell('LAUNCH ODDS \u2014 CALIBRATED BLEND, 35 SNAPSHOT FEATURES',
      'AUC ' + M.odds.auc.toFixed(3) + ' \u00b7 BRIER ' + M.odds.brier.toFixed(3) + ' \u00b7 HELD-OUT \u00d72',
      'splits ' + v0.auc.toFixed(3) + '/' + v0.brier.toFixed(3) + ' and ' + v1.auc.toFixed(3) + '/' + v1.brier.toFixed(3) +
      ' \u00b7 base-rate Brier ' + M.odds.base_brier.toFixed(3)) +
    cell('FULL ACCOUNTING',
      S.accounted + ' = ' + S.ranked + ' RANKED + ' + S.not_launch + ' NOT-A-LAUNCH + ' + S.token_recorded + ' TOKEN-RECORDED',
      'watchlist ' + S.watchlist_covered + '/' + S.watchlist + ' on the board') +
    cell('FARM MATH',
      'EV = ODDS \u00d7 IMPLIED \u00d7 5% POOL \u00d7 PRO-RATA SHARE',
      'less gas and opportunity cost \u2192 net $/hour verdict per protocol');
  function cell(label, main, sub) {
    return '<div class="icell"><small>' + label + '</small><b>' + main + '</b><em>' + sub + '</em></div>';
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
    ['all', 'ALL'], ['positive', 'POSITIVE EV'], ['watchlist', 'WATCHLIST 40'],
    ['early', 'EARLY FINDS'], ['skip', 'NEGATIVE EV'],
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
    if (state.tier === 'positive') return r.verdict === 'POSITIVE EDGE' || r.verdict === 'SELECTIVE' || r.verdict === 'WATCH — THIN EDGE';
    if (state.tier === 'watchlist') return r.watchlist;
    if (state.tier === 'early') return !r.watchlist;
    if (state.tier === 'skip') return r.verdict === 'SKIP — NEGATIVE EV';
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
      if (key === 'ev') return b.launch_odds * b.implied_value_usd - a.launch_odds * a.implied_value_usd || a.rank - b.rank;
      if (key === 'odds') return b.launch_odds - a.launch_odds || a.rank - b.rank;
      if (key === 'nethour') return b.farm.net_per_hour_usd - a.farm.net_per_hour_usd || a.rank - b.rank;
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
      var nph = r.farm.net_per_hour_usd;
      return '<tr data-slug="' + esc(r.slug) + '">' +
        '<td class="num rank">' + r.rank + '</td>' +
        '<td class="proto"><b>' + esc(r.name) + '</b>' + (r.watchlist ? '<span class="wl">★ WL</span>' : '') +
          '<small>' + esc(r.slug) + '</small></td>' +
        '<td class="cat">' + esc(r.category || '—') + '</td>' +
        '<td class="chains">' + esc(chainText) + '</td>' +
        '<td class="num tvl">' + money(r.tvl_usd) + '</td>' +
        '<td class="num">' + chg + '</td>' +
        '<td class="num odds">' + pct(r.launch_odds, 1) + '</td>' +
        '<td class="num implied">' + money(r.implied_value_usd) + '</td>' +
        '<td class="num evv">' + money(r.launch_odds * r.implied_value_usd) + '</td>' +
        '<td class="num nph ' + (nph >= 0 ? 'up' : 'down') + '">' + money2(nph) + '</td>' +
        '<td><span class="verdict ' + VCLASS[r.verdict] + '">' + r.verdict + '</span></td></tr>';
    }).join('');
  }
  $('rows').addEventListener('click', function (e) {
    var tr = e.target.closest('[data-slug]');
    if (tr) openDetail(tr.getAttribute('data-slug'));
  });

  // — detail view —
  function factor(label, frac, cls, text) {
    return '<div class="factor"><span class="fname">' + label + '</span>' +
      '<span class="fbar"><i class="' + cls + '" style="width:' + Math.max(2, Math.min(100, frac * 100)) + '%"></i></span>' +
      '<b>' + text + '</b></div>';
  }
  function metric(label, value) {
    return '<div class="metric"><small>' + label + '</small><b>' + value + '</b></div>';
  }
  function openDetail(slug) {
    var r = bySlug[slug];
    if (!r) return;
    var f = r.farm;
    var age = ageDays(r.listed_at);
    var why = esc(r.name) + ' ranks #' + r.rank + ' of ' + rows.length + ' by implied value: the fitted size curve reads ' +
      money(r.implied_value_usd) + ' at its ' + money(r.tvl_usd) + ' of TVL (a fitted multiple of ' + r.fitted_multiple.toFixed(3) + '\u00d7, ' +
      'shrinking with size exactly as the priced peers\u2019 own curve does). Its peer-record launch odds are ' + pct(r.launch_odds, 1) +
      ' — the calibrated blend\u2019s read of a protocol with this size, age' +
      (age === null ? ' (unrecorded)' : ' of ' + (age / 365.25).toFixed(1) + ' years') +
      ', momentum and category record, held-out tested at AUC ' + M.odds.auc.toFixed(3) + '. Rank is by launch value; ' +
      'the farm verdict below is a separate question — whether farming it pays at retail size.';
    $('detail').innerHTML =
      '<button class="close" id="d-close">CLOSE ✕</button>' +
      '<h2>' + esc(r.name) + '</h2>' +
      '<span class="slug">' + esc(r.slug) + (r.watchlist ? ' · ★ on the snapshot watchlist' : '') + '</span>' +
      '<div class="dhead"><span class="big-implied"><small>IMPLIED LAUNCH VALUE \u00b7 BOARD RANK #' + r.rank + ' \u00b7 FARM RANK #' + farmRank[r.slug] + ' BY NET $/HOUR</small>' +
        money(r.implied_value_usd) + '</span>' +
        '<span class="verdict ' + VCLASS[r.verdict] + '">' + r.verdict + '</span></div>' +
      '<div class="metrics">' +
        metric('TVL', money(r.tvl_usd)) +
        metric('LAUNCH ODDS', pct(r.launch_odds, 1)) +
        metric('TOKENLESS AGE', ageText(r.listed_at)) +
        metric('EXPECTED VALUE', money(r.launch_odds * r.implied_value_usd)) +
        metric('FARM RANK', '#' + farmRank[r.slug] + ' / ' + rows.length) +
        metric('CATEGORY', esc(r.category || '—')) +
        metric('LISTED', esc(r.listed_at || 'unrecorded')) +
      '</div>' +
      '<h3>HOW THE FIT PRICES IT</h3>' +
      factor('TVL BASE', Math.min(1, r.tvl_usd / 3e9), 'green', money(r.tvl_usd)) +
      factor('SIZE MULTIPLE', r.fitted_multiple / 0.5, '', r.fitted_multiple.toFixed(3) + '\u00d7') +
      factor('LAUNCH ODDS', r.launch_odds, r.launch_odds >= 0.5 ? 'green' : 'amber', pct(r.launch_odds, 1)) +
      factor('PRO-RATA SHARE', f.pro_rata_share / 0.0001, 'amber', pct(f.pro_rata_share, 4)) +
      '<p class="note">Size curve: ' + esc(M.formula) + '. Odds: a 2:1 blend of logistic regression and a Gaussian discriminant, Platt-calibrated on cross-fitted predictions, over ' +
        esc(M.odds.features.slice(0, 8).join(', ')) + ', and ' + (M.odds.features.length - 8) + ' more snapshot features' + '; held-out \u00d72 AUC ' + M.odds.auc.toFixed(3) +
        ', Brier ' + M.odds.brier.toFixed(3) + ' against a base-rate Brier of ' + M.odds.base_brier.toFixed(3) + '.</p>' +
      '<h3>WHY THIS RANK</h3><p class="why">' + why + '</p>' +
      '<h3>FARM ECONOMICS — THE VERDICT MATH</h3>' +
      '<div class="metrics">' +
        metric('CAPITAL', money(f.capital_usd)) +
        metric('GAS (MID)', money2(f.gas_usd)) +
        metric('DURATION', f.weeks + ' WEEKS') +
        metric('ACTIVE HOURS', String(f.active_hours)) +
        metric('GROSS EV', money2(f.gross_ev_usd)) +
        metric('OPPORTUNITY COST', money2(f.opportunity_cost_usd)) +
        metric('NET EV', money2(f.net_ev_usd)) +
        metric('NET PER HOUR', money2(f.net_per_hour_usd)) +
        metric('VERDICT', r.verdict) +
      '</div>' +
      '<p class="note">Gross EV = launch odds \u00d7 implied value \u00d7 the 5% community-pool scenario \u00d7 your ' +
        pct(f.pro_rata_share, 4) + ' pro-rata share of TVL. Net EV subtracts gas and a 5%-a-year opportunity cost on the capital. ' +
        'At retail size against a whole protocol\u2019s TVL the share is tiny and most verdicts are honestly negative — ' +
        'sort the board by NET $/H to find the few positive edges.</p>' +
      '<h3>FARM PLAN — ' + r.farm_steps.length + ' STEPS</h3>' +
      '<ol class="steps">' + r.farm_steps.map(function (st) { return '<li>' + esc(st) + '</li>'; }).join('') + '</ol>' +
      '<p class="note">Costs and durations are the plan\u2019s own estimates, in the open. The protocol records no token in the snapshot; that is DefiLlama\u2019s record, not proof none exists.</p>';
    $('detail').hidden = false;
    $('scrim').hidden = false;
    $('d-close').addEventListener('click', closeDetail);
    $('detail').scrollTop = 0;
  }
  function closeDetail() { $('detail').hidden = true; $('scrim').hidden = true; }
  $('scrim').addEventListener('click', closeDetail);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeDetail(); });

  // — deterministic staging for the handed-in screenshots —
  var params = new URLSearchParams(window.location.search);
  render();
  if (params.get('shot') === 'filtered') {
    state.tier = 'positive';
    state.sort = 'nethour';
    $('f-sort').value = 'nethour';
    Array.prototype.forEach.call($('chips').children, function (c) {
      c.classList.toggle('on', c.getAttribute('data-tier') === 'positive');
    });
    render();
  } else if (params.get('shot') === 'detail') {
    openDetail(params.get('slug') || byNet[0].slug);
  }
})();
