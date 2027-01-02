import {
  auth,
  importLocalState,
  loadCloudState,
  observeAuth,
  saveCloudChanges,
  signIn,
  signOutCurrentUser,
  watchCloudState
} from "./firebase-store.js";
import {
  buildClosedDayRecord,
  buildGameRecord,
  clearUiPrefs,
  createDefaultUiPrefs,
  loadUiPrefs,
  saveUiPrefs,
  sortGamesNewestFirst
} from "./persistence.js";

const Accounting = window.SchafkopfAccounting;
const LOCAL_TEST_MODE =
  ["localhost", "127.0.0.1"].includes(window.location.hostname) &&
  new URLSearchParams(window.location.search).get("local") === "1";
const STORAGE_KEY = LOCAL_TEST_MODE ? "schafkopf-app-local-test-v1" : "schafkopf-app-v1";
const GAME_BASES_VERSION = 2;
const MISTAKE_COST_CENTS = 50;

const GAME_LABELS = {
  ruf: "Rufspiel",
  solo: "Farbsolo",
  wenz: "Wenz",
  ramsch: "Ramsch"
};

const SUIT_META = {
  eichel: {
    label: "Eichel",
    rufLabel: "Eichel-Sau",
    svg: `<svg class="suit-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 2v3" stroke="#5a3b14" stroke-width="2" stroke-linecap="round"/>
      <path d="M6.5 9.5C6.5 6.5 9 5 12 5s5.5 1.5 5.5 4.5H6.5z" fill="#6c4a1f"/>
      <path d="M7.5 10.5h9v3c0 3.6-2 6.5-4.5 7.5-2.5-1-4.5-3.9-4.5-7.5v-3z" fill="#a57332" stroke="#5a3b14" stroke-width="1.2"/>
    </svg>`
  },
  gras: {
    label: "Gras",
    rufLabel: "Gras-Sau",
    svg: `<svg class="suit-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 3C7.2 7.2 5.5 11.4 7 15.2c1.1 2.7 3.5 3.6 5 3.6s3.9-.9 5-3.6C18.5 11.4 16.8 7.2 12 3z" fill="#1f7242" stroke="#134e2c" stroke-width="1.2"/>
      <path d="M12 7v14" stroke="#134e2c" stroke-width="1.8" stroke-linecap="round"/>
    </svg>`
  },
  herz: {
    label: "Herz",
    rufLabel: "Herz",
    svg: `<svg class="suit-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 20.5s-7.5-4.6-7.5-10.2C4.5 6.9 7 4.5 9.7 4.5c1.5 0 2.3.8 2.3 1.7 0-.9.8-1.7 2.3-1.7 2.7 0 5.2 2.4 5.2 5.8 0 5.6-7.5 10.2-7.5 10.2z" fill="#c22f2f" stroke="#8c1c1c" stroke-width="1.2"/>
    </svg>`
  },
  schellen: {
    label: "Schellen",
    rufLabel: "Schellen-Sau",
    svg: `<svg class="suit-icon" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="8" fill="#eab308" stroke="#925b06" stroke-width="1.4"/>
      <path d="M5 12h14" stroke="#925b06" stroke-width="1.4"/>
      <circle cx="12" cy="15.2" r="1.6" fill="#7c4d04"/>
      <path d="M12 15.2v4.3" stroke="#7c4d04" stroke-width="1.4"/>
    </svg>`
  }
};

const defaults = {
  players: [],
  round: { id: null, eveningPlayerIds: [], seatIds: [], dealerId: null },
  games: [],
  gameBases: { ruf: 10, solo: 50, ramsch: 10, wenz: 30 },
  bockRules: { ...Accounting.DEFAULT_BOCK_RULES },
  gameBasesVersion: GAME_BASES_VERSION,
  currentDay: null,
  closedDays: []
};

function createEmptyDraft() {
  return {
    type: "ruf",
    caller: null,
    partner: null,
    suit: null,
    soloPlayer: null,
    ramschLoser: null,
    jungfrauPlayers: [],
    outcome: "won",
    knockers: [],
    extraDoublings: 0,
    schneiderCount: 0,
    laufende: 0,
    editingBockCount: null,
    editingLegacyNoSuit: false
  };
}

let state = loadState();
let uiPrefs = loadUiPrefs(LOCAL_TEST_MODE);
let draft = restoreDraftFromPrefs(uiPrefs.draft);
let editingGameId = null;
let pendingSwapPlayerId = null;
let lastSavedUndo = uiPrefs.lastSavedUndo ? structuredClone(uiPrefs.lastSavedUndo) : null;
let bockToastTimer = null;
let recentHotkeyAnim = null;
const expandedGameIds = new Set();
const expandedClosedDayIds = new Set();
let historySortKey = "totalCents";
let historySortDir = "desc";
let historyVisibleLimit = 25;
let dayDraft = {
  date: "",
  comment: "",
  playerIds: [],
  dealerId: null
};

function restoreDraftFromPrefs(savedDraft) {
  const base = createEmptyDraft();
  if (!savedDraft || typeof savedDraft !== "object") return base;
  return {
    ...base,
    type: GAME_LABELS[savedDraft.type] ? savedDraft.type : base.type,
    caller: typeof savedDraft.caller === "string" ? savedDraft.caller : null,
    partner: typeof savedDraft.partner === "string" ? savedDraft.partner : null,
    suit: typeof savedDraft.suit === "string" ? savedDraft.suit : null,
    soloPlayer: typeof savedDraft.soloPlayer === "string" ? savedDraft.soloPlayer : null,
    ramschLoser: typeof savedDraft.ramschLoser === "string" ? savedDraft.ramschLoser : null,
    jungfrauPlayers: Array.isArray(savedDraft.jungfrauPlayers) ? [...savedDraft.jungfrauPlayers] : [],
    outcome: ["won", "lost", "sixty"].includes(savedDraft.outcome) ? savedDraft.outcome : "won",
    knockers: Array.isArray(savedDraft.knockers) ? [...savedDraft.knockers] : [],
    extraDoublings: Number.parseInt(savedDraft.extraDoublings || 0, 10) || 0,
    schneiderCount: Number.parseInt(savedDraft.schneiderCount || 0, 10) || 0,
    laufende: Number.parseInt(savedDraft.laufende || 0, 10) || 0
  };
}

function persistUiPrefs() {
  uiPrefs.draft = editingGameId ? null : {
    type: draft.type,
    caller: draft.caller,
    partner: draft.partner,
    suit: draft.suit,
    soloPlayer: draft.soloPlayer,
    ramschLoser: draft.ramschLoser,
    jungfrauPlayers: [...(draft.jungfrauPlayers || [])],
    outcome: draft.outcome,
    knockers: [...(draft.knockers || [])],
    extraDoublings: draft.extraDoublings || 0,
    schneiderCount: draft.schneiderCount || 0,
    laufende: draft.laufende || 0
  };
  uiPrefs.lastSavedUndo = lastSavedUndo ? structuredClone(lastSavedUndo) : null;
  saveUiPrefs(LOCAL_TEST_MODE, uiPrefs);
}

const HOTKEY_ICONS = {
  knock: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M7 11V7.5a1.5 1.5 0 0 1 3 0V10"/>
    <path d="M10 9.5V6.5a1.5 1.5 0 0 1 3 0V10"/>
    <path d="M13 10V7.5a1.5 1.5 0 0 1 3 0V11"/>
    <path d="M16 11V9a1.5 1.5 0 0 1 3 0v4.5a5.5 5.5 0 0 1-5.5 5.5H12a5.5 5.5 0 0 1-5.5-5.5v-2A1.5 1.5 0 0 1 8 10h2"/>
    <path d="M4 21h16" stroke-width="2.2"/>
  </svg>`,
  mistake: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M10.3 3.9 2.4 18a1.9 1.9 0 0 0 1.7 2.8h15.8a1.9 1.9 0 0 0 1.7-2.8L13.7 3.9a1.9 1.9 0 0 0-3.4 0Z"/>
    <path d="M12 9v4.5"/>
    <circle cx="12" cy="17" r="0.8" fill="currentColor" stroke="none"/>
  </svg>`
};

let cloudReady = false;
let cloudBaseline = null;
let cloudUnsubscribe = null;
let cloudWrites = Promise.resolve();
let cloudWritesPending = 0;
let pendingCloudRefresh = false;

/* ==================== UX HELPERS: VIEW TRANSITIONS, HAPTICS & SHEETS ==================== */

function withTransition(callback) {
  const reducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (typeof document.startViewTransition === "function" && !reducedMotion) {
    document.startViewTransition(() => {
      callback();
    });
  } else {
    callback();
  }
}

function haptic(kind = "tap") {
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
  try {
    if (kind === "save") navigator.vibrate([12, 28, 18]);
    else if (kind === "bock") navigator.vibrate([20, 40, 20, 40, 30]);
    else if (kind === "undo") navigator.vibrate([15, 25, 15]);
    else if (kind === "knock") navigator.vibrate([18, 55, 24]);
    else if (kind === "mistake") navigator.vibrate([35, 30, 35]);
    else navigator.vibrate(10);
  } catch {
    // Ignore browsers that block vibration without user gesture.
  }
}

function spawnHotkeyFx(sourceEl, kind, label) {
  const layer = document.querySelector("#hotkey-fx-layer");
  if (!layer || !sourceEl) return;
  const rect = sourceEl.getBoundingClientRect();
  if (!rect.width && !rect.height) return;

  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const clampedX = Math.max(58, Math.min(window.innerWidth - 58, cx));

  if (kind === "knock" || kind === "mistake") {
    const ring1 = document.createElement("span");
    ring1.className = `fx-ring ${kind}`;
    ring1.style.left = `${cx}px`;
    ring1.style.top = `${cy}px`;
    layer.appendChild(ring1);
    ring1.addEventListener("animationend", () => ring1.remove(), { once: true });
    setTimeout(() => ring1.remove(), 800);

    if (kind === "knock") {
      const ring2 = document.createElement("span");
      ring2.className = "fx-ring knock delay";
      ring2.style.left = `${cx}px`;
      ring2.style.top = `${cy}px`;
      layer.appendChild(ring2);
      ring2.addEventListener("animationend", () => ring2.remove(), { once: true });
      setTimeout(() => ring2.remove(), 900);
    }

    const sparkAngles = kind === "knock" ? [-135, -90, -45, -160, -20] : [-130, -50, -90, 200, -20];
    sparkAngles.forEach((deg, idx) => {
      const rad = (deg * Math.PI) / 180;
      const dist = 24 + (idx % 2) * 10;
      const spark = document.createElement("span");
      spark.className = `fx-spark ${kind}`;
      spark.style.left = `${cx}px`;
      spark.style.top = `${cy}px`;
      spark.style.setProperty("--dx", `${Math.round(Math.cos(rad) * dist)}px`);
      spark.style.setProperty("--dy", `${Math.round(Math.sin(rad) * dist)}px`);
      layer.appendChild(spark);
      spark.addEventListener("animationend", () => spark.remove(), { once: true });
      setTimeout(() => spark.remove(), 700);
    });
  }

  const pill = document.createElement("span");
  pill.className = `fx-float-pill ${kind}`;
  pill.textContent = label;
  pill.style.left = `${clampedX}px`;
  pill.style.top = `${rect.top}px`;
  layer.appendChild(pill);
  pill.addEventListener("animationend", () => pill.remove(), { once: true });
  setTimeout(() => pill.remove(), 1000);
}

function triggerHotkeyAnim(playerId, kind) {
  const token = Date.now() + Math.random();
  recentHotkeyAnim = { playerId, kind, token, at: Date.now() };
  setTimeout(() => {
    if (recentHotkeyAnim && recentHotkeyAnim.token === token) {
      recentHotkeyAnim = null;
    }
  }, 550);
}

function toggleKnocker(playerId, sourceEl = null) {
  if (!activeSeats().includes(playerId)) return;
  const wasKnocked = draft.knockers.includes(playerId);
  if (wasKnocked) {
    draft.knockers = draft.knockers.filter((knockerId) => knockerId !== playerId);
    haptic("tap");
    spawnHotkeyFx(sourceEl, "unknock", "Klopfen aus");
  } else {
    draft.knockers.push(playerId);
    haptic("knock");
    triggerHotkeyAnim(playerId, "knock");
    spawnHotkeyFx(sourceEl, "knock", "×2 KLOPF!");
  }
  renderGameFlow();
}

function recordMistake(playerId, sourceEl = null) {
  if (!hasActiveDay()) {
    showToast("Bitte zuerst einen Spieltag starten.");
    return;
  }
  if (!state.players.some((player) => player.id === playerId)) return;
  haptic("mistake");
  triggerHotkeyAnim(playerId, "mistake");
  spawnHotkeyFx(sourceEl, "mistake", "Fehler · +50 ct");
  state.currentDay.mistakes.push({
    id: createId("mistake"),
    playerId,
    createdAt: new Date().toISOString(),
    amountCents: MISTAKE_COST_CENTS
  });
  const count = mistakeStats(state.currentDay.mistakes, playerId).count;
  saveState();
  showToast(`Spielfehler: ${playerName(playerId)} (+0,50 € · gesamt ${count})`);
}

function openSheet(sheetId) {
  const dialog = document.querySelector(`#${sheetId}`);
  if (!dialog) return;
  if (sheetId === "start-day-sheet") renderStartDaySheet();
  if (sheetId === "table-sheet") renderTableSetupPanel();
  if (sheetId === "bock-sheet") renderBockSheet();
  if (!dialog.open) {
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
  }
}

function closeSheet(sheetId) {
  const dialog = document.querySelector(`#${sheetId}`);
  if (!dialog || !dialog.open) return;
  if (typeof dialog.close === "function") dialog.close();
  else dialog.removeAttribute("open");
}

function bindBottomSheetBehavior(sheetId) {
  const dialog = document.querySelector(`#${sheetId}`);
  if (!dialog) return;
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) closeSheet(sheetId);
  });

  const handleZone = dialog.querySelector(".sheet-handle-zone");
  if (!handleZone) return;
  let startY = null;
  handleZone.addEventListener("touchstart", (event) => {
    startY = event.touches[0]?.clientY ?? null;
  }, { passive: true });
  handleZone.addEventListener("touchmove", (event) => {
    if (startY == null) return;
    const delta = (event.touches[0]?.clientY ?? startY) - startY;
    if (delta > 0) {
      dialog.style.transform = `translateY(${Math.min(delta, 180)}px)`;
    }
  }, { passive: true });
  handleZone.addEventListener("touchend", (event) => {
    if (startY == null) return;
    const delta = (event.changedTouches[0]?.clientY ?? startY) - startY;
    dialog.style.transform = "";
    startY = null;
    if (delta > 60) closeSheet(sheetId);
  });
}

/* ==================== STATE NORMALIZATION ==================== */

function formatDayName(date) {
  return date.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
}

function todayIsoDate() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function isoDateFromValue(value) {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return value;
  }
  if (value) {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) {
      const year = parsed.getFullYear();
      const month = String(parsed.getMonth() + 1).padStart(2, "0");
      const day = String(parsed.getDate()).padStart(2, "0");
      return `${year}-${month}-${day}`;
    }
  }
  return todayIsoDate();
}

function formatIsoDateDe(isoDate) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || ""));
  if (!match) return formatDayName(new Date());
  return `${match[3]}.${match[2]}.${match[1]}`;
}

function createId(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function createNewDay(gameBases, bockRules, options = {}) {
  const now = new Date();
  const date = isoDateFromValue(options.date);
  return {
    id: createId("day"),
    date,
    name: formatIsoDateDe(date),
    comment: String(options.comment || "").trim(),
    playerIds: Array.isArray(options.playerIds) ? Array.from(new Set(options.playerIds)) : [],
    openedAt: now.toISOString(),
    gameBases: { ...gameBases },
    bockRules: Accounting.normalizeBockRules(bockRules),
    bock: Accounting.normalizeBockState(null),
    mistakes: []
  };
}

function normalizeAppState(raw) {
  const normalized = {
    ...structuredClone(defaults),
    ...(raw || {}),
    gameBases: { ...defaults.gameBases, ...(raw?.gameBases || {}) },
    bockRules: Accounting.normalizeBockRules(raw?.bockRules || raw?.currentDay?.bockRules),
    gameBasesVersion: raw?.gameBasesVersion ?? 1,
    closedDays: Array.isArray(raw?.closedDays) ? raw.closedDays : [],
    players: Array.isArray(raw?.players) ? raw.players : [],
    games: Array.isArray(raw?.games) ? raw.games : []
  };

  const validPlayerIds = new Set(normalized.players.map((player) => player.id));

  if (normalized.currentDay && typeof normalized.currentDay === "object" && normalized.currentDay.id) {
    const dayDate = isoDateFromValue(normalized.currentDay.date || normalized.currentDay.openedAt);
    normalized.currentDay.date = dayDate;
    normalized.currentDay.name = normalized.currentDay.name || formatIsoDateDe(dayDate);
    normalized.currentDay.comment = String(normalized.currentDay.comment || "").trim();
    normalized.currentDay.playerIds = Array.isArray(normalized.currentDay.playerIds)
      ? Array.from(new Set(normalized.currentDay.playerIds.filter((id) => validPlayerIds.has(id))))
      : [];
    if (!normalized.currentDay.gameBases) {
      normalized.currentDay.gameBases = { ...normalized.gameBases };
    }
    normalized.currentDay.bockRules = Accounting.normalizeBockRules(
      normalized.currentDay.bockRules || normalized.bockRules
    );
    normalized.currentDay.bock = Accounting.normalizeBockState(normalized.currentDay.bock);
    if (!Array.isArray(normalized.currentDay.mistakes)) {
      normalized.currentDay.mistakes = [];
    }
  } else {
    normalized.currentDay = null;
  }

  normalized.games.forEach((game) => {
    if (!game.dayId && normalized.currentDay) game.dayId = normalized.currentDay.id;
    if (game.baseCents == null) game.baseCents = normalized.gameBases[game.type] || 10;
  });
  normalized.games = sortGamesNewestFirst(normalized.games);

  if (normalized.gameBasesVersion < GAME_BASES_VERSION) {
    normalized.gameBases = { ...defaults.gameBases };
    if (normalized.currentDay) {
      normalized.currentDay.gameBases = { ...defaults.gameBases };
    }
    normalized.gameBasesVersion = GAME_BASES_VERSION;
  }

  const rawRound = raw?.round || {};
  let seatIds = Array.isArray(rawRound.seatIds)
    ? rawRound.seatIds.filter((id) => validPlayerIds.has(id))
    : [];
  let eveningPlayerIds = Array.isArray(rawRound.eveningPlayerIds)
    ? rawRound.eveningPlayerIds.filter((id) => validPlayerIds.has(id))
    : [];

  if (!eveningPlayerIds.length && normalized.currentDay?.playerIds?.length) {
    eveningPlayerIds = [...normalized.currentDay.playerIds];
  }
  if (!eveningPlayerIds.length && seatIds.length) {
    eveningPlayerIds = [...seatIds];
  }
  if (!eveningPlayerIds.length && normalized.currentDay && normalized.players.length >= 4) {
    eveningPlayerIds = normalized.players.slice(0, 4).map((player) => player.id);
  }
  eveningPlayerIds = Array.from(new Set(eveningPlayerIds));

  const dealerId = validPlayerIds.has(rawRound.dealerId) && eveningPlayerIds.includes(rawRound.dealerId)
    ? rawRound.dealerId
    : (eveningPlayerIds[0] || null);

  if (seatIds.length !== 4 || new Set(seatIds).size !== 4) {
    seatIds = Accounting.computeTableState(eveningPlayerIds, dealerId).activeSeats;
  }

  normalized.round = {
    id: rawRound.id || (seatIds.length === 4 ? createId("round") : null),
    eveningPlayerIds,
    seatIds,
    dealerId
  };

  return normalized;
}

function hasActiveDay() {
  return Boolean(state.currentDay && state.currentDay.id);
}

function currentDayPlayers() {
  if (!hasActiveDay()) return [];
  const orderedIds = [];
  const addId = (id) => {
    if (id && !orderedIds.includes(id) && state.players.some((player) => player.id === id)) {
      orderedIds.push(id);
    }
  };
  (state.currentDay.playerIds || []).forEach(addId);
  (state.round.eveningPlayerIds || []).forEach(addId);
  currentDayGames().forEach((game) => {
    (game.seats || []).forEach(addId);
    Object.keys(game.changes || {}).forEach(addId);
  });
  (state.currentDay.mistakes || []).forEach((mistake) => addId(mistake.playerId));
  if (!orderedIds.length) return [...state.players];
  return orderedIds
    .map((id) => state.players.find((player) => player.id === id))
    .filter(Boolean);
}

function createLocalDemoState() {
  return normalizeAppState({
    players: [
      { id: "demo-1", name: "Alex" },
      { id: "demo-2", name: "Max" },
      { id: "demo-3", name: "Stefan" },
      { id: "demo-4", name: "Benni" },
      { id: "demo-5", name: "Lukas" }
    ],
    currentDay: null
  });
}

function loadState() {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (!stored) return LOCAL_TEST_MODE ? createLocalDemoState() : normalizeAppState(null);
    return normalizeAppState(stored);
  } catch {
    return LOCAL_TEST_MODE ? createLocalDemoState() : normalizeAppState(null);
  }
}

