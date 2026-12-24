/* SkyPass extras — Daily Signal, Pass Card Album, All-Game Rankings,
   and Live Plaza events (Party Time / Speed Mode / MLG MODE). */
(function () {
  'use strict';

  var EXTRAS_KEY = 'skypass-extras-v1';
  var EVENTS_URL = '/api/events/state';
  var RANKINGS_URL = '/api/rankings';
  var GAME_TABS = [
    { id: 'overall', name: 'Overall' },
    { id: 'galaxy', name: 'Galaxy Force' },
    { id: 'prism', name: 'Prism Quest' },
    { id: 'bubble', name: 'Bubble Swap' },
    { id: 'race', name: 'Aero Racers' },
    { id: 'market', name: 'Aero Exchange' },
    { id: 'prism-dash', name: 'Prism Dash' },
    { id: 'sky-volley', name: 'Sky Volley' },
    { id: 'vault-heist', name: 'Vault Heist' },
    { id: 'ring-rumble', name: 'Ring Rumble' },
    { id: 'signal-sync', name: 'Signal Sync' }
  ];
  var EVENT_DEFS = {
    party: { name: 'Party Time', detail: '2× Play Coins', icon: '🎉', music: 'eventParty', cls: 'sp-party' },
    speed: { name: 'Speed Mode', detail: 'Fast plaza + shorter timers', icon: '⚡', music: 'eventSpeed', cls: 'sp-speed' },
    mlg:   { name: 'MLG MODE',  detail: 'Full MLG map • 360 noscope on loop', icon: '💥', music: 'eventMlg', cls: 'sp-mlg' }
  };
  // 30-minute rotation; Party Time is first, each event lasts 5 min, 5 min gap after each event.
  var PHASES = [
    { type: 'gap', next: 'party', min: 5 },
    { type: 'event', event: 'party', min: 5 },
    { type: 'gap', next: 'speed', min: 5 },
    { type: 'event', event: 'speed', min: 5 },
    { type: 'gap', next: 'mlg', min: 5 },
    { type: 'event', event: 'mlg', min: 5 }
  ];
  var DEFAULT_EPOCH = Date.UTC(2026, 11, 24, 0, 0, 0);

  var state = {
    epoch: DEFAULT_EPOCH,
    event: null,
    nextEvent: 'party',
    secondsLeft: 0,
    lastAnnounced: '',
    cdToastDone: false,
    lastMusic: '',
    rankings: null,
    rankingsAt: 0,
    modalTab: 'daily',
    rankTab: 'overall',
    albumTab: 'buddies',
    lastStats: { passed: 0, scores: '', wins: '', chatSeen: 0 },
    fullEventKey: '',
    toastTimer: null,
    ownerIds: null,        // { discordId: 1 } from /api/rankings
    ownerNames: null,      // { lowercaseName: 1 } owners currently in the plaza
    syncPlayers: null      // last /api/plaza/sync players snapshot
  };

  function core() { return window.__SP_CORE || null; }
  function fmtTime(sec) {
    sec = Math.max(0, Math.ceil(sec || 0));
    var m = Math.floor(sec / 60), s = sec % 60;
    return m + ':' + (s < 10 ? '0' : '') + s;
  }
  function todayUTC() { return new Date().toISOString().slice(0, 10); }
  function yesterdayUTC() { return new Date(Date.now() - 86400000).toISOString().slice(0, 10); }
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function loadExtras() {
    try { return JSON.parse(localStorage.getItem(EXTRAS_KEY) || 'null') || {}; }
    catch (e) { return {}; }
  }
  function saveExtras(d) {
    try { localStorage.setItem(EXTRAS_KEY, JSON.stringify(d)); } catch (e) {}
  }
  function daily() {
    var d = loadExtras();
    var day = todayUTC();
    if (d.day !== day) {
      d.streak = d.lastClaim === yesterdayUTC() ? Math.min(14, (d.streak || 0) + 1) : 1;
      d.day = day;
      d.claimed = false;
      d.quests = { swap: false, game: false, chat: false };
      saveExtras(d);
    }
    return d;
  }
  function toast(msg, theme) {
    var el = document.getElementById('sp-toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('sp-theme-party', 'sp-theme-speed', 'sp-theme-mlg');
    if (theme) el.classList.add('sp-theme-' + theme);
    el.classList.add('sp-show');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () { el.classList.remove('sp-show'); }, 3200);
  }
  function plazaActive() {
    var screen = document.getElementById('plaza-screen');
    return !!(screen && screen.classList.contains('active'));
  }
  function isLivePlaza() {
    var c = core();
    if (c && typeof c.getPlaza === 'function') {
      var screen = document.getElementById('plaza-screen');
      return c.getPlaza() === 'online' && !!screen && screen.classList.contains('active');
    }
    var tab = document.querySelector('#plaza-switch .plaza-tab.on');
    return !!tab && tab.dataset.plaza === 'online';
  }

  function isGuestUser() {
    var c = core();
    return !!(c && c.isGuest && c.isGuest());
  }

  /* ---------- Coin rewards (Discord sign-in only; guests never get coins) ----------
     onceKey makes an award one-shot forever: the same key is never paid twice,
     no matter how often the page reloads or the trigger re-fires. */
  function pruneAwarded(d) {
    var aw = d.awarded || {};
    var keys = Object.keys(aw);
    if (keys.length <= 240) return;
    var keep = {};
    var today = todayUTC();
    var cyc = Math.floor((Date.now() - state.epoch) / (30 * 60000));
    keys.forEach(function (k) {
      if (k.indexOf('evt:') === 0) {
        var c = Number(k.split(':')[2]);
        if (cyc - c < 4) keep[k] = 1;
      } else if (k.indexOf(today) !== -1) {
        keep[k] = 1;
      }
    });
    d.awarded = keep;
  }
  function awardCoins(base, reason, onceKey) {
    var c = core(), st = c && c.getState && c.getState();
    if (!st || isGuestUser()) return false;
    if (onceKey) {
      var d0 = loadExtras();
      d0.awarded = d0.awarded || {};
      if (d0.awarded[onceKey]) return false;   // already given — never again
      d0.awarded[onceKey] = 1;
      pruneAwarded(d0);
      saveExtras(d0);
    }
    var mult = state.event === 'party' && isLivePlaza() ? 2 : 1;
    var amount = Math.max(1, Math.round(base * mult));
    st.playCoins = Math.max(0, Math.min(9999, (Number(st.playCoins) || 0) + amount));
    try {
      if (c.saveRemote) c.saveRemote(st).catch(function () {});
    } catch (e) {}
    var pill = document.getElementById('coin-pill');
    if (pill) {
      var n = parseInt((pill.textContent || '').replace(/[^0-9]/g, ''), 10);
      if (!isNaN(n)) pill.textContent = pill.textContent.replace(String(n), String(Math.min(9999, n + amount)));
    }
    toast('+' + amount + ' Play Coins' + (mult > 1 ? ' (Party Time 2×!)' : '') + (reason ? ' — ' + reason : ''));
    return true;
  }

  /* ---------- Event schedule ---------- */
  function computePhase(nowMs) {
    var cycle = 30 * 60000;
    var elapsed = ((nowMs - state.epoch) % cycle + cycle) % cycle;
    var acc = 0;
    for (var i = 0; i < PHASES.length; i++) {
      var ph = PHASES[i], end = acc + ph.min * 60000;
      if (elapsed < end) {
        return { type: ph.type, event: ph.event || null, next: ph.next || ph.event,
                 left: Math.ceil((end - elapsed) / 1000) };
      }
      acc = end;
    }
    return { type: 'gap', event: null, next: 'party', left: 300 };
  }
  function applyEvents(phase) {
    var prevEvent = state.event;
    var cycle = Math.floor((Date.now() - state.epoch) / (30 * 60000));
    state.event = phase.event;
    state.nextEvent = phase.next;
    state.secondsLeft = phase.left;

    var banner = document.getElementById('sp-event-banner');
    var plazaOn = plazaActive();
    var live = isLivePlaza();
    var guest = isGuestUser();
    var def = phase.event ? EVENT_DEFS[phase.event] : null;
    var nextDef = EVENT_DEFS[phase.next];

    // 15 Play Coins for finishing a full event in the Live Plaza (Discord sign-in only).
    if (prevEvent && !phase.event && state.fullEventKey === prevEvent + ':' + cycle && live && !guest) {
      awardCoins(15, EVENT_DEFS[prevEvent].name + ' completed', 'evt:' + prevEvent + ':' + cycle);
    }
    if (def && live) state.fullEventKey = phase.event + ':' + cycle;
    if (!def) state.fullEventKey = '';

    if (banner) {
      var detail = def ? def.detail : '';
      if (def && guest && phase.event === 'party') detail = 'sign in for 2× Play Coins';
      var label = def
        ? def.icon + ' ' + def.name + ' is ACTIVE — ' + detail + ' • ' + fmtTime(phase.left) + ' left'
        : '⏱ ' + nextDef.name + ' in ' + fmtTime(phase.left);
      banner.querySelector('.sp-banner-text').textContent = label;
      banner.classList.remove('sp-theme-party', 'sp-theme-speed', 'sp-theme-mlg');
      var themeKey = def ? phase.event : (phase.left <= 60 ? phase.next : null);
      if (themeKey) banner.classList.add('sp-theme-' + themeKey);
      // Event clocks live in the plaza only — never over menus or sign-in.
      //  * regular plaza: only the final 15-second countdown
      //  * Live Plaza: the active event + gap countdown, but never the last 15s timer
      var show = false;
      if (plazaOn) {
        if (def) show = live;
        else if (live) show = phase.left > 15;
        else show = phase.left <= 15;
      }
      banner.style.display = show ? 'flex' : 'none';
    }

    var key = (def ? 'start:' + phase.event : 'gap:' + phase.next) + ':' + cycle;
    if (key !== state.lastAnnounced) {
      state.lastAnnounced = key;
      state.cdToastDone = false;
      // Event-start toast: Live Plaza only (plaza chat + Discord cover the rest).
      if (def && live && plazaOn) toast(def.icon + ' ' + def.name + ' is active! ' + def.detail, phase.event);
    }
    // One single 15-second countdown toast, regular plaza only — no per-second spam,
    // no 1-minute warning, nothing at all in the Live Plaza.
    if (!def && !live && plazaOn && phase.left <= 15 && phase.left > 0 && !state.cdToastDone) {
      state.cdToastDone = true;
      var cd = EVENT_DEFS[phase.next];
      toast('⏱ ' + cd.icon + ' ' + cd.name + ' in ' + phase.left + ' seconds!', phase.next);
    }

    // Event visuals apply ONLY inside the plaza; music/effects are only managed
    // while the plaza screen is up so a minigame's own track is never overridden.
    var activeCls = live && def ? def.cls : '';
    ['sp-party', 'sp-speed', 'sp-mlg'].forEach(function (cls) {
      document.body.classList.toggle(cls, activeCls === cls);
    });
    var c = core();
    if (c && c.setEffects) {
      if (plazaOn) c.setEffects(live && phase.event === 'speed' ? 5 : 1,
                                live && phase.event === 'speed' ? 2 : 1);
      else c.setEffects(1, 1);
    }

    if (!plazaOn) {
      state.lastMusic = '';   // re-assert the right track on return to the plaza
    } else {
      var musicKey = live && def ? def.music : (live ? 'live' : 'plaza');
      if (c && c.music && musicKey !== state.lastMusic) {
        state.lastMusic = musicKey;
        try { c.music(musicKey); } catch (e) {}
      }
      var canvas = document.getElementById('plaza-canvas');
      if (canvas) canvas.dataset.environment = live && phase.event === 'mlg' ? 'mlg-360-arena' : (live ? 'live' : '');
    }
  }
  function pollEvents() {
    fetch(EVENTS_URL, { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (d && typeof d.epoch_ms === 'number') state.epoch = d.epoch_ms;
        applyEvents(computePhase(Date.now()));
      })
      .catch(function () { applyEvents(computePhase(Date.now())); });
  }

  /* ---------- Owner hammer (Discord role "The Sky Owner") ---------- */
  function setOwners(list) {
    if (!Array.isArray(list)) return;
    var ids = {};
    list.forEach(function (id) { if (id) ids[String(id)] = 1; });
    state.ownerIds = ids;
    rebuildOwnerNames();
  }
  function rebuildOwnerNames() {
    var names = {};
    var ids = state.ownerIds;
    if (ids && Object.keys(ids).length && state.syncPlayers) {
      state.syncPlayers.forEach(function (p) {
        if (p && p.discordId && ids[String(p.discordId)]) {
          var n = String(p.name || '').trim().toLowerCase();
          if (n) names[n] = 1;
        }
      });
    }
    state.ownerNames = names;
  }
  function isOwnerName(name) {
    if (!name || !state.ownerIds || !Object.keys(state.ownerIds).length) return false;
    var n = String(name).replace(/\s*🔨\s*$/, '').trim().toLowerCase();
    if (!n) return false;
    if (state.ownerNames && state.ownerNames[n]) return true;
    // the local player: profile id is the Discord id when signed in
    var st = core() && core.getState && core.getState();
    if (st && st.profile && state.ownerIds[String(st.profile.id || '')] &&
        String(st.profile.name || '').trim().toLowerCase() === n) return true;
    return false;
  }
  function ownerMark(id) {
    if (id && state.ownerIds && state.ownerIds[String(id)]) return ' 🔨';
    return '';
  }
  function hammerSpan() {
    var s = document.createElement('span');
    s.className = 'sp-hammer';
    s.textContent = ' 🔨';
    return s;
  }
  function applyHammers() {
    if (!state.ownerIds || !Object.keys(state.ownerIds).length) return;
    // Plaza name-pills (the game rewrites textContent every frame — re-append instantly)
    var layer = document.getElementById('tag-layer');
    if (layer) {
      layer.querySelectorAll('[data-tag]').forEach(function (pill) {
        var has = pill.querySelector('.sp-hammer');
        if (isOwnerName(pill.textContent)) { if (!has) pill.appendChild(hammerSpan()); }
        else if (has) has.remove();
      });
    }
    // Plaza chat rows: <p><b>Name</b> text</p>
    var log = document.getElementById('plaza-chat-log');
    if (log) {
      log.querySelectorAll('p > b').forEach(function (b) {
        var has = b.querySelector('.sp-hammer');
        if (isOwnerName(b.textContent)) { if (!has) b.appendChild(hammerSpan()); }
        else if (has) has.remove();
      });
    }
  }
  function attachHammerObservers() {
    if (state.hammerObserved) return;
    var layer = document.getElementById('tag-layer');
    var log = document.getElementById('plaza-chat-log');
    if (!layer || !log) return;
    state.hammerObserved = true;
    var obs = new MutationObserver(function () { applyHammers(); });
    obs.observe(layer, { childList: true, subtree: true, characterData: true });
    obs.observe(log, { childList: true, subtree: true });
  }

  /* ---------- Rankings & rarity ---------- */
  function pollRankings() {
    return fetch(RANKINGS_URL, { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (d && d.games) { state.rankings = d; state.rankingsAt = Date.now(); }
        if (d) setOwners(d.owners);
        return d;
      })
      .catch(function () { return null; });
  }
  function playerNumbers(p) {
    var scores = p.scores || {}, wins = p.wins || {};
    var skill = 0;
    Object.keys(scores).forEach(function (k) { skill += Number(scores[k]) || 0; });
    Object.keys(wins).forEach(function (k) { skill += (Number(wins[k]) || 0) * 50; });
    if (Number(p.skill)) skill = Number(p.skill);
    var social = Number(p.passed_count != null ? p.passed_count : (p.passed ? p.passed.length : (p.friends || 0))) || 0;
    return { social: social, skill: skill, rating: Math.round(social * 25 + skill / 8) };
  }
  var TIERS = [
    { name: 'Common', min: 60 }, { name: 'Uncommon', min: 160 },
    { name: 'Rare', min: 320 }, { name: 'Epic', min: 650 },
    { name: 'Legendary', min: 1100 }, { name: 'Mythic', min: 1800 }
  ];
  function tierFor(rating) {
    var t = 'Common';
    for (var i = 0; i < TIERS.length; i++) if (rating >= TIERS[i].min) t = TIERS[i].name;
    return t;
  }
  function tierBadge(tier) {
    return '<span class="sp-rarity sp-rarity-' + tier.toLowerCase() + '">' + esc(tier) + '</span>';
  }
  function overallList() {
    var r = state.rankings && state.rankings.games && (state.rankings.games.overall || state.rankings.games.Overall);
    return Array.isArray(r) ? r : [];
  }
  function enrichPlayer(entry) {
    var nums = playerNumbers(entry);
    var tier = entry.rarity || tierFor(nums.rating);
    return { name: entry.name || entry.username || entry.global_name || 'Player',
             id: entry.discord_id || entry.id || '', social: nums.social,
             skill: nums.skill, rating: nums.rating, tier: tier };
  }
  function myStats() {
    var st = core() && core.getState && core.getState();
    if (!st) return { social: 0, skill: 0, rating: 0, tier: 'Common' };
    var n = playerNumbers(st);
    var list = overallList(), me = null;
    var myName = (st.profile && st.profile.name) || '';
    for (var i = 0; i < list.length; i++) {
      var p = enrichPlayer(list[i]);
      if (p.name === myName || (p.id && p.id === st.profile.id)) { me = p; break; }
    }
    return me || { social: n.social, skill: n.skill, rating: n.rating, tier: tierFor(n.rating) };
  }

  /* ---------- Daily Signal ---------- */
  function questProgress(force) {
    var st = core() && core.getState && core.getState();
    if (!st) return;
    var d = daily();
    var passed = (st.passed || []).length;
    var scores = JSON.stringify(st.scores || {});
    var wins = JSON.stringify(st.wins || {});
    var changed = false;
    if (state.lastStats.passed && passed > state.lastStats.passed && !d.quests.swap) {
      d.quests.swap = true; changed = true;
      if (!isGuestUser()) awardCoins(3, 'Daily Quest: Swap a Pass', 'q:swap:' + todayUTC());
    }
    if (state.lastStats.scores && (scores !== state.lastStats.scores || wins !== state.lastStats.wins) && !d.quests.game) {
      d.quests.game = true; changed = true;
      if (!isGuestUser()) awardCoins(3, 'Daily Quest: Play a game', 'q:game:' + todayUTC());
    }
    if (changed) saveExtras(d);
    state.lastStats.passed = passed;
    state.lastStats.scores = scores;
    state.lastStats.wins = wins;
    if (force && !state.lastStats.chatSeen) state.lastStats.chatSeen = 1;
  }
  function dailyHTML() {
    var d = daily();
    var bonus = Math.min(10, (d.streak || 1) * 2);
    var q = d.quests || {};
    var guest = isGuestUser();
    return (guest ? '<div class="sp-section"><p class="sp-muted">Guest mode: you can join every event and play everything, but Play Coins (check-in, quests, event rewards, 2× Party Time) require Discord sign-in.</p></div>' : '') +
      '<div class="sp-section"><h3>☀️ Daily Check-In — Day ' + (d.streak || 1) + ' streak</h3>' +
      '<p class="sp-muted">Claim once each day for Play Coins' + (state.event === 'party' ? ' — Party Time doubles it!' : '') + '.</p>' +
      '<div class="sp-row"><span><strong>Daily Signal bonus</strong><br><span class="sp-muted">+' + (5 + bonus) + ' base coins (5 + ' + bonus + ' streak)</span></span>' +
      '<button class="sp-btn sp-gold" id="sp-claim-daily"' + (d.claimed || guest ? ' disabled' : '') + '>' +
      (guest ? 'Sign in for coins' : (d.claimed ? '✅ Claimed' : 'Claim +' + (5 + bonus))) + '</button></div></div>' +
      '<div class="sp-section"><h3>Daily Quests (reset every day)</h3>' +
      '<div class="sp-row"><span>🔄 Swap a Pass Card <span class="sp-muted">+3 coins</span></span><span>' + (q.swap ? '✅ Done' : '0 / 1') + '</span></div>' +
      '<div class="sp-row"><span>🎮 Play any minigame <span class="sp-muted">+3 coins</span></span><span>' + (q.game ? '✅ Done' : '0 / 1') + '</span></div>' +
      '<div class="sp-row"><span>💬 Say hi in the Live Plaza <span class="sp-muted">+2 coins</span></span><span>' + (q.chat ? '✅ Done' : '0 / 1') + '</span></div>' +
      '</div><div class="sp-section"><h3>⏱ Next Live Plaza Event</h3>' +
      '<p class="sp-muted">' + esc(bannerText()) + ' — events happen in the Online Plaza only.</p></div>';
  }
  function bannerText() {
    // No ticking clock inside menus — names only.
    if (state.event) return EVENT_DEFS[state.event].icon + ' ' + EVENT_DEFS[state.event].name + ' is happening now';
    return 'Next up: ' + EVENT_DEFS[state.nextEvent].icon + ' ' + EVENT_DEFS[state.nextEvent].name;
  }

  /* ---------- Album ---------- */
  function albumHTML() {
    var st = core() && core.getState && core.getState();
    var passed = (st && st.passed) || [];
    var me = myStats();
    var byName = {};
    overallList().forEach(function (e) { var p = enrichPlayer(e); byName[p.name.toLowerCase()] = p; });
    var myId = st && st.profile && st.profile.id;
    var html = '<div class="sp-section"><h3>Your Pass Card Rarity</h3>' +
      '<div class="sp-row"><span>' + esc((st && st.profile && st.profile.name) || 'You') + ownerMark(myId) + '<br><span class="sp-muted">Met ' +
      me.social + ' people • Game skill ' + me.skill + ' pts • Rating ' + me.rating + '</span></span>' + tierBadge(me.tier) + '</div>' +
      '<p class="sp-muted">Rarity combines how many people you have passed and how good you are across all games.</p></div>';
    html += '<div class="sp-tabs">' +
      '<button class="sp-tab' + (state.albumTab === 'buddies' ? ' on' : '') + '" data-sp-album="buddies">Collected (' + passed.length + ')</button>' +
      '<button class="sp-tab' + (state.albumTab === 'players' ? ' on' : '') + '" data-sp-album="players">Plaza Players</button></div>';
    if (state.albumTab === 'buddies') {
      if (!passed.length) html += '<p class="sp-empty">No Pass Cards yet — swap passes in the Online Plaza to start your album!</p>';
      else {
        html += '<div class="sp-grid">';
        passed.slice().reverse().forEach(function (b) {
          var p = byName[String(b.name || '').toLowerCase()];
          var tier = p ? p.tier : tierFor(Math.round(me.rating * 0.45 + ((b.piece && b.piece.index) || 0) * 12));
          var social = p ? p.social : '—', skill = p ? p.skill : '—';
          html += '<div class="sp-pass">' + tierBadge(tier) + '<div class="sp-name">' + esc(b.name) + ownerMark(b.id) + '</div>' +
            '<div class="sp-meta">Met ' + social + ' people • Skill ' + skill + '</div>' +
            '<div class="sp-meta">' + esc(b.greeting || '') + '</div></div>';
        });
        html += '</div>';
      }
    } else {
      var list = overallList();
      if (!list.length) html += '<p class="sp-empty">Live rankings will appear once players sign in and sync scores.</p>';
      else {
        html += '<div class="sp-grid">';
        list.forEach(function (e) {
          var p = enrichPlayer(e);
          html += '<div class="sp-pass">' + tierBadge(p.tier) + '<div class="sp-name">' + esc(p.name) + ownerMark(p.id) + '</div>' +
            '<div class="sp-meta">Met ' + p.social + ' people • Skill ' + p.skill + '</div>' +
            '<div class="sp-meta">Rating ' + p.rating + '</div></div>';
        });
        html += '</div>';
      }
    }
    return html;
  }

  /* ---------- Rankings ---------- */
  function rankingsHTML() {
    var games = (state.rankings && state.rankings.games) || {};
    var rows = Array.isArray(games[state.rankTab]) ? games[state.rankTab] : [];
    var html = '<div class="sp-section"><p class="sp-muted">Across ALL minigames — real players only, bots excluded. ' +
      '<button class="sp-hud-btn" id="sp-refresh-ranks" style="float:right">↻ Refresh</button></p></div>' +
      '<div class="sp-tabs">';
    GAME_TABS.forEach(function (g) {
      html += '<button class="sp-tab' + (state.rankTab === g.id ? ' on' : '') + '" data-sp-rank="' + g.id + '">' + esc(g.name) + '</button>';
    });
    html += '</div><div class="sp-section">';
    if (!rows.length) html += '<p class="sp-empty">No ranked players yet for ' + esc(state.rankTab) + '. Play games in the Live Plaza to appear here!</p>';
    else {
      html += '<table class="sp-table"><thead><tr><th>#</th><th>Player</th><th>Score</th><th>Wins</th><th>People</th><th>Rarity</th></tr></thead><tbody>';
      rows.slice(0, 50).forEach(function (e, i) {
        var p = enrichPlayer(e);
        var score = e.score != null ? e.score : (e.total != null ? e.total : p.skill);
        html += '<tr><td>' + (i + 1) + '</td><td><strong>' + esc(p.name) + ownerMark(p.id) + '</strong></td><td>' + esc(score) +
          '</td><td>' + esc(e.wins != null ? e.wins : '—') + '</td><td>' + esc(p.social) + '</td><td>' + tierBadge(p.tier) + '</td></tr>';
      });
      html += '</tbody></table>';
    }
    return html + '</div>';
  }

  /* ---------- Modal ---------- */
  function renderModal() {
    var modal = document.getElementById('sp-modal');
    if (!modal || !modal.classList.contains('sp-open')) return;
    var body = document.getElementById('sp-modal-body');
    var titles = { daily: '☀️ Daily Signal', album: '🃏 Pass Card Album', ranks: '🏆 Plaza Rankings' };
    document.getElementById('sp-modal-title').textContent = titles[state.modalTab] || 'SkyPass';
    if (state.modalTab === 'daily') body.innerHTML = dailyHTML();
    else if (state.modalTab === 'album') body.innerHTML = albumHTML();
    else body.innerHTML = rankingsHTML();
    bindModal();
  }
  function openModal(tab) {
    state.modalTab = tab || 'daily';
    var modal = document.getElementById('sp-modal');
    modal.classList.add('sp-open');
    renderModal();
  }
  function closeModal() { document.getElementById('sp-modal').classList.remove('sp-open'); }
  function bindModal() {
    var body = document.getElementById('sp-modal-body');
    var claim = body.querySelector('#sp-claim-daily');
    if (claim) claim.onclick = function () {
      var d = daily();
      if (d.claimed || isGuestUser()) return;
      d.claimed = true; saveExtras(d);
      awardCoins(5 + Math.min(10, (d.streak || 1) * 2), 'Daily Signal', 'daily:' + todayUTC());
      renderModal();
    };
    var refresh = body.querySelector('#sp-refresh-ranks');
    if (refresh) refresh.onclick = function () { pollRankings().then(renderModal); };
    body.querySelectorAll('[data-sp-rank]').forEach(function (b) {
      b.onclick = function () { state.rankTab = b.dataset.spRank; renderModal(); };
    });
    body.querySelectorAll('[data-sp-album]').forEach(function (b) {
      b.onclick = function () { state.albumTab = b.dataset.spAlbum; renderModal(); };
    });
  }

  /* ---------- Hooks into the existing game ---------- */
  var origFetch = window.fetch;
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    if (url.indexOf('/api/plaza/chat') !== -1 && init && init.method && init.method.toUpperCase() === 'POST') {
      var d = daily();
      if (!d.quests.chat) {
        d.quests.chat = true; saveExtras(d);
        awardCoins(2, 'Daily Quest: Say hi', 'q:chat:' + todayUTC());
      }
    }
    if (url.indexOf('/api/plaza/sync') !== -1) {
      return origFetch.apply(this, arguments).then(function (r) {
        if (r.ok) r.clone().json().then(function (j) {
          if (j && Array.isArray(j.players)) { state.syncPlayers = j.players; rebuildOwnerNames(); }
        }).catch(function () {});
        return r;
      });
    }
    if (url.indexOf(EVENTS_URL) !== -1 || url.indexOf(RANKINGS_URL) !== -1) {
      return origFetch.apply(this, arguments).then(function (r) {
        if (r.ok && url.indexOf(RANKINGS_URL) !== -1) {
          r.clone().json().then(function (j) {
            if (j && j.games) { state.rankings = j; state.rankingsAt = Date.now(); }
            if (j) setOwners(j.owners);
          }).catch(function () {});
        }
        return r;
      });
    }
    return origFetch.apply(this, arguments);
  };

  function ensureDOM() {
    if (!document.getElementById('sp-event-banner')) {
      var banner = document.createElement('div');
      banner.id = 'sp-event-banner';
      banner.innerHTML = '<span class="sp-banner-dot"></span><span class="sp-banner-text"></span>';
      document.body.appendChild(banner);
      var fx = document.createElement('div'); fx.id = 'sp-fx'; document.body.appendChild(fx);
      for (var i = 0; i < 26; i++) {
        var p = document.createElement('span'); p.className = 'sp-confetti';
        p.style.left = ((i * 37) % 100) + '%';
        p.style.background = ['#ff6fa8', '#ffd447', '#55d6ff', '#8bf06a', '#c48bff'][i % 5];
        p.style.animationDelay = ((i % 9) * 0.4) + 's';
        p.style.animationDuration = (3 + (i % 4) * 0.6) + 's';
        fx.appendChild(p);
      }
      var toastEl = document.createElement('div'); toastEl.id = 'sp-toast'; toastEl.className = 'sp-toast'; document.body.appendChild(toastEl);
      var modal = document.createElement('div'); modal.id = 'sp-modal';
      modal.innerHTML = '<div class="sp-card"><div class="sp-card-head"><h2 id="sp-modal-title">SkyPass</h2>' +
        '<button class="sp-close" id="sp-modal-close" type="button">×</button></div>' +
        '<div class="sp-tabs"><button class="sp-tab" data-sp-tab="daily">☀️ Daily</button>' +
        '<button class="sp-tab" data-sp-tab="album">🃏 Album</button>' +
        '<button class="sp-tab" data-sp-tab="ranks">🏆 Rankings</button></div>' +
        '<div id="sp-modal-body"></div></div>';
      document.body.appendChild(modal);
      modal.querySelector('#sp-modal-close').onclick = closeModal;
      modal.onclick = function (e) { if (e.target === modal) closeModal(); };
      modal.querySelectorAll('[data-sp-tab]').forEach(function (b) {
        b.onclick = function () { state.modalTab = b.dataset.spTab; renderModal(); };
      });
    }
    // HUD buttons live inside the top-left #plaza-switch pill: always visible in the
    // plaza, away from the coin/mute pills at top-right and the event banner.
    var row = document.getElementById('sp-hud-row');
    var mount = document.getElementById('plaza-switch') || document.getElementById('plaza-hud');
    if (mount) {
      if (!row) {
        row = document.createElement('div'); row.id = 'sp-hud-row'; row.className = 'sp-hud-row';
        row.innerHTML = '<button class="sp-hud-btn" data-sp-open="daily" type="button">☀️ Daily</button>' +
          '<button class="sp-hud-btn" data-sp-open="album" type="button">🃏 Album</button>' +
          '<button class="sp-hud-btn" data-sp-open="ranks" type="button">🏆 Ranks</button>';
        mount.appendChild(row);
        row.querySelectorAll('[data-sp-open]').forEach(function (b) {
          b.onclick = function () { openModal(b.dataset.spOpen); };
        });
      } else if (row.parentNode !== mount) {
        mount.appendChild(row);
      }
    }
    attachHammerObservers();
  }

  function init() {
    ensureDOM();
    var observer = new MutationObserver(function () { ensureDOM(); });
    observer.observe(document.body, { childList: true, subtree: true });
    pollEvents();
    pollRankings();
    setInterval(pollEvents, 10000);
    setInterval(pollRankings, 60000);
    setInterval(function () {
      ensureDOM();
      questProgress();
      applyEvents(computePhase(Date.now()));
      applyHammers();
    }, 1000);
    setInterval(function () {
      renderModal();
      var tabs = document.querySelectorAll('#sp-modal .sp-tabs [data-sp-tab]');
      tabs.forEach(function (t) { t.classList.toggle('on', t.dataset.spTab === state.modalTab); });
    }, 5000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
