/* ============================================================
   Engflix — app logic
   - YouTube IFrame Player API + <video> local file mode
   - real-time bilingual subtitle sync, loop, speed, word tap sheet
   - SRS review (1d → 3d → 7d), vocab book, quiz
   ============================================================ */
(function () {
  'use strict';

  /* ---------------- constants & utils ---------------- */
  const DATA = window.ENGFLIX_DATA || { courses: [], glossary: {} };
  const BUILTIN = Array.isArray(DATA.courses) ? DATA.courses : [];
  const GLOSSARY = DATA.glossary || {};

  const EXTRA_GLOSSARY = {
    "i've": "나는 ~해 왔다", "you've": "너는 ~해 왔다", "we've": "우리는 ~해 왔다", "they've": "그들은 ~해 왔다",
    "i'd": "나는 ~할 것이다 / ~했다", "i'm": "나는 ~이다", "you're": "너는 ~이다", "we're": "우리는 ~이다",
    "don't": "~하지 마라", "doesn't": "~하지 않는다", "didn't": "~하지 않았다", "wasn't": "~이 아니었다",
    "isn't": "~이 아니다", "can't": "~할 수 없다", "couldn't": "~할 수 없었다", "won't": "~하지 않을 것이다",
    "wouldn't": "~하지 않을 것이다", "that's": "그것은 ~이다", "here's": "여기 ~가 있다", "there's": "~가 있다",
    "it's": "그것은 ~이다", "you'll": "너는 ~할 것이다", "we'll": "우리는 ~할 것이다", "they'll": "그들은 ~할 것이다",
    "he's": "그는 ~이다 / ~했다", "what's": "무엇이 ~인가", "let's": "~하자",
    "mt": "산 (Mount)", "mr": "~씨", "dr": "박사, 선생", "ok": "좋아, 괜찮아", "ted": "TED (강연 단체)",
    "woz": "워즈 (스티브 워즈니악)", "hodgman": "호지먼 (미국 작가·배우)", "spurlock": "스퍼록 (다큐멘터리 감독)",
    "kilimanjaro": "킬리만자로산", "macintosh": "매킨토시", "pixar": "픽사", "apple": "애플 (회사)"
  };
  const DICT = Object.assign({}, GLOSSARY, EXTRA_GLOSSARY);

  const K = {
    srs: 'engflix.srs.v1',
    progress: 'engflix.progress.v1',
    custom: 'engflix.custom.v1',
    settings: 'engflix.settings.v1',
    stats: 'engflix.stats.v1'
  };
  const DAY = 24 * 60 * 60 * 1000;
  const LEVEL_LABEL = ['1일 단계', '3일 단계', '7일 단계', '완료'];
  const LEVEL_INTERVAL = [1, 3, 7, 30]; // days from current level
  const LEVEL_NAME = ['1일', '3일', '7일', '완료'];

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.prototype.slice.call((root || document).querySelectorAll(sel));

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function escReg(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function fmtTime(sec) {
    sec = Math.max(0, Math.floor(Number(sec) || 0));
    const m = Math.floor(sec / 60), s = sec % 60;
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }
  function fmtDate(ts) {
    const d = new Date(ts);
    return (d.getMonth() + 1) + '월 ' + d.getDate() + '일';
  }
  function ymd(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function todayStr() { return ymd(new Date()); }
  function dayDiff(ts) {
    const a = new Date(); a.setHours(0, 0, 0, 0);
    const b = new Date(ts); b.setHours(0, 0, 0, 0);
    return Math.round((b - a) / DAY);
  }
  function dueLabel(ts) {
    const n = dayDiff(ts);
    if (n <= 0) return '오늘';
    if (n === 1) return '내일';
    return n + '일 뒤 (' + fmtDate(ts) + ')';
  }
  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  /* ---------------- persistent store ---------------- */
  const store = {
    read: function (key, fallback) {
      try {
        const raw = localStorage.getItem(key);
        if (raw == null) return fallback;
        return JSON.parse(raw);
      } catch (e) { return fallback; }
    },
    write: function (key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); return true; }
      catch (e) { return false; }
    }
  };

  /* ---------------- app state ---------------- */
  const state = {
    view: 'home',
    course: null,
    stage: 1,
    mode: 'youtube',
    settings: { speed: 1, loop: false, hideKo: false, hideEn: false, overlay: true },
    activeIdx: -1,
    loopIdx: -1,
    lastPlaying: null,
    scrubbing: false,
    localUrl: null,
    localCourse: null,
    localVideoFile: null,
    localSubFile: null,
    resumeTime: {},
    quiz: null,
    review: null,
    vocabFilter: 'all',
    vocabQuery: '',
    addYt: null,
    sheet: null
  };

  let shadowBuiltFor = null;
  let quizBuiltFor = null;
  let localVideoEl = null;

  /* ---------------- SRS (1일 → 3일 → 7일) ---------------- */
  function getSRS() {
    const v = store.read(K.srs, []);
    return Array.isArray(v) ? v : [];
  }
  function saveSRS(list) { store.write(K.srs, list); updateBadges(); }
  function termKey(s) { return String(s || '').trim().toLowerCase(); }
  function findSRS(term) {
    const k = termKey(term);
    return getSRS().find(function (x) { return x.key === k; });
  }
  function isSaved(term) { return !!findSRS(term); }
  function addToSRS(item) {
    const list = getSRS();
    const key = termKey(item.term);
    if (!key || list.some(function (x) { return x.key === key; })) return false;
    list.push({
      id: 'w_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      key: key,
      term: item.term,
      meaning: item.meaning || '',
      pos: item.pos || '표현',
      example: item.example || '',
      exampleKo: item.exampleKo || '',
      courseId: item.courseId || '',
      courseBadge: item.courseBadge || '',
      level: 0,
      dueAt: Date.now() + DAY, // 첫 복습: 1일 뒤
      savedAt: Date.now(),
      lastReview: null,
      reps: 0,
      lapses: 0
    });
    saveSRS(list);
    return true;
  }
  function removeSRS(id) { saveSRS(getSRS().filter(function (x) { return x.id !== id; })); }
  function reviewAnswer(cardId, known) {
    const list = getSRS();
    const c = list.find(function (x) { return x.id === cardId; });
    if (!c) return null;
    const now = Date.now();
    c.lastReview = now;
    c.reps = (c.reps || 0) + 1;
    if (known) {
      c.level = Math.min(3, (c.level || 0) + 1);
      c.dueAt = now + LEVEL_INTERVAL[c.level] * DAY;
    } else {
      c.level = 0;
      c.dueAt = now + DAY;
      c.lapses = (c.lapses || 0) + 1;
    }
    saveSRS(list);
    return c;
  }
  function dueCards() {
    const now = Date.now();
    return getSRS().filter(function (x) { return x.dueAt <= now; }).sort(function (a, b) { return a.dueAt - b.dueAt; });
  }

  /* ---------------- progress & stats ---------------- */
  function getProgress() {
    const p = store.read(K.progress, null);
    if (!p || typeof p !== 'object') return { courses: {}, lastCourseId: null };
    if (!p.courses) p.courses = {};
    return p;
  }
  function getCourseProgress(id) { return getProgress().courses[id] || {}; }
  function setProgress(courseId, patch) {
    const p = getProgress();
    p.courses[courseId] = Object.assign({}, p.courses[courseId] || {}, patch || {});
    p.lastCourseId = courseId;
    store.write(K.progress, p);
  }
  function getStats() {
    const s = store.read(K.stats, null);
    if (!s || typeof s !== 'object') return { dates: {} };
    if (!s.dates) s.dates = {};
    return s;
  }
  function markStudied() {
    const st = getStats();
    const key = todayStr();
    if (!st.dates[key]) { st.dates[key] = true; store.write(K.stats, st); }
  }
  function streakCount() {
    const st = getStats();
    const d = new Date(); d.setHours(0, 0, 0, 0);
    if (!st.dates[ymd(d)]) d.setDate(d.getDate() - 1);
    let n = 0;
    while (st.dates[ymd(d)]) { n++; d.setDate(d.getDate() - 1); }
    return n;
  }

  /* ---------------- courses ---------------- */
  function getCustomCourses() {
    const v = store.read(K.custom, []);
    return Array.isArray(v) ? v : [];
  }
  function saveCustomCourses(list) { store.write(K.custom, list); }
  function getAllCourses() {
    return BUILTIN.concat(getCustomCourses());
  }
  function getCourse(id) {
    if (state.localCourse && state.localCourse.id === id) return state.localCourse;
    return getAllCourses().find(function (c) { return c.id === id; }) || null;
  }
  function thumbUrl(videoId) { return 'https://i.ytimg.com/vi/' + encodeURIComponent(videoId) + '/hqdefault.jpg'; }
  function nextStageFor(course) {
    const p = getCourseProgress(course.id);
    if (!p.preview) return 1;
    if (!p.shadow) return 2;
    if (!p.quiz) return 3;
    return 2;
  }

  /* ---------------- subtitles parser (.srt / .vtt / 0:16 text) ---------------- */
  function parseTime(str) {
    if (str == null) return null;
    const m = String(str).trim().replace(',', '.').match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:\.(\d{1,3}))?$/);
    if (m) {
      const h = m[1] ? parseInt(m[1], 10) : 0;
      const mi = parseInt(m[2], 10), se = parseInt(m[3], 10);
      const ms = m[4] ? parseInt((m[4] + '000').slice(0, 3), 10) : 0;
      return h * 3600 + mi * 60 + se + ms / 1000;
    }
    const m2 = String(str).trim().replace(',', '.').match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:\.(\d{1,3}))?/);
    if (!m2) return null;
    const h2 = m2[1] ? parseInt(m2[1], 10) : 0;
    return h2 * 3600 + parseInt(m2[2], 10) * 60 + parseInt(m2[3], 10) + (m2[4] ? parseInt((m2[4] + '000').slice(0, 3), 10) / 1000 : 0);
  }
  function hasHangul(s) { return /[\uAC00-\uD7A3\u3131-\u318E]/.test(s); }

  function parseSubtitles(raw) {
    if (!raw || !String(raw).trim()) return [];
    const text = String(raw).replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '');
    const cues = [];
    const blocks = text.split(/\n{2,}/);
    for (let bi = 0; bi < blocks.length; bi++) {
      const b = blocks[bi].trim();
      if (!b || /^WEBVTT/i.test(b) || /^NOTE\b/i.test(b) || /^STYLE\b/i.test(b)) continue;
      const lines = b.split('\n');
      let tIdx = -1;
      for (let i = 0; i < lines.length; i++) { if (lines[i].indexOf('-->') !== -1) { tIdx = i; break; } }
      if (tIdx === -1) continue;
      const tm = lines[tIdx].match(/(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?)\s*-->\s*(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?)/);
      if (!tm) continue;
      const start = parseTime(tm[1]);
      const end = parseTime(tm[2]);
      if (start == null || isNaN(start)) continue;
      const textLines = lines.slice(tIdx + 1)
        .map(function (l) { return l.replace(/<[^>]+>/g, '').replace(/\{\\[^}]+\}/g, '').trim(); })
        .filter(Boolean);
      if (!textLines.length) continue;
      cues.push({ start: start, end: end, textLines: textLines });
    }

    let lines = [];
    if (cues.length) {
      cues.sort(function (a, b) { return a.start - b.start; });
      lines = cues.map(function (c) {
        const enParts = [], koParts = [];
        c.textLines.forEach(function (l) { if (hasHangul(l)) koParts.push(l); else enParts.push(l); });
        return {
          start: c.start, end: c.end,
          en: enParts.join(' ').replace(/\s+/g, ' ').trim(),
          ko: koParts.join(' ').trim()
        };
      });
    } else {
      // “0:16 문장” 형식의 타임스탬프 목록 (같은 시각의 영어·한국어 줄은 자동으로 짝지음)
      const arr = [];
      const re = /^\[?\s*(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?)\s*\]?\s*[-–—:]?\s*(.+)$/;
      text.split('\n').forEach(function (l) {
        const m = l.trim().match(re);
        if (!m) return;
        const t = parseTime(m[1]);
        if (t != null && !isNaN(t)) arr.push({ start: t, text: m[2].trim() });
      });
      if (!arr.length) return [];
      arr.sort(function (a, b) { return a.start - b.start; });
      const grouped = [];
      arr.forEach(function (item) {
        const last = grouped[grouped.length - 1];
        if (last && Math.abs(last.start - item.start) < 0.06) last.parts.push(item.text);
        else grouped.push({ start: item.start, end: null, parts: [item.text] });
      });
      lines = grouped.map(function (g) {
        const enParts = [], koParts = [];
        g.parts.forEach(function (p) { if (hasHangul(p)) koParts.push(p); else enParts.push(p); });
        return { start: g.start, end: g.end, en: enParts.join(' ').trim(), ko: koParts.join(' ').trim() };
      });
    }

    lines = lines.filter(function (l) { return (l.en && l.en.trim()) || (l.ko && l.ko.trim()); });
    if (!lines.length) return [];
    lines.sort(function (a, b) { return a.start - b.start; });

    // end 보정: 다음 줄 시작 전에 끝나도록, 없으면 기본 4초
    for (let i = 0; i < lines.length; i++) {
      const cur = lines[i], next = lines[i + 1];
      if (cur.end == null || isNaN(cur.end) || cur.end <= cur.start) {
        cur.end = next && next.start > cur.start ? next.start : cur.start + 4;
      }
      if (next && cur.end > next.start) cur.end = next.start;
      cur.start = Math.round(cur.start * 100) / 100;
      cur.end = Math.round(cur.end * 100) / 100;
      if (cur.end <= cur.start) cur.end = cur.start + 0.5;
      cur.id = 'l' + (i + 1);
      if (!cur.en) cur.en = '';
      if (!cur.ko) cur.ko = '';
      delete cur.textLines;
    }
    return lines;
  }

  function parseYouTubeId(input) {
    if (!input) return null;
    const s = String(input).trim();
    if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
    let m = s.match(/(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/|live\/|v\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/);
    if (m) return m[1];
    try {
      const u = new URL(s);
      const v = u.searchParams.get('v');
      if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
    } catch (e) { /* ignore */ }
    return null;
  }

  /* ---------------- word tokens ---------------- */
  function termRegexSource(term) {
    return String(term)
      .replace(/[’]/g, "['’]")
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      .replace(/['’]/g, "['’]")
      .replace(/\s+/g, '\\s+');
  }
  function wordTokensHTML(str) {
    let out = '';
    const re = /[A-Za-z]+(?:['’\-][A-Za-z]+)*/g;
    let last = 0, m;
    while ((m = re.exec(str))) {
      if (m.index > last) out += esc(str.slice(last, m.index));
      const w = m[0];
      out += '<button type="button" class="tok word" data-word="' + esc(w.toLowerCase().replace(/’/g, "'")) + '">' + esc(w) + '</button>';
      last = m.index + w.length;
    }
    if (last < str.length) out += esc(str.slice(last));
    return out;
  }
  function renderTokens(text, course) {
    if (!text) return '';
    const terms = (course && course.terms) || [];
    let segs = [{ text: String(text), term: -1 }];
    terms.forEach(function (t, ti) {
      if (!t || !t.term) return;
      const forms = [t.term].concat(Array.isArray(t.forms) ? t.forms : []);
      const pat = forms.map(termRegexSource).filter(Boolean).join('|');
      if (!pat) return;
      const next = [];
      segs.forEach(function (s) {
        if (s.term !== -1) { next.push(s); return; }
        let re;
        try { re = new RegExp(pat, 'ig'); } catch (e) { next.push(s); return; }
        let last = 0, m, found = false;
        while ((m = re.exec(s.text))) {
          if (m[0].length === 0) { re.lastIndex++; continue; }
          const before = s.text[m.index - 1] || ' ';
          const after = s.text[m.index + m[0].length] || ' ';
          if (/[A-Za-z0-9]/.test(before) || /[A-Za-z0-9]/.test(after)) continue;
          found = true;
          if (m.index > last) next.push({ text: s.text.slice(last, m.index), term: -1 });
          next.push({ text: m[0], term: ti });
          last = m.index + m[0].length;
        }
        if (!found) { next.push(s); return; }
        if (last < s.text.length) next.push({ text: s.text.slice(last), term: -1 });
      });
      segs = next;
    });
    let html = '';
    segs.forEach(function (s) {
      if (s.term !== -1) {
        html += '<button type="button" class="tok term" data-term="' + s.term + '">' + esc(s.text) + '</button>';
      } else {
        html += wordTokensHTML(s.text);
      }
    });
    return html;
  }
  function lookupWord(word, course) {
    const w = String(word || '').toLowerCase().replace(/’/g, "'");
    if (!w) return null;
    const terms = (course && course.terms) || [];
    for (let i = 0; i < terms.length; i++) {
      const t = terms[i];
      const parts = String(t.term).toLowerCase().replace(/’/g, "'").split(/[^a-z']+/).filter(Boolean);
      if (parts.indexOf(w) !== -1) return { meaning: t.meaning, pos: t.pos || '표현', term: t };
    }
    if (DICT[w]) return { meaning: DICT[w], pos: '단어' };
    const cands = [];
    if (/ies$/.test(w)) cands.push(w.slice(0, -3) + 'y');
    if (/es$/.test(w)) cands.push(w.slice(0, -2));
    if (/s$/.test(w)) cands.push(w.slice(0, -1));
    if (/ed$/.test(w)) { cands.push(w.slice(0, -2)); cands.push(w.slice(0, -1)); }
    if (/ing$/.test(w)) { cands.push(w.slice(0, -3)); cands.push(w.slice(0, -3) + 'e'); }
    if (/ly$/.test(w)) cands.push(w.slice(0, -2));
    if (/er$/.test(w)) { cands.push(w.slice(0, -2)); cands.push(w.slice(0, -1)); }
    if (/est$/.test(w)) cands.push(w.slice(0, -3));
    if (/n't$/.test(w)) cands.push(w.slice(0, -(w.indexOf("n") + 1)));
    for (let i = 0; i < cands.length; i++) if (DICT[cands[i]]) return { meaning: DICT[cands[i]], pos: '단어' };
    return null;
  }

  /* ---------------- YouTube IFrame Player ---------------- */
  let ytPlayer = null;
  let ytIframe = null;
  let ytPlayerReady = false;
  let ytCurrentVideo = null;
  let ytReadyTimer = null;
  let ytPending = null;

  function destroyYT() {
    if (ytPlayer) {
      try { ytPlayer.destroy(); } catch (e) { /* ignore */ }
    }
    ytPlayer = null; ytIframe = null; ytPlayerReady = false; ytCurrentVideo = null;
    const host = document.getElementById('ytHostSlot');
    if (host) host.innerHTML = '';
    clearTimeout(ytReadyTimer);
  }

  function ensureYT(videoId, startAt, autoplay) {
    const host = document.getElementById('ytHostSlot');
    if (!host) return;
    hidePlayerMsg();
    ytPending = { videoId: videoId, startAt: startAt || 0, autoplay: !!autoplay };
    if (ytPlayer) return; // 한 코스 안에서는 같은 플레이어를 계속 사용
    if (window.__ytReady && window.YT && window.YT.Player) { createYTPlayer(); return; }
    if (!window.__ytLoadingHooked) {
      window.__ytLoadingHooked = true;
    }
    window.__ytQueue.push(createYTPlayer);
    clearTimeout(ytReadyTimer);
    ytReadyTimer = setTimeout(function () {
      if (!ytPlayerReady) {
        showPlayerMsg('유튜브 플레이어를 불러오지 못했어요. 네트워크를 확인해 주세요.<br><a href="https://www.youtube.com/watch?v=' + encodeURIComponent(videoId) + '" target="_blank" rel="noopener">YouTube에서 직접 보기 ↗</a>');
      }
    }, 9000);
  }

  function createYTPlayer() {
    if (ytPlayer) return;
    const host = document.getElementById('ytHostSlot');
    if (!host) return;
    if (!(window.YT && window.YT.Player)) {
      // API 스크립트가 늦게 도착한 경우 한 번 더 대기
      window.__ytQueue.push(createYTPlayer);
      return;
    }
    const p = ytPending || {};
    host.innerHTML = '';
    const mount = document.createElement('div');
    mount.style.cssText = 'position:absolute;inset:0;width:100%;height:100%';
    host.appendChild(mount);
    try {
      ytPlayer = new window.YT.Player(mount, {
        width: '100%',
        height: '100%',
        videoId: p.videoId,
        playerVars: {
          autoplay: p.autoplay ? 1 : 0,
          playsinline: 1,
          rel: 0,
          modestbranding: 1,
          controls: 0,
          disablekb: 1,
          iv_load_policy: 3,
          fs: 1,
          start: Math.max(0, Math.floor(p.startAt || 0)),
          origin: location.origin && location.origin !== 'null' ? location.origin : undefined
        },
        events: {
          onReady: function () {
            ytPlayerReady = true;
            ytCurrentVideo = p.videoId;
            try { ytIframe = ytPlayer.getIframe(); } catch (e) { ytIframe = null; }
            clearTimeout(ytReadyTimer);
            hidePlayerMsg();
            try { ytPlayer.setPlaybackRate(state.settings.speed); } catch (e) { /* ignore */ }
            if (p.autoplay) { try { ytPlayer.playVideo(); } catch (e) { /* ignore */ } }
            tick();
          },
          onStateChange: function (ev) {
            if (ev.data === 1) { // playing
              updatePlayIcon(true);
              markStudied();
              if (Number(state.settings.speed) !== 1) { try { ytPlayer.setPlaybackRate(state.settings.speed); } catch (e) { /* ignore */ } }
            } else if (ev.data === 2 || ev.data === 0) {
              updatePlayIcon(false);
            }
          },
          onError: function () {
            const vid = (state.course && state.course.videoId) || p.videoId || '';
            showPlayerMsg('이 영상은 지금 여기서 재생할 수 없어요. (YouTube 로그인 확인이 필요하거나 임베드 재생이 제한된 영상일 수 있어요)<br><a href="https://www.youtube.com/watch?v=' + encodeURIComponent(vid) + '" target="_blank" rel="noopener">YouTube에서 직접 보기 ↗</a>');
          }
        }
      });
    } catch (e) {
      console.error(e);
      showPlayerMsg('유튜브 플레이어를 시작하지 못했어요. 페이지를 새로고침해 주세요.');
    }
  }

  function showPlayerMsg(html) {
    const msg = document.getElementById('playerMsg');
    if (!msg) return;
    msg.innerHTML = html;
    msg.hidden = false;
  }
  function hidePlayerMsg() {
    const msg = document.getElementById('playerMsg');
    if (msg) msg.hidden = true;
  }

  /* ---------------- player adapter (YouTube | <video>) ---------------- */
  function plPlaying() {
    if (state.mode === 'local') return !!(localVideoEl && !localVideoEl.paused && !localVideoEl.ended);
    if (ytPlayer && ytPlayerReady) { try { return ytPlayer.getPlayerState() === 1; } catch (e) { return false; } }
    return false;
  }
  function plTime() {
    if (state.mode === 'local') return (localVideoEl && isFinite(localVideoEl.currentTime)) ? localVideoEl.currentTime : 0;
    if (ytPlayer && ytPlayerReady) { try { const t = ytPlayer.getCurrentTime(); return isFinite(t) ? t : 0; } catch (e) { return 0; } }
    return 0;
  }
  function plDuration() {
    if (state.mode === 'local') return (localVideoEl && isFinite(localVideoEl.duration)) ? localVideoEl.duration : 0;
    if (ytPlayer && ytPlayerReady) { try { const d = ytPlayer.getDuration(); return isFinite(d) ? d : 0; } catch (e) { return 0; } }
    return 0;
  }
  function plPlay() {
    if (state.mode === 'local') {
      if (localVideoEl) { const pr = localVideoEl.play(); if (pr && pr.catch) pr.catch(function () {}); }
    } else if (ytPlayer && ytPlayerReady) {
      try { ytPlayer.playVideo(); } catch (e) { /* ignore */ }
    }
  }
  function plPause() {
    if (state.mode === 'local') {
      if (localVideoEl) { try { localVideoEl.pause(); } catch (e) { /* ignore */ } }
    } else if (ytPlayer && ytPlayerReady) {
      try { ytPlayer.pauseVideo(); } catch (e) { /* ignore */ }
    }
  }
  function plSeek(t) {
    t = Math.max(0, Number(t) || 0);
    if (state.mode === 'local') {
      if (localVideoEl) { localVideoEl.dataset.userSeek = '1'; try { localVideoEl.currentTime = t; } catch (e) { /* ignore */ } }
    } else if (ytPlayer && ytPlayerReady) {
      try { ytPlayer.seekTo(t, true); } catch (e) { /* ignore */ }
    }
  }
  function plRate(r) {
    if (state.mode === 'local') { if (localVideoEl) localVideoEl.playbackRate = r; }
    else if (ytPlayer && ytPlayerReady) { try { ytPlayer.setPlaybackRate(r); } catch (e) { /* ignore */ } }
  }
  function plToggle() { if (plPlaying()) plPause(); else plPlay(); }

  function updatePlayIcon(playing) {
    const btn = document.getElementById('playBtn');
    if (!btn) return;
    btn.textContent = playing ? '⏸' : '▶';
    btn.classList.toggle('playing', !!playing);
    btn.setAttribute('aria-label', playing ? '일시정지' : '재생');
  }

  /* ---------------- settings ---------------- */
  function loadSettings() {
    const s = store.read(K.settings, {});
    state.settings = Object.assign({ speed: 1, loop: false, hideKo: false, hideEn: false, overlay: true }, s && typeof s === 'object' ? s : {});
    const sp = Number(state.settings.speed);
    state.settings.speed = [0.75, 1, 1.25].indexOf(sp) !== -1 ? sp : 1;
    state.settings.loop = !!state.settings.loop;
    state.settings.hideKo = !!state.settings.hideKo;
    state.settings.hideEn = !!state.settings.hideEn;
    state.settings.overlay = state.settings.overlay !== false;
  }
  function saveSettings() { store.write(K.settings, state.settings); }

  /* ---------------- badges ---------------- */
  function updateBadges() {
    const srs = getSRS();
    const now = Date.now();
    const dueN = srs.filter(function (x) { return x.dueAt <= now; }).length;
    const pillText = document.getElementById('duePillText');
    if (pillText) pillText.innerHTML = '오늘의 복습 <b>' + dueN + '</b>';
    const pill = document.getElementById('duePill');
    if (pill) pill.classList.toggle('zero', dueN === 0);
    const rb = document.getElementById('tabBadgeReview');
    if (rb) { rb.hidden = dueN === 0; rb.textContent = dueN > 99 ? '99+' : String(dueN); }
    const vb = document.getElementById('tabBadgeVocab');
    if (vb) { vb.hidden = srs.length === 0; vb.textContent = srs.length > 99 ? '99+' : String(srs.length); }
  }

  /* ---------------- toast ---------------- */
  let toastTimer = null;
  function toast(msg) {
    const t = document.getElementById('toast');
    if (!t) return;
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, 2400);
  }

  /* ---------------- view router ---------------- */
  function showView(name) {
    if (state.view === 'study' && name !== 'study' && state.course) {
      try { state.resumeTime[state.course.id] = plTime(); } catch (e) { /* ignore */ }
      try { plPause(); } catch (e) { /* ignore */ }
    }
    state.view = name;
    $$('.view').forEach(function (v) { v.classList.toggle('active', v.id === 'view-' + name); });
    $$('.tab').forEach(function (t) { t.classList.toggle('active', t.dataset.nav === name); });
    try { window.scrollTo({ top: 0, behavior: 'auto' }); } catch (e) { window.scrollTo(0, 0); }
    if (name === 'home') renderHome();
    else if (name === 'review') renderReview();
    else if (name === 'vocab') renderVocab();
    else if (name === 'add') renderAdd();
    updateBadges();
  }

  /* ============================================================
     HOME
     ============================================================ */
  function renderHome() {
    const el = document.getElementById('view-home');
    if (!el) return;
    const srs = getSRS();
    const dueN = dueCards().length;
    const streak = streakCount();
    const prog = getProgress();
    const all = getAllCourses();

    const cards = all.map(function (c) { return courseCardHTML(c); }).join('');
    const customCourses = getCustomCourses();

    el.innerHTML =
      '<section class="hero">' +
        '<div class="hero-copy">' +
          '<span class="hero-kicker">ENGLISH · LIKE CINEMA</span>' +
          '<h1>영상 한 편으로,<br><em>귀가 트이는</em> 영어.</h1>' +
          '<p>실시간 영어·한국어 이중자막 · 구간 반복 · 단어 탭 저장 · 1일→3일→7일 복습</p>' +
          '<div class="hero-actions">' +
            '<button class="btn btn-primary btn-lg" id="heroContinue" type="button">▶ 이어서 공부하기</button>' +
            '<button class="btn btn-ghost btn-lg" id="heroReview" type="button">오늘의 복습 <b class="accent-mint">' + dueN + '</b></button>' +
          '</div>' +
        '</div>' +
        '<div class="hero-stats">' +
          '<div class="stat"><b>' + dueN + '</b><span>오늘 복습</span></div>' +
          '<div class="stat"><b>' + srs.length + '</b><span>내 단어장</span></div>' +
          '<div class="stat"><b>' + streak + '</b><span>연속 학습 (일)</span></div>' +
        '</div>' +
      '</section>' +
      '<div class="section-head"><h2>추천 코스</h2><span>탭해서 바로 시작 · 진도는 자동 저장</span></div>' +
      '<div class="course-grid">' + cards +
        '<article class="add-card">' +
          '<span class="plus">＋</span>' +
          '<h3>나만의 레슨 만들기</h3>' +
          '<p>유튜브 URL을 붙여 넣거나, 내 폰·PC의 <b>.mp4/.mov</b> 영상과 <b>.srt/.vtt</b> 자막을 불러오세요.</p>' +
          '<div class="btn-row">' +
            '<button class="btn btn-mint btn-sm" id="homeAddYt" type="button">유튜브 URL 추가</button>' +
            '<button class="btn btn-ghost btn-sm" id="homeAddLocal" type="button">내 영상 불러오기</button>' +
          '</div>' +
        '</article>' +
      '</div>' +
      (customCourses.length ? '' : '') +
      '<p class="hint" style="text-align:center;margin-top:22px">Engflix · YouTube IFrame Player API 기반 실시간 이중자막 학습 웹앱 · 모든 학습 기록은 이 기기에만 저장됩니다.</p>';

    $('#heroContinue', el).addEventListener('click', function () {
      const last = prog.lastCourseId ? getCourse(prog.lastCourseId) : null;
      if (last) openCourse(last.id, nextStageFor(last));
      else if (BUILTIN[0]) openCourse(BUILTIN[0].id, 1);
    });
    $('#heroReview', el).addEventListener('click', function () { showView('review'); });
    $('#homeAddYt', el).addEventListener('click', function () { showView('add'); });
    $('#homeAddLocal', el).addEventListener('click', function () { showView('add'); setTimeout(function () { const t = document.getElementById('localVideoFile'); if (t) { const s = t.closest('.card'); if (s && s.scrollIntoView) s.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }, 60); });

    el.addEventListener('click', homeClickDelegation);
  }

  function homeClickDelegation(e) {
    const openBtn = e.target.closest('[data-open-course]');
    if (openBtn) {
      const id = openBtn.getAttribute('data-open-course');
      const c = getCourse(id);
      if (c) openCourse(id, openBtn.hasAttribute('data-continue') ? nextStageFor(c) : 1);
      return;
    }
    const delBtn = e.target.closest('[data-del-course]');
    if (delBtn) {
      const id = delBtn.getAttribute('data-del-course');
      if (!window.confirm('이 레슨을 삭제할까요?')) return;
      saveCustomCourses(getCustomCourses().filter(function (x) { return x.id !== id; }));
      toast('레슨을 삭제했어요');
      renderHome();
    }
  }

  function stepsHTML(course) {
    const p = getCourseProgress(course.id);
    const hasLines = !!(course.lines && course.lines.length);
    const steps = [
      { n: 1, label: '1 예습', done: !!p.preview, disabled: !hasLines },
      { n: 2, label: '2 쉐도잉', done: !!p.shadow, disabled: false },
      { n: 3, label: '3 퀴즈', done: !!p.quiz, disabled: !hasLines }
    ];
    const next = nextStageFor(course);
    return steps.map(function (s) {
      let cls = 'step-chip';
      if (s.done) cls += ' done';
      else if (s.n === next && !s.disabled) cls += ' now';
      return '<span class="' + cls + '">' + (s.done ? '✓ ' : '') + s.label + '</span>';
    }).join('');
  }

  function courseCardHTML(c) {
    const linesN = (c.lines && c.lines.length) || 0;
    const termsN = (c.terms && c.terms.length) || 0;
    const isCustom = !!c.custom;
    const thumb = c.videoId
      ? '<img src="' + thumbUrl(c.videoId) + '" alt="" loading="lazy" onerror="this.style.display=\'none\'">'
      : '';
    const next = nextStageFor(c);
    const ctaText = next === 1 ? '예습 시작 →' : next === 2 ? '쉐도잉 이어서 →' : '퀴즈 풀기 →';
    return '<article class="course-card" data-course-card="' + esc(c.id) + '">' +
      '<button class="course-thumb" type="button" data-open-course="' + esc(c.id) + '" aria-label="' + esc(c.title) + ' 열기">' +
        thumb +
        '<span class="thumb-shade"></span>' +
        '<span class="thumb-badge' + (c.accent === '#10b981' ? ' mint' : '') + '">' + esc(c.badge || 'LESSON') + '</span>' +
        '<span class="thumb-play" aria-hidden="true">▶</span>' +
        '<span class="thumb-meta">' + (linesN ? '자막 ' + linesN + '문장' : '자막 없음') + (termsN ? ' · 표현 ' + termsN + '개' : '') + '</span>' +
      '</button>' +
      '<div class="course-body">' +
        '<h3>' + esc(c.title) + '</h3>' +
        '<p class="course-sub">' + esc(c.subtitle || '') + '</p>' +
        '<p class="course-desc">' + esc(c.description || '') + '</p>' +
        '<div class="steps-row">' + stepsHTML(c) + '</div>' +
        '<div class="course-foot">' +
          '<button class="btn btn-primary" type="button" data-open-course="' + esc(c.id) + '" data-continue="1">' + ctaText + '</button>' +
          (isCustom ? '<button class="course-del" type="button" data-del-course="' + esc(c.id) + '" aria-label="레슨 삭제">삭제</button>' : '') +
        '</div>' +
      '</div>' +
    '</article>';
  }

  /* ============================================================
     STUDY — 3 stages
     ============================================================ */
  function openCourse(courseId, stage) {
    const course = getCourse(courseId);
    if (!course) { toast('레슨을 찾을 수 없어요'); return; }
    // 이전 코스의 플레이어 정리
    try { plPause(); } catch (e) { /* ignore */ }
    if (state.course && state.course.id === course.id) {
      try { state.resumeTime[course.id] = plTime(); } catch (e) { /* ignore */ }
    }
    destroyYT();
    state.course = course;
    state.stage = stage || 1;
    state.quiz = null;
    state.activeIdx = -1;
    state.loopIdx = -1;
    state.lastPlaying = null;
    shadowBuiltFor = null;
    quizBuiltFor = null;
    showView('study');
    renderStudy();
  }

  function renderStudy() {
    const c = state.course;
    if (!c) return;
    const el = document.getElementById('view-study');
    const hasLines = !!(c.lines && c.lines.length);
    el.innerHTML =
      '<div class="study-top">' +
        '<button class="back-btn" id="studyBack" type="button" aria-label="코스 목록으로">←</button>' +
        '<div class="study-title">' +
          '<span class="badge' + (c.accent === '#10b981' ? '' : ' red') + '">' + esc(c.badge || 'LESSON') + '</span>' +
          '<h2>' + esc(c.title) + '</h2>' +
        '</div>' +
      '</div>' +
      '<div class="stage-tabs" role="tablist" aria-label="학습 단계">' +
        '<button class="stage-tab" type="button" role="tab" data-stage="1"><span class="num">1</span>레슨 예습</button>' +
        '<button class="stage-tab" type="button" role="tab" data-stage="2"><span class="num">2</span>영상 쉐도잉</button>' +
        '<button class="stage-tab" type="button" role="tab" data-stage="3"><span class="num">3</span>퀴즈 연습</button>' +
      '</div>' +
      '<div id="stagePreview" class="stage-panel" hidden></div>' +
      '<div id="stageShadow" class="stage-panel" hidden></div>' +
      '<div id="stageQuiz" class="stage-panel" hidden></div>';

    $('#studyBack', el).addEventListener('click', function () { showView('home'); });
    $$('.stage-tab', el).forEach(function (b) {
      b.addEventListener('click', function () { setStage(parseInt(b.dataset.stage, 10)); });
    });
    if ((state.stage === 1 || state.stage === 3) && !hasLines) state.stage = 2;
    updateStageTabs();
    activateStage();
  }

  function updateStageTabs() {
    const c = state.course;
    if (!c) return;
    const p = getCourseProgress(c.id);
    $$('#view-study .stage-tab').forEach(function (b) {
      const n = parseInt(b.dataset.stage, 10);
      b.classList.toggle('active', n === state.stage);
      const done = (n === 1 && p.preview) || (n === 2 && p.shadow) || (n === 3 && p.quiz);
      b.classList.toggle('done', !!done);
    });
  }

  function setStage(n) {
    const c = state.course;
    if (!c) return;
    if ((n === 1 || n === 3) && !(c.lines && c.lines.length)) {
      toast('이 레슨은 자막이 없어 쉐도잉만 할 수 있어요');
      return;
    }
    if (state.stage === 2 && n !== 2) { try { plPause(); } catch (e) { /* ignore */ } }
    state.stage = n;
    updateStageTabs();
    activateStage();
    try { window.scrollTo({ top: 0, behavior: 'auto' }); } catch (e) { window.scrollTo(0, 0); }
  }

  function activateStage() {
    const c = state.course;
    if (!c) return;
    ['Preview', 'Shadow', 'Quiz'].forEach(function (n) {
      const p = document.getElementById('stage' + n);
      if (p) p.hidden = true;
    });
    const panel = document.getElementById('stage' + (['', 'Preview', 'Shadow', 'Quiz'][state.stage] || 'Preview'));
    if (!panel) return;
    panel.hidden = false;
    if (state.stage === 1) {
      renderPreviewInto(panel);
    } else if (state.stage === 2) {
      if (shadowBuiltFor !== c.id) {
        buildShadowInto(panel);
        shadowBuiltFor = c.id;
      } else {
        tick();
      }
      setProgress(c.id, { shadow: true });
      markStudied();
      updateStageTabs();
    } else if (state.stage === 3) {
      if (quizBuiltFor !== c.id) {
        startQuizInto(panel);
        quizBuiltFor = c.id;
      }
    }
  }

  /* ---------------- Stage 1: preview ---------------- */
  function renderPreviewInto(panel) {
    const c = state.course;
    if (!c) return;
    const lines = c.lines || [];
    const terms = c.terms || [];
    const thumb = c.videoId
      ? '<img src="' + thumbUrl(c.videoId) + '" alt="" onerror="this.style.display=\'none\'">'
      : '<div style="display:grid;place-items:center;height:100%;font-size:30px">🎬</div>';

    const termsHTML = terms.length
      ? '<div class="term-grid">' + terms.map(function (t, i) {
          const saved = isSaved(t.term);
          return '<div class="term-card" data-term-card="' + i + '">' +
            '<button class="term-top" type="button" data-term-toggle="' + i + '">' +
              '<b>' + esc(t.term) + '</b><span class="pos">' + esc(t.pos || '표현') + '</span><span class="plus" aria-hidden="true">＋</span>' +
            '</button>' +
            '<div class="term-body">' +
              '<p class="meaning">' + esc(t.meaning) + '</p>' +
              '<p class="ex">“' + esc(t.example || '') + '”</p>' +
              '<p class="ex-ko">' + esc(t.exampleKo || '') + '</p>' +
              '<button class="btn-save-term' + (saved ? ' saved' : '') + '" type="button" data-save-term="' + i + '">' + (saved ? '✓ 오늘의 복습에 저장됨' : '＋ 오늘의 복습에 담기') + '</button>' +
            '</div>' +
          '</div>';
        }).join('') + '</div>'
      : '<p class="hint">이 레슨에는 따로 정리된 핵심 표현이 없어요. 쉐도잉 화면에서 모르는 단어를 탭해 바로 단어장에 담아 보세요.</p>';

    const scriptHTML = lines.map(function (ln, i) {
      return '<div class="script-line">' +
        '<span class="sl-time">' + fmtTime(ln.start) + '</span>' +
        '<div><p class="sl-en">' + esc(ln.en) + '</p>' + (ln.ko ? '<p class="sl-ko">' + esc(ln.ko) + '</p>' : '') + '</div>' +
      '</div>';
    }).join('');

    panel.innerHTML =
      '<div class="preview-hero">' +
        '<div class="ph-thumb">' + thumb + '</div>' +
        '<div class="ph-body">' +
          '<h3>' + esc(c.title) + '</h3>' +
          '<p>' + esc(c.description || '') + '</p>' +
          '<div class="meta-pills">' +
            '<span class="meta-pill">📝 자막 ' + lines.length + '문장</span>' +
            '<span class="meta-pill">💡 핵심 표현 ' + terms.length + '개</span>' +
            '<span class="meta-pill">🎯 ' + esc(c.level || '레슨') + '</span>' +
            (c.videoId ? '<span class="meta-pill">YouTube · ' + esc(c.videoId) + '</span>' : '<span class="meta-pill">내 영상 파일</span>') +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="card">' +
        '<div class="card-head"><h3>핵심 표현 <span class="count">' + terms.length + '</span></h3><p>표현을 탭해 뜻과 예문을 확인하고, 복습 카드로 담아 두세요.</p></div>' +
        termsHTML +
      '</div>' +
      '<div class="card">' +
        '<div class="card-head"><h3>전체 스크립트 <span class="count">' + lines.length + '</span></h3><p>영어 · 한국어 대본을 먼저 훑어 보세요.</p></div>' +
        '<div class="script-list">' + scriptHTML + '</div>' +
      '</div>' +
      '<div class="cta-row"><button class="btn btn-primary btn-lg btn-block" id="toShadowBtn" type="button">2. 영상 쉐도잉 시작 →</button></div>';

    panel.onclick = function (e) {
      const tg = e.target.closest('[data-term-toggle]');
      if (tg) {
        const card = tg.closest('.term-card');
        if (card) card.classList.toggle('open');
        return;
      }
      const sv = e.target.closest('[data-save-term]');
      if (sv) {
        const i = parseInt(sv.getAttribute('data-save-term'), 10);
        const t = terms[i];
        if (!t) return;
        if (isSaved(t.term)) { toast('이미 오늘의 복습에 담긴 표현이에요'); return; }
        addToSRS({ term: t.term, meaning: t.meaning, pos: t.pos, example: t.example, exampleKo: t.exampleKo, courseId: c.id, courseBadge: c.badge });
        sv.classList.add('saved');
        sv.textContent = '✓ 오늘의 복습에 저장됨';
        toast('⭐ 오늘의 복습에 담았어요 · 첫 복습은 내일!');
        return;
      }
      if (e.target.closest('#toShadowBtn')) {
        setProgress(c.id, { preview: true });
        setStage(2);
      }
    };
  }

  /* ---------------- Stage 2: shadowing player ---------------- */
  function buildShadowInto(panel) {
    const c = state.course;
    const hasLines = !!(c.lines && c.lines.length);
    const isLocal = !!c.local;

    panel.innerHTML =
      '<div class="shadow-layout">' +
        '<div class="shadow-main">' +
          '<div class="player-shell" id="playerShell">' +
            '<div class="player-16x9" id="playerBox">' +
              '<div class="yt-host" id="ytHostSlot"' + (isLocal ? ' hidden' : '') + '></div>' +
              '<video id="localVideo" class="local-video" playsinline preload="metadata"' + (isLocal ? '' : ' hidden') + '></video>' +
              '<div class="player-msg" id="playerMsg" hidden></div>' +
              '<div class="sub-overlay" id="subOverlay">' +
                '<div class="ov-en" id="ovEn"></div>' +
                '<div class="ov-ko" id="ovKo"></div>' +
                '<button class="ov-skip" id="ovSkip" type="button" hidden>다음 자막으로 ⏭</button>' +
              '</div>' +
            '</div>' +
            '<div class="ctrl-panel">' +
              '<div class="seek-row">' +
                '<button class="play-btn" id="playBtn" type="button" aria-label="재생">▶</button>' +
                '<span class="time now" id="curTime">00:00</span>' +
                '<input class="seek-range" id="seekRange" type="range" min="0" max="100" step="0.05" value="0" aria-label="재생 위치">' +
                '<span class="time" id="durTime">00:00</span>' +
              '</div>' +
              '<div class="ctrl-row">' +
                '<button class="chip-toggle" id="loopBtn" type="button" aria-pressed="false"><span class="ico">🔁</span> 구간 반복</button>' +
                '<div class="seg" id="speedSeg" role="group" aria-label="재생 속도">' +
                  '<button type="button" data-rate="0.75">0.75x</button>' +
                  '<button type="button" data-rate="1">1.0x</button>' +
                  '<button type="button" data-rate="1.25">1.25x</button>' +
                '</div>' +
                '<button class="chip-toggle" id="hideKoBtn" type="button" aria-pressed="false">한글 가리기</button>' +
                '<button class="chip-toggle" id="hideEnBtn" type="button" aria-pressed="false">영어 가리기</button>' +
                '<button class="chip-toggle" id="overlayBtn" type="button" aria-pressed="true">오버레이 자막</button>' +
              '</div>' +
              '<div class="now-bar">' +
                '<span id="nowPos">' + (hasLines ? '문장 – / ' + c.lines.length : '자막 없음') + '</span>' +
                '<span id="nowMode" class="off">구간 반복 꺼짐</span>' +
                '<div class="line-nav">' +
                  '<button id="prevLine" type="button">⏮ 이전</button>' +
                  '<button id="nextLine" type="button">다음 ⏭</button>' +
                '</div>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div class="shadow-side">' +
          '<div class="side-head"><h3>스크립트</h3><span>문장을 탭하면 그 구간으로 점프 · 단어를 탭하면 뜻이 열려요</span></div>' +
          '<div class="transcript" id="transcript"></div>' +
        '</div>' +
      '</div>';

    // ---- control bindings ----
    $('#playBtn', panel).addEventListener('click', function () {
      plToggle();
      setTimeout(function () { updatePlayIcon(plPlaying()); }, 120);
    });

    const range = $('#seekRange', panel);
    range.addEventListener('input', function () {
      state.scrubbing = true;
      plSeek(parseFloat(range.value) || 0);
    });
    range.addEventListener('change', function () { state.scrubbing = false; });
    range.addEventListener('pointerdown', function () { state.scrubbing = true; });
    range.addEventListener('pointerup', function () { state.scrubbing = false; });

    $('#loopBtn', panel).addEventListener('click', function () {
      state.settings.loop = !state.settings.loop;
      state.loopIdx = state.settings.loop ? state.activeIdx : -1;
      saveSettings(); applySettingsUI(); refreshLoopMarks();
    });

    $$('#speedSeg button', panel).forEach(function (b) {
      b.addEventListener('click', function () {
        const r = parseFloat(b.dataset.rate);
        state.settings.speed = r;
        plRate(r);
        saveSettings(); applySettingsUI();
        toast('재생 속도 ' + r + 'x');
      });
    });

    $('#hideKoBtn', panel).addEventListener('click', function () {
      state.settings.hideKo = !state.settings.hideKo;
      saveSettings(); applySettingsUI();
    });
    $('#hideEnBtn', panel).addEventListener('click', function () {
      state.settings.hideEn = !state.settings.hideEn;
      saveSettings(); applySettingsUI();
    });
    $('#overlayBtn', panel).addEventListener('click', function () {
      state.settings.overlay = !state.settings.overlay;
      saveSettings(); applySettingsUI();
    });

    $('#prevLine', panel).addEventListener('click', function () {
      const lines = c.lines || [];
      if (!lines.length) return;
      let i = state.activeIdx >= 0 ? state.activeIdx : findNextIdx(plTime());
      i = Math.max(0, i - 1);
      jumpToLine(i);
    });
    $('#nextLine', panel).addEventListener('click', function () {
      const lines = c.lines || [];
      if (!lines.length) return;
      const t = plTime();
      let i;
      if (state.activeIdx >= 0) i = state.activeIdx + 1;
      else { i = lines.findIndex(function (l) { return l.start > t + 0.05; }); if (i < 0) i = lines.length - 1; }
      i = Math.min(lines.length - 1, Math.max(0, i));
      jumpToLine(i);
    });

    $('#ovSkip', panel).addEventListener('click', function () {
      const ni = parseInt($('#ovSkip', panel).dataset.next, 10);
      if (!isNaN(ni)) jumpToLine(ni);
    });

    // word taps (overlay + transcript)
    function onTokenClick(e) {
      const tok = e.target.closest('.tok');
      if (!tok) return;
      const lineEl = tok.closest('[data-line]');
      const idx = lineEl ? parseInt(lineEl.dataset.line, 10) : state.activeIdx;
      if (tok.classList.contains('term')) {
        openWordSheet({ termIdx: parseInt(tok.dataset.term, 10), lineIdx: idx });
      } else {
        openWordSheet({ word: tok.dataset.word, lineIdx: idx });
      }
      e.stopPropagation();
    }
    const tr = $('#transcript', panel);
    tr.addEventListener('click', function (e) {
      if (e.target.closest('.tok')) { onTokenClick(e); return; }
      const lineEl = e.target.closest('.t-line');
      if (lineEl) jumpToLine(parseInt(lineEl.dataset.line, 10));
    });
    const ov = $('#subOverlay', panel);
    ov.addEventListener('click', function (e) {
      if (e.target.closest('.tok')) onTokenClick(e);
    });

    applySettingsUI();
    initShadowPlayer();
    renderTranscript();
  }

  function renderTranscript() {
    const c = state.course;
    const tr = document.getElementById('transcript');
    if (!tr || !c) return;
    const lines = c.lines || [];
    if (!lines.length) {
      tr.innerHTML = '<div class="empty-state" style="padding:24px 16px"><span class="emoji">🎬</span><h3>자막 없이 재생 중</h3><p>영상만으로도 쉐도잉할 수 있어요. 자막을 붙여 넣으려면 <b>추가</b> 탭에서 같은 URL로 자막과 함께 레슨을 저장하세요.</p></div>';
      return;
    }
    tr.innerHTML = lines.map(function (ln, i) {
      return '<div class="t-line" data-line="' + i + '">' +
        '<button class="t-time" type="button" data-line="' + i + '" aria-label="' + fmtTime(ln.start) + '로 점프">' + fmtTime(ln.start) + '</button>' +
        '<div class="t-text">' +
          '<p class="t-en">' + (ln.en ? renderTokens(ln.en, c) : '') + '</p>' +
          (ln.ko ? '<p class="t-ko">' + esc(ln.ko) + '</p>' : '') +
        '</div>' +
        '<span class="t-loopmark" aria-hidden="true">🔁</span>' +
      '</div>';
    }).join('');
  }

  function initShadowPlayer() {
    const c = state.course;
    if (!c) return;
    const startAt = state.resumeTime[c.id] != null ? state.resumeTime[c.id] : ((c.lines && c.lines[0]) ? c.lines[0].start : 0);

    if (c.local) {
      state.mode = 'local';
      localVideoEl = document.getElementById('localVideo');
      if (localVideoEl) {
        localVideoEl.hidden = false;
        if (state.localUrl) localVideoEl.src = state.localUrl;
        localVideoEl.playbackRate = state.settings.speed;
        let seeked = false;
        localVideoEl.addEventListener('loadedmetadata', function () {
          if (!seeked && !localVideoEl.dataset.userSeek && startAt > 0) {
            try { localVideoEl.currentTime = startAt; } catch (e) { /* ignore */ }
          }
          seeked = true;
          const durEl = document.getElementById('durTime');
          if (durEl) durEl.textContent = fmtTime(localVideoEl.duration || 0);
          tick();
        });
        localVideoEl.addEventListener('play', function () { updatePlayIcon(true); markStudied(); });
        localVideoEl.addEventListener('pause', function () { updatePlayIcon(false); });
        localVideoEl.addEventListener('ended', function () { updatePlayIcon(false); });
        localVideoEl.addEventListener('error', function () {
          showPlayerMsg('이 영상 형식을 재생할 수 없어요. 다른 파일(.mp4/.mov)을 선택해 보세요.');
        });
        if (localVideoEl.readyState >= 1 && startAt > 0) { try { localVideoEl.currentTime = startAt; } catch (e) { /* ignore */ } }
      }
      hidePlayerMsg();
    } else {
      state.mode = 'youtube';
      if (localVideoEl) { try { localVideoEl.pause(); } catch (e) { /* ignore */ } }
      localVideoEl = null;
      ensureYT(c.videoId, startAt, false);
    }
    state.activeIdx = -1;
    state.loopIdx = -1;
    state.lastPlaying = null;
    updatePlayIcon(false);
    applySettingsUI();
    renderTranscript();
    // 오버레이 초기 상태
    const ov = document.getElementById('subOverlay');
    if (ov && !(c.lines && c.lines.length)) ov.classList.add('no-overlay');
    tick();
  }

  function applySettingsUI() {
    const s = state.settings;
    const shell = document.getElementById('playerShell');
    const tr = document.getElementById('transcript');
    const ov = document.getElementById('subOverlay');
    if (shell) { shell.classList.toggle('hide-ko', !!s.hideKo); shell.classList.toggle('hide-en', !!s.hideEn); }
    if (tr) { tr.classList.toggle('hide-ko', !!s.hideKo); tr.classList.toggle('hide-en', !!s.hideEn); }
    const hasLines = !!(state.course && state.course.lines && state.course.lines.length);
    if (ov) ov.classList.toggle('no-overlay', !s.overlay || !hasLines);
    const lb = document.getElementById('loopBtn'); if (lb) { lb.classList.toggle('on', !!s.loop); lb.setAttribute('aria-pressed', String(!!s.loop)); }
    const kb = document.getElementById('hideKoBtn'); if (kb) { kb.classList.toggle('mint-on', !!s.hideKo); kb.setAttribute('aria-pressed', String(!!s.hideKo)); }
    const eb = document.getElementById('hideEnBtn'); if (eb) { eb.classList.toggle('mint-on', !!s.hideEn); eb.setAttribute('aria-pressed', String(!!s.hideEn)); }
    const ob = document.getElementById('overlayBtn'); if (ob) { ob.classList.toggle('on', !!s.overlay); ob.setAttribute('aria-pressed', String(!!s.overlay)); }
    $$('#speedSeg button').forEach(function (b) { b.classList.toggle('on', parseFloat(b.dataset.rate) === Number(s.speed)); });
    const nm = document.getElementById('nowMode');
    if (nm) { nm.textContent = s.loop ? '🔁 구간 반복 켜짐' : '구간 반복 꺼짐'; nm.classList.toggle('off', !s.loop); }
  }

  function refreshLoopMarks() {
    const on = state.settings.loop && state.loopIdx >= 0;
    $$('#transcript .t-line').forEach(function (el) {
      el.classList.toggle('looping', on && parseInt(el.dataset.line, 10) === state.loopIdx);
    });
  }

  function findActiveIdx(t) {
    const lines = (state.course && state.course.lines) || [];
    for (let i = lines.length - 1; i >= 0; i--) {
      if (t >= lines[i].start && t < lines[i].end) return i;
    }
    return -1;
  }
  function findNextIdx(t) {
    const lines = (state.course && state.course.lines) || [];
    for (let i = 0; i < lines.length; i++) if (lines[i].start > t + 0.02) return i;
    return lines.length ? lines.length - 1 : -1;
  }

  function jumpToLine(i) {
    const c = state.course;
    if (!c || !c.lines || !c.lines[i]) return;
    const ln = c.lines[i];
    if (state.settings.loop) state.loopIdx = i;
    plSeek(ln.start + 0.01);
    setActiveUI(i);
    if (!plPlaying()) plPlay();
    try { updatePlayIcon(true); } catch (e) { /* ignore */ }
  }

  function scrollTranscriptTo(idx) {
    const box = document.getElementById('transcript');
    if (!box) return;
    const el = box.querySelector('.t-line[data-line="' + idx + '"]');
    if (!el) return;
    const r = el.getBoundingClientRect(), br = box.getBoundingClientRect();
    if (r.top < br.top + 8 || r.bottom > br.bottom - 8) {
      box.scrollTop += (r.top - br.top) - box.clientHeight / 2 + el.offsetHeight / 2;
    }
  }

  function setActiveUI(idx) {
    const c = state.course;
    if (!c) return;
    state.activeIdx = idx;
    $$('#transcript .t-line').forEach(function (el) {
      el.classList.toggle('active', parseInt(el.dataset.line, 10) === idx);
    });
    const ovEn = document.getElementById('ovEn');
    const ovKo = document.getElementById('ovKo');
    const ovSkip = document.getElementById('ovSkip');
    const lines = c.lines || [];
    if (idx >= 0 && lines[idx]) {
      const ln = lines[idx];
      if (ovEn) ovEn.innerHTML = ln.en ? renderTokens(ln.en, c) : '';
      if (ovKo) ovKo.textContent = ln.ko || '';
      if (ovSkip) ovSkip.hidden = true;
      const np = document.getElementById('nowPos');
      if (np) np.textContent = '문장 ' + (idx + 1) + ' / ' + lines.length;
      scrollTranscriptTo(idx);
    } else {
      if (ovEn) ovEn.innerHTML = '';
      if (ovKo) ovKo.textContent = '';
      const np = document.getElementById('nowPos');
      if (np) np.textContent = lines.length ? '문장 – / ' + lines.length : '자막 없음';
      updateGapOverlay(plTime() || 0);
    }
    refreshLoopMarks();
  }

  function updateGapOverlay(t) {
    const c = state.course;
    if (!c) return;
    const lines = c.lines || [];
    const ovSkip = document.getElementById('ovSkip');
    if (!ovSkip) return;
    const nextIdx = lines.findIndex(function (l) { return l.start > t + 0.02; });
    if (nextIdx >= 0) {
      ovSkip.hidden = false;
      ovSkip.dataset.next = String(nextIdx);
      const remain = Math.max(0, Math.ceil(lines[nextIdx].start - t));
      ovSkip.textContent = '다음 자막 ' + remain + '초 후 · 건너뛰기 ⏭';
    } else {
      ovSkip.hidden = true;
    }
  }

  /* ---------------- tick loop (100ms) ---------------- */
  function tick() {
    if (!(state.view === 'study' && state.stage === 2 && state.course)) return;
    if (!document.getElementById('playerBox')) return;
    const c = state.course;
    const lines = c.lines || [];

    const t = plTime();
    const dur = plDuration();
    const playing = plPlaying();

    const curEl = document.getElementById('curTime');
    if (curEl) curEl.textContent = fmtTime(t);
    if (dur > 0) {
      const durEl = document.getElementById('durTime');
      if (durEl) durEl.textContent = fmtTime(dur);
      const range = document.getElementById('seekRange');
      if (range && !state.scrubbing) {
        range.max = String(Math.max(dur, 0.1));
        range.value = String(Math.min(t, dur));
        range.style.setProperty('--seek-pct', Math.min(100, (t / dur) * 100) + '%');
      }
    }
    if (playing !== state.lastPlaying) {
      state.lastPlaying = playing;
      updatePlayIcon(playing);
    }

    let idx = findActiveIdx(t);

    if (state.settings.loop) {
      if (state.loopIdx >= 0 && lines[state.loopIdx]) {
        const L = lines[state.loopIdx];
        if (t < L.start - 0.6 || t >= L.end + 0.6) {
          // 사용자가 다른 구간으로 이동 → 그 구간을 새 반복 대상으로
          state.loopIdx = idx;
        } else if (playing && t >= L.end - 0.02) {
          plSeek(L.start + 0.01);
          return;
        }
      } else if (idx >= 0) {
        state.loopIdx = idx;
      }
    } else if (state.loopIdx !== -1) {
      state.loopIdx = -1;
    }

    if (idx !== state.activeIdx) {
      setActiveUI(idx);
    } else if (idx < 0) {
      updateGapOverlay(t);
    }
  }

  /* ============================================================
     WORD SHEET
     ============================================================ */
  function openWordSheet(opts) {
    const c = state.course;
    if (!c) return;
    try { plPause(); updatePlayIcon(false); } catch (e) { /* ignore */ }
    let title = '', badge = '단어', badgeClass = '', pos = '단어', meaning = '', example = '', exampleKo = '', saveKey = '';

    if (opts.termIdx != null && c.terms && c.terms[opts.termIdx]) {
      const t = c.terms[opts.termIdx];
      title = t.term; badge = '핵심 표현'; badgeClass = 'term'; pos = t.pos || '표현';
      meaning = t.meaning; example = t.example || ''; exampleKo = t.exampleKo || '';
      saveKey = t.term;
    } else {
      const line = (c.lines || [])[opts.lineIdx] || {};
      const res = lookupWord(opts.word, c) || {};
      title = opts.word || '';
      badge = res.term ? '핵심 표현 속 단어' : '단어';
      badgeClass = res.term ? 'term' : '';
      pos = res.pos || '단어';
      meaning = res.meaning || '사전에 등록되지 않은 단어예요. 문장 속 문맥으로 뜻을 짐작해 보세요.';
      example = line.en || ''; exampleKo = line.ko || '';
      saveKey = res.term ? res.term.term : title;
    }

    const saved = isSaved(saveKey);
    const dictUrl = 'https://en.dict.naver.com/#/search?query=' + encodeURIComponent(saveKey);
    const sheet = document.getElementById('wordSheet');
    const backdrop = document.getElementById('sheetBackdrop');
    if (!sheet || !backdrop) return;

    sheet.innerHTML =
      '<div class="sheet-handle" aria-hidden="true"></div>' +
      '<div class="sheet-head">' +
        '<span class="sheet-badge ' + badgeClass + '">' + esc(badge) + '</span>' +
        '<button class="sheet-close" id="sheetClose" type="button" aria-label="닫기">✕</button>' +
      '</div>' +
      '<h2 id="sheetWord">' + esc(title) + '</h2>' +
      '<p class="sheet-pos-line">' + esc(pos) + (c.badge ? ' · ' + esc(c.badge) + ' 레슨' : '') + '</p>' +
      '<div class="sheet-meaning"><span class="pos-tag">' + esc(pos) + '</span><p>' + esc(meaning) + '</p></div>' +
      (example ? '<div class="sheet-ex"><p class="ex-label">예문</p><p class="ex-en">“' + esc(example) + '”</p>' + (exampleKo ? '<p class="ex-ko">' + esc(exampleKo) + '</p>' : '') + '</div>' : '') +
      '<div class="sheet-actions">' +
        '<button class="btn btn-ghost" id="sheetSpeak" type="button">🔊 발음 듣기</button>' +
        '<button class="btn ' + (saved ? 'btn-ghost' : 'btn-mint') + '" id="sheetSave" type="button">' + (saved ? '✓ 오늘의 복습에 저장됨' : '⭐ 오늘의 복습에 저장') + '</button>' +
      '</div>' +
      '<a class="sheet-link" href="' + dictUrl + '" target="_blank" rel="noopener">네이버 영어사전에서 더 보기 ↗</a>';

    state.sheet = {
      saveKey: saveKey,
      payload: { term: saveKey, meaning: meaning, pos: pos, example: example, exampleKo: exampleKo, courseId: c.id, courseBadge: c.badge || '' }
    };

    sheet.hidden = false;
    backdrop.hidden = false;
    document.body.style.overflow = 'hidden';

    const closeBtn = document.getElementById('sheetClose');
    if (closeBtn) closeBtn.addEventListener('click', closeSheet);
    const speakBtn = document.getElementById('sheetSpeak');
    if (speakBtn) speakBtn.addEventListener('click', function () { speakWord(title); });
    const saveBtn = document.getElementById('sheetSave');
    if (saveBtn) saveBtn.addEventListener('click', function () {
      const sh = state.sheet;
      if (!sh) return;
      if (isSaved(sh.saveKey)) { toast('이미 저장된 표현이에요 · 내 단어장에서 볼 수 있어요'); return; }
      addToSRS(sh.payload);
      saveBtn.classList.remove('btn-mint');
      saveBtn.classList.add('btn-ghost');
      saveBtn.textContent = '✓ 오늘의 복습에 저장됨';
      toast('⭐ 오늘의 복습에 저장했어요 · 첫 복습은 내일!');
    });
  }

  function closeSheet() {
    const sheet = document.getElementById('wordSheet');
    const backdrop = document.getElementById('sheetBackdrop');
    if (sheet) sheet.hidden = true;
    if (backdrop) backdrop.hidden = true;
    document.body.style.overflow = '';
    state.sheet = null;
  }

  function speakWord(text) {
    if (!('speechSynthesis' in window)) { toast('이 브라우저에서는 발음 듣기를 지원하지 않아요'); return; }
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'en-US';
      u.rate = 0.9;
      window.speechSynthesis.speak(u);
    } catch (e) { toast('발음 재생에 실패했어요'); }
  }

  /* ============================================================
     STAGE 3 — QUIZ
     ============================================================ */
  const QUIZ_STOP = new Set(['the','and','a','an','to','of','in','on','for','is','was','were','are','it','that','this','with','as','at','by','be','or','you','your','my','i','we','they','he','she','but','not','so','if','have','had','has','do','did','will','would','can','could','just','from','up','out','about','what','when','who','how','all','one','more','no','me','him','her','them','us','its','been','than','then','there','their','our','into','over','very','too','also','like','too','there']);

  function buildQuiz(course) {
    const qs = [];
    const terms = course.terms || [];

    // 1) 핵심 표현 뜻 고르기
    if (terms.length >= 4) {
      shuffle(terms).slice(0, Math.min(5, terms.length)).forEach(function (t) {
        const others = shuffle(terms.filter(function (x) { return x.term !== t.term; })).slice(0, 3).map(function (x) { return x.meaning; });
        if (others.length < 3) return;
        const options = shuffle([t.meaning].concat(others));
        qs.push({
          type: 'meaning', label: '표현 뜻 고르기',
          q: '“' + t.term + '”의 뜻은?', qIsHtml: false,
          options: options, answer: options.indexOf(t.meaning),
          hint: '', explain: t.term + ' — ' + t.meaning + (t.example ? ' / ' + t.example : ''),
          term: t.term
        });
      });
    }

    // 2) 문장 빈칸 채우기
    const lines = (course.lines || []).filter(function (l) { return l.en && l.en.split(/\s+/).length >= 5; });
    const pool = [];
    lines.forEach(function (l) {
      (l.en.match(/[A-Za-z]+(?:['’\-][A-Za-z]+)*/g) || []).forEach(function (w) {
        if (w.length >= 4 && !QUIZ_STOP.has(w.toLowerCase())) pool.push(w);
      });
    });
    const candidates = shuffle(lines).slice(0, Math.min(6, lines.length));
    const used = new Set();
    candidates.forEach(function (l) {
      const words = (l.en.match(/[A-Za-z]+(?:['’\-][A-Za-z]+)*/g) || []).filter(function (w) {
        return w.length >= 4 && !QUIZ_STOP.has(w.toLowerCase());
      });
      if (!words.length) return;
      let target = words.find(function (w) {
        return terms.some(function (t) { return t.term.toLowerCase().indexOf(w.toLowerCase()) !== -1 && t.term.split(/\s+/).length <= 2; });
      });
      if (!target) target = words.slice().sort(function (a, b) { return b.length - a.length; })[0];
      if (!target || used.has(target.toLowerCase())) return;
      used.add(target.toLowerCase());
      const distractPool = Array.from(new Set(pool.filter(function (w) {
        return w.toLowerCase() !== target.toLowerCase() && !used.has(w.toLowerCase()) && Math.abs(w.length - target.length) <= 3;
      })));
      let distract = shuffle(distractPool).slice(0, 3);
      if (distract.length < 3) {
        distract = shuffle(pool.filter(function (w) { return w.toLowerCase() !== target.toLowerCase(); })).slice(0, 3);
      }
      if (distract.length < 3) return;
      const options = shuffle([target].concat(distract));
      const re = new RegExp('(^|[^A-Za-z])(' + escReg(target) + ')(?=[^A-Za-z]|$)', 'i');
      const mm = l.en.match(re);
      let blanked;
      if (mm) {
        const wordStart = mm.index + (mm[1] ? mm[1].length : 0);
        blanked = esc(l.en.slice(0, wordStart)) + '<span class="blank">______</span>' + esc(l.en.slice(wordStart + target.length));
      } else {
        blanked = esc(l.en);
      }
      qs.push({
        type: 'blank', label: '문장 빈칸 채우기',
        q: blanked, qIsHtml: true,
        options: options, answer: options.indexOf(target),
        hint: l.ko || '', explain: l.en + (l.ko ? ' — ' + l.ko : ''),
        term: null
      });
    });

    return shuffle(qs).slice(0, 10);
  }

  function startQuizInto(panel) {
    const c = state.course;
    if (!c) return;
    if (!state.quiz || state.quiz.courseId !== c.id) {
      state.quiz = { courseId: c.id, questions: buildQuiz(c), idx: 0, selected: null, answered: false, score: 0, wrong: [], finished: false };
    }
    renderQuiz();
  }

  function renderQuiz() {
    const panel = document.getElementById('stageQuiz');
    const c = state.course;
    const q = state.quiz;
    if (!panel || !q || !c) return;

    if (!q.questions.length) {
      panel.innerHTML = '<div class="empty-state"><span class="emoji">🧩</span><h3>퀴즈를 만들 자막이 부족해요</h3><p>자막이 있는 레슨에서 퀴즈를 풀 수 있어요. 쉐도잉으로 돌아가 단어를 탭해 복습에 담아 보세요.</p><button class="btn btn-primary" type="button" id="quizEmptyShadow">쉐도잉으로 가기</button></div>';
      const b = document.getElementById('quizEmptyShadow');
      if (b) b.addEventListener('click', function () { setStage(2); });
      return;
    }
    if (q.finished) { renderQuizResult(); return; }

    const total = q.questions.length;
    const cur = q.questions[q.idx];
    const pct = Math.round((q.idx / total) * 100);
    let opts = '';
    for (let i = 0; i < cur.options.length; i++) {
      let cls = 'quiz-opt';
      if (q.answered) {
        if (i === cur.answer) cls += ' correct';
        else if (i === q.selected) cls += ' wrong';
      }
      opts += '<button class="' + cls + '" type="button" data-opt="' + i + '"' + (q.answered ? ' disabled' : '') + '>' +
        '<span class="num">' + 'ABCD'[i] + '</span><span>' + esc(cur.options[i]) + '</span></button>';
    }

    panel.innerHTML =
      '<div class="quiz-wrap">' +
        '<div class="quiz-topline">' +
          '<span class="qcount">' + (q.idx + 1) + ' / ' + total + '</span>' +
          '<div class="quiz-bar"><i style="width:' + pct + '%"></i></div>' +
          '<span class="qcount">정답 ' + q.score + '</span>' +
        '</div>' +
        '<div class="quiz-card">' +
          '<span class="quiz-type">' + esc(cur.label) + '</span>' +
          '<p class="quiz-q">' + (cur.qIsHtml ? cur.q : esc(cur.q)) + '</p>' +
          (cur.hint ? '<p class="quiz-hint">' + esc(cur.hint) + '</p>' : '') +
          '<div class="quiz-options">' + opts + '</div>' +
          (q.answered
            ? '<div class="quiz-feedback ' + (q.selected === cur.answer ? 'ok' : 'ng') + '">' +
                '<b>' + (q.selected === cur.answer ? '정답이에요! 🎉' : '아쉬워요! 정답은 “' + esc(cur.options[cur.answer]) + '”') + '</b>' +
                '<p>' + esc(cur.explain) + '</p>' +
              '</div>'
            : '') +
        '</div>' +
        (q.answered
          ? '<button class="btn btn-primary btn-block btn-lg quiz-next" id="quizNextBtn" type="button">' + (q.idx + 1 >= total ? '결과 보기 →' : '다음 문제 →') + '</button>'
          : '') +
      '</div>';

    panel.onclick = function (e) {
      const optBtn = e.target.closest('.quiz-opt');
      if (optBtn) {
        if (q.answered) return;
        const i = parseInt(optBtn.getAttribute('data-opt'), 10);
        q.selected = i; q.answered = true;
        if (i === cur.answer) q.score += 1; else q.wrong.push(cur);
        renderQuiz();
        return;
      }
      if (e.target.closest('#quizNextBtn')) {
        if (q.idx + 1 >= total) {
          q.finished = true;
          const p = getCourseProgress(c.id);
          const best = Math.max(p.quizScore || 0, q.score);
          setProgress(c.id, { quiz: true, quizScore: best });
          markStudied();
          updateStageTabs();
          renderQuiz();
        } else {
          q.idx += 1; q.selected = null; q.answered = false;
          renderQuiz();
        }
      }
    };
  }

  function renderQuizResult() {
    const panel = document.getElementById('stageQuiz');
    const q = state.quiz, c = state.course;
    if (!panel || !q || !c) return;
    const total = q.questions.length;
    const pct = total ? Math.round((q.score / total) * 100) : 0;
    let msg = '스크립트를 한 번 더 보고 오면 훨씬 쉬워져요';
    if (pct >= 90) msg = '완벽에 가까워요! 🏆';
    else if (pct >= 70) msg = '잘하고 있어요! 👏';
    else if (pct >= 50) msg = '조금만 더 다듬어 봐요 💪';

    const wrongHTML = q.wrong.map(function (w, wi) {
      if (w.type === 'meaning') {
        const saved = isSaved(w.term);
        return '<div class="wrong-item"><b>' + esc(w.term) + '</b><span>' + esc(w.options[w.answer]) + '</span>' +
          (saved ? '' : '<button class="btn btn-ghost btn-sm" type="button" data-qsave="' + wi + '">복습에 담기</button>') + '</div>';
      }
      return '<div class="wrong-item"><b>“' + esc(w.options[w.answer]) + '”</b><span>빈칸 정답</span></div>';
    }).join('');

    panel.innerHTML =
      '<div class="quiz-result">' +
        '<div class="score-ring" style="--score-pct:' + pct + '%"><div><b>' + q.score + '/' + total + '</b><span>정답</span></div></div>' +
        '<h3>' + msg + '</h3>' +
        '<p>퀴즈 완료! 틀린 문제는 아래에서 복습 카드로 담아 둘 수 있어요.</p>' +
        (q.wrong.length ? '<div class="wrong-list">' + wrongHTML + '</div>' : '') +
        '<div class="btn-row">' +
          '<button class="btn btn-primary" id="quizRetry" type="button">다시 풀기</button>' +
          '<button class="btn btn-ghost" id="quizToShadow" type="button">쉐도잉으로 돌아가기</button>' +
        '</div>' +
      '</div>';

    panel.onclick = function (e) {
      const sv = e.target.closest('[data-qsave]');
      if (sv) {
        const wi = parseInt(sv.getAttribute('data-qsave'), 10);
        const w = q.wrong[wi];
        if (!w) return;
        const t = (c.terms || []).find(function (x) { return x.term === w.term; });
        if (!t) return;
        addToSRS({ term: t.term, meaning: t.meaning, pos: t.pos, example: t.example, exampleKo: t.exampleKo, courseId: c.id, courseBadge: c.badge });
        sv.textContent = '✓ 담김';
        sv.disabled = true;
        toast('⭐ 오늘의 복습에 담았어요 · 첫 복습은 내일!');
        return;
      }
      if (e.target.closest('#quizRetry')) {
        state.quiz = { courseId: c.id, questions: buildQuiz(c), idx: 0, selected: null, answered: false, score: 0, wrong: [], finished: false };
        renderQuiz();
        return;
      }
      if (e.target.closest('#quizToShadow')) setStage(2);
    };
  }

  /* ============================================================
     REVIEW (1일 → 3일 → 7일 SRS)
     ============================================================ */
  function renderReview() {
    const el = document.getElementById('view-review');
    if (!el) return;
    el.onclick = null;

    const list = getSRS();
    const now = Date.now();
    const due = list.filter(function (x) { return x.dueAt <= now; }).sort(function (a, b) { return a.dueAt - b.dueAt; });

    if (state.review && state.review.active) {
      renderReviewSession(el);
      return;
    }

    const counts = [0, 0, 0, 0];
    list.forEach(function (x) { counts[Math.min(3, x.level || 0)] += 1; });
    const nextDue = list.filter(function (x) { return x.dueAt > now; }).sort(function (a, b) { return a.dueAt - b.dueAt; })[0] || null;

    let body = '';
    if (!list.length) {
      body =
        '<div class="empty-state">' +
          '<span class="emoji">📚</span>' +
          '<h3>아직 복습할 카드가 없어요</h3>' +
          '<p>영상에서 모르는 단어를 탭하면 여기로 차곡차곡 모여요.<br>1일 → 3일 → 7일 간격으로 다시 만나요.</p>' +
          '<button class="btn btn-primary" id="revGoHome" type="button">코스에서 단어 모으러 가기</button>' +
        '</div>';
    } else if (due.length) {
      body =
        '<div class="review-ready card" style="text-align:center;padding:26px 18px">' +
          '<span class="emoji" style="font-size:38px;display:block;margin-bottom:6px">🧠</span>' +
          '<h3 style="margin:0 0 6px;font-size:19px;font-weight:800">오늘 복습할 카드 <span class="accent-mint">' + due.length + '</span>장이 기다리고 있어요</h3>' +
          '<p class="muted" style="margin:0 0 16px;font-size:13px">뜻이 기억나면 3일 뒤로, 안 나오면 1일 단계로 돌아가요.</p>' +
          '<button class="btn btn-primary btn-lg btn-block" id="revStartDue" type="button">오늘의 복습 시작 →</button>' +
        '</div>';
    } else {
      body =
        '<div class="empty-state">' +
          '<span class="emoji">✅</span>' +
          '<h3>오늘 복습은 모두 끝냈어요!</h3>' +
          '<p>' + (nextDue ? '다음 복습: <b>' + dueLabel(nextDue.dueAt) + '</b> · ' + list.filter(function (x) { return dayDiff(x.dueAt) <= dayDiff(nextDue.dueAt); }).length + '장' : '') + '</p>' +
          '<button class="btn btn-ghost" id="revPreviewAll" type="button">미리 복습하기 (' + list.length + '장)</button>' +
        '</div>';
    }

    el.innerHTML =
      '<div class="page-head">' +
        '<h1>오늘의 복습</h1>' +
        '<p>1일 → 3일 → 7일 간격으로 다시 만나는 <span>망각곡선 복습</span>이에요.</p>' +
      '</div>' +
      '<div class="mini-stats">' +
        '<div><b>' + due.length + '</b><span>오늘 복습</span></div>' +
        '<div><b>' + list.length + '</b><span>전체 카드</span></div>' +
        '<div><b>' + counts[3] + '</b><span>완료</span></div>' +
      '</div>' +
      '<div class="srs-ladder">' +
        '<div class="ladder-step s0"><b>' + counts[0] + '</b><span>1일 단계</span></div>' +
        '<div class="ladder-step s1"><b>' + counts[1] + '</b><span>3일 단계</span></div>' +
        '<div class="ladder-step s2"><b>' + counts[2] + '</b><span>7일 단계</span></div>' +
        '<div class="ladder-step s3"><b>' + counts[3] + '</b><span>완료</span></div>' +
      '</div>' +
      '<div class="review-stage">' + body + '</div>';

    const goHome = $('#revGoHome', el); if (goHome) goHome.addEventListener('click', function () { showView('home'); });
    const prevAll = $('#revPreviewAll', el); if (prevAll) prevAll.addEventListener('click', function () { startReview('preview'); });
    const startDue = $('#revStartDue', el); if (startDue) startDue.addEventListener('click', function () { startReview('due'); });
  }

  function startReview(mode) {
    const list = getSRS();
    const now = Date.now();
    let cards = mode === 'preview'
      ? list.slice().sort(function (a, b) { return a.dueAt - b.dueAt; })
      : list.filter(function (x) { return x.dueAt <= now; }).sort(function (a, b) { return a.dueAt - b.dueAt; });
    if (!cards.length) { toast('오늘 복습할 카드가 없어요'); return; }
    state.review = {
      active: true,
      queue: cards.map(function (c) { return c.id; }),
      total: cards.length,
      reviewed: [],
      requeued: [],
      known: 0,
      again: 0,
      flipped: false,
      done: false
    };
    renderReview();
  }

  function renderReviewSession(el) {
    const s = state.review;
    const list = getSRS();

    if (s.done) {
      const counts = [0, 0, 0, 0];
      list.forEach(function (x) { counts[Math.min(3, x.level || 0)] += 1; });
      el.innerHTML =
        '<div class="review-stage">' +
          '<div class="review-done">' +
            '<span class="big-emoji">🎉</span>' +
            '<h3>오늘의 복습 완료!</h3>' +
            '<p>기억한 카드 ' + s.known + '장 · 다시 외운 카드 ' + s.again + '장</p>' +
            '<div class="schedule-list">' +
              '<div class="schedule-row"><b>1일 단계</b><span>' + counts[0] + '장 · 내일 다시</span></div>' +
              '<div class="schedule-row"><b>3일 단계</b><span>' + counts[1] + '장 · 3일 뒤</span></div>' +
              '<div class="schedule-row"><b>7일 단계</b><span>' + counts[2] + '장 · 7일 뒤</span></div>' +
              '<div class="schedule-row"><b>완료</b><span>' + counts[3] + '장 · 30일 뒤</span></div>' +
            '</div>' +
            '<div class="btn-row">' +
              '<button class="btn btn-primary" id="revFinish" type="button">확인</button>' +
              '<button class="btn btn-ghost" id="revDoneHome" type="button">코스 보기</button>' +
            '</div>' +
          '</div>' +
        '</div>';
      const fin = document.getElementById('revFinish');
      if (fin) fin.addEventListener('click', function () { state.review = null; renderReview(); });
      const dh = document.getElementById('revDoneHome');
      if (dh) dh.addEventListener('click', function () { state.review = null; showView('home'); });
      return;
    }

    if (!s.queue.length) { s.done = true; renderReview(); return; }
    const curId = s.queue[0];
    const card = list.find(function (x) { return x.id === curId; });
    if (!card) { s.queue.shift(); renderReview(); return; }

    const lvl = Math.min(3, card.level || 0);
    const pct = s.total ? Math.round((s.reviewed.length / s.total) * 100) : 0;
    let nextText = '';
    if (s.flipped) {
      const nextLvl = Math.min(3, lvl + 1);
      nextText = '다음 복습: 기억났어요 → ' + (nextLvl >= 3 ? '완료 (30일 뒤)' : LEVEL_NAME[nextLvl] + ' 단계');
    }

    el.innerHTML =
      '<div class="review-stage">' +
        '<div class="review-progress">' +
          '<div class="bar"><i style="width:' + pct + '%"></i></div>' +
          '<span>' + s.reviewed.length + ' / ' + s.total + ' · 기억 ' + s.known + ' · 다시 ' + s.again + '</span>' +
        '</div>' +
        '<div class="review-card" id="revCard" role="button" tabindex="0" aria-label="카드를 눌러 뜻 보기">' +
          '<div class="rc-top">' +
            '<span class="rc-badge s' + lvl + '">' + LEVEL_LABEL[lvl] + '</span>' +
            '<span class="rc-course">' + esc(card.courseBadge || '내 단어장') + '</span>' +
          '</div>' +
          '<div class="rc-term">' + esc(card.term) + '</div>' +
          '<p class="rc-pos">' + esc(card.pos || '표현') + '</p>' +
          (s.flipped
            ? '<div class="rc-back">' +
                '<p class="rc-meaning">' + esc(card.meaning) + '</p>' +
                (card.example ? '<p class="rc-ex">“' + esc(card.example) + '”</p>' : '') +
                (card.exampleKo ? '<p class="rc-ex-ko">' + esc(card.exampleKo) + '</p>' : '') +
                (nextText ? '<p class="rc-schedule">' + esc(nextText) + '</p>' : '') +
              '</div>'
            : '<p class="rc-hint">카드를 탭하면 뜻과 예문이 보여요</p>') +
        '</div>' +
        '<div class="review-actions">' +
          (s.flipped
            ? '<div class="ans-row">' +
                '<button class="btn btn-ghost" id="revAgain" type="button">😵 안 나왔어요</button>' +
                '<button class="btn btn-mint" id="revKnown" type="button">😎 기억났어요</button>' +
              '</div>'
            : '<button class="btn btn-ghost btn-lg btn-block" id="revFlip" type="button">뜻 보기</button>') +
          '<div style="text-align:center"><button class="btn btn-sm" id="revQuit" type="button" style="background:transparent;border:0;color:var(--dim)">그만하기</button></div>' +
        '</div>' +
      '</div>';

    const flip = function () { if (!s.flipped) { s.flipped = true; renderReview(); } };
    const cardEl = document.getElementById('revCard');
    if (cardEl) {
      cardEl.addEventListener('click', flip);
      cardEl.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip(); } });
    }
    const flipBtn = document.getElementById('revFlip');
    if (flipBtn) flipBtn.addEventListener('click', function (e) { e.stopPropagation(); flip(); });

    const answer = function (known) {
      const id = s.queue.shift();
      reviewAnswer(id, known);
      markStudied();
      if (known) {
        s.known += 1;
        if (s.reviewed.indexOf(id) === -1) s.reviewed.push(id);
      } else {
        s.again += 1;
        if (s.requeued.indexOf(id) === -1) {
          s.requeued.push(id);
          s.queue.push(id); // 같은 세션에서 한 번 더
        } else if (s.reviewed.indexOf(id) === -1) {
          s.reviewed.push(id);
        }
      }
      s.flipped = false;
      if (!s.queue.length) s.done = true;
      renderReview();
    };
    const againBtn = document.getElementById('revAgain');
    if (againBtn) againBtn.addEventListener('click', function () { answer(false); });
    const knownBtn = document.getElementById('revKnown');
    if (knownBtn) knownBtn.addEventListener('click', function () { answer(true); });
    const quitBtn = document.getElementById('revQuit');
    if (quitBtn) quitBtn.addEventListener('click', function () {
      if (window.confirm('오늘 복습을 그만할까요? 지금까지의 결과는 저장돼 있어요.')) { state.review = null; renderReview(); }
    });
  }

  /* ============================================================
     VOCAB
     ============================================================ */
  function renderVocab() {
    const el = document.getElementById('view-vocab');
    if (!el) return;
    const list = getSRS().slice().sort(function (a, b) { return (b.savedAt || 0) - (a.savedAt || 0); });

    el.innerHTML =
      '<div class="page-head">' +
        '<h1>내 단어장</h1>' +
        '<p>저장한 단어와 표현 <span>' + list.length + '개</span> · 탭해서 모은 단어는 1일→3일→7일 간격으로 다시 만나요.</p>' +
      '</div>' +
      '<div class="vocab-toolbar">' +
        '<div class="search-box"><span class="ico" aria-hidden="true">🔍</span><input id="vocabSearch" type="search" placeholder="단어·뜻으로 검색" value="' + esc(state.vocabQuery) + '" autocomplete="off"></div>' +
        '<div class="filter-chips">' +
          [['all', '전체'], ['0', '1일 단계'], ['1', '3일 단계'], ['2', '7일 단계'], ['3', '완료']].map(function (x) {
            return '<button class="fchip' + (state.vocabFilter === x[0] ? ' on' : '') + '" data-fchip="' + x[0] + '" type="button">' + x[1] + '</button>';
          }).join('') +
        '</div>' +
      '</div>' +
      '<div class="vocab-list" id="vocabList"></div>';

    renderVocabList();

    el.onclick = function (e) {
      const chip = e.target.closest('[data-fchip]');
      if (chip) {
        state.vocabFilter = chip.getAttribute('data-fchip');
        renderVocab();
        return;
      }
      const del = e.target.closest('[data-vdel]');
      if (del) {
        const id = del.getAttribute('data-vdel');
        removeSRS(id);
        toast('단어장에서 삭제했어요');
        renderVocabList();
        return;
      }
    };
    const search = document.getElementById('vocabSearch');
    if (search) {
      search.addEventListener('input', function () {
        state.vocabQuery = search.value;
        renderVocabList();
      });
    }
  }

  function renderVocabList() {
    const box = document.getElementById('vocabList');
    if (!box) return;
    const list = getSRS().slice().sort(function (a, b) { return (b.savedAt || 0) - (a.savedAt || 0); });
    const q = state.vocabQuery.trim().toLowerCase();
    const f = state.vocabFilter;
    const filtered = list.filter(function (c) {
      if (f !== 'all' && String(Math.min(3, c.level || 0)) !== f) return false;
      if (!q) return true;
      return ((c.term || '') + ' ' + (c.meaning || '') + ' ' + (c.example || '') + ' ' + (c.courseBadge || '')).toLowerCase().indexOf(q) !== -1;
    });
    if (!list.length) {
      box.innerHTML = '<div class="empty-state"><span class="emoji">📒</span><h3>단어장이 비어 있어요</h3><p>쉐도잉 화면에서 자막 속 단어를 탭하면 뜻을 확인하고 여기에 저장할 수 있어요.</p><button class="btn btn-primary" type="button" id="vocabEmptyGo">코스 보러 가기</button></div>';
      const g = document.getElementById('vocabEmptyGo');
      if (g) g.addEventListener('click', function () { showView('home'); });
      return;
    }
    if (!filtered.length) {
      box.innerHTML = '<div class="empty-state"><span class="emoji">🔎</span><h3>조건에 맞는 단어가 없어요</h3><p>검색어나 단계 필터를 바꿔 보세요.</p></div>';
      return;
    }
    box.innerHTML = filtered.map(function (c) {
      const lvl = Math.min(3, c.level || 0);
      return '<article class="vocab-item">' +
        '<div class="vi-top">' +
          '<b>' + esc(c.term) + '</b>' +
          '<span class="pos">' + esc(c.pos || '표현') + '</span>' +
          '<span class="stage-badge s' + lvl + '">' + LEVEL_LABEL[lvl] + '</span>' +
        '</div>' +
        '<p class="vi-meaning">' + esc(c.meaning) + '</p>' +
        (c.example ? '<p class="vi-ex">“' + esc(c.example) + '”' + (c.exampleKo ? '<span class="vi-ex-ko">' + esc(c.exampleKo) + '</span>' : '') + '</p>' : '') +
        '<div class="vi-foot">' +
          '<span>저장 ' + fmtDate(c.savedAt) + ' · 다음 복습 ' + dueLabel(c.dueAt) + '</span>' +
          '<button class="vi-del" type="button" data-vdel="' + esc(c.id) + '">삭제</button>' +
        '</div>' +
      '</article>';
    }).join('');
  }

  /* ============================================================
     ADD — YouTube URL / local files
     ============================================================ */
  function renderAdd() {
    const el = document.getElementById('view-add');
    if (!el) return;
    const customs = getCustomCourses();

    el.innerHTML =
      '<div class="page-head">' +
        '<h1>레슨 추가</h1>' +
        '<p>유튜브 링크를 붙여 넣거나, 내 폰·PC의 영상 파일을 불러와 <span>나만의 레슨</span>을 만드세요.</p>' +
      '</div>' +

      '<div class="card" id="cardAddYt">' +
        '<h3 class="card-title">① 유튜브 URL로 추가</h3>' +
        '<p class="hint" style="margin-top:0">유튜브 주소(또는 영상 ID)를 넣고 <b>영상 확인</b>을 누른 뒤, 자막(.srt/.vtt)을 붙여넣거나 타임스탬프를 적어 주세요. 자막 없이 바로 재생해도 됩니다.</p>' +
        '<div class="field-row" style="margin-top:12px">' +
          '<input id="ytUrlInput" type="url" inputmode="url" placeholder="https://www.youtube.com/watch?v=..." autocomplete="off" spellcheck="false">' +
          '<button id="ytCheckBtn" class="btn btn-ghost" type="button">영상 확인</button>' +
        '</div>' +
        '<div id="ytPreview" class="url-preview" hidden>' +
          '<img id="ytThumb" alt="">' +
          '<div><b id="ytTitleText">YouTube 영상</b><span id="ytIdText"></span></div>' +
        '</div>' +
        '<label class="field-label" for="ytTitleInput">레슨 제목 (선택)</label>' +
        '<input id="ytTitleInput" type="text" placeholder="예: 나의 첫 유튜브 레슨" autocomplete="off">' +
        '<label class="field-label" for="subText">자막 붙여넣기 — .srt / .vtt 또는 “0:16 문장” 타임스탬프 형식</label>' +
        '<textarea id="subText" rows="6" placeholder="00:00:16,000 --&gt; 00:00:21,000&#10;A few years ago, I felt like I was stuck in a rut.&#10;몇 년 전, 저는 틀에 박힌 생활에 갇힌 기분이었습니다.&#10;&#10;또는:&#10;0:16 A few years ago, I felt like I was stuck in a rut.&#10;0:16 몇 년 전, 저는 틀에 박힌 생활에 갇힌 기분이었습니다."></textarea>' +
        '<div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
          '<label class="file-btn" id="subFileLabel">📄 .srt / .vtt 파일 불러오기<input id="subFile" type="file" accept=".srt,.vtt,text/vtt,text/plain" hidden><span class="file-name" id="subFileName">선택 안 됨</span></label>' +
          '<span class="hint" id="subParseHint" style="margin:0"></span>' +
        '</div>' +
        '<p class="hint">💡 자막 한 칸에 영어 줄과 한국어 줄이 함께 있으면 자동으로 이중자막으로 나뉩니다. 영어만 있어도 단어 탭·퀴즈는 그대로 작동해요.</p>' +
        '<div class="btn-row">' +
          '<button id="saveCustomBtn" class="btn btn-primary" type="button">자막과 함께 저장하고 시작</button>' +
          '<button id="playNoSubBtn" class="btn btn-ghost" type="button">자막 없이 바로 재생</button>' +
        '</div>' +
      '</div>' +

      '<div class="card" id="cardAddLocal">' +
        '<h3 class="card-title">② 내 영상 파일로 공부하기 (.mp4 / .mov)</h3>' +
        '<p class="hint" style="margin-top:0">폰이나 PC에 있는 영상과 자막 파일을 고르면, 위 플레이어와 똑같이 <b>실시간 이중자막 · 구간반복 · 속도조절 · 단어 탭</b>이 작동합니다.</p>' +
        '<div class="file-pick-grid">' +
          '<label class="file-btn" id="localVideoLabel">🎬 영상 파일 선택 (.mp4 / .mov)<input id="localVideoFile" type="file" accept="video/*,.mp4,.mov,.m4v,.webm" hidden><span class="file-name" id="localVideoName">선택 안 됨</span></label>' +
          '<label class="file-btn" id="localSubLabel">📄 자막 파일 선택 (.srt / .vtt)<input id="localSubFile" type="file" accept=".srt,.vtt,text/vtt,text/plain" hidden><span class="file-name" id="localSubName">선택 안 됨</span></label>' +
        '</div>' +
        '<button id="startLocalBtn" class="btn btn-primary btn-block" type="button" disabled>이 영상으로 공부 시작</button>' +
        '<p class="hint">파일은 서버에 업로드되지 않고 이 브라우저 안에서만 재생돼요. 한국어 자막(.srt)은 영어 자막과 함께 한 파일에 넣거나, 자막 없이 영상만으로도 시작할 수 있어요.</p>' +
      '</div>' +

      '<div class="card" id="customListCard">' +
        '<h3 class="card-title">내가 추가한 레슨 <span class="count" style="font-size:11.5px;color:var(--mint)">' + customs.length + '</span></h3>' +
        (customs.length
          ? customs.map(function (c) {
              const linesN = (c.lines && c.lines.length) || 0;
              return '<div class="saved-course-row">' +
                (c.videoId ? '<img src="' + thumbUrl(c.videoId) + '" alt="" onerror="this.style.display=\'none\'">' : '') +
                '<div class="sc-body"><b>' + esc(c.title) + '</b><span>' + (linesN ? '자막 ' + linesN + '문장' : '자막 없음') + ' · ' + esc(c.videoId || '') + '</span></div>' +
                '<button class="btn btn-primary btn-sm" type="button" data-custom-open="' + esc(c.id) + '">열기</button>' +
                '<button class="sc-del" type="button" data-custom-del="' + esc(c.id) + '" aria-label="삭제">✕</button>' +
              '</div>';
            }).join('')
          : '<p class="hint" style="margin:0">아직 추가한 레슨이 없어요. 위에서 유튜브 URL로 첫 레슨을 만들어 보세요.</p>') +
      '</div>';

    /* --- URL check --- */
    const urlInput = $('#ytUrlInput', el);
    const titleInput = $('#ytTitleInput', el);
    const preview = $('#ytPreview', el);
    const subText = $('#subText', el);

    function checkUrl() {
      const id = parseYouTubeId(urlInput.value);
      if (!id) { toast('유튜브 주소를 인식하지 못했어요. 예: https://www.youtube.com/watch?v=...'); return null; }
      state.addYt = { videoId: id };
      $('#ytThumb', el).src = thumbUrl(id);
      $('#ytTitleText', el).textContent = 'YouTube 영상 · ' + id;
      $('#ytIdText', el).textContent = 'videoId: ' + id;
      preview.hidden = false;
      if (!titleInput.value.trim()) titleInput.value = '';
      return id;
    }
    $('#ytCheckBtn', el).addEventListener('click', checkUrl);
    urlInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); checkUrl(); } });

    function updateSubHint() {
      const txt = subText.value;
      const hint = $('#subParseHint', el);
      if (!txt.trim()) { hint.textContent = ''; return; }
      const parsed = parseSubtitles(txt);
      hint.textContent = parsed.length ? '✓ 자막 ' + parsed.length + '줄을 인식했어요' : '⚠ 자막 형식을 인식하지 못했어요';
      hint.style.color = parsed.length ? 'var(--mint)' : 'var(--amber)';
    }
    subText.addEventListener('input', updateSubHint);

    $('#subFile', el).addEventListener('change', function (e) {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      const label = $('#subFileLabel', el), nameEl = $('#subFileName', el);
      nameEl.textContent = f.name;
      label.classList.add('has-file');
      const reader = new FileReader();
      reader.onload = function () {
        subText.value = String(reader.result || '');
        updateSubHint();
        toast('자막 파일을 읽었어요');
      };
      reader.readAsText(f, 'utf-8');
    });

    function saveCustom(withSubs) {
      let id = state.addYt ? state.addYt.videoId : parseYouTubeId(urlInput.value);
      if (!id) { toast('먼저 유튜브 주소를 넣고 영상 확인을 눌러 주세요'); return; }
      state.addYt = { videoId: id };
      let lines = [];
      if (withSubs) lines = parseSubtitles(subText.value);
      if (withSubs && subText.value.trim() && !lines.length) {
        toast('자막을 인식하지 못했어요. .srt/.vtt 형식이나 “0:16 문장” 형식을 확인해 주세요');
        return;
      }
      const title = (titleInput.value.trim() || ('YouTube 레슨 · ' + id)).slice(0, 90);
      const course = {
        id: 'custom-' + id + '-' + Date.now().toString(36),
        badge: 'MY LESSON',
        title: title,
        shortTitle: title,
        subtitle: '내 유튜브 레슨 · ' + (lines.length ? '자막 ' + lines.length + '문장' : '자막 없음'),
        level: '커스텀',
        videoId: id,
        accent: '#e50914',
        description: '유튜브 URL로 직접 추가한 레슨입니다. 자막 속 단어를 탭해 단어장에 담아 보세요.',
        lines: lines,
        terms: [],
        custom: true,
        createdAt: Date.now()
      };
      const list = getCustomCourses();
      list.unshift(course);
      saveCustomCourses(list);
      toast(lines.length ? '레슨을 저장했어요 · 예습부터 시작!' : '레슨을 저장했어요 · 바로 재생!');
      openCourse(course.id, lines.length ? 1 : 2);
    }
    $('#saveCustomBtn', el).addEventListener('click', function () { saveCustom(true); });
    $('#playNoSubBtn', el).addEventListener('click', function () { saveCustom(false); });

    /* --- local files --- */
    state.localVideoFile = null;
    state.localSubFile = null;
    const startLocalBtn = $('#startLocalBtn', el);
    const vInput = $('#localVideoFile', el);
    const sInput = $('#localSubFile', el);

    function refreshLocalBtn() {
      startLocalBtn.disabled = !state.localVideoFile;
    }
    vInput.addEventListener('change', function () {
      const f = vInput.files && vInput.files[0];
      state.localVideoFile = f || null;
      $('#localVideoName', el).textContent = f ? f.name : '선택 안 됨';
      $('#localVideoLabel', el).classList.toggle('has-file', !!f);
      refreshLocalBtn();
    });
    sInput.addEventListener('change', function () {
      const f = sInput.files && sInput.files[0];
      state.localSubFile = f || null;
      $('#localSubName', el).textContent = f ? f.name : '선택 안 됨';
      $('#localSubLabel', el).classList.toggle('has-file', !!f);
    });

    startLocalBtn.addEventListener('click', function () {
      const vf = state.localVideoFile;
      if (!vf) { toast('영상 파일을 먼저 선택해 주세요'); return; }
      const go = function (subLines) {
        if (state.localUrl) { try { URL.revokeObjectURL(state.localUrl); } catch (e) { /* ignore */ } }
        state.localUrl = URL.createObjectURL(vf);
        const baseName = vf.name.replace(/\.[^.]+$/, '');
        const course = {
          id: 'local-lesson',
          badge: '내 영상',
          title: baseName || '내 영상 레슨',
          shortTitle: baseName || '내 영상 레슨',
          subtitle: '내 영상 파일 · ' + (subLines.length ? '자막 ' + subLines.length + '문장' : '자막 없음'),
          level: '내 영상',
          videoId: null,
          local: true,
          accent: '#10b981',
          description: '내 기기의 영상 파일로 공부하는 레슨입니다. 자막·구간반복·단어 탭이 모두 이 플레이어에서 작동해요.',
          lines: subLines,
          terms: []
        };
        state.localCourse = course;
        state.resumeTime[course.id] = null;
        openCourse(course.id, 2);
      };
      const sf = state.localSubFile;
      if (sf) {
        const reader = new FileReader();
        reader.onload = function () {
          const lines = parseSubtitles(String(reader.result || ''));
          if (!lines.length) toast('자막을 인식하지 못해 영상만으로 시작할게요');
          go(lines);
        };
        reader.onerror = function () { toast('자막 파일을 읽지 못했어요'); go([]); };
        reader.readAsText(sf, 'utf-8');
      } else {
        go([]);
      }
    });

    /* --- custom list actions --- */
    $('#customListCard', el).addEventListener('click', function (e) {
      const op = e.target.closest('[data-custom-open]');
      if (op) {
        const c = getCourse(op.getAttribute('data-custom-open'));
        if (c) openCourse(c.id, nextStageFor(c));
        return;
      }
      const del = e.target.closest('[data-custom-del]');
      if (del) {
        if (!window.confirm('이 레슨을 삭제할까요?')) return;
        saveCustomCourses(getCustomCourses().filter(function (x) { return x.id !== del.getAttribute('data-custom-del'); }));
        toast('레슨을 삭제했어요');
        renderAdd();
      }
    });
  }

  /* ============================================================
     GLOBAL BINDINGS & INIT
     ============================================================ */
  function bindGlobal() {
    $('#brandBtn').addEventListener('click', function () { showView('home'); });
    $('#duePill').addEventListener('click', function () { showView('review'); });

    $('#tabbar').addEventListener('click', function (e) {
      const tab = e.target.closest('.tab');
      if (!tab) return;
      const name = tab.dataset.nav;
      if (name === 'study') return;
      showView(name);
    });

    $('#sheetBackdrop').addEventListener('click', closeSheet);

    window.addEventListener('scroll', function () {
      const tb = document.getElementById('topbar');
      if (tb) tb.classList.toggle('scrolled', window.scrollY > 8);
    }, { passive: true });

    window.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        const sheet = document.getElementById('wordSheet');
        if (sheet && !sheet.hidden) closeSheet();
      }
    });

    // page hidden → pause
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) { try { if (state.view === 'study') plPause(); } catch (e) { /* ignore */ } }
    });
  }

  function init() {
    loadSettings();
    bindGlobal();
    showView('home');
    updateBadges();
    setInterval(tick, 80);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