function currentDayGames() {
  if (!hasActiveDay()) return [];
  return state.games.filter((game) => game.dayId === state.currentDay.id);
}

function activeSeats() {
  return state.round.seatIds || [];
}

function sittingOutPlayers() {
  const activeSet = new Set(activeSeats());
  const evening = state.round.eveningPlayerIds || [];
  const rest = evening.filter((id) => !activeSet.has(id));
  if (state.round.dealerId && rest.includes(state.round.dealerId)) {
    return [state.round.dealerId, ...rest.filter((id) => id !== state.round.dealerId)];
  }
  return rest;
}

function playerName(id) {
  return state.players.find((player) => player.id === id)?.name || "Unbekannt";
}

function currentBockRules() {
  return Accounting.normalizeBockRules(state.currentDay?.bockRules || state.bockRules);
}

function activeBockCountForDraft() {
  if (editingGameId && draft.editingBockCount != null) {
    return draft.editingBockCount;
  }
  return Accounting.getActiveBockCount(state.currentDay?.bock);
}

function saveState() {
  if (cloudReady) {
    localStorage.removeItem(STORAGE_KEY);
  } else {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota issues when running locally without Firebase.
    }
  }
  renderAll();
  if (!cloudReady) return;

  const intendedState = structuredClone(state);
  cloudWritesPending += 1;
  cloudWrites = cloudWrites.then(async () => {
    setCloudStatus("Synchronisiere Änderungen …");
    await saveCloudChanges(cloudBaseline, intendedState);
    cloudBaseline = intendedState;
    setCloudStatus("Mit Firebase verbunden · synchronisiert");
  }).catch((error) => {
    showCloudError(`Synchronisierung fehlgeschlagen: ${error.message}`);
  }).finally(async () => {
    cloudWritesPending -= 1;
    if (cloudWritesPending === 0 && pendingCloudRefresh) {
      pendingCloudRefresh = false;
      await refreshCloudState();
    }
  });
}

function showToast(message) {
  const toast = document.querySelector("#bock-toast");
  if (!toast) return;
  toast.textContent = message;
  toast.classList.remove("hidden");
  if (bockToastTimer) clearTimeout(bockToastTimer);
  bockToastTimer = setTimeout(() => {
    toast.classList.add("hidden");
  }, 5500);
}

function sanitizeDraftForSeats() {
  const seats = activeSeats();
  const inSeats = (id) => Boolean(id && seats.includes(id));
  if (!inSeats(draft.caller)) draft.caller = null;
  if (!inSeats(draft.partner) || draft.partner === draft.caller) draft.partner = null;
  if (!inSeats(draft.soloPlayer)) draft.soloPlayer = null;
  if (!inSeats(draft.ramschLoser)) draft.ramschLoser = null;
  draft.jungfrauPlayers = (draft.jungfrauPlayers || []).filter((id) => inSeats(id) && id !== draft.ramschLoser);
  draft.knockers = (draft.knockers || []).filter((id) => inSeats(id));
}

function addPlayerByName(rawName, addToEvening = false) {
  const name = rawName.trim();
  if (!name) return null;
  if (state.players.some((player) => player.name.toLowerCase() === name.toLowerCase())) {
    alert("Dieser Spieler ist bereits vorhanden.");
    return null;
  }
  const newPlayer = { id: createId("player"), name };
  state.players.push(newPlayer);
  if (addToEvening) {
    if (!state.round.eveningPlayerIds.includes(newPlayer.id)) {
      state.round.eveningPlayerIds.push(newPlayer.id);
    }
    if (hasActiveDay() && !state.currentDay.playerIds.includes(newPlayer.id)) {
      state.currentDay.playerIds.push(newPlayer.id);
    }
    if (!state.round.dealerId) {
      state.round.dealerId = state.round.eveningPlayerIds[0];
    }
    syncSeatsFromEvening();
  } else if (hasActiveDay() && state.round.eveningPlayerIds.length < 4) {
    state.round.eveningPlayerIds.push(newPlayer.id);
    if (!state.currentDay.playerIds.includes(newPlayer.id)) {
      state.currentDay.playerIds.push(newPlayer.id);
    }
    if (!state.round.dealerId) state.round.dealerId = state.round.eveningPlayerIds[0];
    syncSeatsFromEvening();
  }
  haptic("tap");
  saveState();
  return newPlayer;
}

function syncSeatsFromEvening() {
  const table = Accounting.computeTableState(state.round.eveningPlayerIds, state.round.dealerId);
  state.round.dealerId = table.dealerId;
  state.round.seatIds = table.activeSeats;
  if (table.activeSeats.length === 4 && !state.round.id) {
    state.round.id = createId("round");
  }
  sanitizeDraftForSeats();
}

function deletePlayer(id) {
  const inGame = state.games.some((game) =>
    (game.seats || []).includes(id) ||
    (game.changes && Object.hasOwn(game.changes, id))
  );
  const hasMistakes = (state.currentDay?.mistakes || []).some((mistake) => mistake.playerId === id) ||
    state.closedDays.some((day) => (day.mistakes || []).some((mistake) => mistake.playerId === id));
  if (inGame) {
    alert("Spieler mit vorhandenen Spielen kann nicht gelöscht werden.");
    return;
  }
  if (hasMistakes) {
    alert("Spieler mit erfassten Spielfehlern kann nicht gelöscht werden.");
    return;
  }
  if (!confirm("Soll dieser Spieler gelöscht werden?")) return;
  state.players = state.players.filter((player) => player.id !== id);
  state.round.eveningPlayerIds = state.round.eveningPlayerIds.filter((playerId) => playerId !== id);
  if (hasActiveDay()) {
    state.currentDay.playerIds = (state.currentDay.playerIds || []).filter((playerId) => playerId !== id);
  }
  dayDraft.playerIds = dayDraft.playerIds.filter((playerId) => playerId !== id);
  if (dayDraft.dealerId === id) dayDraft.dealerId = dayDraft.playerIds[0] || null;
  if (state.round.dealerId === id) {
    state.round.dealerId = state.round.eveningPlayerIds[0] || null;
  }
  syncSeatsFromEvening();
  saveState();
}

function rotateDealer() {
  const evening = state.round.eveningPlayerIds;
  if (evening.length < 4) return;
  haptic("tap");
  state.round.dealerId = Accounting.nextDealerId(evening, state.round.dealerId);
  state.round.seatIds = Accounting.computeTableState(evening, state.round.dealerId).activeSeats;
  pendingSwapPlayerId = null;
  sanitizeDraftForSeats();
  saveState();
}

function toggleEveningPlayer(playerId) {
  const list = state.round.eveningPlayerIds;
  const idx = list.indexOf(playerId);
  if (idx >= 0) {
    list.splice(idx, 1);
    if (state.round.dealerId === playerId) {
      state.round.dealerId = list[0] || null;
    }
  } else {
    list.push(playerId);
    if (!state.round.dealerId) state.round.dealerId = list[0];
  }
  if (hasActiveDay()) {
    state.currentDay.playerIds = [...list];
  }
  haptic("tap");
  pendingSwapPlayerId = null;
  syncSeatsFromEvening();
  saveState();
}

function setDealer(playerId) {
  if (!state.round.eveningPlayerIds.includes(playerId)) return;
  haptic("tap");
  state.round.dealerId = playerId;
  pendingSwapPlayerId = null;
  syncSeatsFromEvening();
  saveState();
}

function swapSeatWithSitout(activeSeatId, sitoutId) {
  const seats = [...activeSeats()];
  const seatIndex = seats.indexOf(activeSeatId);
  if (seatIndex < 0 || seats.includes(sitoutId)) return;
  haptic("tap");
  seats[seatIndex] = sitoutId;
  state.round.seatIds = seats;
  pendingSwapPlayerId = null;
  sanitizeDraftForSeats();
  saveState();
}

function balances() {
  const result = Object.fromEntries(state.players.map((player) => [player.id, 0]));
  currentDayGames().forEach((game) => {
    Object.entries(game.changes || {}).forEach(([id, cents]) => {
      if (Object.hasOwn(result, id)) result[id] += cents;
    });
  });
  return result;
}

function allGamesBalances() {
  const result = Object.fromEntries(state.players.map((player) => [player.id, 0]));
  state.games.forEach((game) => {
    Object.entries(game.changes || {}).forEach(([id, cents]) => {
      if (Object.hasOwn(result, id)) result[id] += cents;
    });
  });
  return result;
}

function allMistakes() {
  const mistakes = [...(state.currentDay?.mistakes || [])];
  state.closedDays.forEach((day) => mistakes.push(...(day.mistakes || [])));
  return mistakes;
}

function mistakeStats(mistakes, playerId) {
  const playerMistakes = mistakes.filter((mistake) => mistake.playerId === playerId);
  return {
    count: playerMistakes.length,
    amountCents: playerMistakes.reduce((total, mistake) => total + (mistake.amountCents ?? MISTAKE_COST_CENTS), 0)
  };
}

function openView(name, options = {}) {
  const validView = ["game", "day", "history", "players"].includes(name) ? name : "game";
  uiPrefs.activeView = validView;
  persistUiPrefs();
  const apply = () => {
    document.querySelectorAll(".view").forEach((view) => view.classList.remove("active"));
    document.querySelectorAll(".tab").forEach((tab) => tab.classList.remove("active"));
    document.querySelector(`#${validView}-view`)?.classList.add("active");
    document.querySelector(`.tab[data-view="${validView}"]`)?.classList.add("active");
  };
  if (options.instant) apply();
  else withTransition(apply);
}

