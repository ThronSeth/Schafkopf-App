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

const Accounting = window.SchafkopfAccounting;
const STORAGE_KEY = "schafkopf-app-v1";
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
let draft = createEmptyDraft();
let editingGameId = null;
let pendingSwapPlayerId = null;
let lastSavedUndo = null;
let bockToastTimer = null;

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
    else navigator.vibrate(10);
  } catch {
    // Ignore browsers that block vibration without user gesture.
  }
}

function openSheet(sheetId) {
  const dialog = document.querySelector(`#${sheetId}`);
  if (!dialog) return;
  if (sheetId === "table-sheet") renderTableSetupPanel();
  if (sheetId === "bock-sheet") renderBockSheet();
  if (sheetId === "extras-sheet") renderExtrasSheet();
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

function createNewDay(gameBases, bockRules) {
  const now = new Date();
  return {
    id: createId("day"),
    name: formatDayName(now),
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

  if (!normalized.currentDay) {
    normalized.currentDay = createNewDay(normalized.gameBases, normalized.bockRules);
  }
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

  normalized.games.forEach((game) => {
    if (!game.dayId) game.dayId = normalized.currentDay.id;
    if (game.baseCents == null) game.baseCents = normalized.gameBases[game.type] || 10;
  });

  if (normalized.gameBasesVersion < GAME_BASES_VERSION) {
    normalized.gameBases = { ...defaults.gameBases };
    normalized.currentDay.gameBases = { ...defaults.gameBases };
    normalized.gameBasesVersion = GAME_BASES_VERSION;
  }

  const validPlayerIds = new Set(normalized.players.map((player) => player.id));
  const rawRound = raw?.round || {};
  let seatIds = Array.isArray(rawRound.seatIds)
    ? rawRound.seatIds.filter((id) => validPlayerIds.has(id))
    : [];
  let eveningPlayerIds = Array.isArray(rawRound.eveningPlayerIds)
    ? rawRound.eveningPlayerIds.filter((id) => validPlayerIds.has(id))
    : [];

  if (!eveningPlayerIds.length && seatIds.length) {
    eveningPlayerIds = [...seatIds];
  }
  if (!eveningPlayerIds.length && normalized.players.length >= 4) {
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

function loadState() {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (!stored) return normalizeAppState(null);
    return normalizeAppState(stored);
  } catch {
    return normalizeAppState(null);
  }
}

function currentDayGames() {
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
  if (!name) return false;
  if (state.players.some((player) => player.name.toLowerCase() === name.toLowerCase())) {
    alert("Dieser Spieler ist bereits vorhanden.");
    return false;
  }
  const newPlayer = { id: createId("player"), name };
  state.players.push(newPlayer);
  if (addToEvening) {
    if (!state.round.eveningPlayerIds.includes(newPlayer.id)) {
      state.round.eveningPlayerIds.push(newPlayer.id);
    }
    if (!state.round.dealerId) {
      state.round.dealerId = state.round.eveningPlayerIds[0];
    }
    syncSeatsFromEvening();
  } else if (state.round.eveningPlayerIds.length < 4) {
    state.round.eveningPlayerIds.push(newPlayer.id);
    if (!state.round.dealerId) state.round.dealerId = state.round.eveningPlayerIds[0];
    syncSeatsFromEvening();
  }
  haptic("tap");
  saveState();
  return true;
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
  const hasMistakes = (state.currentDay.mistakes || []).some((mistake) => mistake.playerId === id) ||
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
  const mistakes = [...(state.currentDay.mistakes || [])];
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

function openView(name) {
  withTransition(() => {
    document.querySelectorAll(".view").forEach((view) => view.classList.remove("active"));
    document.querySelectorAll(".tab").forEach((tab) => tab.classList.remove("active"));
    document.querySelector(`#${name}-view`).classList.add("active");
    document.querySelector(`.tab[data-view="${name}"]`).classList.add("active");
  });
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
  const baseCents = editedGame?.baseCents || state.currentDay.gameBases[draft.type] || 10;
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

    const gameData = {
      id: editingGameId || createId("game"),
      roundId: state.round.id,
      dayId: existingGame?.dayId || state.currentDay.id,
      createdAt: existingGame?.createdAt || new Date().toISOString(),
      type: input.type,
      seats: [...input.seats],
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
      laufende: input.laufende,
      schneiderCount: input.schneiderCount,
      winners: calculated.resolvedWinners,
      cents: calculated.cents,
      baseCents: input.baseCents,
      changes: calculated.changes,
      dealerId: existingGame?.dealerId || state.round.dealerId || null,
      triggeredBock: trigger.triggered,
      triggeredBockReasons: trigger.reasons
    };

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
    refreshClosedDaySummaries();
    saveState();
    window.scrollTo({ top: 0, behavior: "smooth" });
  } catch (error) {
    alert(error.message);
  }
}

function undoLastGame() {
  if (editingGameId) return;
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
  if (eyebrow && state.currentDay?.name) {
    eyebrow.textContent = `Spieltag ${state.currentDay.name}`;
  }
}

function renderTableBar() {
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

function renderExtrasSheet() {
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

  // Compact Progressive-Disclosure Extras Row (hidden for Ramsch)
  const extrasRow = document.querySelector("#step-extras");
  extrasRow.classList.toggle("hidden", draft.type === "ramsch");
  if (draft.type !== "ramsch") {
    const pills = [];
    if (draft.schneiderCount === 1) pills.push('<span class="extras-pill active">Schneider (+10 ct)</span>');
    else if (draft.schneiderCount >= 2) pills.push('<span class="extras-pill active">Schwarz (+20 ct)</span>');
    else pills.push('<span class="extras-pill">Normal</span>');

    if (draft.laufende > 0) pills.push(`<span class="extras-pill active">${draft.laufende} Lauf.</span>`);
    else pills.push('<span class="extras-pill">Keine Lauf.</span>');

    document.querySelector("#extras-summary-pills").innerHTML = pills.join("");
    renderExtrasSheet();
  }

  updatePreview();
}

function updatePreview() {
  const tagsEl = document.querySelector("#game-preview-tags");
  const valueEl = document.querySelector("#game-preview-value");
  const payoutsEl = document.querySelector("#game-preview-payouts");
  const saveBtn = document.querySelector("#save-game-button");
  const undoBtn = document.querySelector("#undo-last-game-button");
  const extrasQuickBtn = document.querySelector("#open-extras-quick-button");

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

  // Thumb-bar Undo & Quick Extras button states
  undoBtn.disabled = Boolean(editingGameId) || currentDayGames().length === 0;
  if (draft.type === "ramsch") {
    extrasQuickBtn.textContent = "Bock";
    extrasQuickBtn.classList.toggle("has-badge", input.bockCount > 0);
  } else {
    const activeExtras = (draft.schneiderCount > 0 ? 1 : 0) + (draft.laufende > 0 ? 1 : 0);
    extrasQuickBtn.textContent = activeExtras ? `Extras (${activeExtras})` : "Extras";
    extrasQuickBtn.classList.toggle("has-badge", activeExtras > 0);
  }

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

function renderGameDaySummary() {
  const summary = document.querySelector("#game-day-summary");
  if (!summary) return;
  const games = currentDayGames();
  const total = balances();
  summary.innerHTML = `
    <strong>Aktueller Spieltag · ${games.length} Spiel${games.length === 1 ? "" : "e"}</strong>
    ${state.players.map((player) => `
      <div class="player-row">
        <span>${escapeHtml(player.name)}</span>
        <span class="amount ${(total[player.id] || 0) >= 0 ? "positive" : "negative"}">${Accounting.formatEuro(total[player.id] || 0)}</span>
      </div>`).join("") || '<p class="hint">Noch keine Spieler angelegt.</p>'}`;
}

function formatGameBadges(game) {
  const badges = [];
  if (game.suit && SUIT_META[game.suit]) {
    badges.push(`<span class="history-badge">${escapeHtml(game.type === "ruf" ? SUIT_META[game.suit].rufLabel : SUIT_META[game.suit].label)}</span>`);
  }
  if (game.bockCount > 0) {
    badges.push(`<span class="history-badge bock">Bock ×${2 ** game.bockCount}</span>`);
  }
  if (game.isSixtySixty) {
    badges.push('<span class="history-badge sixty">60:60</span>');
  }
  if (Array.isArray(game.jungfrauPlayers) && game.jungfrauPlayers.length) {
    badges.push(`<span class="history-badge bock">${game.jungfrauPlayers.length}× Jungfrau</span>`);
  }
  if (Array.isArray(game.knockers) && game.knockers.length) {
    badges.push(`<span class="history-badge">Klopfen: ${game.knockers.map((id) => escapeHtml(playerName(id))).join(", ")}</span>`);
  } else if (game.klopfen) {
    badges.push(`<span class="history-badge">${game.klopfen}× Klopfen</span>`);
  }
  if (game.schneiderCount === 1) badges.push('<span class="history-badge">Schneider</span>');
  if (game.schneiderCount >= 2) badges.push('<span class="history-badge">Schwarz</span>');
  if (game.laufende > 0) badges.push(`<span class="history-badge">${game.laufende} Laufende</span>`);
  return badges.length ? `<div class="history-badges">${badges.join("")}</div>` : "";
}

function formatGameSubtitle(game) {
  if (game.type === "ruf" && game.caller && game.partner) {
    const outcome = game.result === "lost" ? "verloren" : "gewonnen";
    return `${escapeHtml(playerName(game.caller))} mit ${escapeHtml(playerName(game.partner))} (${outcome})`;
  }
  if ((game.type === "solo" || game.type === "wenz") && game.soloPlayer) {
    const outcome = game.result === "lost" ? "verloren" : "gewonnen";
    return `Alleinspieler: ${escapeHtml(playerName(game.soloPlayer))} (${outcome})`;
  }
  if (game.type === "ramsch" && game.ramschLoser) {
    const jf = Array.isArray(game.jungfrauPlayers) && game.jungfrauPlayers.length
      ? ` · Jungfrau: ${game.jungfrauPlayers.map((id) => escapeHtml(playerName(id))).join(", ")}`
      : "";
    return `Verlierer: ${escapeHtml(playerName(game.ramschLoser))}${jf}`;
  }
  return "";
}

function renderGameHistory(list, games, emptyMessage, summary = "") {
  list.innerHTML = summary + (games.length ? games.map((game) => {
    const date = new Date(game.createdAt).toLocaleString("de-DE");
    const name = GAME_LABELS[game.type] || game.type;
    const subtitle = formatGameSubtitle(game);
    const badges = formatGameBadges(game);
    const details = Object.entries(game.changes || {}).map(([id, cents]) =>
      `${escapeHtml(playerName(id))}: ${Accounting.formatEuro(cents)}`
    ).join("<br>");
    return `<div class="history-row">
      <div>
        <strong>${name}</strong>
        <div class="history-meta">${date}${subtitle ? ` · ${subtitle}` : ""}</div>
        ${badges}
        <div class="history-details">${details}</div>
      </div>
      <div class="history-actions">
        <span class="amount">${Accounting.formatEuro(game.cents)}</span>
        <button type="button" data-edit-game="${game.id}">Bearbeiten</button>
        <button class="delete-game" type="button" data-delete-game="${game.id}">Löschen</button>
      </div>
    </div>`;
  }).join("") : `<p class="hint">${emptyMessage}</p>`);

  list.querySelectorAll("[data-edit-game]").forEach((button) => {
    button.addEventListener("click", () => editGame(button.dataset.editGame));
  });
  list.querySelectorAll("[data-delete-game]").forEach((button) => {
    button.addEventListener("click", () => deleteGame(button.dataset.deleteGame));
  });
}

function renderHistory() {
  const list = document.querySelector("#history-list");
  const total = allGamesBalances();
  const mistakes = allMistakes();
  const overallSummary = `
    <div class="day-summary">
      <strong>Gesamtübersicht über alle Spieltage</strong>
      <div class="balance-table">
        <div class="balance-table-row balance-table-header">
          <span>Spieler</span>
          <span>Spieleinsätze</span>
          <span>Fehlerstrafe</span>
        </div>
        ${state.players.map((player) => {
          const gameBalance = total[player.id] || 0;
          const errorStats = mistakeStats(mistakes, player.id);
          return `<div class="balance-table-row">
            <span>${escapeHtml(player.name)}</span>
            <span class="amount ${gameBalance >= 0 ? "positive" : "negative"}">${Accounting.formatEuro(gameBalance)}</span>
            <span class="balance-error-total">
              <span class="amount">${Accounting.formatEuro(errorStats.amountCents)}</span>
              <span class="balance-error-count">${errorStats.count} Fehler</span>
            </span>
          </div>`;
        }).join("")}
      </div>
    </div>`;
  const historicalGames = state.games.filter((game) => game.dayId !== state.currentDay.id);
  renderGameHistory(list, historicalGames, "Noch keine Spiele aus abgeschlossenen Spieltagen.", overallSummary);
  renderClosedDays();
}

function renderClosedDays() {
  const closed = document.querySelector("#closed-days");
  if (!state.closedDays.length) {
    closed.innerHTML = '<p class="hint">Noch keine Spieltage abgeschlossen.</p>';
    return;
  }
  closed.innerHTML = state.closedDays.map((day) => {
    const date = new Date(day.closedAt).toLocaleString("de-DE");
    const dayMistakes = day.mistakes || [];
    const details = state.players.map((player) => {
      const cents = (day.balances || {})[player.id] || 0;
      return `${escapeHtml(player.name)}: ${Accounting.formatEuro(cents)}`;
    }).join("<br>");
    const transfers = Accounting.calculateSettlement(day.balances || {});
    const settlementLines = transfers.length
      ? transfers.map((t) => `${escapeHtml(playerName(t.from))} → ${escapeHtml(playerName(t.to))}: <strong>${Accounting.formatEuro(t.cents)}</strong>`).join("<br>")
      : "Ausgeglichen";
    const mistakeDetails = state.players.map((player) => {
      const stats = mistakeStats(dayMistakes, player.id);
      return stats.count
        ? `${escapeHtml(player.name)}: ${stats.count} Fehler · ${Accounting.formatEuro(stats.amountCents)}`
        : "";
    }).filter(Boolean).join("<br>") || "Keine Spielfehler";
    return `<div class="history-row">
      <div>
        <strong>Spieltag ${escapeHtml(day.name)}</strong>
        <div class="history-meta">${date} · ${day.gameCount} Spiele</div>
        <div class="history-details">${details}</div>
        <div class="history-details"><strong>Ausgleich (Spieleinsätze):</strong><br>${settlementLines}</div>
        <div class="history-details"><strong>Spielfehler separat:</strong><br>${mistakeDetails}</div>
      </div>
    </div>`;
  }).join("");
}

function renderBaseSettings() {
  ["ruf", "solo", "wenz", "ramsch"].forEach((type) => {
    document.querySelector(`#base-${type}`).value = state.currentDay.gameBases[type] || state.gameBases[type] || 10;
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
  const mistakes = state.currentDay.mistakes || [];
  list.innerHTML = state.players.map((player) => {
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
  renderBaseSettings();
  renderBockRulesSettings();
  const summary = document.querySelector("#day-summary");
  const games = currentDayGames();
  const total = balances();
  if (!games.length) {
    summary.innerHTML = '<p class="hint">Für diesen Spieltag sind noch keine Spiele erfasst.</p>';
  } else {
    summary.innerHTML = `
      <strong>${games.length} Spiel${games.length === 1 ? "" : "e"} in diesem Spieltag</strong>
      ${state.players.map((player) => `
        <div class="player-row">
          <span>${escapeHtml(player.name)}</span>
          <span class="amount ${(total[player.id] || 0) >= 0 ? "positive" : "negative"}">${Accounting.formatEuro(total[player.id] || 0)}</span>
        </div>`).join("")}`;
  }

  renderSettlement(total);
  renderGameHistory(
    document.querySelector("#day-history-list"),
    games,
    "Für diesen Spieltag wurden noch keine Spiele erfasst."
  );
  renderMistakeTracking();
}

function renderPlayers() {
  const list = document.querySelector("#player-list");
  if (!state.players.length) {
    list.innerHTML = '<p class="hint">Füge zuerst die Mitglieder deiner Runde hinzu.</p>';
    return;
  }
  list.innerHTML = state.players.map((player) => `
    <div class="player-row">
      <strong>${escapeHtml(player.name)}</strong>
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

function saveBaseSettings() {
  ["ruf", "solo", "wenz", "ramsch"].forEach((type) => {
    const cents = Math.max(1, Number.parseInt(document.querySelector(`#base-${type}`).value, 10) || 10);
    state.currentDay.gameBases[type] = cents;
  });
  state.gameBases = { ...state.currentDay.gameBases };
  saveState();
  alert("Gewinnsätze für diesen Spieltag gespeichert.");
}

function closeDay() {
  const games = currentDayGames();
  const mistakes = state.currentDay.mistakes || [];
  if (!games.length && !mistakes.length) {
    alert("Dieser Spieltag enthält noch keine Spiele oder Spielfehler.");
    return;
  }
  if (!confirm("Soll der aktuelle Spieltag geschlossen und als Gesamtübersicht gespeichert werden?")) return;

  const summary = balances();
  state.closedDays.unshift({
    id: state.currentDay.id,
    name: state.currentDay.name,
    closedAt: new Date().toISOString(),
    gameCount: games.length,
    balances: summary,
    gameBases: { ...state.currentDay.gameBases },
    mistakes: structuredClone(mistakes)
  });

  state.currentDay = createNewDay(state.gameBases, currentBockRules());
  lastSavedUndo = null;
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
  if (hasValidTable) {
    closeSheet("table-sheet");
  }
  renderAll();
  if (!hasValidTable && !document.querySelector("#app-shell").classList.contains("hidden")) {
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
    closeSheet("table-sheet");
    closeSheet("extras-sheet");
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
  ["table-sheet", "extras-sheet", "bock-sheet"].forEach(bindBottomSheetBehavior);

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

  // Extras sheet
  document.querySelector("#open-extras-sheet-button").addEventListener("click", () => {
    haptic("tap");
    openSheet("extras-sheet");
  });
  document.querySelector("#open-extras-quick-button").addEventListener("click", () => {
    haptic("tap");
    if (draft.type === "ramsch") openSheet("bock-sheet");
    else openSheet("extras-sheet");
  });
  document.querySelector("#close-extras-sheet-button").addEventListener("click", () => closeSheet("extras-sheet"));
  document.querySelector("#confirm-extras-button").addEventListener("click", () => {
    haptic("tap");
    closeSheet("extras-sheet");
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
    haptic("tap");
    const id = btn.dataset.knocker;
    if (draft.knockers.includes(id)) {
      draft.knockers = draft.knockers.filter((knockerId) => knockerId !== id);
    } else {
      draft.knockers.push(id);
    }
    renderGameFlow();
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
  document.querySelector("#save-bases-button").addEventListener("click", saveBaseSettings);
  document.querySelector("#bock-rules-grid").addEventListener("click", (event) => {
    const btn = event.target.closest("[data-bock-rule]");
    if (!btn) return;
    haptic("tap");
    const key = btn.dataset.bockRule;
    const rules = currentBockRules();
    rules[key] = !rules[key];
    state.bockRules = rules;
    state.currentDay.bockRules = { ...rules };
    saveState();
  });
  document.querySelector("#bock-overlap-grid").addEventListener("click", (event) => {
    const btn = event.target.closest("[data-bock-overlap]");
    if (!btn) return;
    haptic("tap");
    const rules = currentBockRules();
    rules.overlapMode = btn.dataset.bockOverlap;
    state.bockRules = rules;
    state.currentDay.bockRules = { ...rules };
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
      haptic("tap");
      state.currentDay.mistakes.push({
        id: createId("mistake"),
        playerId: addButton.dataset.addMistake,
        createdAt: new Date().toISOString(),
        amountCents: MISTAKE_COST_CENTS
      });
      saveState();
      return;
    }

    const undoButton = event.target.closest("[data-undo-mistake]");
    if (!undoButton) return;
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
