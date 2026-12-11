(function () {
  "use strict";

  const DEFAULTS = {
    focus: 25,
    short: 5,
    long: 15,
    rounds: 4,
    sound: true,
  };

  const STORAGE_KEY = "pomodoro.settings.v1";
  const CIRC = 2 * Math.PI * 132;

  const MODES = {
    focus: { label: "Enfoque", ready: "Listo para concentrarte", running: "Concentración en marcha" },
    short: { label: "Descanso corto", ready: "Respira, estira, descansa", running: "Descansando" },
    long: { label: "Descanso largo", ready: "Tómate un respiro largo", running: "Descanso largo" },
  };

  const $ = (sel) => document.querySelector(sel);

  const el = {
    app: $(".app"),
    modeButtons: Array.from(document.querySelectorAll(".mode")),
    time: $("#timeDisplay"),
    status: $("#statusText"),
    primary: $("#primaryBtn"),
    reset: $("#resetBtn"),
    skip: $("#skipBtn"),
    dots: $("#dots"),
    sessionCount: $("#sessionCount"),
    roundsTotal: $("#roundsTotal"),
    settingsBtn: $("#settingsBtn"),
    dialog: $("#settingsDialog"),
    form: $("#settingsForm"),
    cancelBtn: $("#cancelBtn"),
    focusMin: $("#focusMin"),
    shortMin: $("#shortMin"),
    longMin: $("#longMin"),
    roundsInput: $("#roundsInput"),
    soundToggle: $("#soundToggle"),
    ring: $(".ring-fg"),
  };

  const state = {
    settings: loadSettings(),
    mode: "focus",
    total: 0, // segundos
    remaining: 0, // segundos
    endTime: null,
    running: false,
    completed: 0, // sesiones de enfoque completadas
    timerId: null,
    lastTick: 0,
  };

  /* ---------- Persistencia ---------- */

  function loadSettings() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...DEFAULTS };
      const parsed = JSON.parse(raw);
      return {
        focus: clampInt(parsed.focus, 1, 120, DEFAULTS.focus),
        short: clampInt(parsed.short, 1, 60, DEFAULTS.short),
        long: clampInt(parsed.long, 1, 90, DEFAULTS.long),
        rounds: clampInt(parsed.rounds, 1, 12, DEFAULTS.rounds),
        sound: typeof parsed.sound === "boolean" ? parsed.sound : DEFAULTS.sound,
      };
    } catch {
      return { ...DEFAULTS };
    }
  }

  function saveSettings() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.settings));
    } catch {
      /* almacenamiento no disponible */
    }
  }

  function clampInt(value, min, max, fallback) {
    const n = Math.round(Number(value));
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  /* ---------- Lógica del temporizador ---------- */

  function durationFor(mode) {
    return state.settings[mode] * 60;
  }

  function setMode(mode, { autoplay = false } = {}) {
    stopTicker();
    state.mode = mode;
    state.running = false;
    state.total = durationFor(mode);
    state.remaining = state.total;
    state.endTime = null;

    el.app.dataset.mode = mode;
    el.app.dataset.running = "false";

    el.modeButtons.forEach((btn) => {
      const active = btn.dataset.mode === mode;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
    });

    el.status.textContent = MODES[mode].ready;
    el.primary.textContent = "Iniciar";
    el.primary.setAttribute("aria-label", "Iniciar temporizador");

    render();
    if (autoplay) start();
  }

  function start() {
    if (state.remaining <= 0) {
      state.remaining = state.total;
    }
    state.running = true;
    state.endTime = Date.now() + state.remaining * 1000;
    state.lastTick = Date.now();

    el.app.dataset.running = "true";
    el.status.textContent = MODES[state.mode].running;
    el.primary.textContent = "Pausar";
    el.primary.setAttribute("aria-label", "Pausar temporizador");

    startTicker();
    updateTitle();
    requestNotificationPermission();
  }

  function pause() {
    if (!state.running) return;
    state.remaining = Math.max(0, Math.round((state.endTime - Date.now()) / 1000));
    state.running = false;
    state.endTime = null;

    stopTicker();
    el.app.dataset.running = "false";
    el.status.textContent = "En pausa";
    el.primary.textContent = "Continuar";
    el.primary.setAttribute("aria-label", "Continuar temporizador");
    updateTitle();
  }

  function toggle() {
    if (state.running) pause();
    else start();
  }

  function reset() {
    stopTicker();
    state.running = false;
    state.endTime = null;
    state.total = durationFor(state.mode);
    state.remaining = state.total;

    el.app.dataset.running = "false";
    el.status.textContent = MODES[state.mode].ready;
    el.primary.textContent = "Iniciar";
    render();
    updateTitle();
  }

  function skip() {
    const wasFocus = state.mode === "focus";
    if (wasFocus) {
      state.completed += 1;
    }
    advance(wasFocus ? "focus" : state.mode);
  }

  function nextMode(afterMode) {
    if (afterMode === "focus") {
      return state.completed > 0 && state.completed % state.settings.rounds === 0 ? "long" : "short";
    }
    return "focus";
  }

  function advance(completedMode) {
    const next = nextMode(completedMode);
    setMode(next, { autoplay: false });
    el.status.textContent = next === "focus" ? "Listo para la siguiente sesión" : "Descanso listo — pulsa iniciar";
    render();
    updateTitle();
  }

  function complete() {
    stopTicker();
    state.running = false;
    state.endTime = null;
    state.remaining = 0;
    render();

    const finishedMode = state.mode;
    if (finishedMode === "focus") {
      state.completed += 1;
    }

    playChime(finishedMode === "focus");
    notify(finishedMode);
    launchConfetti(finishedMode === "focus");

    setTimeout(() => advance(finishedMode), 900);
  }

  /* ---------- Ticker ---------- */

  function startTicker() {
    stopTicker();
    state.timerId = setInterval(tick, 200);
  }

  function stopTicker() {
    if (state.timerId) {
      clearInterval(state.timerId);
      state.timerId = null;
    }
  }

  function tick() {
    const now = Date.now();
    const remainingMs = state.endTime - now;
    state.remaining = Math.max(0, remainingMs / 1000);
    state.lastTick = now;
    render();
    updateTitle();

    if (remainingMs <= 0) {
      complete();
    }
  }

  /* ---------- Render ---------- */

  function render() {
    const remainingSec = Math.ceil(state.remaining);
    const mins = Math.floor(remainingSec / 60);
    const secs = remainingSec % 60;
    const text = `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;

    el.time.textContent = text;

    const progress = state.total > 0 ? 1 - state.remaining / state.total : 0;
    el.ring.style.strokeDashoffset = String(CIRC * progress);

    renderSessions();
  }

  function renderSessions() {
    const rounds = state.settings.rounds;
    const doneInCycle = state.completed % rounds;
    const shownDone = state.mode === "focus" ? doneInCycle : doneInCycle === 0 && state.completed > 0 ? rounds : doneInCycle;
    const current = state.mode === "focus" ? doneInCycle + 1 : Math.max(1, shownDone);

    el.sessionCount.textContent = String(current);
    el.roundsTotal.textContent = String(rounds);

    if (el.dots.children.length !== rounds) {
      el.dots.innerHTML = "";
      for (let i = 0; i < rounds; i++) {
        const dot = document.createElement("span");
        dot.className = "dot";
        el.dots.appendChild(dot);
      }
    }

    Array.from(el.dots.children).forEach((dot, i) => {
      dot.classList.toggle("done", i < shownDone);
    });
  }

  function updateTitle() {
    if (state.running) {
      const remainingSec = Math.ceil(state.remaining);
      const m = Math.floor(remainingSec / 60);
      const s = remainingSec % 60;
      document.title = `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")} · ${MODES[state.mode].label}`;
    } else {
      document.title = "Pomodoro · Concéntrate";
    }
  }

  /* ---------- Sonido y notificaciones ---------- */

  let audioCtx = null;

  function playChime(isFocus) {
    if (!state.settings.sound) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      audioCtx = audioCtx || new Ctx();
      if (audioCtx.state === "suspended") audioCtx.resume();

      const notes = isFocus ? [523.25, 659.25, 783.99, 1046.5] : [659.25, 523.25, 440];
      const now = audioCtx.currentTime;

      notes.forEach((freq, i) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        const startAt = now + i * 0.18;

        osc.type = "sine";
        osc.frequency.value = freq;

        gain.gain.setValueAtTime(0.0001, startAt);
        gain.gain.exponentialRampToValueAtTime(0.22, startAt + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, startAt + 0.5);

        osc.connect(gain).connect(audioCtx.destination);
        osc.start(startAt);
        osc.stop(startAt + 0.55);
      });
    } catch {
      /* audio no disponible */
    }
  }

  function requestNotificationPermission() {
    if (!("Notification" in window)) return;
    if (Notification.permission === "default") {
      Notification.requestPermission().catch(() => {});
    }
  }

  function notify(finishedMode) {
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    const title = finishedMode === "focus" ? "¡Sesión completada!" : "Descanso terminado";
    const body =
      finishedMode === "focus"
        ? state.completed % state.settings.rounds === 0
          ? "Buen trabajo. Tócate un descanso largo."
          : "Buen trabajo. Toca un descanso corto."
        : "Es hora de volver a concentrarte.";

    try {
      new Notification(title, {
        body,
        icon:
          "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>🍅</text></svg>",
        silent: true,
      });
    } catch {
      /* notificaciones no disponibles */
    }
  }

  /* ---------- Confeti ligero ---------- */

  function launchConfetti(isFocus) {
    if (!isFocus || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const colors = ["#ff6b6b", "#ffb35c", "#57d6a6", "#7aa2ff", "#b493ff"];
    const layer = document.createElement("div");
    layer.className = "confetti";
    document.body.appendChild(layer);

    for (let i = 0; i < 28; i++) {
      const piece = document.createElement("span");
      piece.style.left = `${Math.random() * 100}%`;
      piece.style.background = colors[i % colors.length];
      piece.style.animationDelay = `${Math.random() * 0.25}s`;
      piece.style.animationDuration = `${0.9 + Math.random() * 0.7}s`;
      piece.style.setProperty("--drift", `${(Math.random() - 0.5) * 160}px`);
      layer.appendChild(piece);
    }

    setTimeout(() => layer.remove(), 2200);
  }

  /* ---------- Ajustes ---------- */

  function openSettings() {
    el.focusMin.value = state.settings.focus;
    el.shortMin.value = state.settings.short;
    el.longMin.value = state.settings.long;
    el.roundsInput.value = state.settings.rounds;
    el.soundToggle.checked = state.settings.sound;
    el.dialog.showModal();
  }

  function applySettings() {
    state.settings = {
      focus: clampInt(el.focusMin.value, 1, 120, state.settings.focus),
      short: clampInt(el.shortMin.value, 1, 60, state.settings.short),
      long: clampInt(el.longMin.value, 1, 90, state.settings.long),
      rounds: clampInt(el.roundsInput.value, 1, 12, state.settings.rounds),
      sound: el.soundToggle.checked,
    };
    saveSettings();

    // Si el temporizador está detenido, actualiza la duración del modo actual.
    if (!state.running) {
      state.total = durationFor(state.mode);
      state.remaining = state.total;
      render();
    } else {
      renderSessions();
    }
    updateTitle();
  }

  /* ---------- Eventos ---------- */

  el.primary.addEventListener("click", toggle);
  el.reset.addEventListener("click", reset);
  el.skip.addEventListener("click", skip);

  el.modeButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      if (btn.dataset.mode === state.mode && !state.running) {
        reset();
        return;
      }
      setMode(btn.dataset.mode);
    });
  });

  el.settingsBtn.addEventListener("click", openSettings);
  el.cancelBtn.addEventListener("click", () => el.dialog.close());

  el.form.addEventListener("submit", applySettings);

  document.addEventListener("keydown", (e) => {
    const tag = (e.target && e.target.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA" || el.dialog.open) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    if (e.code === "Space") {
      // Deja que un botón enfocado active su acción nativa.
      if (tag === "BUTTON") return;
      e.preventDefault();
      toggle();
    } else if (e.key === "r" || e.key === "R") {
      reset();
    } else if (e.key === "s" || e.key === "S") {
      skip();
    }
  });

  // Pausa automática al volver a la pestaña: recalcula el tiempo restante real.
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && state.running && state.endTime) {
      const remainingMs = state.endTime - Date.now();
      if (remainingMs <= 0) {
        state.remaining = 0;
        render();
        complete();
      } else {
        state.remaining = remainingMs / 1000;
        render();
      }
    }
  });

  /* ---------- Inicio ---------- */

  el.ring.style.strokeDasharray = String(CIRC);
  setMode("focus");
  render();
  updateTitle();
})();