function openPlayerStats(playerId, scope = null) {
  if (!playerId) return;
  haptic("tap");
  uiPrefs.statsPlayerId = playerId;
  if (scope) uiPrefs.statsScope = scope;
  persistUiPrefs();
  openView("players");
  renderPlayerStats();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function setGameType(type) {
  if (!GAME_LABELS[type] || draft.type === type) return;
  haptic("tap");
  withTransition(() => {
    const previousType = draft.type;
    draft.type = type;

    if (type === "ruf") {
      if (draft.suit === "herz") draft.suit = null;
      if (!draft.caller && draft.soloPlayer) draft.caller = draft.soloPlayer;
    } else if (type === "solo") {
      if (!draft.soloPlayer && draft.caller) draft.soloPlayer = draft.caller;
    } else if (type === "wenz") {
      draft.suit = null;
      if (!draft.soloPlayer && draft.caller) draft.soloPlayer = draft.caller;
      if (draft.laufende > 4) draft.laufende = 0;
    } else if (type === "ramsch") {
      draft.suit = null;
      draft.schneiderCount = 0;
      draft.laufende = 0;
      if (draft.outcome === "sixty") draft.outcome = "lost";
    }

    if (previousType === "ramsch" && type !== "ramsch" && !["won", "lost", "sixty"].includes(draft.outcome)) {
      draft.outcome = "won";
    }
    renderGameFlow();
  });
}

function buildGameInputFromDraft() {
  const seats = activeSeats();
  const editedGame = editingGameId
    ? state.games.find((game) => game.id === editingGameId)
    : null;
  const baseCents = editedGame?.baseCents || state.currentDay?.gameBases?.[draft.type] || state.gameBases[draft.type] || 10;
  const bockCount = activeBockCountForDraft();
  const isSixtySixty = draft.type !== "ramsch" && draft.outcome === "sixty";
  const result = draft.outcome === "won" ? "won" : "lost";

  return {
    type: draft.type,
    seats,
    suit: draft.type === "ruf" || draft.type === "solo" ? draft.suit : null,
    caller: draft.type === "ruf" ? draft.caller : null,
    partner: draft.type === "ruf" ? draft.partner : null,
    soloPlayer: draft.type === "solo" || draft.type === "wenz" ? draft.soloPlayer : null,
    result: draft.type === "ramsch" ? "lost" : result,
    isSixtySixty,
    ramschLoser: draft.type === "ramsch" ? draft.ramschLoser : null,
    jungfrauPlayers: draft.type === "ramsch" ? [...draft.jungfrauPlayers] : [],
    knockers: [...draft.knockers],
    extraDoublings: draft.extraDoublings || 0,
    bockCount,
    laufende: draft.type === "ramsch" ? 0 : draft.laufende,
    schneiderCount: draft.type === "ramsch" ? 0 : draft.schneiderCount,
    baseCents
  };
}

function missingSelectionHint(input) {
  if (input.seats.length !== 4 || new Set(input.seats).size !== 4) {
    return "Bitte zuerst 4 Spieler am Tisch auswählen.";
  }
  if (input.type === "ruf") {
    if (!input.caller) return "Tippe an, wer das Rufspiel ruft.";
    if (!input.suit && !draft.editingLegacyNoSuit) return "Tippe die gerufene Sau an (Eichel, Gras oder Schellen).";
    if (!input.partner) return "Tippe den Partner (Mitspieler) an.";
  } else if (input.type === "solo") {
    if (!input.soloPlayer) return "Tippe den Alleinspieler an.";
    if (!input.suit && !draft.editingLegacyNoSuit) return "Tippe die Trumpffarbe für das Solo an.";
  } else if (input.type === "wenz") {
    if (!input.soloPlayer) return "Tippe den Alleinspieler für den Wenz an.";
  } else if (input.type === "ramsch") {
    if (!input.ramschLoser) return "Tippe an, wer den Ramsch verloren hat.";
  }
  return null;
}

function saveGame(event) {
  event.preventDefault();
  try {
    if (!editingGameId && !hasActiveDay()) {
      alert("Bitte zuerst einen Spieltag erstellen und starten.");
      openStartDaySheet();
      return;
    }
    const input = buildGameInputFromDraft();
    const missing = missingSelectionHint(input);
    if (missing) {
      alert(missing);
      return;
    }
    const calculated = Accounting.calculateGame(input);
    if (!state.round.id) state.round.id = createId("round");

    const rules = currentBockRules();
    const trigger = Accounting.detectBockTrigger(input, rules);
    const existingGame = editingGameId
      ? state.games.find((game) => game.id === editingGameId)
      : null;

    const activeBockLayers = Accounting.normalizeBockState(state.currentDay?.bock).layers;
    const gameData = buildGameRecord({
      id: editingGameId || createId("game"),
      roundId: state.round.id,
      dayId: existingGame?.dayId || state.currentDay?.id || null,
      createdAt: existingGame?.createdAt || new Date().toISOString(),
      updatedAt: existingGame ? new Date().toISOString() : null,
      type: input.type,
      seats: [...input.seats],
      sittingOut: existingGame && Array.isArray(existingGame.sittingOut)
        ? [...existingGame.sittingOut]
        : sittingOutPlayers(),
      suit: input.suit || null,
      caller: input.caller || null,
      partner: input.partner || null,
      soloPlayer: input.soloPlayer || null,
      result: input.result,
      isSixtySixty: Boolean(input.isSixtySixty),
      ramschLoser: input.ramschLoser || null,
      jungfrauPlayers: [...input.jungfrauPlayers],
      knockers: [...input.knockers],
      klopfen: calculated.klopfenCount + (input.extraDoublings || 0),
      extraDoublings: input.extraDoublings || 0,
      bockCount: calculated.bockCount,
      bockLayersSnapshot: existingGame && Array.isArray(existingGame.bockLayersSnapshot)
        ? existingGame.bockLayersSnapshot
        : activeBockLayers,
      laufende: input.laufende,
      schneiderCount: input.schneiderCount,
      winners: calculated.resolvedWinners,
      cents: calculated.cents,
      baseCents: input.baseCents,
      changes: calculated.changes,
      dealerId: existingGame?.dealerId || state.round.dealerId || null,
      triggeredBock: trigger.triggered,
      triggeredBockReasons: trigger.reasons
    });

    const wasEditing = Boolean(editingGameId);
    if (wasEditing) {
      const index = state.games.findIndex((game) => game.id === editingGameId);
      if (index >= 0) state.games[index] = gameData;
      editingGameId = null;
      haptic("save");
    } else {
      // Save lossless undo snapshot for 1-Tap-Undo in the thumb bar
      lastSavedUndo = {
        gameId: gameData.id,
        previousBock: structuredClone(state.currentDay.bock),
        previousDealerId: state.round.dealerId,
        previousSeatIds: [...state.round.seatIds]
      };

      state.games.unshift(gameData);
      state.currentDay.bock = Accounting.advanceBockState(
        state.currentDay.bock,
        trigger.reasons,
        rules,
        Accounting.BOCK_SERIES_LENGTH
      );
      if (trigger.triggered) {
        const activeCount = Accounting.getActiveBockCount(state.currentDay.bock);
        const mult = 2 ** activeCount;
        haptic("bock");
        showToast(
          `Bockrunde ausgelöst (${trigger.reasons.join(", ")}) · nächste 4 Spiele ×${mult}!`
        );
      } else {
        haptic("save");
      }

      if (state.round.eveningPlayerIds.length >= 4) {
        state.round.dealerId = Accounting.nextDealerId(
          state.round.eveningPlayerIds,
          state.round.dealerId
        );
        if (state.round.eveningPlayerIds.length >= 5) {
          state.round.seatIds = Accounting.computeTableState(
            state.round.eveningPlayerIds,
            state.round.dealerId
          ).activeSeats;
        }
      }
    }

    draft = createEmptyDraft();
    pendingSwapPlayerId = null;
    persistUiPrefs();
    refreshClosedDaySummaries();
    saveState();
    window.scrollTo({ top: 0, behavior: "smooth" });
  } catch (error) {
    alert(error.message);
  }
}

function undoLastGame() {
  if (editingGameId || !hasActiveDay()) return;
  const dayGames = currentDayGames();
  if (!dayGames.length) return;
  const latest = dayGames[0];
  const hasDirectSnapshot = lastSavedUndo && lastSavedUndo.gameId === latest.id;

  if (!hasDirectSnapshot) {
    const label = GAME_LABELS[latest.type] || latest.type;
    if (!confirm(`Letztes Spiel (${label}, ${Accounting.formatEuro(latest.cents)}) wirklich rückgängig machen?`)) {
      return;
    }
  }

  state.games = state.games.filter((game) => game.id !== latest.id);
  if (hasDirectSnapshot) {
    state.currentDay.bock = Accounting.normalizeBockState(lastSavedUndo.previousBock);
    state.round.dealerId = lastSavedUndo.previousDealerId;
    state.round.seatIds = [...lastSavedUndo.previousSeatIds];
    lastSavedUndo = null;
  }
  haptic("undo");
  persistUiPrefs();
  refreshClosedDaySummaries();
  saveState();
  showToast("Letztes Spiel rückgängig gemacht.");
}

function editGame(gameId) {
  const game = state.games.find((item) => item.id === gameId);
  if (!game) return;

  editingGameId = gameId;
  state.round.seatIds = [...(game.seats || [])];
  game.seats.forEach((id) => {
    if (!state.round.eveningPlayerIds.includes(id)) {
      state.round.eveningPlayerIds.push(id);
    }
    if (hasActiveDay() && game.dayId === state.currentDay.id && !state.currentDay.playerIds.includes(id)) {
      state.currentDay.playerIds.push(id);
    }
  });

  draft = createEmptyDraft();
  draft.type = game.type;
  draft.suit = game.suit || null;
  draft.editingBockCount = game.bockCount || 0;
  draft.editingLegacyNoSuit = !game.suit;

  if (game.type === "ruf") {
    if (game.caller && game.partner) {
      draft.caller = game.caller;
      draft.partner = game.partner;
      draft.outcome = game.isSixtySixty ? "sixty" : (game.result === "lost" ? "lost" : "won");
    } else if (Array.isArray(game.winners) && game.winners.length === 2) {
      draft.caller = game.winners[0];
      draft.partner = game.winners[1];
      draft.outcome = "won";
    }
  } else if (game.type === "solo" || game.type === "wenz") {
    draft.soloPlayer = game.soloPlayer || null;
    draft.outcome = game.isSixtySixty ? "sixty" : (game.result === "lost" ? "lost" : "won");
  } else if (game.type === "ramsch") {
    draft.ramschLoser = game.ramschLoser || null;
    draft.jungfrauPlayers = Array.isArray(game.jungfrauPlayers) ? [...game.jungfrauPlayers] : [];
  }

  if (Array.isArray(game.knockers) && game.knockers.length) {
    draft.knockers = [...game.knockers];
    draft.extraDoublings = game.extraDoublings || 0;
  } else if (game.klopfen) {
    draft.knockers = [];
    draft.extraDoublings = game.klopfen === true ? 1 : (Number.parseInt(game.klopfen, 10) || 0);
  }

  draft.laufende = game.laufende || 0;
  draft.schneiderCount = game.schneiderCount ?? (game.schneider ? 1 : 0);

  closeSheet("table-sheet");
  openView("game");
  renderAll();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function cancelEdit() {
  editingGameId = null;
  draft = createEmptyDraft();
  syncSeatsFromEvening();
  renderAll();
}

function deleteGame(gameId) {
  const game = state.games.find((item) => item.id === gameId);
  if (!game) return;
  if (!confirm("Soll dieses Spiel dauerhaft gelöscht werden?")) return;

  state.games = state.games.filter((item) => item.id !== gameId);
  if (lastSavedUndo?.gameId === gameId) lastSavedUndo = null;
  if (editingGameId === gameId) {
    editingGameId = null;
    draft = createEmptyDraft();
  }
  persistUiPrefs();
  refreshClosedDaySummaries();
  saveState();
}

function refreshClosedDaySummaries() {
  state.closedDays.forEach((closedDay) => {
    const totals = Object.fromEntries(state.players.map((player) => [player.id, 0]));
    let gameCount = 0;
    state.games.filter((game) => game.dayId === closedDay.id).forEach((game) => {
      gameCount += 1;
      Object.entries(game.changes || {}).forEach(([id, cents]) => {
        if (Object.hasOwn(totals, id)) totals[id] += cents;
      });
    });
    closedDay.balances = totals;
    closedDay.gameCount = gameCount;
  });
}

/* ==================== RENDERING ==================== */

function renderHeader() {
  const eyebrow = document.querySelector("#header-eyebrow");
  const tableBtn = document.querySelector("#table-setup-button");
  const appVisible = !document.querySelector("#app-shell")?.classList.contains("hidden");
  if (eyebrow) {
    eyebrow.textContent = hasActiveDay()
      ? `Spieltag ${state.currentDay.name}`
      : "Kein aktiver Spieltag";
  }
  if (tableBtn && appVisible) {
    tableBtn.classList.toggle("hidden", !hasActiveDay());
  }
}

function openStartDaySheet() {
  haptic("tap");
  const validPlayerIds = new Set(state.players.map((player) => player.id));
  dayDraft = {
    date: todayIsoDate(),
    comment: "",
    playerIds: [],
    dealerId: null
  };
  const dateInput = document.querySelector("#start-day-date");
  const commentInput = document.querySelector("#start-day-comment");
  if (dateInput) dateInput.value = dayDraft.date;
  if (commentInput) commentInput.value = "";
  const prev = (state.round.eveningPlayerIds || []).filter((id) => validPlayerIds.has(id));
  const reuseBtn = document.querySelector("#start-day-reuse-players");
  if (reuseBtn) reuseBtn.classList.toggle("hidden", prev.length < 4);
  openSheet("start-day-sheet");
}

function renderStartDaySheet() {
  const validPlayerIds = new Set(state.players.map((player) => player.id));
  dayDraft.playerIds = dayDraft.playerIds.filter((id) => validPlayerIds.has(id));
  if (!dayDraft.playerIds.includes(dayDraft.dealerId)) {
    dayDraft.dealerId = dayDraft.playerIds[0] || null;
  }

  const dateInput = document.querySelector("#start-day-date");
  if (dateInput && !dateInput.value) {
    dayDraft.date = dayDraft.date || todayIsoDate();
    dateInput.value = dayDraft.date;
  }

  const grid = document.querySelector("#start-day-player-grid");
  const dealerBlock = document.querySelector("#start-day-dealer-block");
  const dealerGrid = document.querySelector("#start-day-dealer-grid");
  const confirmBtn = document.querySelector("#confirm-start-day-button");
  const reuseBtn = document.querySelector("#start-day-reuse-players");
  if (reuseBtn) {
    const prev = (state.round.eveningPlayerIds || []).filter((id) => validPlayerIds.has(id));
    reuseBtn.classList.toggle("hidden", prev.length < 4);
  }

  if (!state.players.length) {
    grid.innerHTML = '<p class="hint" style="grid-column:1/-1;">Noch keine Spieler vorhanden – lege oben direkt die ersten Namen an.</p>';
  } else {
    grid.innerHTML = state.players.map((player) => {
      const seatOrder = dayDraft.playerIds.indexOf(player.id);
      const selected = seatOrder >= 0;
      return `<button class="tap-tile" type="button" data-start-day-player="${escapeHtml(player.id)}" aria-pressed="${selected}">
        <span>${escapeHtml(player.name)}</span>
        <span class="tap-tile-sub">${selected ? `Platz ${seatOrder + 1}` : "Antippen"}</span>
      </button>`;
    }).join("");
  }

  const hasDate = /^\d{4}-\d{2}-\d{2}$/.test(dayDraft.date || "");
  if (dayDraft.playerIds.length >= 4) {
    dealerBlock.classList.remove("hidden");
    dealerGrid.innerHTML = dayDraft.playerIds.map((id) => {
      const isDealer = id === dayDraft.dealerId;
      return `<button class="chip-btn" type="button" data-start-day-dealer="${escapeHtml(id)}" aria-pressed="${isDealer}">
        ${escapeHtml(playerName(id))}${isDealer ? " · Geber" : ""}
      </button>`;
    }).join("");
    confirmBtn.disabled = !hasDate;
    confirmBtn.textContent = hasDate
      ? `Spieltag starten (${dayDraft.playerIds.length} Spieler)`
      : "Bitte gültiges Datum wählen";
  } else {
    dealerBlock.classList.add("hidden");
    confirmBtn.disabled = true;
    confirmBtn.textContent = `Noch ${4 - dayDraft.playerIds.length} Spieler auswählen`;
  }
}

function confirmStartDay() {
  const dateInput = document.querySelector("#start-day-date");
  const commentInput = document.querySelector("#start-day-comment");
  const date = isoDateFromValue(dateInput?.value || dayDraft.date);
  const comment = (commentInput?.value ?? dayDraft.comment ?? "").trim();

  if (dayDraft.playerIds.length < 4) {
    alert("Bitte mindestens 4 Spieler für den Spieltag auswählen.");
    return;
  }

  const selectedPlayers = [...dayDraft.playerIds];
  const dealerId = selectedPlayers.includes(dayDraft.dealerId)
    ? dayDraft.dealerId
    : selectedPlayers[0];

  state.currentDay = createNewDay(state.gameBases, state.bockRules, {
    date,
    comment,
    playerIds: selectedPlayers
  });
  state.round.id = createId("round");
  state.round.eveningPlayerIds = selectedPlayers;
  state.round.dealerId = dealerId;
  syncSeatsFromEvening();

  draft = createEmptyDraft();
  editingGameId = null;
  lastSavedUndo = null;
  pendingSwapPlayerId = null;
  persistUiPrefs();

  haptic("save");
  closeSheet("start-day-sheet");
  saveState();
  openView("game");
  showToast(`Spieltag ${state.currentDay.name} gestartet!`);
}

function renderTableBar() {
  const noDayCard = document.querySelector("#no-day-card");
  const tableCard = document.querySelector("#table-bar-card");
  const summaryCard = document.querySelector("#game-day-summary-card");
  const commentEl = document.querySelector("#table-day-comment");
  const seats = activeSeats();
  const evening = state.round.eveningPlayerIds || [];
  const sitouts = sittingOutPlayers();
  const titleEl = document.querySelector("#table-summary-title");
  const feltBoard = document.querySelector("#table-felt-board");
  const chipsEl = document.querySelector("#active-table-chips");
  const centerBadge = document.querySelector("#table-center-badge");
  const sitoutRow = document.querySelector("#sitting-out-row");
  const rotateBtn = document.querySelector("#rotate-dealer-button");
  const gameForm = document.querySelector("#game-form");

  const activeDay = hasActiveDay();
  const showPlayArea = activeDay || Boolean(editingGameId);

  if (noDayCard) noDayCard.classList.toggle("hidden", showPlayArea);
  if (tableCard) tableCard.classList.toggle("hidden", !showPlayArea);
  if (summaryCard) summaryCard.classList.toggle("hidden", !activeDay);

  if (commentEl) {
    const comment = activeDay ? (state.currentDay.comment || "") : "";
    commentEl.textContent = comment;
    commentEl.classList.toggle("hidden", !comment);
  }

  if (!showPlayArea) {
    gameForm.classList.add("hidden");
    return;
  }

  const hasValidTable = seats.length === 4 && new Set(seats).size === 4;
  gameForm.classList.toggle("hidden", !hasValidTable);
  rotateBtn.classList.toggle("hidden", !hasValidTable);
  feltBoard.classList.toggle("empty-table", !hasValidTable);

  if (!hasValidTable) {
    titleEl.textContent = evening.length
      ? `${evening.length} von 4 Spielern gewählt`
      : "Spielabend einrichten";
    chipsEl.innerHTML = `<button class="primary" style="grid-column:1/-1;margin:0;" type="button" data-open-table-cta>Spieler für den Tisch auswählen</button>`;
    centerBadge.classList.add("hidden");
    sitoutRow.classList.add("hidden");
  } else {
    titleEl.textContent = evening.length > 4
      ? `4 am Tisch · ${evening.length} am Abend`
      : "4 Spieler im Uhrzeigersinn";
    chipsEl.innerHTML = seats.map((id, idx) => {
      const isDealer = id === state.round.dealerId;
      const swapHint = pendingSwapPlayerId ? ' title="Zum Einwechseln antippen"' : "";
      return `<button class="seat-chip seat-pos-${idx}${isDealer ? " is-dealer" : ""}" type="button" data-active-seat="${escapeHtml(id)}"${swapHint}>
        <span class="seat-chip-name"><span class="seat-order-dot">${idx + 1}</span>${escapeHtml(playerName(id))}</span>
        ${isDealer ? '<span class="dealer-badge">Geber</span>' : ""}
      </button>`;
    }).join("");

    const bockCount = Accounting.getActiveBockCount(state.currentDay?.bock);
    centerBadge.classList.remove("hidden");
    centerBadge.classList.toggle("bock-active", bockCount > 0);
    centerBadge.textContent = bockCount > 0 ? `×${2 ** bockCount}` : "↻";

    if (sitouts.length) {
      sitoutRow.classList.remove("hidden");
      const swapText = pendingSwapPlayerId
        ? `<span>Tippe oben einen Platz an, um <strong>${escapeHtml(playerName(pendingSwapPlayerId))}</strong> einzuwechseln:</span>`
        : "<span>Setzt aus (antippen zum Tauschen):</span>";
      sitoutRow.innerHTML = swapText + sitouts.map((id) => {
        const isDealer = id === state.round.dealerId;
        const selected = pendingSwapPlayerId === id;
        return `<button class="sitout-chip${selected ? " swap-active" : ""}" type="button" data-sitout-player="${escapeHtml(id)}">
          <span>${escapeHtml(playerName(id))}</span>
          ${isDealer ? '<span class="dealer-badge">Geber</span>' : ""}
        </button>`;
      }).join("");
    } else {
      sitoutRow.classList.add("hidden");
    }
  }

  renderTableSetupPanel();
}

function renderTableSetupPanel() {
  const evening = state.round.eveningPlayerIds || [];
  const grid = document.querySelector("#evening-player-grid");
  const dealerBlock = document.querySelector("#dealer-picker-block");
  const dealerGrid = document.querySelector("#dealer-select-grid");
  const confirmBtn = document.querySelector("#confirm-table-button");

  if (!state.players.length) {
    grid.innerHTML = '<p class="hint" style="grid-column:1/-1;">Noch keine Spieler vorhanden – lege oben direkt die ersten Namen an.</p>';
  } else {
    grid.innerHTML = state.players.map((player) => {
      const seatOrder = evening.indexOf(player.id);
      const selected = seatOrder >= 0;
      return `<button class="tap-tile" type="button" data-toggle-evening="${escapeHtml(player.id)}" aria-pressed="${selected}">
        <span>${escapeHtml(player.name)}</span>
        <span class="tap-tile-sub">${selected ? `Platz ${seatOrder + 1}` : "Antippen"}</span>
      </button>`;
    }).join("");
  }

  if (evening.length >= 4) {
    dealerBlock.classList.remove("hidden");
    dealerGrid.innerHTML = evening.map((id) => {
      const isDealer = id === state.round.dealerId;
      return `<button class="chip-btn" type="button" data-pick-dealer="${escapeHtml(id)}" aria-pressed="${isDealer}">
        ${escapeHtml(playerName(id))}${isDealer ? " · Geber" : ""}
      </button>`;
    }).join("");
    confirmBtn.disabled = false;
    confirmBtn.textContent = evening.length === 4
      ? "Mit 4 Spielern starten"
      : `Mit ${evening.length} Spielern starten (Geber setzt aus)`;
  } else {
    dealerBlock.classList.add("hidden");
    confirmBtn.disabled = true;
    confirmBtn.textContent = `Noch ${4 - evening.length} Spieler auswählen`;
  }
}

function renderBockBanner() {
  const banner = document.querySelector("#bock-banner");
  const titleEl = document.querySelector("#bock-banner-title");
  const metaEl = document.querySelector("#bock-banner-meta");
  if (!hasActiveDay()) {
    banner.classList.add("hidden");
    return;
  }
  const bock = Accounting.normalizeBockState(state.currentDay?.bock);
  const activeCount = bock.layers.length;

  if (!activeCount || editingGameId) {
    banner.classList.add("hidden");
    return;
  }

  banner.classList.remove("hidden");
  const multiplier = 2 ** activeCount;
  if (activeCount === 1) {
    const layer = bock.layers[0];
    const currentStep = Math.max(1, layer.total - layer.remaining + 1);
    titleEl.textContent = `Bockrunde aktiv · Spiel ${currentStep} von ${layer.total} (×${multiplier})`;
    metaEl.textContent = `Noch ${layer.remaining} Bockspiel${layer.remaining === 1 ? "" : "e"} · Auslöser: ${layer.reason}`;
  } else {
    const label = activeCount === 2 ? "Doppel-Bock" : `${activeCount}× Bock`;
    const parts = bock.layers.map((layer) => `${layer.remaining} (${layer.reason})`);
    titleEl.textContent = `${label} aktiv (×${multiplier})`;
    metaEl.textContent = `Aktive Serien: ${parts.join(" · ")}`;
  }
}

function renderBockSheet() {
  const statusEl = document.querySelector("#bock-sheet-status");
  const decBtn = document.querySelector("#bock-dec-one");
  const clearBtn = document.querySelector("#bock-clear-all");
  const bock = Accounting.normalizeBockState(state.currentDay?.bock);
  const activeCount = bock.layers.length;

  if (!activeCount) {
    statusEl.textContent = "Aktuell läuft keine Bockrunde. Du kannst hier manuell 4 Bockspiele starten.";
    decBtn.disabled = true;
    clearBtn.disabled = true;
  } else {
    const parts = bock.layers.map((layer) => `noch ${layer.remaining} (${layer.reason})`);
    statusEl.textContent = `Aktiv: ×${2 ** activeCount} · ${parts.join(" · ")}`;
    decBtn.disabled = false;
    clearBtn.disabled = false;
  }
}

function renderExtrasControls() {
  document.querySelectorAll("#schneider-grid .seg-btn").forEach((button) => {
    button.setAttribute("aria-pressed", String(Number(button.dataset.schneider) === draft.schneiderCount));
  });

  const baseOptions = [...(Accounting.LAUFENDE_OPTIONS[draft.type] || [0])];
  if (draft.laufende > 0 && !baseOptions.includes(draft.laufende)) {
    baseOptions.push(draft.laufende);
    baseOptions.sort((a, b) => a - b);
  }
  document.querySelector("#laufende-hint").textContent = draft.type === "wenz"
    ? "(2–4 Unter · +10 ct je Laufendem)"
    : "(3–6 Trümpfe · +10 ct je Laufendem)";
  document.querySelector("#laufende-grid").innerHTML = baseOptions.map((value) => {
    const pressed = draft.laufende === value;
    return `<button class="chip-btn" type="button" data-laufende="${value}" aria-pressed="${pressed}">
      ${value === 0 ? "Keine" : `${value}`}
    </button>`;
  }).join("");
}

function renderSuitGrid(containerSelector, suits, selectedSuit, isRuf) {
  const container = document.querySelector(containerSelector);
  container.innerHTML = suits.map((suitId) => {
    const meta = SUIT_META[suitId];
    const pressed = selectedSuit === suitId;
    return `<button class="suit-tile" type="button" data-suit="${suitId}" aria-pressed="${pressed}">
      ${meta.svg}
      <span>${isRuf ? meta.rufLabel : meta.label}</span>
    </button>`;
  }).join("");
}

function renderPlayerTapGrid(containerSelector, playerIds, selectedIds, attrName, options = {}) {
  const container = document.querySelector(containerSelector);
  const selectedSet = new Set(Array.isArray(selectedIds) ? selectedIds : (selectedIds ? [selectedIds] : []));
  const extraClass = options.extraClass ? ` ${options.extraClass}` : "";
  container.innerHTML = playerIds.map((id) => {
    const pressed = selectedSet.has(id);
    const subText = pressed && options.selectedSub
      ? options.selectedSub
      : (options.defaultSub || "");
    return `<button class="tap-tile${extraClass}" type="button" ${attrName}="${escapeHtml(id)}" aria-pressed="${pressed}">
      <span>${escapeHtml(playerName(id))}</span>
      ${subText ? `<span class="tap-tile-sub">${escapeHtml(subText)}</span>` : ""}
    </button>`;
  }).join("");
}

function renderGameFlow() {
  sanitizeDraftForSeats();
  const seats = activeSeats();

  document.querySelector("#edit-banner").classList.toggle("hidden", !editingGameId);

  // 1. Spielart
  document.querySelectorAll("#game-type-grid .type-tile").forEach((button) => {
    const type = button.dataset.gameType;
    button.setAttribute("aria-pressed", String(draft.type === type));
    const rateEl = button.querySelector(`[data-rate-for="${type}"]`);
    if (rateEl) {
      const rate = state.currentDay?.gameBases?.[type] || state.gameBases[type] || 10;
      rateEl.textContent = `${rate} ct`;
    }
  });

  // 2. Context-sensitive player & suit section
  const contextTitles = {
    ruf: "Wer ruft, welche Sau & welcher Partner?",
    solo: "Alleinspieler & Trumpffarbe",
    wenz: "Alleinspieler (Wenz)",
    ramsch: "Ramsch-Verlierer & Jungfrau"
  };
  document.querySelector("#context-step-title").textContent = contextTitles[draft.type];
  ["ruf", "solo", "wenz", "ramsch"].forEach((type) => {
    document.querySelector(`#ctx-${type}`).classList.toggle("hidden", draft.type !== type);
  });

  if (draft.type === "ruf") {
    renderPlayerTapGrid("#ruf-caller-grid", seats, draft.caller, "data-ruf-caller", {
      selectedSub: "Ruft"
    });
    renderSuitGrid("#ruf-suit-grid", Accounting.ALLOWED_SUITS.ruf, draft.suit, true);
    const partnerCandidates = draft.caller ? seats.filter((id) => id !== draft.caller) : seats;
    const partnerGrid = document.querySelector("#ruf-partner-grid");
    partnerGrid.className = `tap-grid ${partnerCandidates.length === 3 ? "three-grid" : "four-grid"}`;
    renderPlayerTapGrid("#ruf-partner-grid", partnerCandidates, draft.partner, "data-ruf-partner", {
      selectedSub: "Partner"
    });
  } else if (draft.type === "solo") {
    renderPlayerTapGrid("#solo-player-grid", seats, draft.soloPlayer, "data-solo-player", {
      selectedSub: "Alleinspieler"
    });
    renderSuitGrid("#solo-suit-grid", Accounting.ALLOWED_SUITS.solo, draft.suit, false);
  } else if (draft.type === "wenz") {
    renderPlayerTapGrid("#wenz-player-grid", seats, draft.soloPlayer, "data-solo-player", {
      selectedSub: "Alleinspieler"
    });
  } else if (draft.type === "ramsch") {
    renderPlayerTapGrid("#ramsch-loser-grid", seats, draft.ramschLoser, "data-ramsch-loser", {
      selectedSub: "Verlierer",
      extraClass: "danger-selected"
    });
    const jungfrauCandidates = draft.ramschLoser
      ? seats.filter((id) => id !== draft.ramschLoser)
      : seats;
    const jfGrid = document.querySelector("#ramsch-jungfrau-grid");
    jfGrid.className = `tap-grid ${jungfrauCandidates.length === 3 ? "three-grid" : "four-grid"}`;
    renderPlayerTapGrid("#ramsch-jungfrau-grid", jungfrauCandidates, draft.jungfrauPlayers, "data-ramsch-jungfrau", {
      selectedSub: "Jungfrau · ×2",
      extraClass: "amber-selected"
    });
  }

  // 3. Outcome (hidden for Ramsch)
  const outcomeStep = document.querySelector("#step-outcome");
  outcomeStep.classList.toggle("hidden", draft.type === "ramsch");
  if (draft.type !== "ramsch") {
    let outcomeTitle = "Ausgang";
    if (draft.type === "ruf" && draft.caller && draft.partner) {
      outcomeTitle = `Ausgang für ${playerName(draft.caller)} & ${playerName(draft.partner)}`;
    } else if ((draft.type === "solo" || draft.type === "wenz") && draft.soloPlayer) {
      outcomeTitle = `Ausgang für ${playerName(draft.soloPlayer)}`;
    }
    document.querySelector("#outcome-step-title").textContent = outcomeTitle;
    document.querySelectorAll("#outcome-grid .outcome-tile").forEach((button) => {
      button.setAttribute("aria-pressed", String(draft.outcome === button.dataset.outcome));
    });
  }

  // 4. Klopfen & compact Extras row
  document.querySelector("#klopfen-step-num").textContent = draft.type === "ramsch" ? "3" : "4";
  renderPlayerTapGrid("#knocker-grid", seats, draft.knockers, "data-knocker", {
    selectedSub: "Klopft · ×2",
    extraClass: "amber-selected"
  });

  const bockCount = activeBockCountForDraft();
  const jungfrauCount = draft.type === "ramsch" ? draft.jungfrauPlayers.length : 0;
  const totalDoublings = draft.knockers.length + (draft.extraDoublings || 0) + bockCount + jungfrauCount;
  const badge = document.querySelector("#doubling-badge");
  if (totalDoublings > 0) {
    badge.textContent = `×${2 ** totalDoublings}`;
    badge.classList.remove("hidden");
  } else {
    badge.classList.add("hidden");
  }

  const legacyNote = document.querySelector("#legacy-klopfen-note");
  if (draft.extraDoublings > 0) {
    legacyNote.classList.remove("hidden");
    legacyNote.innerHTML = `<span>Zusätzliche Verdopplungen (Altbestand): <strong>${draft.extraDoublings}×</strong></span>
      <button type="button" class="mini-pill" id="clear-legacy-klopfen">Entfernen</button>`;
  } else {
    legacyNote.classList.add("hidden");
    legacyNote.innerHTML = "";
  }

  // Inline Schneider / Schwarz & Laufende (hidden for Ramsch)
  const extrasBlock = document.querySelector("#step-extras");
  extrasBlock.classList.toggle("hidden", draft.type === "ramsch");
  if (draft.type !== "ramsch") {
    renderExtrasControls();
  }

  renderStickyPlayerHotkeys();
  updatePreview();
  persistUiPrefs();
}

function renderStickyPlayerHotkeys() {
  const container = document.querySelector("#sticky-player-hotkeys");
  if (!container) return;
  const seats = activeSeats();
  if (seats.length !== 4) {
    container.innerHTML = "";
    container.classList.add("hidden");
    return;
  }
  container.classList.remove("hidden");

  const mistakes = state.currentDay?.mistakes || [];
  const activeAnim = recentHotkeyAnim && (Date.now() - recentHotkeyAnim.at < 520)
    ? recentHotkeyAnim
    : null;

  container.innerHTML = seats.map((id, idx) => {
    const name = playerName(id);
    const isKnocked = draft.knockers.includes(id);
    const isDealer = id === state.round.dealerId;
    const mistakeCount = mistakeStats(mistakes, id).count;
    const knockAnim = activeAnim && activeAnim.playerId === id && activeAnim.kind === "knock";
    const mistakeAnim = activeAnim && activeAnim.playerId === id && activeAnim.kind === "mistake";
    const chipAnimClass = knockAnim ? " anim-knock" : (mistakeAnim ? " anim-mistake" : "");
    const keyNum = idx + 1;

    return `<div class="hotkey-player-chip${isKnocked ? " is-knocked" : ""}${chipAnimClass}" data-hotkey-player="${escapeHtml(id)}">
      <div class="hotkey-player-meta">
        ${isDealer ? '<span class="hotkey-dealer-dot" title="Aktueller Geber"></span>' : ""}
        <span class="hotkey-player-name" title="${escapeHtml(name)}">${escapeHtml(name)}</span>
      </div>
      <div class="hotkey-btn-group">
        <button class="hotkey-btn hotkey-knock${knockAnim ? " anim-knock" : ""}" type="button" data-hotkey-knock="${escapeHtml(id)}" aria-pressed="${isKnocked}" aria-label="Klopfen für ${escapeHtml(name)}" title="Klopfen für ${escapeHtml(name)} (Taste ${keyNum})">
          ${HOTKEY_ICONS.knock}
          ${isKnocked ? '<span class="hotkey-badge knock-mult">×2</span>' : ""}
        </button>
        <button class="hotkey-btn hotkey-mistake${mistakeCount ? " has-mistakes" : ""}${mistakeAnim ? " anim-mistake" : ""}" type="button" data-hotkey-mistake="${escapeHtml(id)}" aria-label="Spielfehler für ${escapeHtml(name)} erfassen" title="Spielfehler für ${escapeHtml(name)} · +50 ct (Shift+${keyNum})">
          ${HOTKEY_ICONS.mistake}
          ${mistakeCount ? `<span class="hotkey-badge mistake-count">${mistakeCount}</span>` : ""}
        </button>
      </div>
    </div>`;
  }).join("");
}

function updatePreview() {
  const tagsEl = document.querySelector("#game-preview-tags");
  const valueEl = document.querySelector("#game-preview-value");
  const payoutsEl = document.querySelector("#game-preview-payouts");
  const saveBtn = document.querySelector("#save-game-button");
  const undoBtn = document.querySelector("#undo-last-game-button");

  const input = buildGameInputFromDraft();
  const tags = [GAME_LABELS[input.type]];
  if (input.suit && SUIT_META[input.suit]) {
    tags.push(input.type === "ruf" ? SUIT_META[input.suit].rufLabel : SUIT_META[input.suit].label);
  }
  if (input.isSixtySixty) tags.push("60:60");
  if (input.knockers.length) tags.push(`${input.knockers.length}× Klopfen`);
  if (input.jungfrauPlayers.length) tags.push(`${input.jungfrauPlayers.length}× Jungfrau`);
  if (input.schneiderCount === 1) tags.push("Schneider");
  if (input.schneiderCount >= 2) tags.push("Schwarz");
  if (input.laufende > 0) tags.push(`${input.laufende} Lauf.`);
  if (input.bockCount > 0) tags.push({ label: `Bock ×${2 ** input.bockCount}`, isBock: true });

  tagsEl.innerHTML = tags.map((tag) => {
    if (typeof tag === "object") {
      return `<span class="preview-tag bock">${escapeHtml(tag.label)}</span>`;
    }
    return `<span class="preview-tag">${escapeHtml(tag)}</span>`;
  }).join("");

  // Thumb-bar Undo button state
  undoBtn.disabled = Boolean(editingGameId) || currentDayGames().length === 0;

  const missing = missingSelectionHint(input);
  saveBtn.textContent = editingGameId ? "Änderungen speichern" : "Spiel speichern";

  if (missing) {
    valueEl.textContent = Accounting.formatEuro(estimateCents(input));
    payoutsEl.textContent = missing;
    saveBtn.disabled = true;
    return;
  }

  try {
    const result = Accounting.calculateGame(input);
    valueEl.textContent = Accounting.formatEuro(result.cents);
    payoutsEl.innerHTML = Object.entries(result.changes).map(([id, cents]) => {
      const cls = cents >= 0 ? "payout-pos" : "payout-neg";
      const prefix = cents > 0 ? "+" : "";
      return `<span class="${cls}">${escapeHtml(playerName(id))} ${prefix}${Accounting.formatEuro(cents)}</span>`;
    }).join("");
    saveBtn.disabled = false;
  } catch (error) {
    valueEl.textContent = "–";
    payoutsEl.textContent = error.message;
    saveBtn.disabled = true;
  }
}

function estimateCents(input) {
  let cents = (input.baseCents || 10) + (input.laufende || 0) * 10 + (input.schneiderCount || 0) * 10;
  const doublings = (input.knockers?.length || 0) + (input.extraDoublings || 0) + (input.bockCount || 0) + (input.jungfrauPlayers?.length || 0);
  for (let i = 0; i < doublings; i += 1) cents *= 2;
  return cents;
}

function playerLinkHtml(id) {
  return `<button class="player-link" type="button" data-open-player-stats="${escapeHtml(id)}">${escapeHtml(playerName(id))}</button>`;
}

function formatAmountClass(cents) {
  if (cents > 0) return "positive";
  if (cents < 0) return "negative";
  return "";
}

function formatSignedEuro(cents) {
  const prefix = cents > 0 ? "+" : "";
  return `${prefix}${Accounting.formatEuro(cents)}`;
}

function formatCompactTime(isoString, includeDate = false) {
  if (!isoString) return "–";
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) return "–";
  if (includeDate) {
    return parsed.toLocaleString("de-DE", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit"
    });
  }
  return parsed.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
}

