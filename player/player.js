(() => {
  const SITE = new URL("../", window.location.href);
  const $ = (id) => document.getElementById(id);

  const audio = $("audio");
  const listView = $("listView");
  const playView = $("playView");
  const episodeList = $("episodeList");
  const cuesEl = $("cues");
  const hintEl = $("transcriptHint");
  const btnPlay = $("btnPlay");
  const btnPrev = $("btnPrev");
  const btnNext = $("btnNext");
  const btnList = $("btnList");
  const seek = $("seek");
  const tCur = $("tCur");
  const tDur = $("tDur");
  const nowTitle = $("nowTitle");
  const nowNo = $("nowNo");
  const tally = $("tally");
  const nowMeta = $("nowMeta");
  const dockTitle = $("dockTitle");

  let episodes = [];
  let index = -1;
  let cues = [];
  let activeCue = -1;
  let seeking = false;
  let advancing = false;
  let userScrolling = false;
  let scrollTimer = 0;
  let autoplayPending = false;

  const pad = (n) => String(n).padStart(2, "0");
  const fmt = (sec) => {
    if (!Number.isFinite(sec) || sec < 0) return "0:00";
    const s = Math.floor(sec);
    return `${Math.floor(s / 60)}:${pad(s % 60)}`;
  };
  const absUrl = (rel) => new URL(rel, SITE).href;

  function parseVtt(text) {
    const lines = text.replace(/^\uFEFF/, "").replace(/\r/g, "").split("\n");
    const out = [];
    const ts = (s) => {
      const p = s.trim().split(":");
      if (p.length === 3) return +p[0] * 3600 + +p[1] * 60 + parseFloat(p[2]);
      if (p.length === 2) return +p[0] * 60 + parseFloat(p[1]);
      return parseFloat(s);
    };
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].includes("-->")) continue;
      const [a, b] = lines[i].split("-->");
      const body = [];
      i += 1;
      while (i < lines.length && lines[i].trim() !== "") {
        body.push(lines[i]);
        i += 1;
      }
      const start = ts(a);
      const end = ts(b);
      const textCue = body.join(" ").trim();
      if (textCue) out.push({ start, end, text: textCue });
    }
    return out;
  }

  async function loadCatalog() {
    const res = await fetch(absUrl("episodes.json"), { cache: "no-cache" });
    if (!res.ok) throw new Error("讀不到課程清單");
    const data = await res.json();
    episodes = data.episodes || [];
    renderList();
    const want = Number(new URL(window.location.href).hash.replace(/^#/, ""));
    if (want) {
      const i = episodes.findIndex((e) => e.n === want);
      if (i >= 0) select(i, { autoplay: false, show: true });
    }
  }

  const pad2 = (n) => String(n).padStart(2, "0");
  const shortDate = (d) => d.slice(5).replace("-", ".");

  function renderList() {
    episodeList.innerHTML = "";
    episodes.forEach((ep, i) => {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ep";
      btn.innerHTML =
        `<span class="ep-no">${pad2(ep.n)}</span>` +
        `<span class="ep-title">${escapeHtml(ep.title)}</span>` +
        `<span class="ep-state"></span>` +
        `<span class="ep-meta">${escapeHtml(shortDate(ep.date))}　${escapeHtml(ep.category)}　${fmt(ep.duration)}` +
        (ep.vtt ? `<span class="ep-tx">附逐字稿</span>` : "") +
        `</span>`;
      btn.addEventListener("click", () => select(i, { autoplay: true, show: true }));
      li.appendChild(btn);
      episodeList.appendChild(li);
    });
    const total = episodes.reduce((s, e) => s + (e.duration || 0), 0);
    tally.textContent = `共 ${episodes.length} 集　約 ${Math.round(total / 60)} 分鐘`;
    markCurrent();
  }

  function markCurrent() {
    [...episodeList.children].forEach((li, i) => {
      const on = i === index;
      li.classList.toggle("now", on);
      const st = li.querySelector(".ep-state");
      if (st) st.textContent = on ? "播放中" : "";
    });
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function showPlayView() {
    listView.classList.add("hidden");
    playView.classList.remove("hidden");
    btnList.classList.remove("hidden");
  }

  function showListView() {
    playView.classList.add("hidden");
    listView.classList.remove("hidden");
    btnList.classList.add("hidden");
  }

  async function select(i, { autoplay = false, show = true } = {}) {
    if (i < 0 || i >= episodes.length) return;
    advancing = true;
    index = i;
    try {
    const ep = episodes[i];
    if (show) showPlayView();
    nowNo.textContent = `第 ${pad2(ep.n)} 集`;
    nowTitle.textContent = ep.title;
    nowMeta.textContent = `${ep.date}　${ep.category}`;
    dockTitle.textContent = ep.fullTitle || `第${ep.n}集｜${ep.title}`;
    markCurrent();
    history.replaceState(null, "", `#${ep.n}`);
    cues = [];
    activeCue = -1;
    cuesEl.innerHTML = "";
    hintEl.classList.toggle("hidden", !!ep.vtt);
    if (ep.vtt) {
      try {
        const res = await fetch(absUrl(ep.vtt), { cache: "no-cache" });
        if (res.ok) {
          cues = parseVtt(await res.text());
          renderCues();
        }
      } catch (err) {
        hintEl.textContent = "逐字稿暫時讀不到，先聽語音就好。";
        hintEl.classList.remove("hidden");
      }
    } else {
      hintEl.textContent = "這一集還沒有逐字稿，先聽語音就好。播完會自動接下集。";
    }

    const nextSrc = absUrl(ep.audio);
    const already = audio.src && audio.src.split("#")[0] === nextSrc;
    autoplayPending = autoplay;
    if (!already) {
      audio.src = nextSrc;
      audio.load();
    }
    setupMediaSession(ep);
    updateButtons();
    if (autoplay) {
      const playNow = () => {
        const p = audio.play();
        if (p && p.catch) p.catch(() => {});
      };
      if (already && audio.currentTime > 0 && !audio.ended) playNow();
      else if (audio.readyState >= 2) playNow();
      // otherwise wait for canplay in the listener
    }
    } finally {
      // Leave loop=true if we are mid auto-next; advanceFromEnd clears it.
      if (!audio.loop) advancing = false;
    }
  }

  function renderCues() {
    cuesEl.innerHTML = "";
    cues.forEach((c, i) => {
      const b = document.createElement("button");
      b.type = "button";
      const latin = (c.text.match(/[A-Za-z]/g) || []).length;
      const cjk = (c.text.match(/[\u3400-\u9fff]/g) || []).length;
      b.className = "cue" + (latin >= 6 && cjk <= 2 ? " en" : "");
      const span = document.createElement("span");
      span.className = "t";
      span.textContent = c.text;
      b.appendChild(span);
      b.addEventListener("click", () => {
        audio.currentTime = Math.max(0, c.start);
        audio.play().catch(() => {});
        highlight(i, true);
      });
      cuesEl.appendChild(b);
    });
  }

  function highlight(i, forceScroll) {
    if (i === activeCue) {
      if (forceScroll) scrollToCue(i);
      return;
    }
    const kids = cuesEl.children;
    if (activeCue >= 0 && kids[activeCue]) kids[activeCue].classList.remove("active");
    activeCue = i;
    if (i >= 0 && kids[i]) {
      kids[i].classList.add("active");
      if (forceScroll || !userScrolling) scrollToCue(i);
    }
  }

  function scrollToCue(i) {
    const el = cuesEl.children[i];
    const calm = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (el) el.scrollIntoView({ block: "center", behavior: calm ? "auto" : "smooth" });
  }

  function cueAt(t) {
    for (let i = 0; i < cues.length; i++) {
      if (t >= cues[i].start && t < cues[i].end) return i;
    }
    // If we are in a short gap, keep the previous cue until the next starts.
    for (let i = cues.length - 1; i >= 0; i--) {
      if (t >= cues[i].start) return i;
    }
    return -1;
  }

  function updateButtons() {
    btnPrev.disabled = index <= 0;
    btnNext.disabled = index < 0 || index >= episodes.length - 1;
    btnPlay.classList.toggle("is-playing", !audio.paused);
    btnPlay.setAttribute("aria-label", audio.paused ? "播放" : "暫停");
  }

  function setupMediaSession(ep) {
    if (!("mediaSession" in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: ep.fullTitle || ep.title,
        artist: "澳洲打工度假實用英文",
        album: "澳洲打工度假實用英文",
        artwork: [
          { src: absUrl("cover.jpg"), sizes: "1400x1400", type: "image/jpeg" },
        ],
      });
      const bind = (action, fn) => {
        try { navigator.mediaSession.setActionHandler(action, fn); } catch (_) {}
      };
      bind("play", () => audio.play());
      bind("pause", () => audio.pause());
      bind("previoustrack", () => prev());
      bind("nexttrack", () => next());
      bind("seekto", (d) => {
        if (d && Number.isFinite(d.seekTime)) audio.currentTime = d.seekTime;
      });
      bind("seekbackward", (d) => {
        audio.currentTime = Math.max(0, audio.currentTime - (d.seekOffset || 10));
      });
      bind("seekforward", (d) => {
        audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + (d.seekOffset || 10));
      });
    } catch (_) {}
  }

  function updatePositionState() {
    if (!("mediaSession" in navigator) || !navigator.mediaSession.setPositionState) return;
    if (!Number.isFinite(audio.duration) || audio.duration <= 0) return;
    try {
      navigator.mediaSession.setPositionState({
        duration: audio.duration,
        playbackRate: audio.playbackRate || 1,
        position: Math.min(audio.currentTime, audio.duration),
      });
    } catch (_) {}
  }

  function next() {
    if (index < episodes.length - 1) return select(index + 1, { autoplay: true, show: true });
  }
  function prev() {
    if (audio.currentTime > 3) {
      audio.currentTime = 0;
      return;
    }
    if (index > 0) return select(index - 1, { autoplay: true, show: true });
  }

  function advanceFromEnd() {
    if (advancing) return;
    if (index < 0 || index >= episodes.length - 1) {
      updateButtons();
      return;
    }
    advancing = true;
    // iOS lock-screen workaround: keep the element "playing" so the
    // session is not torn down between tracks.
    audio.loop = true;
    const i = index + 1;
    Promise.resolve(select(i, { autoplay: true, show: true })).finally(() => {
      audio.loop = false;
      advancing = false;
    });
  }

  btnPlay.addEventListener("click", () => {
    if (index < 0) {
      if (episodes.length) select(0, { autoplay: true, show: true });
      return;
    }
    if (audio.paused) audio.play().catch(() => {});
    else audio.pause();
  });
  btnPrev.addEventListener("click", prev);
  btnNext.addEventListener("click", next);
  btnList.addEventListener("click", showListView);

  audio.addEventListener("play", () => {
    updateButtons();
    if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "playing";
  });
  audio.addEventListener("pause", () => {
    updateButtons();
    if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "paused";
  });
  audio.addEventListener("loadedmetadata", () => {
    tDur.textContent = fmt(audio.duration);
    updatePositionState();
  });
  audio.addEventListener("canplay", () => {
    if (autoplayPending) {
      autoplayPending = false;
      audio.play().catch(() => {});
    }
  });
  audio.addEventListener("timeupdate", () => {
    if (!seeking && Number.isFinite(audio.duration) && audio.duration > 0) {
      seek.value = String(Math.round((audio.currentTime / audio.duration) * 1000));
      seek.style.setProperty("--p", (audio.currentTime / audio.duration) * 100 + "%");
    }
    tCur.textContent = fmt(audio.currentTime);
    if (cues.length) highlight(cueAt(audio.currentTime), false);
    updatePositionState();

    // When the page is in the background (lock screen), swap just before
    // the end so iOS does not suspend the audio session on 'ended'.
    if (
      document.hidden &&
      !advancing &&
      index >= 0 &&
      index < episodes.length - 1 &&
      Number.isFinite(audio.duration) &&
      audio.duration > 0 &&
      audio.currentTime >= audio.duration - 0.25
    ) {
      advanceFromEnd();
    }
  });
  audio.addEventListener("ended", () => {
    if (advancing) return;
    advanceFromEnd();
  });

  seek.addEventListener("input", () => {
    seeking = true;
    seek.style.setProperty("--p", Number(seek.value) / 10 + "%");
    if (Number.isFinite(audio.duration)) {
      const t = (Number(seek.value) / 1000) * audio.duration;
      tCur.textContent = fmt(t);
    }
  });
  seek.addEventListener("change", () => {
    if (Number.isFinite(audio.duration)) {
      audio.currentTime = (Number(seek.value) / 1000) * audio.duration;
    }
    seeking = false;
  });

  cuesEl.addEventListener("touchstart", () => {
    userScrolling = true;
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => { userScrolling = false; }, 2500);
  }, { passive: true });
  cuesEl.addEventListener("wheel", () => {
    userScrolling = true;
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => { userScrolling = false; }, 2500);
  }, { passive: true });

  loadCatalog().catch((err) => {
    $("listView").querySelector(".deck").textContent =
      "清單暫時讀不到，請稍後再重新整理。(" + err.message + ")";
  });
})();
