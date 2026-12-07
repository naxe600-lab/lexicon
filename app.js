(function () {
  "use strict";

  const STORAGE_WORDS = "lexicon.userWords";
  const STORAGE_PROGRESS = "lexicon.progress";
  const STORAGE_PREFS = "lexicon.prefs";
  const INTERVAL_DAYS = [0, 1, 3, 7, 14, 30];

  const $app = document.getElementById("app");
  let deferredPrompt = null;
  let toastTimer = null;
  let practice = null;
  let themeMenuOpen = false;
  const THEME_COLORS = { light: "#F7F1E6", dark: "#14110E" };

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (err) {
      return fallback;
    }
  }

  function saveJson(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
  }

  function seedWords() {
    return Array.isArray(window.SEED_WORDS) ? window.SEED_WORDS : [];
  }

  function userWords() {
    const list = loadJson(STORAGE_WORDS, []);
    return Array.isArray(list) ? list : [];
  }

  function allWords() {
    const extras = userWords();
    const overridden = new Set(extras.map((word) => normalizeId(word.id || word.word)));
    const base = seedWords().filter((word) => !overridden.has(normalizeId(word.id)));
    return base.concat(extras).sort((a, b) => a.word.localeCompare(b.word, "en", { sensitivity: "base" }));
  }

  function findWord(id) {
    return allWords().find((word) => word.id === id);
  }

  function normalizeId(value) {
    return String(value || "")
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "word";
  }

  function uniqueId(word, existing) {
    const base = normalizeId(word);
    if (!existing.has(base)) return base;
    let i = 2;
    while (existing.has(base + "-" + i)) i += 1;
    return base + "-" + i;
  }

  function progressMap() {
    const data = loadJson(STORAGE_PROGRESS, {});
    return data && typeof data === "object" ? data : {};
  }

  function saveProgress(map) {
    saveJson(STORAGE_PROGRESS, map);
  }

  function prefs() {
    const data = loadJson(STORAGE_PREFS, {});
    return data && typeof data === "object" ? data : {};
  }

  function savePrefs(next) {
    saveJson(STORAGE_PREFS, Object.assign(prefs(), next));
  }

  function themePref() {
    try {
      const q = new URLSearchParams(location.search).get("theme");
      if (q === "light" || q === "dark" || q === "auto") return q;
    } catch (err) {}
    const t = prefs().theme;
    return t === "light" || t === "dark" || t === "auto" ? t : "auto";
  }

  function resolvedTheme(pref) {
    const p = pref || themePref();
    if (p === "dark") return "dark";
    if (p === "light") return "light";
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }

  function applyTheme(pref) {
    if (pref === "light" || pref === "dark" || pref === "auto") {
      savePrefs({ theme: pref });
    }
    const p = themePref();
    const resolved = resolvedTheme(p);
    document.documentElement.setAttribute("data-theme", resolved);
    document.documentElement.setAttribute("data-theme-pref", p);
    document.documentElement.style.colorScheme = resolved;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", THEME_COLORS[resolved]);
  }

  function themeIcon(kind) {
    if (kind === "sun") {
      return '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 3v1.6M12 19.4V21M4.6 4.6l1.1 1.1M18.3 18.3l1.1 1.1M3 12h1.6M19.4 12H21M4.6 19.4l1.1-1.1M18.3 5.7l1.1-1.1"/></svg>';
    }
    if (kind === "auto") {
      return '<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="M12 3a9 9 0 1 0 0 18V3z"/><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>';
    }
    return '<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="M15.2 3.1a8.6 8.6 0 1 0 5.7 15.3A8.6 8.6 0 0 1 15.2 3.1z"/></svg>';
  }

  function todayKey() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return y + "-" + m + "-" + d;
  }

  function displayDate() {
    return new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  }

  function tocRows(words) {
    if (!words.length) return "";
    return (
      '<div class="toc">' +
      words
        .map(function (word) {
          const href = "#/words/" + encodeURIComponent(word.id);
          return (
            '<div class="toc-row">' +
            '<span class="toc-word"><a class="w" href="' + href + '">' + escapeHtml(word.word) + "</a>" +
            speakButton(word.word) +
            "</span>" +
            '<a class="d" href="' + href + '">' + escapeHtml(word.definition || "") + "</a></div>"
          );
        })
        .join("") +
      "</div>"
    );
  }


  function speechSupported() {
    return "speechSynthesis" in window && typeof SpeechSynthesisUtterance === "function";
  }

  let cachedVoice = null;
  let speakTimer = null;
  let longPressTimer = null;
  let longPressFired = false;

  function pickVoice() {
    const voices = window.speechSynthesis.getVoices() || [];
    if (!voices.length) return cachedVoice;
    const english = voices.filter(function (voice) {
      return /^en(-|_|$)/i.test(voice.lang) || /English/i.test(voice.name);
    });
    const pool = english.length ? english : voices;
    const score = function (voice) {
      const name = voice.name || "";
      const lang = voice.lang || "";
      let n = 0;
      if (/en-US/i.test(lang)) n += 8;
      else if (/^en/i.test(lang)) n += 4;
      if (/Google/i.test(name)) n += 6;
      if (/Samsung/i.test(name)) n += 6;
      if (/(Natural|Enhanced|Premium|Neural|WaveNet|Studio)/i.test(name)) n += 3;
      if (/compact|compact/i.test(name)) n -= 2;
      return n;
    };
    pool.sort(function (a, b) { return score(b) - score(a); });
    cachedVoice = pool[0] || null;
    return cachedVoice;
  }

  function refreshVoice() {
    pickVoice();
  }

  function initSpeech() {
    if (!speechSupported()) {
      document.documentElement.setAttribute("data-speech", "off");
      return;
    }
    document.documentElement.setAttribute("data-speech", "on");
    refreshVoice();
    if (window.speechSynthesis.addEventListener) {
      window.speechSynthesis.addEventListener("voiceschanged", refreshVoice);
    } else {
      window.speechSynthesis.onvoiceschanged = refreshVoice;
    }
  }

  function speakText(text) {
    if (!speechSupported() || !text) return;
    const utter = new SpeechSynthesisUtterance(String(text).trim());
    if (!utter.text) return;
    utter.lang = "en-US";
    utter.rate = 0.88;
    utter.pitch = 1;
    const voice = pickVoice();
    if (voice) {
      utter.voice = voice;
      if (voice.lang) utter.lang = voice.lang;
    }
    window.speechSynthesis.cancel();
    clearTimeout(speakTimer);
    speakTimer = setTimeout(function () {
      window.speechSynthesis.speak(utter);
    }, 60);
  }

  function speakIcon() {
    return '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3.8 9.6v4.8c0 .6.5 1.1 1.1 1.1h2.5L12.8 20V4L7.4 8.5H4.9c-.6 0-1.1.5-1.1 1.1z"/><path d="M16 9.2a3.2 3.2 0 0 1 0 5.6"/><path d="M18.2 7a6 6 0 0 1 0 10"/></svg>';
  }

  function speakButton(word, meaning) {
    if (!speechSupported() || !word) return "";
    return (
      '<button type="button" class="speak-btn" data-act="speak" data-say="' + escapeHtml(word) + '"' +
      (meaning ? ' data-meaning="' + escapeHtml(word + ". " + meaning) + '"' : "") +
      ' aria-label="Hear ' + escapeHtml(word) + '">' + speakIcon() + "</button>"
    );
  }

  function wordOfTheDay(words) {
    if (!words.length) return null;
    const key = todayKey();
    let hash = 2166136261;
    for (let i = 0; i < key.length; i += 1) {
      hash ^= key.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return words[Math.abs(hash) % words.length];
  }

  function isDue(map, id, now) {
    const entry = map[id];
    if (!entry || !entry.nextDue) return true;
    return entry.nextDue <= now;
  }

  function dueWords() {
    const map = progressMap();
    const now = Date.now();
    return allWords().filter((word) => isDue(map, word.id, now));
  }

  function markGotIt(id) {
    const map = progressMap();
    const entry = Object.assign({ box: 0, reviews: 0, lapses: 0 }, map[id] || {});
    entry.box = Math.min((entry.box || 0) + 1, INTERVAL_DAYS.length - 1);
    entry.reviews += 1;
    entry.nextDue = Date.now() + INTERVAL_DAYS[entry.box] * 24 * 60 * 60 * 1000;
    map[id] = entry;
    saveProgress(map);
  }

  function markAgain(id) {
    const map = progressMap();
    const entry = Object.assign({ box: 0, reviews: 0, lapses: 0 }, map[id] || {});
    entry.box = 0;
    entry.reviews += 1;
    entry.lapses += 1;
    entry.nextDue = Date.now();
    map[id] = entry;
    saveProgress(map);
  }

  function route() {
    const hash = (location.hash || "#/").replace(/^#/, "");
    const parts = hash.split("/").filter(Boolean);
    if (!parts.length) return { name: "today" };
    if (parts[0] === "words" && parts[1]) return { name: "detail", id: decodeURIComponent(parts[1]) };
    if (parts[0] === "words") return { name: "words" };
    if (parts[0] === "practice") return { name: "practice" };
    if (parts[0] === "add") return { name: "add", id: parts[1] ? decodeURIComponent(parts[1]) : null };
    return { name: "today" };
  }

  function go(path) {
    location.hash = path;
  }

  function toast(message) {
    let el = document.querySelector(".toast");
    if (!el) {
      el = document.createElement("div");
      el.className = "toast";
      document.body.appendChild(el);
    }
    el.textContent = message;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.remove();
    }, 2400);
  }

  function topbar(title, sub, back, isHome) {
    const pref = themePref();
    const resolved = resolvedTheme(pref);
    const icon = resolved === "dark" ? themeIcon("moon") : themeIcon("sun");
    const label = pref === "auto" ? "Theme, currently auto" : (resolved === "dark" ? "Theme, currently dark" : "Theme, currently light");
    const choices = [
      ["light", "sun", "Light", "Always use light"],
      ["dark", "moon", "Dark", "Always use night mode"],
      ["auto", "auto", "Auto", "Follow the phone"]
    ];
    const menu = choices.map(function (item) {
      const on = pref === item[0] ? " is-on" : "";
      return (
        '<button class="' + on.trim() + '" data-act="set-theme" data-theme="' + item[0] + '" role="menuitemradio" aria-checked="' + (pref === item[0] ? "true" : "false") + '">' +
        '<span class="choice-icon">' + themeIcon(item[1]) + "</span>" +
        "<span>" + item[2] + '<span class="choice-sub">' + item[3] + "</span></span></button>"
      );
    }).join("");
    return (
      '<header class="masthead">' +
      (back ? '<button class="back-btn" data-act="back" aria-label="Back">←</button>' : "") +
      '<div class="topbar-text"><h1>' + escapeHtml(title) + "</h1>" +
      (!isHome && sub ? '<p class="sub">' + escapeHtml(sub) + "</p>" : "") +
      "</div>" +
      '<div class="masthead-right">' +
      (isHome ? '<p class="masthead-date">' + escapeHtml(displayDate()) + "</p>" : "") +
      '<div class="theme-wrap">' +
      '<button class="icon-btn theme-btn" data-act="theme-menu" aria-label="' + label + '" aria-expanded="' + (themeMenuOpen ? "true" : "false") + '" aria-haspopup="true">' +
      icon + "</button>" +
      (themeMenuOpen ? '<div class="theme-menu" role="menu" aria-label="Theme">' + menu + "</div>" : "") +
      "</div></div></header>"
    );
  }

  function nav(active) {
    const due = dueWords().length;
    const badge = due ? '<span class="badge">' + due + "</span>" : "";
    const items = [
      ["today", "Today", "⌂"],
      ["words", "Words", "Aa"],
      ["practice", "Practice", "✦"],
      ["add", "Add", "+"]
    ];
    return (
      '<nav class="nav" aria-label="Main"><div class="nav-inner">' +
      items
        .map((item) => {
          const on = active === item[0] ? " active" : "";
          const extra = item[0] === "practice" ? badge : "";
          return (
            '<a class="' + on.trim() + '" href="#/' + item[0] + '">' +
            extra +
            '<span class="ico">' + item[2] + "</span>" +
            item[1] +
            "</a>"
          );
        })
        .join("") +
      "</div></nav>"
    );
  }

  function renderToday() {
    const words = allWords();
    const daily = wordOfTheDay(words);
    const due = dueWords().length;
    const hiddenInstall = prefs().hideInstall || window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone;
    let install = "";
    if (!hiddenInstall) {
      install =
        '<section class="notes-block">' +
        "<h3>Put Lexicon on your home screen</h3>" +
        "<p>Then it opens like an app, even when you're offline.</p>" +
        (deferredPrompt
          ? '<button class="btn btn-primary" data-act="install" style="margin-top:12px">Add to home screen</button>'
          : "<ol><li>Tap the <strong>three dots</strong> at the top right of Chrome.</li>" +
            "<li>Tap <strong>Add to Home screen</strong> or <strong>Install app</strong>.</li>" +
            "<li>Tap <strong>Add</strong>.</li></ol>") +
        '<button class="btn btn-ghost" data-act="hide-install" style="margin-top:10px">Got it, hide this</button>' +
        "</section>";
    }

    const pronLine = daily
      ? [daily.pronunciation, daily.partOfSpeech].filter(Boolean).join("  ·  ")
      : "";
    const dailyHero = daily
      ? '<article class="hero">' +
        '<p class="kicker">Word of the day</p>' +
        '<div class="word-line"><h2 class="word"><a href="#/words/' + encodeURIComponent(daily.id) + '">' + escapeHtml(daily.word) + "</a></h2>" +
        speakButton(daily.word, daily.definition) +
        "</div>" +
        '<a class="hero-body" href="#/words/' + encodeURIComponent(daily.id) + '">' +
        (pronLine ? '<p class="pron">' + escapeHtml(pronLine) + "</p>" : "") +
        (daily.definition ? '<p class="dek">' + escapeHtml(daily.definition) + "</p>" : "") +
        (daily.etymology ? '<p class="etymology">' + escapeHtml(daily.etymology) + "</p>" : "") +
        (daily.example ? '<p class="example">“' + escapeHtml(daily.example) + "”</p>" : "") +
        "</a></article>"
      : "";

    const practiceCopy = due
      ? due + (due === 1 ? " word is" : " words are") + " ready to practice"
      : "You're all caught up — practice anyway";

    const others = words.filter(function (word) { return !daily || word.id !== daily.id; });

    $app.innerHTML =
      topbar("Lexicon", "", false, true) +
      '<main class="page">' +
      dailyHero +
      '<p class="practice-line"><a href="#/practice">' + escapeHtml(practiceCopy) + "</a></p>" +
      '<h2 class="section">Also in the collection</h2>' +
      (others.length ? tocRows(others) : '<p class="muted">Your other words will show up here.</p>') +
      install +
      '<section class="notes-block"><h3>Save a copy</h3>' +
      "<p>Export your words and practice progress, or bring a saved file back in.</p>" +
      '<div class="btn-row" style="margin-top:12px">' +
      '<button class="btn btn-ghost" data-act="export">Export</button>' +
      '<button class="btn btn-ghost" data-act="import">Import</button></div>' +
      '<input id="import-file" type="file" accept="application/json,.json" hidden>' +
      "</section></main>" +
      nav("today");
  }

  function renderWords(query) {
    const q = (query || "").trim().toLowerCase();
    const words = allWords().filter((word) => {
      if (!q) return true;
      const hay = [word.word, word.pronunciation, word.definition, word.partOfSpeech, word.example, word.notes]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.indexOf(q) !== -1;
    });
    $app.innerHTML =
      topbar("Words", "Find any word in your collection") +
      '<main class="page">' +
      '<div class="search-wrap"><span class="search-icon">⌕</span>' +
      '<input type="search" id="word-search" placeholder="Search words" value="' + escapeHtml(query || "") + '" autocomplete="off"></div>' +
      '<p class="count">' + words.length + (words.length === 1 ? " word" : " words") + "</p>" +
      (words.length ? tocRows(words) : '<div class="empty"><h2>No matches</h2><p>Try a different word or part of the meaning.</p></div>') +
      "</main>" +
      nav("words");

    const input = document.getElementById("word-search");
    if (input) {
      input.addEventListener("input", () => renderWords(input.value));
      if (query) {
        const end = input.value.length;
        input.focus();
        input.setSelectionRange(end, end);
      }
    }
  }

  function renderDetail(id) {
    const word = findWord(id);
    if (!word) {
      $app.innerHTML = topbar("Word", "", true) + '<main class="page"><div class="empty"><h2>Word not found</h2></div></main>' + nav("words");
      return;
    }
    const userAdded = word.source === "user";
    const pronLine = [word.pronunciation, word.partOfSpeech].filter(Boolean).join("  ·  ");
    $app.innerHTML =
      topbar("Word", "", true) +
      '<main class="page">' +
      '<p class="kicker">' + (userAdded ? "Added by you" : "From the collection") + "</p>" +
      '<div class="word-line"><h2 class="detail-word">' + escapeHtml(word.word) + "</h2>" +
      speakButton(word.word, word.definition) +
      "</div>" +
      (pronLine ? '<p class="pron">' + escapeHtml(pronLine) + "</p>" : "") +
      (speechSupported() && word.definition
        ? '<button type="button" class="speak-meaning" data-act="speak-meaning" data-say="' +
          escapeHtml(word.word + ". " + word.definition) +
          '">Hear the meaning</button>'
        : "") +
      (word.definition ? '<p class="dek">' + escapeHtml(word.definition) + "</p>" : "") +
      (word.etymology ? '<p class="etymology">' + escapeHtml(word.etymology) + "</p>" : "") +
      (word.example ? '<p class="example">“' + escapeHtml(word.example) + "”</p>" : "") +
      (word.notes ? '<div class="section"><h3>Good to know</h3><p>' + escapeHtml(word.notes) + "</p></div>" : "") +
      '<div class="stack" style="margin-top:28px">' +
      '<button class="btn btn-primary" data-act="practice-one" data-id="' + escapeHtml(word.id) + '">Practice this word</button>' +
      (userAdded
        ? '<a class="btn btn-ghost" href="#/add/' + encodeURIComponent(word.id) + '">Edit this word</a>' +
          '<button class="btn btn-ghost danger" data-act="delete-word" data-id="' + escapeHtml(word.id) + '">Delete this word</button>'
        : "") +
      "</div></main>" +
      nav("words");
  }

  function startPractice(ids) {
    const queue = ids.slice();
    for (let i = queue.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = queue[i];
      queue[i] = queue[j];
      queue[j] = tmp;
    }
    practice = { queue: queue, index: 0, flipped: false, done: 0, again: 0, started: queue.length };
    render();
  }

  function currentPracticeWord() {
    if (!practice || !practice.queue.length) return null;
    return findWord(practice.queue[practice.index]);
  }

  function renderPractice() {
    if (!practice) {
      const due = dueWords();
      const total = allWords().length;
      $app.innerHTML =
        topbar("Practice", "A quick flip through your words") +
        '<main class="page">' +
        '<p class="kicker">Today\'s review</p>' +
        '<h2 class="display-word" style="font-size:2.8rem">' +
        (due.length ? due.length + " ready" : "All caught up") +
        "</h2>" +
        '<p class="dek">' +
        (due.length
          ? "I'll show you the word first. See if you remember the meaning, then check yourself."
          : "Nothing is due right now. You can still run through your collection.") +
        "</p>" +
        '<div class="btn-row single" style="margin-top:8px">' +
        (due.length
          ? '<button class="btn btn-primary" data-act="start-due">Start practice</button>'
          : '<button class="btn btn-primary" data-act="start-all">Practice anyway</button>') +
        "</div>" +
        (due.length && total > due.length
          ? '<button class="btn btn-ghost" data-act="start-all" style="margin-top:10px">Practice all ' + total + " words</button>"
          : "") +
        "</main>" +
        nav("practice");
      return;
    }

    const word = currentPracticeWord();
    if (!word) {
      $app.innerHTML =
        topbar("Practice", "") +
        '<main class="page"><div class="empty">' +
        '<p class="kicker">Finished</p>' +
        "<h2>Nice work</h2>" +
        "<p>You got " + practice.done + (practice.done === 1 ? " word" : " words") +
        (practice.again ? ", and marked " + practice.again + " to try again later" : "") +
        ".</p>" +
        '<div class="stack" style="margin-top:18px">' +
        '<button class="btn btn-primary" data-act="start-due">Practice due words</button>' +
        '<button class="btn btn-ghost" data-act="end-practice">Back to Today</button>' +
        "</div></div></main>" +
        nav("practice");
      return;
    }

    const remaining = practice.queue.length;
    const seen = practice.done + 1;
    const total = practice.started;
    $app.innerHTML =
      topbar("Practice", "") +
      '<main class="page flash-wrap">' +
      '<p class="progress-line">' + seen + " of " + total + (remaining ? " · " + remaining + " left" : "") + "</p>" +
      '<div class="flash-card" data-act="flip" role="button" tabindex="0" aria-label="Flip card">' +
      '<div class="word-line"><p class="flash-word">' + escapeHtml(word.word) + "</p>" +
      speakButton(word.word, word.definition) +
      "</div>" +
      ((word.pronunciation || word.partOfSpeech)
        ? '<p class="pron">' + escapeHtml([word.pronunciation, word.partOfSpeech].filter(Boolean).join("  ·  ")) + "</p>"
        : "") +
      (practice.flipped
        ? '<p class="meaning dek">' + escapeHtml(word.definition || "") + "</p>" +
          (word.example ? '<p class="example">“' + escapeHtml(word.example) + "”</p>" : "")
        : '<p class="tap-hint">Tap to see the meaning</p>') +
      "</div>" +
      (practice.flipped
        ? '<div class="btn-row"><button class="btn btn-again" data-act="again">Again</button>' +
          '<button class="btn btn-pine" data-act="got-it">Got it</button></div>'
        : '<div class="btn-row single"><button class="btn btn-ghost" data-act="flip">Show the meaning</button></div>') +
      "</main>" +
      nav("practice");
  }

  function renderAdd(id) {
    const existing = id ? findWord(id) : null;
    const editing = existing && existing.source === "user";
    const word = editing ? existing : { word: "", pronunciation: "", partOfSpeech: "", definition: "", etymology: "", example: "", notes: "" };
    $app.innerHTML =
      topbar(editing ? "Edit word" : "Add a word", editing ? "Change the details, then save." : "Save a new word to your collection.") +
      '<main class="page"><form class="form" id="word-form">' +
      '<label>Word<input type="text" name="word" required value="' + escapeHtml(word.word) + '" placeholder="e.g. petrichor"></label>' +
      '<label>How to say it<span class="help">Optional</span><input type="text" name="pronunciation" value="' + escapeHtml(word.pronunciation || "") + '" placeholder="e.g. PET-rih-kor"></label>' +
      '<label>Part of speech<span class="help">Optional</span>' +
      '<select name="partOfSpeech">' +
      ["", "noun", "verb", "adjective", "adverb", "interjection", "phrase"]
        .map((opt) => '<option value="' + escapeHtml(opt) + '"' + (word.partOfSpeech === opt ? " selected" : "") + ">" + (opt || "Choose one") + "</option>")
        .join("") +
      "</select></label>" +
      '<label>Meaning<textarea name="definition" required placeholder="What does it mean?">' + escapeHtml(word.definition || "") + "</textarea></label>" +
      '<label>Example sentence<span class="help">Optional</span><textarea name="example" placeholder="Use it in a sentence">' + escapeHtml(word.example || "") + "</textarea></label>" +
      '<label>Where it comes from<span class="help">Optional</span><textarea name="etymology">' + escapeHtml(word.etymology || "") + "</textarea></label>" +
      '<label>A note to yourself<span class="help">Optional</span><textarea name="notes">' + escapeHtml(word.notes || "") + "</textarea></label>" +
      '<button class="btn btn-primary" type="submit">' + (editing ? "Save changes" : "Save word") + "</button>" +
      "</form></main>" +
      nav("add");

    const form = document.getElementById("word-form");
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      const data = new FormData(form);
      const next = {
        word: String(data.get("word") || "").trim(),
        pronunciation: String(data.get("pronunciation") || "").trim(),
        partOfSpeech: String(data.get("partOfSpeech") || "").trim(),
        definition: String(data.get("definition") || "").trim(),
        example: String(data.get("example") || "").trim(),
        etymology: String(data.get("etymology") || "").trim(),
        notes: String(data.get("notes") || "").trim(),
        source: "user",
        added: editing ? existing.added : todayKey()
      };
      if (!next.word || !next.definition) {
        toast("Please fill in the word and its meaning.");
        return;
      }
      const extras = userWords();
      if (editing) {
        next.id = existing.id;
        const idx = extras.findIndex((item) => item.id === existing.id);
        if (idx >= 0) extras[idx] = next;
        else extras.push(next);
      } else {
        const used = new Set(allWords().map((item) => item.id));
        next.id = uniqueId(next.word, used);
        extras.push(next);
      }
      saveJson(STORAGE_WORDS, extras);
      toast(editing ? "Saved." : "Added to your collection.");
      go("/words/" + encodeURIComponent(next.id));
    });
  }

  function exportData() {
    const payload = {
      exportedAt: new Date().toISOString(),
      words: allWords(),
      progress: progressMap()
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "lexicon-" + todayKey() + ".json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast("Saved a copy of your words.");
  }

  function importData(file) {
    const reader = new FileReader();
    reader.onload = function () {
      try {
        const data = JSON.parse(String(reader.result || ""));
        const incoming = Array.isArray(data) ? data : data.words;
        if (!Array.isArray(incoming)) throw new Error("No words list");
        const extras = userWords();
        const used = new Set(allWords().map((item) => item.id));
        const byWord = new Map(allWords().map((item) => [item.word.toLowerCase(), item]));
        let added = 0;
        incoming.forEach((raw) => {
          if (!raw || !raw.word || !raw.definition) return;
          const key = String(raw.word).toLowerCase();
          const already = byWord.get(key);
          const item = {
            id: already && already.source === "user" ? already.id : uniqueId(raw.word, used),
            word: String(raw.word).trim(),
            pronunciation: String(raw.pronunciation || "").trim(),
            partOfSpeech: String(raw.partOfSpeech || "").trim(),
            definition: String(raw.definition).trim(),
            example: String(raw.example || "").trim(),
            etymology: String(raw.etymology || "").trim(),
            notes: String(raw.notes || "").trim(),
            source: "user",
            added: raw.added || todayKey()
          };
          used.add(item.id);
          if (already && already.source === "user") {
            const idx = extras.findIndex((w) => w.id === already.id);
            if (idx >= 0) extras[idx] = item;
          } else if (!already) {
            extras.push(item);
            byWord.set(key, item);
            added += 1;
          }
        });
        saveJson(STORAGE_WORDS, extras);
        if (data && data.progress && typeof data.progress === "object") {
          saveProgress(Object.assign(progressMap(), data.progress));
        }
        toast(added ? "Imported " + added + (added === 1 ? " new word." : " new words.") : "Import finished. No new words to add.");
        render();
      } catch (err) {
        toast("That file didn't look like a Lexicon export.");
      }
    };
    reader.readAsText(file);
  }

  function handleClick(event) {
    if (themeMenuOpen && !event.target.closest(".theme-wrap")) {
      themeMenuOpen = false;
      const menu = document.querySelector(".theme-menu");
      const tbtn = document.querySelector(".theme-btn");
      if (menu) menu.remove();
      if (tbtn) tbtn.setAttribute("aria-expanded", "false");
    }
    const btn = event.target.closest("[data-act]");
    if (!btn) return;
    const act = btn.getAttribute("data-act");
    if (act === "speak" || act === "speak-meaning") {
      event.preventDefault();
      event.stopPropagation();
      if (act === "speak" && longPressFired) {
        longPressFired = false;
        return;
      }
      const text = btn.getAttribute("data-say") || "";
      speakText(text);
      return;
    }
    if (act === "theme-menu") {
      themeMenuOpen = !themeMenuOpen;
      render();
    } else if (act === "set-theme") {
      applyTheme(btn.getAttribute("data-theme"));
      themeMenuOpen = false;
      toast(themePref() === "auto" ? "Theme will follow your phone." : (resolvedTheme() === "dark" ? "Night mode is on." : "Light mode is on."));
      render();
    } else if (act === "back") {
      if (history.length > 1) history.back();
      else go("/");
    } else if (act === "hide-install") {
      savePrefs({ hideInstall: true });
      render();
    } else if (act === "install") {
      if (!deferredPrompt) return;
      deferredPrompt.prompt();
      deferredPrompt.userChoice.finally(() => {
        deferredPrompt = null;
        render();
      });
    } else if (act === "export") {
      exportData();
    } else if (act === "import") {
      const input = document.getElementById("import-file");
      if (input) input.click();
    } else if (act === "start-due") {
      const ids = dueWords().map((word) => word.id);
      if (!ids.length) {
        practice = { queue: [], index: 0, flipped: false, done: 0, again: 0, started: 0 };
        render();
        return;
      }
      startPractice(ids);
    } else if (act === "start-all") {
      startPractice(allWords().map((word) => word.id));
    } else if (act === "end-practice") {
      practice = null;
      go("/");
    } else if (act === "flip") {
      if (practice) practice.flipped = true;
      render();
    } else if (act === "got-it" || act === "again") {
      if (!practice || !practice.queue.length) return;
      const id = practice.queue[practice.index];
      if (act === "got-it") {
        markGotIt(id);
        practice.queue.splice(practice.index, 1);
        practice.done += 1;
      } else {
        markAgain(id);
        const card = practice.queue.splice(practice.index, 1)[0];
        practice.queue.push(card);
        practice.again += 1;
      }
      if (practice.index >= practice.queue.length) practice.index = 0;
      practice.flipped = false;
      render();
    } else if (act === "practice-one") {
      const id = btn.getAttribute("data-id");
      practice = null;
      startPractice([id]);
      go("/practice");
    } else if (act === "delete-word") {
      const id = btn.getAttribute("data-id");
      const word = findWord(id);
      if (!word || word.source !== "user") return;
      if (!confirm("Delete “" + word.word + "”? This only removes a word you added.")) return;
      saveJson(STORAGE_WORDS, userWords().filter((item) => item.id !== id));
      toast("Deleted.");
      go("/words");
    }
  }

  function render() {
    const r = route();
    if (r.name !== "practice") {
      /* keep an active session if the user jumps away and back */
    }
    if (r.name === "today") renderToday();
    else if (r.name === "words") renderWords("");
    else if (r.name === "detail") renderDetail(r.id);
    else if (r.name === "practice") renderPractice();
    else if (r.name === "add") renderAdd(r.id);
  }

  window.addEventListener("hashchange", function () {
    if (speechSupported()) {
      clearTimeout(speakTimer);
      window.speechSynthesis.cancel();
    }
    render();
  });
  document.addEventListener("click", handleClick);
  document.addEventListener("change", function (event) {
    if (event.target && event.target.id === "import-file" && event.target.files && event.target.files[0]) {
      importData(event.target.files[0]);
      event.target.value = "";
    }
  });
  window.addEventListener("beforeinstallprompt", function (event) {
    event.preventDefault();
    deferredPrompt = event;
    render();
  });
  window.addEventListener("appinstalled", function () {
    deferredPrompt = null;
    savePrefs({ hideInstall: true });
    toast("Lexicon is on your home screen.");
    render();
  });

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("./sw.js").catch(function () {});
    });
  }

  initSpeech();
  applyTheme();
  const colorScheme = window.matchMedia("(prefers-color-scheme: dark)");
  if (colorScheme.addEventListener) {
    colorScheme.addEventListener("change", function () {
      if (themePref() === "auto") {
        applyTheme();
        render();
      }
    });
  }

  document.addEventListener("pointerdown", function (event) {
    const btn = event.target.closest("[data-act='speak'][data-meaning]");
    if (!btn) return;
    longPressFired = false;
    clearTimeout(longPressTimer);
    longPressTimer = setTimeout(function () {
      longPressFired = true;
      speakText(btn.getAttribute("data-meaning"));
    }, 550);
  });
  function clearLongPress() {
    clearTimeout(longPressTimer);
    longPressTimer = null;
  }
  document.addEventListener("pointerup", clearLongPress);
  document.addEventListener("pointercancel", clearLongPress);
  document.addEventListener("contextmenu", function (event) {
    if (event.target.closest(".speak-btn")) event.preventDefault();
  });

  render();
})();