function dayNameById(dayId) {
  if (!dayId) return "–";
  if (state.currentDay?.id === dayId) return state.currentDay.name;
  const closed = state.closedDays.find((day) => day.id === dayId);
  return closed ? closed.name : "Archiv";
}

function formatBockRulesList(rules) {
  const normalized = Accounting.normalizeBockRules(rules);
  const labels = [];
  if (normalized.sixtySixty) labels.push("60:60");
  if (normalized.lostSoloWenz) labels.push("Verl. Solo/Wenz");
  if (normalized.schwarz) labels.push("Schwarz");
  if (normalized.ramsch) labels.push("Ramsch");
  if (normalized.allKnocked) labels.push("Alle geklopft");
  const mode = normalized.overlapMode === "stack" ? "Doppel-Bock" : "Verlängern";
  return labels.length ? `${labels.join(", ")} · ${mode}` : `Keine Automatik · ${mode}`;
}

function renderGameDaySummary() {
  const summary = document.querySelector("#game-day-summary");
  if (!summary) return;
  if (!hasActiveDay()) {
    summary.innerHTML = "";
    return;
  }
  const games = currentDayGames();
  const total = balances();
  const dayPlayers = currentDayPlayers();
  const commentHtml = state.currentDay.comment
    ? `<div class="day-comment-line" style="margin-bottom:6px;">${escapeHtml(state.currentDay.comment)}</div>`
    : "";
  summary.innerHTML = `
    <strong>Spieltag ${escapeHtml(state.currentDay.name)} · ${games.length} Spiel${games.length === 1 ? "" : "e"}</strong>
    ${commentHtml}
    ${dayPlayers.map((player) => `
      <div class="player-row">
        <span>${playerLinkHtml(player.id)}</span>
        <span class="amount ${(total[player.id] || 0) >= 0 ? "positive" : "negative"}">${Accounting.formatEuro(total[player.id] || 0)}</span>
      </div>`).join("") || '<p class="hint">Noch keine Spieler angelegt.</p>'}`;
}

function sortStandingsRows(rows, sortKey, sortDir) {
  const dir = sortDir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    if (sortKey === "name") {
      return a.name.localeCompare(b.name, "de") * dir;
    }
    const valA = a[sortKey] ?? 0;
    const valB = b[sortKey] ?? 0;
    if (valA !== valB) return (valA - valB) * dir;
    return (b.totalCents - a.totalCents) || a.name.localeCompare(b.name, "de");
  });
}

function renderStandingsTableHtml(rows, options = {}) {
  const {
    showDays = false,
    showMistakes = true,
    compact = false,
    sortable = false,
    sortKey = "totalCents",
    sortDir = "desc",
    footerTotals = null
  } = options;
  if (!rows.length) {
    return '<p class="hint">Noch keine Daten vorhanden.</p>';
  }
  const tableClass = compact ? "data-table compact" : "data-table";
  const thLabel = (key, label, isNum = false) => {
    if (!sortable) return label;
    const active = sortKey === key;
    const ariaSort = active ? (sortDir === "asc" ? "ascending" : "descending") : "none";
    const arrow = active ? (sortDir === "asc" ? "▲" : "▼") : "⇅";
    return `<button class="sort-btn" type="button" data-history-sort="${key}" aria-sort="${ariaSort}"${isNum ? ' style="justify-content:flex-end;"' : ""}>${label}<span class="sort-indicator">${arrow}</span></button>`;
  };

  const footerHtml = footerTotals ? `<tfoot>
    <tr>
      <td class="col-rank">Σ</td>
      <td>Gesamt</td>
      ${showDays ? `<td class="num col-desktop">${footerTotals.days}</td>` : ""}
      <td class="num col-desktop">${footerTotals.games}</td>
      <td class="num">–</td>
      ${showMistakes ? `<td class="num col-desktop">${footerTotals.mistakesCount ? Accounting.formatEuro(footerTotals.mistakesCents) : "–"}</td>` : ""}
      <td class="num">0,00 €</td>
    </tr>
  </tfoot>` : "";

  return `<div class="table-wrap">
    <table class="${tableClass}">
      <thead>
        <tr>
          <th class="col-rank">#</th>
          <th>${thLabel("name", "Spieler")}</th>
          ${showDays ? `<th class="num col-desktop">${thLabel("daysPlayed", "Tage", true)}</th>` : ""}
          <th class="num col-desktop">${thLabel("gamesPlayed", "Spiele", true)}</th>
          <th class="num">${thLabel("gamesWon", "Siege", true)}</th>
          ${showMistakes ? `<th class="num col-desktop">${thLabel("mistakesCents", "Fehler", true)}</th>` : ""}
          <th class="num">${thLabel("totalCents", showDays ? "Bilanz" : "Bilanz", true)}</th>
        </tr>
      </thead>
      <tbody>
        ${rows.map((row, idx) => {
          const winRateText = row.winRate != null ? `${row.winRate}%` : "–";
          const mobileMeta = showDays
            ? `${row.daysPlayed} T · ${row.gamesPlayed} Sp.`
            : `${row.gamesPlayed} Sp.`;
          const mistakeHtml = row.mistakesCount > 0
            ? `<div class="table-cell-main">${Accounting.formatEuro(row.mistakesCents)}</div><div class="table-cell-sub">${row.mistakesCount}×</div>`
            : '<span class="table-cell-sub">–</span>';
          const mobileMistakeSub = showMistakes && row.mistakesCount > 0
            ? `<div class="table-cell-sub only-mobile">Fehler ${Accounting.formatEuro(row.mistakesCents)}</div>`
            : "";
          return `<tr>
            <td class="col-rank">${idx + 1}</td>
            <td>
              <div class="table-cell-main">${playerLinkHtml(row.playerId)}</div>
              <div class="table-cell-sub only-mobile">${escapeHtml(mobileMeta)}</div>
            </td>
            ${showDays ? `<td class="num col-desktop">${row.daysPlayed}</td>` : ""}
            <td class="num col-desktop">${row.gamesPlayed}</td>
            <td class="num">
              <div class="table-cell-main">${row.gamesWon}</div>
              <div class="table-cell-sub">${winRateText}</div>
            </td>
            ${showMistakes ? `<td class="num col-desktop">${mistakeHtml}</td>` : ""}
            <td class="num">
              <span class="amount ${formatAmountClass(row.totalCents)}">${formatSignedEuro(row.totalCents)}</span>
              ${mobileMistakeSub}
            </td>
          </tr>`;
        }).join("")}
      </tbody>
      ${footerHtml}
    </table>
  </div>`;
}

function buildCompactGameBadges(game) {
  const badges = [];
  if (game.bockCount > 0) {
    badges.push(`<span class="table-badge bock">Bock ×${2 ** game.bockCount}</span>`);
  }
  if (game.isSixtySixty) {
    badges.push('<span class="table-badge sixty">60:60</span>');
  }
  if (Array.isArray(game.jungfrauPlayers) && game.jungfrauPlayers.length) {
    badges.push(`<span class="table-badge bock">${game.jungfrauPlayers.length}× Jungfrau</span>`);
  }
  const knockCount = Array.isArray(game.knockers) && game.knockers.length
    ? game.knockers.length
    : (game.klopfen ? (game.klopfen === true ? 1 : Number(game.klopfen) || 0) : 0);
  if (knockCount > 0) {
    badges.push(`<span class="table-badge info">${knockCount}× Klopf</span>`);
  }
  if (game.schneiderCount === 1) badges.push('<span class="table-badge info">Schneider</span>');
  if (game.schneiderCount >= 2) badges.push('<span class="table-badge info">Schwarz</span>');
  if (game.laufende > 0) badges.push(`<span class="table-badge info">${game.laufende} Lauf.</span>`);
  if (game.triggeredBock) badges.push('<span class="table-badge bock">+4 Bock</span>');
  return badges.length ? `<div class="badge-group">${badges.join("")}</div>` : "";
}

function formatGameActors(game) {
  if (game.type === "ruf" && game.caller && game.partner) {
    return `${escapeHtml(playerName(game.caller))} & ${escapeHtml(playerName(game.partner))}`;
  }
  if ((game.type === "solo" || game.type === "wenz") && game.soloPlayer) {
    return escapeHtml(playerName(game.soloPlayer));
  }
  if (game.type === "ramsch" && game.ramschLoser) {
    return `Verlierer: ${escapeHtml(playerName(game.ramschLoser))}`;
  }
  if (Array.isArray(game.winners) && game.winners.length) {
    return `Gewinner: ${game.winners.map((id) => escapeHtml(playerName(id))).join(", ")}`;
  }
  return "";
}

function formatOutcomeBadge(game) {
  if (game.type === "ramsch") {
    return '<span class="table-badge info">Ramsch</span>';
  }
  if (game.isSixtySixty) {
    return '<span class="table-badge sixty">60:60</span>';
  }
  if (game.result === "lost") {
    return '<span class="table-badge loss">Verloren</span>';
  }
  return '<span class="table-badge win">Gewonnen</span>';
}

function buildGameDetailPanelHtml(game, showDayColumn) {
  const payoutChips = Object.entries(game.changes || {}).map(([id, cents]) => {
    return `<span class="detail-payout-chip">
      ${playerLinkHtml(id)}
      <span class="amount ${formatAmountClass(cents)}">${formatSignedEuro(cents)}</span>
    </span>`;
  }).join("");

  const knockText = Array.isArray(game.knockers) && game.knockers.length
    ? game.knockers.map((id) => escapeHtml(playerName(id))).join(", ")
    : (game.klopfen ? `${game.klopfen}× (Altbestand)` : "–");

  const jungfrauText = Array.isArray(game.jungfrauPlayers) && game.jungfrauPlayers.length
    ? game.jungfrauPlayers.map((id) => escapeHtml(playerName(id))).join(", ")
    : null;

  const sittingOutText = Array.isArray(game.sittingOut) && game.sittingOut.length
    ? game.sittingOut.map((id) => escapeHtml(playerName(id))).join(", ")
    : null;

  const bockSnapshotText = game.bockCount > 0
    ? (Array.isArray(game.bockLayersSnapshot) && game.bockLayersSnapshot.length
      ? `×${2 ** game.bockCount} (${game.bockLayersSnapshot.map((l) => escapeHtml(l.reason)).join(", ")})`
      : `×${2 ** game.bockCount}`)
    : "–";

  const triggeredText = game.triggeredBock && Array.isArray(game.triggeredBockReasons) && game.triggeredBockReasons.length
    ? game.triggeredBockReasons.map(escapeHtml).join(", ")
    : null;

  const extrasParts = [`Basis ${game.baseCents ?? 10} ct`];
  if (game.schneiderCount === 1) extrasParts.push("Schneider (+10 ct)");
  if (game.schneiderCount >= 2) extrasParts.push("Schwarz (+20 ct)");
  if (game.laufende > 0) extrasParts.push(`${game.laufende} Laufende (+${game.laufende * 10} ct)`);

  const kvItems = [
    { k: "Zeitpunkt", v: escapeHtml(new Date(game.createdAt).toLocaleString("de-DE")) },
    ...(showDayColumn ? [{ k: "Spieltag", v: escapeHtml(dayNameById(game.dayId)) }] : []),
    { k: "Grundwert & Zuschläge", v: escapeHtml(extrasParts.join(" · ")) },
    { k: "Geklopft", v: knockText },
    { k: "Bockrunde", v: bockSnapshotText },
    ...(game.dealerId ? [{ k: "Geber", v: escapeHtml(playerName(game.dealerId)) }] : []),
    ...(sittingOutText ? [{ k: "Aussetzer", v: sittingOutText }] : []),
    ...(jungfrauText ? [{ k: "Jungfrau", v: jungfrauText }] : []),
    ...(triggeredText ? [{ k: "Bock ausgelöst", v: triggeredText }] : []),
    ...(game.updatedAt ? [{ k: "Bearbeitet", v: escapeHtml(new Date(game.updatedAt).toLocaleString("de-DE")) }] : [])
  ];

  return `<div class="detail-panel">
    <div class="detail-payout-chips">${payoutChips}</div>
    <div class="detail-meta-grid">
      ${kvItems.map((item) => `<div class="detail-kv"><span class="detail-k">${item.k}</span><span class="detail-v">${item.v}</span></div>`).join("")}
    </div>
    <div class="detail-actions-bar">
      <button class="mini-pill accent" type="button" data-edit-game="${escapeHtml(game.id)}">Bearbeiten</button>
      <button class="mini-pill danger" type="button" data-delete-game="${escapeHtml(game.id)}">Löschen</button>
    </div>
  </div>`;
}

function renderGamesTable(container, games, options = {}) {
  const {
    emptyMessage = "Keine Spiele vorhanden.",
    allExpanded = false,
    showDayColumn = false,
    compact = false,
    groupByDay = false,
    focusPlayerId = null,
    limit = null
  } = options;

  if (!games.length) {
    container.innerHTML = `<p class="hint">${escapeHtml(emptyMessage)}</p>`;
    return;
  }

  const totalCount = games.length;
  const visibleGames = limit && games.length > limit ? games.slice(0, limit) : games;
  const remainingCount = games.length - visibleGames.length;
  const colSpan = 5;
  const tableClass = compact ? "data-table compact" : "data-table";

  const dayCounts = new Map();
  if (groupByDay) {
    games.forEach((g) => {
      const key = g.dayId || "__none__";
      dayCounts.set(key, (dayCounts.get(key) || 0) + 1);
    });
  }

  let lastGroupKey = null;
  const rowsHtml = visibleGames.map((game, idx) => {
    const roundNumber = totalCount - idx;
    const isExpanded = allExpanded || expandedGameIds.has(game.id);
    const gameLabel = GAME_LABELS[game.type] || game.type;
    const suitLabel = game.suit && SUIT_META[game.suit]
      ? ` · ${game.type === "ruf" ? SUIT_META[game.suit].rufLabel : SUIT_META[game.suit].label}`
      : "";
    const actors = formatGameActors(game);
    const badges = buildCompactGameBadges(game);
    const timeText = formatCompactTime(game.createdAt, showDayColumn && !groupByDay);

    const doublings = (Array.isArray(game.knockers) ? game.knockers.length : (game.klopfen ? Number(game.klopfen) || 1 : 0))
      + (game.extraDoublings || 0)
      + (game.bockCount || 0)
      + (Array.isArray(game.jungfrauPlayers) ? game.jungfrauPlayers.length : 0);
    const multText = doublings > 0 ? `×${2 ** doublings}` : "";
    const mobileOutcomeHtml = `<div class="badge-group only-mobile">${formatOutcomeBadge(game)}${multText ? `<span class="table-badge info">${multText}</span>` : ""}</div>`;

    let groupRowHtml = "";
    if (groupByDay) {
      const groupKey = game.dayId || "__none__";
      if (groupKey !== lastGroupKey) {
        lastGroupKey = groupKey;
        const countForDay = dayCounts.get(groupKey) || 0;
        const dayObj = state.currentDay?.id === game.dayId
          ? state.currentDay
          : state.closedDays.find((d) => d.id === game.dayId);
        const commentPart = dayObj?.comment ? ` · ${dayObj.comment}` : "";
        const label = dayObj
          ? `Spieltag ${dayObj.name}${commentPart} (${countForDay} Spiel${countForDay === 1 ? "" : "e"})`
          : `Weitere Spiele (${countForDay})`;
        groupRowHtml = `<tr class="table-group-row"><td colspan="${colSpan}">${escapeHtml(label)}</td></tr>`;
      }
    }

    const focusCents = focusPlayerId && game.changes && Object.hasOwn(game.changes, focusPlayerId)
      ? game.changes[focusPlayerId]
      : null;
    const valueCellHtml = focusCents != null
      ? `<div class="table-cell-main"><span class="amount ${formatAmountClass(focusCents)}">${formatSignedEuro(focusCents)}</span></div>
         <div class="table-cell-sub">Satz ${Accounting.formatEuro(game.cents)}</div>`
      : `<span class="amount">${Accounting.formatEuro(game.cents)}</span>`;

    return `${groupRowHtml}<tr class="data-row-expandable${isExpanded ? " is-expanded" : ""}" data-toggle-game-row="${escapeHtml(game.id)}">
      <td class="col-rank">
        <div class="table-cell-main">${roundNumber}</div>
        <div class="table-cell-sub">${escapeHtml(timeText)}</div>
      </td>
      <td>
        <div class="table-cell-main">${escapeHtml(gameLabel)}${escapeHtml(suitLabel)}</div>
        ${actors ? `<div class="table-cell-sub">${actors}</div>` : ""}
        ${mobileOutcomeHtml}
        ${badges}
      </td>
      <td class="col-desktop">
        ${formatOutcomeBadge(game)}
        ${multText ? `<div class="table-cell-sub">${multText}</div>` : ""}
      </td>
      <td class="num">${valueCellHtml}</td>
      <td class="num">
        <button class="expand-btn" type="button" data-toggle-game-btn="${escapeHtml(game.id)}" aria-expanded="${isExpanded}" aria-label="Details ${isExpanded ? "ausblenden" : "anzeigen"}">${isExpanded ? "▴" : "▾"}</button>
      </td>
    </tr>${isExpanded ? `<tr class="table-detail-row"><td colspan="${colSpan}">${buildGameDetailPanelHtml(game, showDayColumn)}</td></tr>` : ""}`;
  }).join("");

  const loadMoreHtml = remainingCount > 0
    ? `<button class="secondary table-load-more" type="button" data-history-load-more>Weitere ${Math.min(remainingCount, 25)} von ${remainingCount} Spielen anzeigen</button>`
    : "";

  const valueHeader = focusPlayerId ? escapeHtml(playerName(focusPlayerId)) : "Wert";

  container.innerHTML = `<div class="table-wrap">
    <table class="${tableClass}">
      <thead>
        <tr>
          <th class="col-rank">#</th>
          <th>Spiel &amp; Spieler</th>
          <th class="col-desktop">Ausgang</th>
          <th class="num">${valueHeader}</th>
          <th style="width: 38px;"></th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  </div>${loadMoreHtml}`;
}

function renderHistory() {
  const overallContainer = document.querySelector("#history-overall");
  const listContainer = document.querySelector("#history-list");
  const dayFilterSelect = document.querySelector("#history-filter-day");
  const typeFilterSelect = document.querySelector("#history-filter-type");
  const playerFilterSelect = document.querySelector("#history-filter-player");
  const toggleDetailsBtn = document.querySelector("#history-toggle-details");
  const countPill = document.querySelector("#history-count-pill");
  const resetFiltersBtn = document.querySelector("#history-reset-filters");

  // 1. Gesamtübersicht-Tabelle (sortierbar + mobile-optimiert + Summenzeile)
  const mistakes = allMistakes();
  const totalMistakesCents = mistakes.reduce((sum, m) => sum + (m.amountCents ?? MISTAKE_COST_CENTS), 0);
  const totalDaysCount = state.closedDays.length + (hasActiveDay() ? 1 : 0);

  const rawOverallRows = Accounting.computeStandingsRows({
    players: state.players,
    games: state.games,
    mistakes
  });
  const sortedOverallRows = sortStandingsRows(rawOverallRows, historySortKey, historySortDir);

  if (overallContainer) {
    const metaStrip = `<div class="day-meta-strip">
      <span class="day-meta-pill">${totalDaysCount} Spieltag${totalDaysCount === 1 ? "" : "e"}</span>
      <span class="day-meta-pill">${state.games.length} Spiel${state.games.length === 1 ? "" : "e"} gesamt</span>
      <span class="day-meta-pill">${mistakes.length} Fehler · ${Accounting.formatEuro(totalMistakesCents)}</span>
    </div>`;
    overallContainer.innerHTML = metaStrip + renderStandingsTableHtml(sortedOverallRows, {
      showDays: true,
      showMistakes: true,
      sortable: true,
      sortKey: historySortKey,
      sortDir: historySortDir,
      footerTotals: {
        days: totalDaysCount,
        games: state.games.length,
        mistakesCount: mistakes.length,
        mistakesCents: totalMistakesCents
      }
    });
  }

  // 2. Abgeschlossene Spieltage-Tabelle
  renderClosedDays();

  // 3. Filter controls for Spiele-Archiv
  const activeDayId = state.currentDay?.id || null;
  const availableDayOptions = [
    { value: "all", label: "Alle historischen Spieltage" },
    { value: "every", label: "Alle Spiele (inkl. aktuellem Tag)" },
    ...(state.currentDay ? [{ value: state.currentDay.id, label: `Aktuell: ${state.currentDay.name}` }] : []),
    ...state.closedDays.map((day) => ({ value: day.id, label: `Spieltag ${day.name} (${day.gameCount})` }))
  ];
  const validDayValues = new Set(availableDayOptions.map((o) => o.value));
  if (!validDayValues.has(uiPrefs.historyFilterDayId)) {
    uiPrefs.historyFilterDayId = "all";
  }
  if (dayFilterSelect) {
    dayFilterSelect.innerHTML = availableDayOptions
      .map((opt) => `<option value="${escapeHtml(opt.value)}">${escapeHtml(opt.label)}</option>`)
      .join("");
    dayFilterSelect.value = uiPrefs.historyFilterDayId;
  }

  if (typeFilterSelect) {
    typeFilterSelect.value = uiPrefs.historyFilterType || "all";
  }

  const validPlayerIds = new Set(state.players.map((p) => p.id));
  if (uiPrefs.historyFilterPlayerId !== "all" && !validPlayerIds.has(uiPrefs.historyFilterPlayerId)) {
    uiPrefs.historyFilterPlayerId = "all";
  }
  if (playerFilterSelect) {
    playerFilterSelect.innerHTML = [
      '<option value="all">Alle Spieler</option>',
      ...state.players.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`)
    ].join("");
    playerFilterSelect.value = uiPrefs.historyFilterPlayerId;
  }

  if (toggleDetailsBtn) {
    toggleDetailsBtn.setAttribute("aria-pressed", String(Boolean(uiPrefs.historyTableExpanded)));
    toggleDetailsBtn.textContent = uiPrefs.historyTableExpanded ? "Kompakt" : "Alle Details";
  }

  const hasCustomFilter = uiPrefs.historyFilterDayId !== "all"
    || uiPrefs.historyFilterType !== "all"
    || uiPrefs.historyFilterPlayerId !== "all";
  if (resetFiltersBtn) {
    resetFiltersBtn.classList.toggle("hidden", !hasCustomFilter);
  }

  // Filter games
  let filteredGames = state.games;
  if (uiPrefs.historyFilterDayId === "all") {
    filteredGames = filteredGames.filter((game) => game.dayId !== activeDayId);
  } else if (uiPrefs.historyFilterDayId !== "every") {
    filteredGames = filteredGames.filter((game) => game.dayId === uiPrefs.historyFilterDayId);
  }
  if (uiPrefs.historyFilterType && uiPrefs.historyFilterType !== "all") {
    filteredGames = filteredGames.filter((game) => game.type === uiPrefs.historyFilterType);
  }
  const focusPlayerId = uiPrefs.historyFilterPlayerId && uiPrefs.historyFilterPlayerId !== "all"
    ? uiPrefs.historyFilterPlayerId
    : null;
  if (focusPlayerId) {
    filteredGames = filteredGames.filter((game) =>
      (Array.isArray(game.seats) && game.seats.includes(focusPlayerId)) ||
      (game.changes && Object.hasOwn(game.changes, focusPlayerId))
    );
  }

  if (countPill) {
    countPill.textContent = `${filteredGames.length} Spiel${filteredGames.length === 1 ? "" : "e"}`;
  }

  const shouldGroupByDay = uiPrefs.historyFilterDayId === "all" || uiPrefs.historyFilterDayId === "every";
  if (listContainer) {
    renderGamesTable(listContainer, filteredGames, {
      emptyMessage: "Keine passenden Spiele für die aktuelle Filterauswahl.",
      allExpanded: Boolean(uiPrefs.historyTableExpanded),
      showDayColumn: true,
      groupByDay: shouldGroupByDay,
      focusPlayerId,
      limit: historyVisibleLimit
    });
  }
}

function renderClosedDays() {
  const closed = document.querySelector("#closed-days");
  if (!closed) return;
  if (!state.closedDays.length) {
    closed.innerHTML = '<p class="hint">Noch keine Spieltage abgeschlossen.</p>';
    return;
  }

  closed.innerHTML = `<div class="table-wrap">
    <table class="data-table">
      <thead>
        <tr>
          <th>Spieltag</th>
          <th class="num">Spiele</th>
          <th>Tagessieger</th>
          <th class="num col-desktop">Fehler</th>
          <th style="width: 38px;"></th>
        </tr>
      </thead>
      <tbody>
        ${state.closedDays.map((day) => {
          const isExpanded = expandedClosedDayIds.has(day.id);
          const dayGames = state.games.filter((g) => g.dayId === day.id);
          const dayMistakes = day.mistakes || [];
          const dayPlayerIds = Array.isArray(day.playerIds) && day.playerIds.length
            ? day.playerIds
            : Object.keys(day.balances || {}).filter((id) => (day.balances[id] || 0) !== 0);
          const rows = Accounting.computeStandingsRows({
            players: state.players,
            games: dayGames,
            mistakes: dayMistakes,
            playerIds: dayPlayerIds
          });
          const topWinner = rows.find((r) => r.totalCents > 0) || rows[0] || null;
          const totalMistakesCount = dayMistakes.length;
          const totalMistakesCents = dayMistakes.reduce((sum, m) => sum + (m.amountCents ?? MISTAKE_COST_CENTS), 0);

          let detailHtml = "";
          if (isExpanded) {
            const transfers = Accounting.calculateSettlement(day.balances || {});
            const settlementLines = transfers.length
              ? transfers.map((t) => `${playerLinkHtml(t.from)} → ${playerLinkHtml(t.to)}: <strong class="amount positive">${Accounting.formatEuro(t.cents)}</strong>`).join("<br>")
              : "Ausgeglichen";
            const bases = day.gameBases || state.gameBases;
            const basesText = `Ruf ${bases.ruf ?? 10} ct · Solo ${bases.solo ?? 50} ct · Wenz ${bases.wenz ?? 30} ct · Ramsch ${bases.ramsch ?? 10} ct`;
            const periodText = day.openedAt
              ? `${formatCompactTime(day.openedAt, true)} – ${formatCompactTime(day.closedAt, true)}`
              : new Date(day.closedAt).toLocaleString("de-DE");

            detailHtml = `<tr class="table-detail-row"><td colspan="5">
              <div class="detail-panel">
                ${renderStandingsTableHtml(rows, { showDays: false, showMistakes: true, compact: true })}
                <div class="detail-meta-grid">
                  <div class="detail-kv"><span class="detail-k">Ausgleich (Spieleinsätze)</span><span class="detail-v">${settlementLines}</span></div>
                  <div class="detail-kv"><span class="detail-k">Zeitraum</span><span class="detail-v">${escapeHtml(periodText)}</span></div>
                  <div class="detail-kv"><span class="detail-k">Gewinnsätze</span><span class="detail-v">${escapeHtml(basesText)}</span></div>
                  ${day.bockRules ? `<div class="detail-kv"><span class="detail-k">Bock-Regeln</span><span class="detail-v">${escapeHtml(formatBockRulesList(day.bockRules))}</span></div>` : ""}
                </div>
                <div class="detail-actions-bar">
                  <button class="mini-pill accent" type="button" data-filter-history-day="${escapeHtml(day.id)}">Spiele dieses Tags im Archiv zeigen</button>
                </div>
              </div>
            </td></tr>`;
          }

          return `<tr class="data-row-expandable${isExpanded ? " is-expanded" : ""}" data-toggle-closed-day="${escapeHtml(day.id)}">
            <td>
              <div class="table-cell-main">${escapeHtml(day.name)}</div>
              ${day.comment ? `<div class="table-cell-sub">${escapeHtml(day.comment)}</div>` : ""}
            </td>
            <td class="num">
              <div class="table-cell-main">${day.gameCount ?? dayGames.length}</div>
              <div class="table-cell-sub">${rows.length} Sp.</div>
            </td>
            <td>
              ${topWinner
                ? `<div class="table-cell-main">${playerLinkHtml(topWinner.playerId)}</div><div class="table-cell-sub"><span class="amount ${formatAmountClass(topWinner.totalCents)}">${formatSignedEuro(topWinner.totalCents)}</span></div>`
                : '<span class="table-cell-sub">–</span>'}
              ${totalMistakesCount ? `<div class="table-cell-sub only-mobile">Fehler ${Accounting.formatEuro(totalMistakesCents)}</div>` : ""}
            </td>
            <td class="num col-desktop">
              ${totalMistakesCount
                ? `<div class="table-cell-main">${Accounting.formatEuro(totalMistakesCents)}</div><div class="table-cell-sub">${totalMistakesCount}×</div>`
                : '<span class="table-cell-sub">–</span>'}
            </td>
            <td class="num">
              <button class="expand-btn" type="button" data-toggle-closed-day-btn="${escapeHtml(day.id)}" aria-expanded="${isExpanded}" aria-label="Spieltag-Details">${isExpanded ? "▴" : "▾"}</button>
            </td>
          </tr>${detailHtml}`;
        }).join("")}
      </tbody>
    </table>
  </div>`;
}

function renderBaseSettings() {
  ["ruf", "solo", "wenz", "ramsch"].forEach((type) => {
    document.querySelector(`#base-${type}`).value = state.currentDay?.gameBases?.[type] || state.gameBases[type] || 10;
  });
}

function renderBockRulesSettings() {
  const rules = currentBockRules();
  document.querySelectorAll("#bock-rules-grid [data-bock-rule]").forEach((button) => {
    const key = button.dataset.bockRule;
    button.setAttribute("aria-pressed", String(Boolean(rules[key])));
  });
  document.querySelectorAll("#bock-overlap-grid [data-bock-overlap]").forEach((button) => {
    button.setAttribute("aria-pressed", String(rules.overlapMode === button.dataset.bockOverlap));
  });
}

function renderMistakeTracking() {
  const list = document.querySelector("#mistake-list");
  if (!hasActiveDay()) {
    list.innerHTML = "";
    return;
  }
  const mistakes = state.currentDay.mistakes || [];
  const dayPlayers = currentDayPlayers();
  list.innerHTML = dayPlayers.map((player) => {
    const stats = mistakeStats(mistakes, player.id);
    return `<div class="player-row mistake-row">
      <div>
        <strong>${escapeHtml(player.name)}</strong>
        <div class="history-meta">${stats.count} Fehler · separat ${Accounting.formatEuro(stats.amountCents)}</div>
      </div>
      <div class="mistake-actions">
        <button type="button" data-add-mistake="${escapeHtml(player.id)}" aria-label="Spielfehler erfassen">+ Fehler</button>
        <button type="button" data-undo-mistake="${escapeHtml(player.id)}" aria-label="Letzten Spielfehler rückgängig machen"${stats.count ? "" : " disabled"}>Rückgängig</button>
      </div>
    </div>`;
  }).join("") || '<p class="hint">Noch keine Spieler angelegt.</p>';
}

function renderSettlement(totalBalances) {
  const box = document.querySelector("#day-settlement");
  const transfers = Accounting.calculateSettlement(totalBalances);
  if (!transfers.length) {
    box.classList.add("hidden");
    box.innerHTML = "";
    return;
  }

  box.classList.remove("hidden");
  box.innerHTML = `
    <div class="settlement-head">
      <strong>Wer zahlt wem? <span class="label-note">(Spieleinsätze)</span></strong>
      <button id="copy-settlement-button" class="mini-pill accent" type="button">Kopieren</button>
    </div>
    ${transfers.map((t) => `
      <div class="settlement-row">
        <span><strong>${escapeHtml(playerName(t.from))}</strong><span class="settlement-arrow">→</span><strong>${escapeHtml(playerName(t.to))}</strong></span>
        <span class="amount positive">${Accounting.formatEuro(t.cents)}</span>
      </div>`).join("")}`;
}

async function copySettlementToClipboard() {
  if (!hasActiveDay()) return;
  const transfers = Accounting.calculateSettlement(balances());
  if (!transfers.length) return;
  const lines = [
    `Schafkopf-Ausgleich (${state.currentDay.name} · Spieleinsätze):`,
    ...transfers.map((t) => `• ${playerName(t.from)} → ${playerName(t.to)}: ${Accounting.formatEuro(t.cents)}`)
  ].join("\n");
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(lines);
      haptic("tap");
      const btn = document.querySelector("#copy-settlement-button");
      if (btn) {
        btn.textContent = "Kopiert ✓";
        setTimeout(() => { btn.textContent = "Kopieren"; }, 2000);
      }
    }
  } catch {
    alert(lines);
  }
}

function renderDay() {
  const noDayBlock = document.querySelector("#no-active-day-block");
  const activeDayContent = document.querySelector("#active-day-content");
  const activeDayTitle = document.querySelector("#active-day-title");
  const activeDayComment = document.querySelector("#active-day-comment");

  const active = hasActiveDay();
  if (noDayBlock) noDayBlock.classList.toggle("hidden", active);
  if (activeDayContent) activeDayContent.classList.toggle("hidden", !active);

  if (!active) return;

  if (activeDayTitle) {
    activeDayTitle.textContent = `Spieltag ${state.currentDay.name}`;
  }
  if (activeDayComment) {
    const comment = state.currentDay.comment || "";
    activeDayComment.textContent = comment;
    activeDayComment.classList.toggle("hidden", !comment);
  }

  renderBaseSettings();
  renderBockRulesSettings();
  const summary = document.querySelector("#day-summary");
  const games = currentDayGames();
  const total = balances();
  const dayPlayers = currentDayPlayers();
  const dayMistakes = state.currentDay.mistakes || [];
  const activeBockCount = Accounting.getActiveBockCount(state.currentDay.bock);

  const typeCounts = { ruf: 0, solo: 0, wenz: 0, ramsch: 0 };
  games.forEach((g) => {
    if (Object.hasOwn(typeCounts, g.type)) typeCounts[g.type] += 1;
  });
  const mixParts = Object.entries(typeCounts)
    .filter(([, count]) => count > 0)
    .map(([type, count]) => `${count} ${GAME_LABELS[type]}`);

  const metaPills = [
    `<span class="day-meta-pill">${games.length} Spiel${games.length === 1 ? "" : "e"}</span>`,
    `<span class="day-meta-pill">${dayPlayers.length} Spieler</span>`,
    ...(mixParts.length ? [`<span class="day-meta-pill">${escapeHtml(mixParts.join(" · "))}</span>`] : []),
    ...(activeBockCount > 0 ? [`<span class="day-meta-pill bock">Bock ×${2 ** activeBockCount} aktiv</span>`] : [])
  ];

  const standingsRows = Accounting.computeStandingsRows({
    players: state.players,
    games,
    mistakes: dayMistakes,
    playerIds: dayPlayers.map((p) => p.id)
  });

  summary.innerHTML = `
    <div class="day-meta-strip">${metaPills.join("")}</div>
    ${games.length || dayMistakes.length
      ? renderStandingsTableHtml(standingsRows, { showDays: false, showMistakes: true })
      : '<p class="hint">Für diesen Spieltag sind noch keine Spiele erfasst.</p>'}`;

  renderSettlement(total);

  const dayToggleBtn = document.querySelector("#day-toggle-details");
  if (dayToggleBtn) {
    dayToggleBtn.setAttribute("aria-pressed", String(Boolean(uiPrefs.dayTableExpanded)));
    dayToggleBtn.textContent = uiPrefs.dayTableExpanded ? "Kompakt" : "Alle Details";
  }

  renderGamesTable(document.querySelector("#day-history-list"), games, {
    emptyMessage: "Für diesen Spieltag wurden noch keine Spiele erfasst.",
    allExpanded: Boolean(uiPrefs.dayTableExpanded),
    showDayColumn: false
  });
  renderMistakeTracking();
}

function renderPlayerStats() {
  const chipsEl = document.querySelector("#stats-player-chips");
  const scopeGridEl = document.querySelector("#stats-scope-grid");
  const daySelectEl = document.querySelector("#stats-day-select");
  const contentEl = document.querySelector("#player-stats-content");
  if (!chipsEl || !contentEl) return;

  if (!state.players.length) {
    chipsEl.innerHTML = "";
    if (daySelectEl) daySelectEl.classList.add("hidden");
    contentEl.innerHTML = '<div class="stats-empty">Lege zuerst Spieler an, um persönliche Statistiken anzuzeigen.</div>';
    return;
  }

  const validPlayerIds = new Set(state.players.map((p) => p.id));
  if (!uiPrefs.statsPlayerId || !validPlayerIds.has(uiPrefs.statsPlayerId)) {
    uiPrefs.statsPlayerId = state.players[0].id;
  }

  // Validate scope
  const activeDay = hasActiveDay() ? state.currentDay : null;
  const closedDayIds = new Set(state.closedDays.map((d) => d.id));
  if (uiPrefs.statsScope === "currentDay" && !activeDay) {
    uiPrefs.statsScope = "all";
  } else if (
    uiPrefs.statsScope !== "all" &&
    uiPrefs.statsScope !== "currentDay" &&
    !closedDayIds.has(uiPrefs.statsScope) &&
    uiPrefs.statsScope !== activeDay?.id
  ) {
    uiPrefs.statsScope = "all";
  }

  chipsEl.innerHTML = state.players.map((player) => {
    const selected = player.id === uiPrefs.statsPlayerId;
    return `<button class="chip-btn" type="button" data-stats-player="${escapeHtml(player.id)}" aria-pressed="${selected}">${escapeHtml(player.name)}</button>`;
  }).join("");

  if (scopeGridEl) {
    scopeGridEl.querySelectorAll("[data-stats-scope]").forEach((btn) => {
      const scopeVal = btn.dataset.statsScope;
      if (scopeVal === "currentDay") btn.disabled = !activeDay;
      btn.setAttribute("aria-pressed", String(uiPrefs.statsScope === scopeVal));
    });
  }

  if (daySelectEl) {
    const hasDays = Boolean(activeDay) || state.closedDays.length > 0;
    daySelectEl.classList.toggle("hidden", !hasDays);
    if (hasDays) {
      const options = [
        '<option value="">Einzelner Spieltag …</option>',
        ...(activeDay ? [`<option value="${escapeHtml(activeDay.id)}">Aktuell: ${escapeHtml(activeDay.name)}</option>`] : []),
        ...state.closedDays.map((day) => `<option value="${escapeHtml(day.id)}">${escapeHtml(day.name)}${day.comment ? ` · ${escapeHtml(day.comment.slice(0, 22))}` : ""}</option>`)
      ];
      daySelectEl.innerHTML = options.join("");
      const isSpecificDay = uiPrefs.statsScope !== "all" && uiPrefs.statsScope !== "currentDay";
      daySelectEl.value = isSpecificDay ? uiPrefs.statsScope : "";
    }
  }

  const stats = Accounting.computePlayerStats({
    playerId: uiPrefs.statsPlayerId,
    games: state.games,
    currentDay: state.currentDay,
    closedDays: state.closedDays,
    players: state.players,
    scope: uiPrefs.statsScope
  });

  if (stats.gamesPlayed === 0 && stats.mistakesCount === 0) {
    contentEl.innerHTML = `<div class="stats-empty">Für <strong>${escapeHtml(playerName(uiPrefs.statsPlayerId))}</strong> liegen in diesem Zeitraum noch keine Spiele vor.</div>`;
    return;
  }

  const streakText = stats.currentStreak?.count
    ? `${stats.currentStreak.count}× ${stats.currentStreak.type === "won" ? "Sieg" : "Niederlage"} in Folge`
    : "Keine Serie";

  const bestWorstSub = stats.bestGameCents != null
    ? `Bestes: ${formatSignedEuro(stats.bestGameCents)} · Tiefstes: ${formatSignedEuro(stats.worstGameCents)}`
    : "–";

  const formatRoleRow = (label, data, isSub = false) => {
    const winRateText = data.winRate != null ? `${data.winRate}%` : "–";
    return `<tr${isSub ? ' class="sub-row"' : ""}>
      <td>${escapeHtml(label)}</td>
      <td class="num">${data.played}</td>
      <td class="num">${data.won}</td>
      <td class="num">${winRateText}</td>
      <td class="num"><span class="amount ${formatAmountClass(data.totalCents)}">${formatSignedEuro(data.totalCents)}</span></td>
    </tr>`;
  };

  const ruf = stats.byType.ruf;
  const solo = stats.byType.solo;
  const wenz = stats.byType.wenz;
  const ramsch = stats.byType.ramsch;

  const typeRowsHtml = [
    formatRoleRow("Rufspiel", ruf, false),
    ...(ruf.played > 0 ? [
      formatRoleRow("↳ als Rufer", ruf.asCaller, true),
      formatRoleRow("↳ als Partner", ruf.asPartner, true),
      formatRoleRow("↳ als Gegner", ruf.asOpponent, true)
    ] : []),
    formatRoleRow("Farbsolo", solo, false),
    ...(solo.played > 0 ? [
      formatRoleRow("↳ Alleinspieler", solo.asSoloist, true),
      formatRoleRow("↳ Gegner", solo.asDefender, true)
    ] : []),
    formatRoleRow("Wenz", wenz, false),
    ...(wenz.played > 0 ? [
      formatRoleRow("↳ Alleinspieler", wenz.asSoloist, true),
      formatRoleRow("↳ Gegner", wenz.asDefender, true)
    ] : []),
    formatRoleRow("Ramsch", ramsch, false)
  ].join("");

  const opts = stats.options;
  const favSuitHtml = opts.favoriteSuit && SUIT_META[opts.favoriteSuit]
    ? `${SUIT_META[opts.favoriteSuit].label} (${opts.suitCounts[opts.favoriteSuit]}×)`
    : "–";

  const bestPartnerHtml = stats.bestPartner
    ? `${playerLinkHtml(stats.bestPartner.partnerId)} <span class="amount ${formatAmountClass(stats.bestPartner.totalCents)}">${formatSignedEuro(stats.bestPartner.totalCents)}</span>`
    : "–";
  const bestPartnerSub = stats.bestPartner
    ? `${stats.bestPartner.played}× zusammen · ${stats.bestPartner.winRate ?? 0}% Siege`
    : "Noch keine Rufspiele";

  const bestDayHtml = stats.bestDay
    ? `${escapeHtml(stats.bestDay.name)} · <span class="amount ${formatAmountClass(stats.bestDay.cents)}">${formatSignedEuro(stats.bestDay.cents)}</span>`
    : "–";
  const worstDaySub = stats.worstDay && stats.worstDay.id !== stats.bestDay?.id
    ? `Schlechtester: ${escapeHtml(stats.worstDay.name)} (${formatSignedEuro(stats.worstDay.cents)})`
    : (stats.daysPlayed ? `${stats.daysPlayed} Spieltag${stats.daysPlayed === 1 ? "" : "e"}` : "");

  const dayBreakdownHtml = stats.dayBreakdown.length
    ? `<h3 style="margin-top:14px;">Spieltag-Verlauf</h3>
      <div class="table-wrap">
        <table class="data-table compact">
          <thead>
            <tr>
              <th>Spieltag</th>
              <th class="num">Spiele</th>
              <th class="num">Siege</th>
              <th class="num">Fehler</th>
              <th class="num">Bilanz</th>
            </tr>
          </thead>
          <tbody>
            ${stats.dayBreakdown.map((day) => {
              const rate = day.gamesPlayed > 0 ? `${Math.round((day.gamesWon / day.gamesPlayed) * 100)}%` : "–";
              return `<tr>
                <td>
                  <div class="table-cell-main">${escapeHtml(day.name)}${day.isActive ? ' <span class="table-badge win">Aktiv</span>' : ""}</div>
                </td>
                <td class="num">${day.gamesPlayed}</td>
                <td class="num">${day.gamesWon} <span class="table-cell-sub">(${rate})</span></td>
                <td class="num">${day.mistakesCount ? `${day.mistakesCount}× · ${Accounting.formatEuro(day.mistakesCents)}` : "–"}</td>
                <td class="num"><span class="amount ${formatAmountClass(day.cents)}">${formatSignedEuro(day.cents)}</span></td>
              </tr>`;
            }).join("")}
          </tbody>
        </table>
      </div>`
    : "";

  contentEl.innerHTML = `
    <div class="stat-kpi-grid">
      <div class="stat-kpi-card highlight">
        <span class="stat-kpi-label">Gesamtbilanz</span>
        <span class="stat-kpi-value ${formatAmountClass(stats.totalCents)}">${formatSignedEuro(stats.totalCents)}</span>
        <span class="stat-kpi-sub">Ø ${formatSignedEuro(stats.avgCentsPerGame)} / Spiel</span>
      </div>
      <div class="stat-kpi-card">
        <span class="stat-kpi-label">Spiele &amp; Quote</span>
        <span class="stat-kpi-value">${stats.winRate != null ? `${stats.winRate}%` : "–"}</span>
        <span class="stat-kpi-sub">${stats.gamesPlayed} Spiele · ${stats.gamesWon}S / ${stats.gamesLost}N</span>
      </div>
      <div class="stat-kpi-card">
        <span class="stat-kpi-label">Serie &amp; Spitzen</span>
        <span class="stat-kpi-value" style="font-size:14.5px;">${escapeHtml(streakText)}</span>
        <span class="stat-kpi-sub">${escapeHtml(bestWorstSub)}</span>
      </div>
      <div class="stat-kpi-card">
        <span class="stat-kpi-label">Spielfehler</span>
        <span class="stat-kpi-value">${Accounting.formatEuro(stats.mistakesCents)}</span>
        <span class="stat-kpi-sub">${stats.mistakesCount} Fehler (separat)</span>
      </div>
    </div>

    <h3 style="margin-top:14px;">Spielarten &amp; Rollen</h3>
    <div class="table-wrap">
      <table class="data-table compact">
        <thead>
          <tr>
            <th>Spielart</th>
            <th class="num">Spiele</th>
            <th class="num">Siege</th>
            <th class="num">Quote</th>
            <th class="num">Bilanz</th>
          </tr>
        </thead>
        <tbody>${typeRowsHtml}</tbody>
      </table>
    </div>

    <h3 style="margin-top:14px;">Optionen &amp; Highlights</h3>
    <div class="stat-pill-grid">
      <div class="stat-pill-box">
        <span class="stat-kpi-label">Klopfen</span>
        <span class="stat-kpi-value" style="font-size:15px;">${opts.knockedCount}× <span class="amount ${formatAmountClass(opts.knockedCents)}">${formatSignedEuro(opts.knockedCents)}</span></span>
        <span class="stat-kpi-sub">${opts.knockedCount ? `Siegquote: ${opts.knockedWinRate ?? 0}%` : "Noch nicht geklopft"}</span>
      </div>
      <div class="stat-pill-box">
        <span class="stat-kpi-label">Bockrunden</span>
        <span class="stat-kpi-value" style="font-size:15px;">${opts.bockPlayedCount}× <span class="amount ${formatAmountClass(opts.bockCents)}">${formatSignedEuro(opts.bockCents)}</span></span>
        <span class="stat-kpi-sub">${opts.bockTriggeredCount}× mit ausgelöst</span>
      </div>
      <div class="stat-pill-box">
        <span class="stat-kpi-label">Zuschläge &amp; Sonderfälle</span>
        <span class="stat-kpi-value" style="font-size:14px;">${opts.schneiderCount} Schn. · ${opts.schwarzCount} Schw.</span>
        <span class="stat-kpi-sub">60:60: ${opts.sixtySixtyCount}× · Max Lauf.: ${opts.maxLaufende || "–"} · Jungfrau: ${ramsch.jungfrauCount}×</span>
      </div>
      <div class="stat-pill-box">
        <span class="stat-kpi-label">Lieblingsfarbe</span>
        <span class="stat-kpi-value" style="font-size:15px;">${escapeHtml(favSuitHtml)}</span>
        <span class="stat-kpi-sub">als Rufer oder Solo-Spieler</span>
      </div>
      <div class="stat-pill-box">
        <span class="stat-kpi-label">Bester Partner</span>
        <span class="stat-kpi-value" style="font-size:15px;">${bestPartnerHtml}</span>
        <span class="stat-kpi-sub">${escapeHtml(bestPartnerSub)}</span>
      </div>
      <div class="stat-pill-box">
        <span class="stat-kpi-label">Bester Spieltag</span>
        <span class="stat-kpi-value" style="font-size:14.5px;">${bestDayHtml}</span>
        <span class="stat-kpi-sub">${escapeHtml(worstDaySub)}</span>
      </div>
    </div>

    ${dayBreakdownHtml}
  `;
}

function renderPlayers() {
  renderPlayerStats();
  const list = document.querySelector("#player-list");
  if (!state.players.length) {
    list.innerHTML = '<p class="hint">Füge zuerst die Mitglieder deiner Runde hinzu.</p>';
    return;
  }
  list.innerHTML = state.players.map((player) => `
    <div class="player-row">
      ${playerLinkHtml(player.id)}
      <button class="delete-player" type="button" data-delete-player="${player.id}">Löschen</button>
    </div>`).join("");
  list.querySelectorAll("[data-delete-player]").forEach((button) => {
    button.addEventListener("click", () => deletePlayer(button.dataset.deletePlayer));
  });
}

function renderAll() {
  renderHeader();
  renderTableBar();
  renderBockBanner();
  renderGameFlow();
  renderGameDaySummary();
  renderHistory();
  renderDay();
  renderPlayers();
}

/* ==================== SETTINGS & DAY ACTIONS ==================== */

function saveBaseSettings(showConfirmation = true) {
  if (!hasActiveDay()) return;
  ["ruf", "solo", "wenz", "ramsch"].forEach((type) => {
    const cents = Math.max(1, Number.parseInt(document.querySelector(`#base-${type}`).value, 10) || 10);
    state.currentDay.gameBases[type] = cents;
  });
  state.gameBases = { ...state.currentDay.gameBases };
  saveState();
  if (showConfirmation) {
    showToast("Gewinnsätze für diesen Spieltag gespeichert.");
  }
}

function closeDay() {
  if (!hasActiveDay()) return;
  const games = currentDayGames();
  const mistakes = state.currentDay.mistakes || [];
  if (!games.length && !mistakes.length) {
    if (!confirm("Dieser Spieltag enthält noch keine Spiele oder Spielfehler. Trotzdem beenden?")) return;
    state.currentDay = null;
    editingGameId = null;
    lastSavedUndo = null;
    draft = createEmptyDraft();
    persistUiPrefs();
    saveState();
    openView("day");
    return;
  }
  if (!confirm("Soll der aktuelle Spieltag geschlossen und als Gesamtübersicht gespeichert werden?")) return;

  const summary = balances();
  const dayForArchive = {
    ...state.currentDay,
    date: state.currentDay.date || todayIsoDate(),
    playerIds: [...(state.currentDay.playerIds || state.round.eveningPlayerIds || [])]
  };
  state.closedDays.unshift(buildClosedDayRecord(dayForArchive, games, summary));

  state.currentDay = null;
  editingGameId = null;
  lastSavedUndo = null;
  draft = createEmptyDraft();
  persistUiPrefs();
  saveState();
  openView("day");
}

/* ==================== FIREBASE AUTH & SYNC ==================== */

function setCloudStatus(message) {
  document.querySelector("#cloud-status").textContent = message;
}

function showCloudError(message) {
  setCloudStatus(message);
  document.querySelector("#auth-panel").classList.remove("hidden");
}

function applyCloudState(cloudState) {
  state = normalizeAppState(cloudState);
  cloudBaseline = structuredClone(state);
  localStorage.removeItem(STORAGE_KEY);
  const seats = activeSeats();
  const hasValidTable = seats.length === 4 && new Set(seats).size === 4;
  if (hasValidTable || !hasActiveDay()) {
    closeSheet("table-sheet");
  }
  renderAll();
  if (hasActiveDay() && !hasValidTable && !document.querySelector("#app-shell").classList.contains("hidden")) {
    openSheet("table-sheet");
  }
}

async function refreshCloudState() {
  if (!auth.currentUser) return;
  try {
    const remote = await loadCloudState(auth.currentUser.uid);
    if (remote.hasData) applyCloudState(remote.state);
  } catch (error) {
    showCloudError(`Daten konnten nicht aktualisiert werden: ${error.message}`);
  }
}

function beginCloudWatch() {
  if (cloudUnsubscribe) cloudUnsubscribe();
  cloudUnsubscribe = watchCloudState((remoteState) => {
    if (cloudWritesPending > 0) {
      pendingCloudRefresh = true;
      return;
    }
    applyCloudState(remoteState);
    setCloudStatus("Mit Firebase verbunden · synchronisiert");
  }, (error) => {
    showCloudError(`Live-Synchronisierung fehlgeschlagen: ${error.message}`);
  });
}

async function handleAuthChange(user) {
  cloudReady = false;
  cloudBaseline = null;
  pendingCloudRefresh = false;
  if (cloudUnsubscribe) {
    cloudUnsubscribe();
    cloudUnsubscribe = null;
  }

  const appShell = document.querySelector("#app-shell");
  const loginForm = document.querySelector("#login-form");
  const signOutButton = document.querySelector("#sign-out-button");
  const importButton = document.querySelector("#import-local-button");
  const tableButton = document.querySelector("#table-setup-button");
  const authPanel = document.querySelector("#auth-panel");

  if (!user) {
    closeSheet("start-day-sheet");
    closeSheet("table-sheet");
    closeSheet("bock-sheet");
    authPanel.classList.remove("hidden");
    appShell.classList.add("hidden");
    loginForm.classList.remove("hidden");
    signOutButton.classList.add("hidden");
    importButton.classList.add("hidden");
    tableButton.classList.add("hidden");
    setCloudStatus("Bitte mit deinem Spielrunden-Konto anmelden.");
    return;
  }

  loginForm.classList.add("hidden");
  signOutButton.classList.add("hidden");
  authPanel.classList.remove("hidden");
  tableButton.classList.add("hidden");
  appShell.classList.add("hidden");
  importButton.classList.add("hidden");
  setCloudStatus("Prüfe Spielrunden-Zugriff …");

  try {
    const remote = await loadCloudState(user.uid);
    if (auth.currentUser?.uid !== user.uid) return;
    if (remote.hasData) {
      const needsRateMigration = (remote.state.gameBasesVersion ?? 1) < GAME_BASES_VERSION;
      appShell.classList.remove("hidden");
      tableButton.classList.remove("hidden");
      applyCloudState(remote.state);
      cloudReady = true;
      importButton.classList.add("hidden");
      setCloudStatus("Mit Firebase verbunden · synchronisiert");
      authPanel.classList.add("hidden");
      if (needsRateMigration) {
        const previousRateState = structuredClone(state);
        previousRateState.gameBases = { ...defaults.gameBases, ...(remote.state.gameBases || {}) };
        previousRateState.currentDay = remote.state.currentDay
          ? structuredClone(remote.state.currentDay)
          : structuredClone(state.currentDay);
        previousRateState.gameBasesVersion = remote.state.gameBasesVersion ?? 1;
        cloudBaseline = previousRateState;
        await saveCloudChanges(previousRateState, state);
        if (auth.currentUser?.uid !== user.uid) return;
        cloudBaseline = structuredClone(state);
      }
      beginCloudWatch();
    } else {
      cloudBaseline = normalizeAppState(remote.state);
      state = normalizeAppState(state);
      const hasLocalData = state.players.length > 0 || state.games.length > 0;
      if (remote.canInitialize) {
        appShell.classList.add("hidden");
        tableButton.classList.add("hidden");
        importButton.textContent = hasLocalData
          ? "Lokale Daten in Firebase übernehmen"
          : "Gemeinsame Spielrunde in Firebase starten";
        importButton.classList.remove("hidden");
        setCloudStatus("Firebase ist verbunden, aber noch leer. Starte die gemeinsame Runde oder übernimm lokale Daten.");
      } else {
        appShell.classList.add("hidden");
        tableButton.classList.add("hidden");
        setCloudStatus("Die gemeinsame Firebase-Runde wurde noch nicht vom Admin eingerichtet.");
      }
    }
  } catch (error) {
    if (auth.currentUser?.uid !== user.uid) return;
    signOutButton.classList.remove("hidden");
    showCloudError(error.message);
  }
}

async function importLocalData() {
  const button = document.querySelector("#import-local-button");
  button.disabled = true;
  setCloudStatus("Übernehme Daten in Firebase …");
  try {
    await importLocalState(state);
    cloudBaseline = structuredClone(state);
    cloudReady = true;
    localStorage.removeItem(STORAGE_KEY);
    button.classList.add("hidden");
    document.querySelector("#app-shell").classList.remove("hidden");
    document.querySelector("#table-setup-button").classList.remove("hidden");
    setCloudStatus("Daten übernommen · mit Firebase verbunden");
    document.querySelector("#auth-panel").classList.add("hidden");
    beginCloudWatch();
  } catch (error) {
    showCloudError(`Import fehlgeschlagen: ${error.message}`);
  } finally {
    button.disabled = false;
  }
}

/* ==================== INITIALIZATION & EVENT BINDINGS ==================== */

function initialize() {
  ["start-day-sheet", "table-sheet", "bock-sheet"].forEach(bindBottomSheetBehavior);

  // Start Spieltag sheet controls
  document.querySelector("#game-start-day-button").addEventListener("click", openStartDaySheet);
  document.querySelector("#day-start-day-button").addEventListener("click", openStartDaySheet);
  document.querySelector("#close-start-day-button").addEventListener("click", () => closeSheet("start-day-sheet"));
  document.querySelector("#start-day-date").addEventListener("input", (event) => {
    dayDraft.date = event.target.value;
    renderStartDaySheet();
  });
  document.querySelector("#start-day-comment").addEventListener("input", (event) => {
    dayDraft.comment = event.target.value;
  });
  document.querySelector("#start-day-reuse-players").addEventListener("click", () => {
    haptic("tap");
    const validIds = new Set(state.players.map((player) => player.id));
    dayDraft.playerIds = (state.round.eveningPlayerIds || []).filter((id) => validIds.has(id));
    dayDraft.dealerId = dayDraft.playerIds[0] || null;
    renderStartDaySheet();
  });
  document.querySelector("#start-day-player-grid").addEventListener("click", (event) => {
    const btn = event.target.closest("[data-start-day-player]");
    if (!btn) return;
    haptic("tap");
    const id = btn.dataset.startDayPlayer;
    const idx = dayDraft.playerIds.indexOf(id);
    if (idx >= 0) {
      dayDraft.playerIds.splice(idx, 1);
      if (dayDraft.dealerId === id) dayDraft.dealerId = dayDraft.playerIds[0] || null;
    } else {
      dayDraft.playerIds.push(id);
      if (!dayDraft.dealerId) dayDraft.dealerId = id;
    }
    renderStartDaySheet();
  });
  document.querySelector("#start-day-dealer-grid").addEventListener("click", (event) => {
    const btn = event.target.closest("[data-start-day-dealer]");
    if (!btn) return;
    haptic("tap");
    dayDraft.dealerId = btn.dataset.startDayDealer;
    renderStartDaySheet();
  });
  document.querySelector("#start-day-quick-player-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const input = document.querySelector("#start-day-quick-player-name");
    const created = addPlayerByName(input.value, false);
    if (created) {
      input.value = "";
      if (!dayDraft.playerIds.includes(created.id)) {
        dayDraft.playerIds.push(created.id);
      }
      if (!dayDraft.dealerId) dayDraft.dealerId = created.id;
      renderStartDaySheet();
    }
  });
  document.querySelector("#confirm-start-day-button").addEventListener("click", confirmStartDay);

  // Tabs
  document.querySelectorAll(".tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      haptic("tap");
      openView(tab.dataset.view);
    });
  });

  // Table sheet open / close / rotate
  const openTable = () => {
    haptic("tap");
    pendingSwapPlayerId = null;
    openView("game");
    openSheet("table-sheet");
  };
  document.querySelector("#table-setup-button").addEventListener("click", openTable);
  document.querySelector("#open-table-setup-button").addEventListener("click", openTable);
  document.querySelector("#close-table-setup-button").addEventListener("click", () => closeSheet("table-sheet"));
  document.querySelector("#confirm-table-button").addEventListener("click", () => {
    if (state.round.eveningPlayerIds.length < 4) return;
    haptic("tap");
    syncSeatsFromEvening();
    closeSheet("table-sheet");
    saveState();
  });
  document.querySelector("#rotate-dealer-button").addEventListener("click", rotateDealer);
  document.querySelector("#table-center-badge").addEventListener("click", rotateDealer);

  // Table bar active / sitting-out swap clicks
  document.querySelector("#active-table-chips").addEventListener("click", (event) => {
    if (event.target.closest("[data-open-table-cta]")) {
      openTable();
      return;
    }
    const btn = event.target.closest("[data-active-seat]");
    if (!btn) return;
    const seatId = btn.dataset.activeSeat;
    if (pendingSwapPlayerId) {
      swapSeatWithSitout(seatId, pendingSwapPlayerId);
    }
  });
  document.querySelector("#sitting-out-row").addEventListener("click", (event) => {
    const btn = event.target.closest("[data-sitout-player]");
    if (!btn) return;
    haptic("tap");
    const id = btn.dataset.sitoutPlayer;
    pendingSwapPlayerId = pendingSwapPlayerId === id ? null : id;
    renderTableBar();
  });

  // Table sheet clicks (evening players, dealer, quick-add)
  document.querySelector("#evening-player-grid").addEventListener("click", (event) => {
    const btn = event.target.closest("[data-toggle-evening]");
    if (!btn) return;
    toggleEveningPlayer(btn.dataset.toggleEvening);
  });
  document.querySelector("#dealer-select-grid").addEventListener("click", (event) => {
    const btn = event.target.closest("[data-pick-dealer]");
    if (!btn) return;
    setDealer(btn.dataset.pickDealer);
  });
  document.querySelector("#quick-player-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const input = document.querySelector("#quick-player-name");
    if (addPlayerByName(input.value, true)) {
      input.value = "";
    }
  });

  // Players tab add
  document.querySelector("#player-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const input = document.querySelector("#player-name");
    if (addPlayerByName(input.value, false)) {
      input.value = "";
    }
  });

  // Bock sheet controls
  document.querySelector("#bock-adjust-toggle").addEventListener("click", () => {
    haptic("tap");
    openSheet("bock-sheet");
  });
  document.querySelector("#manual-bock-button").addEventListener("click", () => {
    haptic("tap");
    openSheet("bock-sheet");
  });
  document.querySelector("#close-bock-sheet-button").addEventListener("click", () => closeSheet("bock-sheet"));
  document.querySelector("#bock-add-series").addEventListener("click", () => {
    if (!hasActiveDay()) return;
    state.currentDay.bock = Accounting.addManualBock(
      state.currentDay.bock,
      currentBockRules(),
      Accounting.BOCK_SERIES_LENGTH,
      "Manuell"
    );
    haptic("bock");
    closeSheet("bock-sheet");
    saveState();
    showToast("4 Bockspiele manuell gestartet (×2).");
  });
  document.querySelector("#bock-dec-one").addEventListener("click", () => {
    if (!hasActiveDay()) return;
    state.currentDay.bock = Accounting.advanceBockState(
      state.currentDay.bock,
      [],
      currentBockRules()
    );
    haptic("tap");
    renderBockSheet();
    saveState();
  });
  document.querySelector("#bock-clear-all").addEventListener("click", () => {
    if (!hasActiveDay()) return;
    if (!confirm("Aktive Bockrunde wirklich beenden?")) return;
    state.currentDay.bock = Accounting.normalizeBockState(null);
    haptic("undo");
    closeSheet("bock-sheet");
    saveState();
  });

  // Undo & Edit cancel
  document.querySelector("#undo-last-game-button").addEventListener("click", undoLastGame);
  document.querySelector("#cancel-edit-button").addEventListener("click", cancelEdit);

  // Game form contextual tap interactions
  document.querySelector("#game-type-grid").addEventListener("click", (event) => {
    const btn = event.target.closest("[data-game-type]");
    if (!btn) return;
    setGameType(btn.dataset.gameType);
  });

  document.querySelector("#ruf-caller-grid").addEventListener("click", (event) => {
    const btn = event.target.closest("[data-ruf-caller]");
    if (!btn) return;
    haptic("tap");
    const id = btn.dataset.rufCaller;
    draft.caller = draft.caller === id ? null : id;
    if (draft.partner === draft.caller) draft.partner = null;
    renderGameFlow();
  });

  document.querySelector("#ruf-suit-grid").addEventListener("click", (event) => {
    const btn = event.target.closest("[data-suit]");
    if (!btn) return;
    haptic("tap");
    draft.suit = btn.dataset.suit;
    renderGameFlow();
  });

  document.querySelector("#ruf-partner-grid").addEventListener("click", (event) => {
    const btn = event.target.closest("[data-ruf-partner]");
    if (!btn) return;
    haptic("tap");
    const id = btn.dataset.rufPartner;
    draft.partner = draft.partner === id ? null : id;
    renderGameFlow();
  });

  const handleSoloPlayerClick = (event) => {
    const btn = event.target.closest("[data-solo-player]");
    if (!btn) return;
    haptic("tap");
    const id = btn.dataset.soloPlayer;
    draft.soloPlayer = draft.soloPlayer === id ? null : id;
    renderGameFlow();
  };
  document.querySelector("#solo-player-grid").addEventListener("click", handleSoloPlayerClick);
  document.querySelector("#wenz-player-grid").addEventListener("click", handleSoloPlayerClick);

  document.querySelector("#solo-suit-grid").addEventListener("click", (event) => {
    const btn = event.target.closest("[data-suit]");
    if (!btn) return;
    haptic("tap");
    draft.suit = btn.dataset.suit;
    renderGameFlow();
  });

  document.querySelector("#ramsch-loser-grid").addEventListener("click", (event) => {
    const btn = event.target.closest("[data-ramsch-loser]");
    if (!btn) return;
    haptic("tap");
    const id = btn.dataset.ramschLoser;
    draft.ramschLoser = draft.ramschLoser === id ? null : id;
    draft.jungfrauPlayers = draft.jungfrauPlayers.filter((jfId) => jfId !== draft.ramschLoser);
    renderGameFlow();
  });

  document.querySelector("#ramsch-jungfrau-grid").addEventListener("click", (event) => {
    const btn = event.target.closest("[data-ramsch-jungfrau]");
    if (!btn) return;
    haptic("tap");
    const id = btn.dataset.ramschJungfrau;
    if (draft.jungfrauPlayers.includes(id)) {
      draft.jungfrauPlayers = draft.jungfrauPlayers.filter((jfId) => jfId !== id);
    } else {
      draft.jungfrauPlayers.push(id);
    }
    renderGameFlow();
  });

  document.querySelector("#outcome-grid").addEventListener("click", (event) => {
    const btn = event.target.closest("[data-outcome]");
    if (!btn) return;
    haptic("tap");
    draft.outcome = btn.dataset.outcome;
    if (draft.outcome === "sixty") {
      draft.schneiderCount = 0;
    }
    renderGameFlow();
  });

  document.querySelector("#knocker-grid").addEventListener("click", (event) => {
    const btn = event.target.closest("[data-knocker]");
    if (!btn) return;
    toggleKnocker(btn.dataset.knocker, btn);
  });

  document.querySelector("#sticky-player-hotkeys").addEventListener("click", (event) => {
    const knockBtn = event.target.closest("[data-hotkey-knock]");
    if (knockBtn) {
      toggleKnocker(knockBtn.dataset.hotkeyKnock, knockBtn);
      return;
    }
    const mistakeBtn = event.target.closest("[data-hotkey-mistake]");
    if (mistakeBtn) {
      recordMistake(mistakeBtn.dataset.hotkeyMistake, mistakeBtn);
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const tag = event.target?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || event.target?.isContentEditable) return;
    if (document.querySelector("dialog[open]")) return;
    if (!document.querySelector("#game-view")?.classList.contains("active")) return;
    if (document.querySelector("#app-shell")?.classList.contains("hidden")) return;
    if (!hasActiveDay()) return;

    const match = /^Digit([1-4])$/.exec(event.code);
    if (!match) return;
    const seats = activeSeats();
    const playerId = seats[Number(match[1]) - 1];
    if (!playerId) return;

    event.preventDefault();
    if (event.shiftKey) {
      const btn = document.querySelector(`#sticky-player-hotkeys [data-hotkey-mistake="${CSS.escape(playerId)}"]`);
      recordMistake(playerId, btn);
    } else {
      const btn = document.querySelector(`#sticky-player-hotkeys [data-hotkey-knock="${CSS.escape(playerId)}"]`);
      toggleKnocker(playerId, btn);
    }
  });

  document.querySelector("#legacy-klopfen-note").addEventListener("click", (event) => {
    if (!event.target.closest("#clear-legacy-klopfen")) return;
    draft.extraDoublings = 0;
    renderGameFlow();
  });

  document.querySelector("#schneider-grid").addEventListener("click", (event) => {
    const btn = event.target.closest("[data-schneider]");
    if (!btn) return;
    haptic("tap");
    draft.schneiderCount = Number(btn.dataset.schneider);
    if (draft.schneiderCount > 0 && draft.outcome === "sixty") {
      draft.outcome = "lost";
    }
    renderGameFlow();
  });

  document.querySelector("#laufende-grid").addEventListener("click", (event) => {
    const btn = event.target.closest("[data-laufende]");
    if (!btn) return;
    haptic("tap");
    draft.laufende = Number(btn.dataset.laufende);
    renderGameFlow();
  });

  document.querySelector("#game-form").addEventListener("submit", saveGame);

  // Day settings, Bock rules & Settlement copy
  document.querySelector("#save-bases-button").addEventListener("click", () => saveBaseSettings(true));
  document.querySelector("#day-settings")?.addEventListener("change", () => saveBaseSettings(false));

  // Global delegated clicks for player stats links & expandable tables
  document.querySelector("#app-shell")?.addEventListener("click", (event) => {
    const playerLink = event.target.closest("[data-open-player-stats]");
    if (playerLink) {
      event.stopPropagation();
      openPlayerStats(playerLink.dataset.openPlayerStats);
      return;
    }

    const editBtn = event.target.closest("[data-edit-game]");
    if (editBtn) {
      event.stopPropagation();
      editGame(editBtn.dataset.editGame);
      return;
    }

    const deleteBtn = event.target.closest("[data-delete-game]");
    if (deleteBtn) {
      event.stopPropagation();
      deleteGame(deleteBtn.dataset.deleteGame);
      return;
    }

    const sortBtn = event.target.closest("[data-history-sort]");
    if (sortBtn) {
      event.stopPropagation();
      const key = sortBtn.dataset.historySort;
      if (historySortKey === key) {
        historySortDir = historySortDir === "desc" ? "asc" : "desc";
      } else {
        historySortKey = key;
        historySortDir = key === "name" ? "asc" : "desc";
      }
      renderHistory();
      return;
    }

    const loadMoreBtn = event.target.closest("[data-history-load-more]");
    if (loadMoreBtn) {
      event.stopPropagation();
      historyVisibleLimit += 25;
      renderHistory();
      return;
    }

    const filterDayBtn = event.target.closest("[data-filter-history-day]");
    if (filterDayBtn) {
      event.stopPropagation();
      uiPrefs.historyFilterDayId = filterDayBtn.dataset.filterHistoryDay;
      historyVisibleLimit = 25;
      persistUiPrefs();
      renderHistory();
      document.querySelector("#history-list")?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }

    const toggleGameBtn = event.target.closest("[data-toggle-game-btn]") || event.target.closest("[data-toggle-game-row]");
    if (toggleGameBtn && !event.target.closest("button:not([data-toggle-game-btn])")) {
      const id = toggleGameBtn.dataset.toggleGameBtn || toggleGameBtn.dataset.toggleGameRow;
      if (id) {
        if (expandedGameIds.has(id)) expandedGameIds.delete(id);
        else expandedGameIds.add(id);
        renderDay();
        renderHistory();
      }
      return;
    }

    const toggleDayBtn = event.target.closest("[data-toggle-closed-day-btn]") || event.target.closest("[data-toggle-closed-day]");
    if (toggleDayBtn && !event.target.closest("button:not([data-toggle-closed-day-btn])")) {
      const id = toggleDayBtn.dataset.toggleClosedDayBtn || toggleDayBtn.dataset.toggleClosedDay;
      if (id) {
        if (expandedClosedDayIds.has(id)) expandedClosedDayIds.delete(id);
        else expandedClosedDayIds.add(id);
        renderClosedDays();
      }
    }
  });

  // Table detail toggles
  document.querySelector("#day-toggle-details")?.addEventListener("click", () => {
    haptic("tap");
    uiPrefs.dayTableExpanded = !uiPrefs.dayTableExpanded;
    persistUiPrefs();
    renderDay();
  });
  document.querySelector("#history-toggle-details")?.addEventListener("click", () => {
    haptic("tap");
    uiPrefs.historyTableExpanded = !uiPrefs.historyTableExpanded;
    persistUiPrefs();
    renderHistory();
  });

  // History filters
  document.querySelector("#history-filter-day")?.addEventListener("change", (event) => {
    uiPrefs.historyFilterDayId = event.target.value;
    historyVisibleLimit = 25;
    persistUiPrefs();
    renderHistory();
  });
  document.querySelector("#history-filter-type")?.addEventListener("change", (event) => {
    uiPrefs.historyFilterType = event.target.value;
    historyVisibleLimit = 25;
    persistUiPrefs();
    renderHistory();
  });
  document.querySelector("#history-filter-player")?.addEventListener("change", (event) => {
    uiPrefs.historyFilterPlayerId = event.target.value;
    historyVisibleLimit = 25;
    persistUiPrefs();
    renderHistory();
  });
  document.querySelector("#history-reset-filters")?.addEventListener("click", () => {
    haptic("tap");
    uiPrefs.historyFilterDayId = "all";
    uiPrefs.historyFilterType = "all";
    uiPrefs.historyFilterPlayerId = "all";
    historyVisibleLimit = 25;
    persistUiPrefs();
    renderHistory();
  });

  // Personal player statistics controls
  document.querySelector("#stats-player-chips")?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-stats-player]");
    if (!btn) return;
    haptic("tap");
    uiPrefs.statsPlayerId = btn.dataset.statsPlayer;
    persistUiPrefs();
    renderPlayerStats();
  });
  document.querySelector("#stats-scope-grid")?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-stats-scope]");
    if (!btn || btn.disabled) return;
    haptic("tap");
    uiPrefs.statsScope = btn.dataset.statsScope;
    persistUiPrefs();
    renderPlayerStats();
  });
  document.querySelector("#stats-day-select")?.addEventListener("change", (event) => {
    uiPrefs.statsScope = event.target.value || "all";
    persistUiPrefs();
    renderPlayerStats();
  });
  document.querySelector("#bock-rules-grid").addEventListener("click", (event) => {
    const btn = event.target.closest("[data-bock-rule]");
    if (!btn) return;
    haptic("tap");
    const key = btn.dataset.bockRule;
    const rules = currentBockRules();
    rules[key] = !rules[key];
    state.bockRules = rules;
    if (hasActiveDay()) state.currentDay.bockRules = { ...rules };
    saveState();
  });
  document.querySelector("#bock-overlap-grid").addEventListener("click", (event) => {
    const btn = event.target.closest("[data-bock-overlap]");
    if (!btn) return;
    haptic("tap");
    const rules = currentBockRules();
    rules.overlapMode = btn.dataset.bockOverlap;
    state.bockRules = rules;
    if (hasActiveDay()) state.currentDay.bockRules = { ...rules };
    saveState();
  });
  document.querySelector("#day-settlement").addEventListener("click", (event) => {
    if (!event.target.closest("#copy-settlement-button")) return;
    copySettlementToClipboard();
  });

  document.querySelector("#close-day-button").addEventListener("click", closeDay);

  // Mistake tracking
  document.querySelector("#mistake-list").addEventListener("click", (event) => {
    const addButton = event.target.closest("[data-add-mistake]");
    if (addButton) {
      recordMistake(addButton.dataset.addMistake, addButton);
      return;
    }

    const undoButton = event.target.closest("[data-undo-mistake]");
    if (!undoButton || !hasActiveDay()) return;
    const playerId = undoButton.dataset.undoMistake;
    let index = -1;
    for (let candidate = state.currentDay.mistakes.length - 1; candidate >= 0; candidate -= 1) {
      if (state.currentDay.mistakes[candidate].playerId === playerId) {
        index = candidate;
        break;
      }
    }
    if (index < 0 || !confirm(`Letzten Spielfehler von ${playerName(playerId)} rückgängig machen?`)) return;
    haptic("undo");
    state.currentDay.mistakes.splice(index, 1);
    saveState();
  });

  // Auth
  document.querySelector("#login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const email = document.querySelector("#login-email").value.trim();
    const password = document.querySelector("#login-password").value;
    setCloudStatus("Anmeldung läuft …");
    try {
      await signIn(email, password);
      document.querySelector("#login-password").value = "";
    } catch (error) {
      showCloudError(`Anmeldung fehlgeschlagen: ${error.message}`);
    }
  });
  document.querySelector("#sign-out-button").addEventListener("click", async () => {
    try {
      await signOutCurrentUser();
    } catch (error) {
      showCloudError(`Abmelden fehlgeschlagen: ${error.message}`);
    }
  });
  document.querySelector("#import-local-button").addEventListener("click", importLocalData);

  renderAll();
  if (uiPrefs.activeView && uiPrefs.activeView !== "game") {
    openView(uiPrefs.activeView, { instant: true });
  }

  if (LOCAL_TEST_MODE) {
    document.querySelector("#local-test-banner")?.classList.remove("hidden");
    document.querySelector("#auth-panel")?.classList.add("hidden");
    document.querySelector("#app-shell")?.classList.remove("hidden");
    renderHeader();
    document.querySelector("#reset-local-test-button")?.addEventListener("click", () => {
      if (!confirm("Lokale Testdaten wirklich zurücksetzen?")) return;
      localStorage.removeItem(STORAGE_KEY);
      clearUiPrefs(LOCAL_TEST_MODE);
      uiPrefs = createDefaultUiPrefs();
      expandedGameIds.clear();
      expandedClosedDayIds.clear();
      state = createLocalDemoState();
      draft = createEmptyDraft();
      editingGameId = null;
      lastSavedUndo = null;
      pendingSwapPlayerId = null;
      closeSheet("start-day-sheet");
      closeSheet("table-sheet");
      closeSheet("bock-sheet");
      saveState();
      openView("game");
      showToast("Lokale Testdaten zurückgesetzt.");
    });
    return;
  }

  observeAuth(handleAuthChange, (error) => {
    showCloudError(`Firebase-Anmeldung fehlgeschlagen: ${error.message}`);
  });

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch((error) => {
      showCloudError(`Offline-Funktion konnte nicht aktiviert werden: ${error.message}`);
    });
  }
}

initialize();
