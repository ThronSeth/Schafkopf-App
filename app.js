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

const defaults = {
  players: [],
  round: { id: null, seatIds: [] },
  games: [],
  gameBases: { ruf: 10, solo: 50, ramsch: 10, wenz: 30 },
  gameBasesVersion: GAME_BASES_VERSION,
  currentDay: null,
  closedDays: []
};

let state = loadState();
let editingGameId = null;
let cloudReady = false;
let cloudBaseline = null;
let cloudUnsubscribe = null;
let cloudWrites = Promise.resolve();
let cloudWritesPending = 0;
let pendingCloudRefresh = false;

function loadState() {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (!stored) return structuredClone(defaults);
    const state = { ...structuredClone(defaults), ...stored };
    state.gameBases = { ...defaults.gameBases, ...(stored.gameBases || {}) };
    state.closedDays = stored.closedDays || [];
    if (!state.currentDay) {
      state.currentDay = { id: createId("day"), name: formatDayName(new Date()), openedAt: new Date().toISOString(), gameBases: { ...state.gameBases }, mistakes: [] };
    }
    if (!state.currentDay.gameBases) state.currentDay.gameBases = { ...state.gameBases };
    if (!Array.isArray(state.currentDay.mistakes)) state.currentDay.mistakes = [];
    state.games.forEach((game) => {
      if (!game.dayId) game.dayId = state.currentDay.id;
      if (game.baseCents == null) game.baseCents = state.gameBases[game.type] || 10;
    });
    if ((stored.gameBasesVersion ?? 1) < GAME_BASES_VERSION) {
      state.gameBases = { ...defaults.gameBases };
      state.currentDay.gameBases = { ...defaults.gameBases };
      state.gameBasesVersion = GAME_BASES_VERSION;
    }
    return state;
  } catch {
    return structuredClone(defaults);
  }
}

function formatDayName(date) {
  return date.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
}

function currentDayGames() {
  return state.games.filter((game) => game.dayId === state.currentDay.id);
}

function saveState() {
  if (cloudReady) localStorage.removeItem(STORAGE_KEY);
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

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function playerName(id) {
  return state.players.find((player) => player.id === id)?.name || "Unbekannt";
}

function createId(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function addPlayer(event) {
  event.preventDefault();
  const input = document.querySelector("#player-name");
  const name = input.value.trim();
  if (!name) return;
  if (state.players.some((player) => player.name.toLowerCase() === name.toLowerCase())) {
    alert("Dieser Spieler ist bereits vorhanden.");
    return;
  }
  state.players.push({ id: createId("player"), name });
  if (!state.round.id) startNewRound();
  input.value = "";
  saveState();
}

function deletePlayer(id) {
  const inGame = state.games.some((game) =>
    game.seats.includes(id) ||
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
  state.round.seatIds = state.round.seatIds.filter((seatId) => seatId !== id);
  saveState();
}

function startNewRound() {
  state.round = {
    id: createId("round"),
    seatIds: state.players.slice(0, 4).map((player) => player.id)
  };
  saveState();
}

function balances() {
  const result = Object.fromEntries(state.players.map((player) => [player.id, 0]));
  currentDayGames().forEach((game) => {
    Object.entries(game.changes).forEach(([id, cents]) => {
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

function openView(name) {
  document.querySelectorAll(".view").forEach((view) => view.classList.remove("active"));
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.remove("active"));
  document.querySelector(`#${name}-view`).classList.add("active");
  document.querySelector(`.tab[data-view="${name}"]`).classList.add("active");
}

function playerOptions(selectedId = "") {
  const options = ['<option value="">Spieler auswählen</option>'];
  state.players.forEach((player) => {
    options.push(`<option value="${player.id}"${player.id === selectedId ? " selected" : ""}>${escapeHtml(player.name)}</option>`);
  });
  return options.join("");
}

function renderSeats() {
  const grid = document.querySelector("#seat-grid");
  grid.innerHTML = state.round.seatIds.length
    ? state.round.seatIds.map((id, index) => `
      <label>Sitz ${index + 1}
        <select class="seat-select" data-seat="${index}">
          ${playerOptions(id)}
        </select>
      </label>`).join("")
    : "";

  if (grid.children.length < 4) {
    for (let index = grid.children.length; index < 4; index += 1) {
      grid.insertAdjacentHTML("beforeend", `
        <label>Sitz ${index + 1}
          <select class="seat-select" data-seat="${index}">
            ${playerOptions()}
          </select>
        </label>`);
    }
  }
  document.querySelectorAll(".seat-select").forEach((select) => {
    select.addEventListener("change", () => {
      const seats = selectedSeats();
      if (seats.length === 4) state.round.seatIds = seats;
      renderDependentFields();
      renderRoundStatus();
    });
  });
  renderDependentFields();
}

function selectedSeats() {
  return Array.from(document.querySelectorAll(".seat-select"))
    .map((select) => select.value)
    .filter(Boolean);
}

function renderDependentFields() {
  const seats = selectedSeats();
  const winnerTeam = document.querySelector("#winner-team");
  const solo = document.querySelector("#solo-player");
  const ramsch = document.querySelector("#ramsch-loser");

  winnerTeam.innerHTML = seats.map((id) => `
    <button class="winner-option" type="button" data-player-id="${escapeHtml(id)}" aria-pressed="false">
      ${escapeHtml(playerName(id))}
    </button>`).join("");

  const soloValue = solo.value;
  const ramschValue = ramsch.value;
  solo.innerHTML = seats.map((id) => `<option value="${id}"${id === soloValue ? " selected" : ""}>${escapeHtml(playerName(id))}</option>`).join("");
  ramsch.innerHTML = seats.map((id) => `<option value="${id}"${id === ramschValue ? " selected" : ""}>${escapeHtml(playerName(id))}</option>`).join("");
  updatePreview();
}

function renderRoundStatus() {
  const status = document.querySelector("#round-status");
  if (!state.round.id) {
    status.textContent = "Noch keine Runde gestartet.";
  } else {
    const names = state.round.seatIds
      .map((id) => playerName(id))
      .filter((name) => name !== "Unbekannt");
    status.textContent = names.length === 4
      ? `Aktive Runde: ${names.join(" · ")}`
      : "Bitte vier Spieler für die Runde auswählen.";
  }
}

function updatePreview() {
  const preview = document.querySelector("#game-preview");
  const seats = selectedSeats();
  if (seats.length !== 4 || new Set(seats).size !== 4) {
    preview.textContent = "Bitte vier verschiedene Spieler auswählen.";
    return;
  }
  try {
    const input = collectGameInput();
    const result = Accounting.calculateGame(input);
    const parts = Object.entries(result.changes).map(([id, cents]) =>
      `${playerName(id)} ${Accounting.formatEuro(cents)}`
    );
    preview.innerHTML = `Spielwert: ${Accounting.formatEuro(result.cents)}<br>${parts.join(" · ")}`;
  } catch (error) {
    preview.textContent = error.message;
  }
}

function collectGameInput() {
  const seats = Array.from(document.querySelectorAll(".seat-select")).map((select) => select.value);
  const winners = Array.from(document.querySelectorAll('#winner-team [aria-pressed="true"]'))
    .map((button) => button.dataset.playerId);
  const type = document.querySelector("#game-type").value;
  const editedGame = editingGameId
    ? state.games.find((game) => game.id === editingGameId)
    : null;
  return {
    type,
    seats,
    winners,
    soloPlayer: document.querySelector("#solo-player").value,
    result: document.querySelector("#solo-result").value,
    ramschLoser: document.querySelector("#ramsch-loser").value,
    klopfen: Number(document.querySelector("#klopfen").value),
    laufende: Number(document.querySelector("#laufende").value),
    schneiderCount: Number(document.querySelector("#schneider-count").value),
    baseCents: editedGame?.baseCents || state.currentDay.gameBases[type]
  };
}

function saveGame(event) {
  event.preventDefault();
  try {
    const input = collectGameInput();
    const calculated = Accounting.calculateGame(input);
    if (!state.round.id) startNewRound();

    state.round.seatIds = input.seats;
    const gameData = {
      id: editingGameId || createId("game"),
      roundId: state.round.id,
      dayId: editingGameId
        ? state.games.find((game) => game.id === editingGameId)?.dayId || state.currentDay.id
        : state.currentDay.id,
      createdAt: editingGameId
        ? state.games.find((game) => game.id === editingGameId)?.createdAt || new Date().toISOString()
        : new Date().toISOString(),
      type: input.type,
      seats: input.seats,
      klopfen: input.klopfen,
      laufende: input.laufende,
      schneiderCount: input.schneiderCount,
      winners: input.winners,
      soloPlayer: input.soloPlayer,
      result: input.result,
      ramschLoser: input.ramschLoser,
      cents: calculated.cents,
      baseCents: input.baseCents,
      changes: calculated.changes
    };
    if (editingGameId) {
      const index = state.games.findIndex((game) => game.id === editingGameId);
      if (index >= 0) state.games[index] = gameData;
      editingGameId = null;
      document.querySelector("#save-game-button").textContent = "Spiel speichern";
    } else {
      state.games.unshift(gameData);
    }
    document.querySelector("#klopfen").value = "0";
    document.querySelector("#laufende").value = "0";
    document.querySelector("#schneider-count").value = "0";
    refreshClosedDaySummaries();
    saveState();
  } catch (error) {
    alert(error.message);
  }
}

function renderBalances() {
  const list = document.querySelector("#balance-list");
  if (!state.players.length) {
    list.innerHTML = '<p class="hint">Noch keine Spieler angelegt.</p>';
    return;
  }
  const total = balances();
  list.innerHTML = state.players.map((player) => {
    const cents = total[player.id] || 0;
    const css = cents > 0 ? "positive" : cents < 0 ? "negative" : "";
    return `<div class="player-row">
      <strong>${escapeHtml(player.name)}</strong>
      <span class="amount ${css}">${Accounting.formatEuro(cents)}</span>
    </div>`;
  }).join("");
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
      </div>`).join("")}`;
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
            <span class="amount ${(gameBalance >= 0) ? "positive" : "negative"}">${Accounting.formatEuro(gameBalance)}</span>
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

function renderGameHistory(list, games, emptyMessage, summary = "") {
  list.innerHTML = summary + (games.length ? games.map((game) => {
    const date = new Date(game.createdAt).toLocaleString("de-DE");
    const name = { ruf: "Rufspiel", solo: "Solo", wenz: "Wenz", ramsch: "Ramsch" }[game.type];
    const details = Object.entries(game.changes).map(([id, cents]) =>
      `${escapeHtml(playerName(id))}: ${Accounting.formatEuro(cents)}`
    ).join("<br>");
    return `<div class="history-row">
      <div>
        <strong>${name}</strong>
        <div class="history-meta">${date}</div>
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
      const cents = day.balances[player.id] || 0;
      return `${escapeHtml(player.name)}: ${Accounting.formatEuro(cents)}`;
    }).join("<br>");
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
        <div class="history-details"><strong>Spielfehler separat:</strong><br>${mistakeDetails}</div>
      </div>
    </div>`;
  }).join("");
}

function mistakeStats(mistakes, playerId) {
  const playerMistakes = mistakes.filter((mistake) => mistake.playerId === playerId);
  return {
    count: playerMistakes.length,
    amountCents: playerMistakes.reduce((total, mistake) => total + (mistake.amountCents ?? MISTAKE_COST_CENTS), 0)
  };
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

function setGameTypeFields(type) {
  document.querySelector("#game-type").value = type;
  document.querySelector("#ruf-fields").classList.toggle("hidden", type !== "ruf");
  document.querySelector("#solo-fields").classList.toggle("hidden", type !== "solo" && type !== "wenz");
  document.querySelector("#ramsch-fields").classList.toggle("hidden", type !== "ramsch");
}

function editGame(gameId) {
  const game = state.games.find((item) => item.id === gameId);
  if (!game) return;

  editingGameId = gameId;
  setGameTypeFields(game.type);
  state.round.seatIds = game.seats;
  renderSeats();

  game.seats.forEach((id, index) => {
    const select = document.querySelector(`.seat-select[data-seat="${index}"]`);
    if (select) select.value = id;
  });
  renderDependentFields();

  if (game.type === "ruf") {
    document.querySelectorAll("#winner-team .winner-option").forEach((button) => {
      button.setAttribute("aria-pressed", String((game.winners || []).includes(button.dataset.playerId)));
    });
  }
  if (game.type === "solo" || game.type === "wenz") {
    document.querySelector("#solo-player").value = game.soloPlayer || "";
    document.querySelector("#solo-result").value = game.result || "won";
  }
  if (game.type === "ramsch") {
    document.querySelector("#ramsch-loser").value = game.ramschLoser || "";
  }

  document.querySelector("#klopfen").value = String(game.klopfen || 0);
  document.querySelector("#laufende").value = String(game.laufende || 0);
  document.querySelector("#schneider-count").value = String(game.schneiderCount ?? (game.schneider ? 1 : 0));
  document.querySelector("#save-game-button").textContent = "Änderungen speichern";
  openView("game");
  updatePreview();
  window.scrollTo({ top: 0, behavior: "smooth" });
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

function deleteGame(gameId) {
  const game = state.games.find((item) => item.id === gameId);
  if (!game) return;
  if (!confirm("Soll dieses Spiel dauerhaft gelöscht werden?")) return;

  state.games = state.games.filter((item) => item.id !== gameId);
  if (editingGameId === gameId) {
    editingGameId = null;
    document.querySelector("#save-game-button").textContent = "Spiel speichern";
  }
  refreshClosedDaySummaries();
  saveState();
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
  renderSeats();
  renderRoundStatus();
  renderGameDaySummary();
  renderHistory();
  renderDay();
  renderPlayers();
  updatePreview();
}

function setCloudStatus(message) {
  document.querySelector("#cloud-status").textContent = message;
}

function showCloudError(message) {
  setCloudStatus(message);
  document.querySelector("#auth-panel").classList.remove("hidden");
}

function normalizeCloudState(cloudState) {
  const normalized = {
    ...structuredClone(defaults),
    ...cloudState,
    gameBases: { ...defaults.gameBases, ...(cloudState.gameBases || {}) },
    gameBasesVersion: cloudState.gameBasesVersion ?? 1,
    closedDays: cloudState.closedDays || [],
    round: cloudState.round || { id: null, seatIds: [] }
  };
  if (!normalized.currentDay) {
    normalized.currentDay = {
      id: createId("day"),
      name: formatDayName(new Date()),
      openedAt: new Date().toISOString(),
      gameBases: { ...normalized.gameBases },
      mistakes: []
    };
  }
  if (!normalized.currentDay.gameBases) {
    normalized.currentDay.gameBases = { ...normalized.gameBases };
  }
  if (!Array.isArray(normalized.currentDay.mistakes)) normalized.currentDay.mistakes = [];
  normalized.games.forEach((game) => {
    if (!game.dayId) game.dayId = normalized.currentDay.id;
    if (game.baseCents == null) game.baseCents = normalized.gameBases[game.type] || 10;
  });
  if (normalized.gameBasesVersion < GAME_BASES_VERSION) {
    normalized.gameBases = { ...defaults.gameBases };
    normalized.currentDay.gameBases = { ...defaults.gameBases };
    normalized.gameBasesVersion = GAME_BASES_VERSION;
  }
  return normalized;
}

function applyCloudState(cloudState) {
  state = normalizeCloudState(cloudState);
  cloudBaseline = structuredClone(state);
  localStorage.removeItem(STORAGE_KEY);
  renderAll();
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
  const newRoundButton = document.querySelector("#new-round-button");
  const authPanel = document.querySelector("#auth-panel");
  if (!user) {
    authPanel.classList.remove("hidden");
    appShell.classList.add("hidden");
    loginForm.classList.remove("hidden");
    signOutButton.classList.add("hidden");
    importButton.classList.add("hidden");
    newRoundButton.classList.add("hidden");
    setCloudStatus("Bitte mit deinem Spielrunden-Konto anmelden.");
    return;
  }

  loginForm.classList.add("hidden");
  signOutButton.classList.add("hidden");
  authPanel.classList.remove("hidden");
  newRoundButton.classList.add("hidden");
  appShell.classList.add("hidden");
  importButton.classList.add("hidden");
  setCloudStatus("Prüfe Spielrunden-Zugriff …");

  try {
    const remote = await loadCloudState(user.uid);
    if (auth.currentUser?.uid !== user.uid) return;
    if (remote.hasData) {
      const needsRateMigration = (remote.state.gameBasesVersion ?? 1) < GAME_BASES_VERSION;
      appShell.classList.remove("hidden");
      newRoundButton.classList.remove("hidden");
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
      cloudBaseline = normalizeCloudState(remote.state);
      state = normalizeCloudState(state);
      const hasLocalData = state.players.length > 0 || state.games.length > 0;
      if (remote.canInitialize) {
        appShell.classList.add("hidden");
        newRoundButton.classList.add("hidden");
        importButton.textContent = hasLocalData
          ? "Lokale Daten in Firebase übernehmen"
          : "Gemeinsame Spielrunde in Firebase starten";
        importButton.classList.remove("hidden");
        setCloudStatus("Firebase ist verbunden, aber noch leer. Starte die gemeinsame Runde oder übernimm lokale Daten.");
      } else {
        appShell.classList.add("hidden");
        newRoundButton.classList.add("hidden");
        setCloudStatus("Die gemeinsame Firebase-Runde wurde noch nicht vom Admin eingerichtet.");
      }
    }
  } catch (error) {
    if (auth.currentUser?.uid !== user.uid) return;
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
    document.querySelector("#new-round-button").classList.remove("hidden");
    setCloudStatus("Daten übernommen · mit Firebase verbunden");
    document.querySelector("#auth-panel").classList.add("hidden");
    beginCloudWatch();
  } catch (error) {
    showCloudError(`Import fehlgeschlagen: ${error.message}`);
  } finally {
    button.disabled = false;
  }
}

function renderBaseSettings() {
  ["ruf", "solo", "wenz", "ramsch"].forEach((type) => {
    document.querySelector(`#base-${type}`).value = state.currentDay.gameBases[type] || state.gameBases[type] || 10;
  });
}

function saveBaseSettings() {
  ["ruf", "solo", "wenz", "ramsch"].forEach((type) => {
    const cents = Math.max(1, Number.parseInt(document.querySelector(`#base-${type}`).value, 10) || 10);
    state.currentDay.gameBases[type] = cents;
  });
  state.gameBases = { ...state.currentDay.gameBases };
  saveState();
  updatePreview();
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

  const now = new Date();
  state.currentDay = {
    id: createId("day"),
    name: formatDayName(now),
    openedAt: now.toISOString(),
    gameBases: { ...state.gameBases },
    mistakes: []
  };
  saveState();
  openView("day");
}

function renderDay() {
  renderBaseSettings();
  const summary = document.querySelector("#day-summary");
  const games = currentDayGames();
  if (!games.length) {
    summary.innerHTML = '<p class="hint">Für diesen Spieltag sind noch keine Spiele erfasst.</p>';
  } else {
    const total = balances();
    summary.innerHTML = `
      <strong>${games.length} Spiel${games.length === 1 ? "" : "e"} in diesem Spieltag</strong>
      ${state.players.map((player) => `
        <div class="player-row">
          <span>${escapeHtml(player.name)}</span>
          <span class="amount ${(total[player.id] || 0) >= 0 ? "positive" : "negative"}">${Accounting.formatEuro(total[player.id] || 0)}</span>
        </div>`).join("")}`;
  }

  renderGameHistory(
    document.querySelector("#day-history-list"),
    games,
    "Für diesen Spieltag wurden noch keine Spiele erfasst."
  );
  renderMistakeTracking();
}

function initialize() {
  if (!state.round.id && state.players.length >= 4) startNewRound();
  if (!state.currentDay) {
    state.currentDay = {
      id: createId("day"),
      name: formatDayName(new Date()),
      openedAt: new Date().toISOString(),
      gameBases: { ...state.gameBases },
      mistakes: []
    };
  }

  document.querySelectorAll(".tab").forEach((tab) => {
    tab.addEventListener("click", () => openView(tab.dataset.view));
  });
  document.querySelector("#player-form").addEventListener("submit", addPlayer);
  document.querySelector("#game-form").addEventListener("submit", saveGame);
  document.querySelector("#save-bases-button").addEventListener("click", saveBaseSettings);
  document.querySelector("#winner-team").addEventListener("click", (event) => {
    const button = event.target.closest(".winner-option");
    if (!button) return;
    button.setAttribute("aria-pressed", String(button.getAttribute("aria-pressed") !== "true"));
    updatePreview();
  });
  document.querySelector("#close-day-button").addEventListener("click", closeDay);
  document.querySelector("#mistake-list").addEventListener("click", (event) => {
    const addButton = event.target.closest("[data-add-mistake]");
    if (addButton) {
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
    state.currentDay.mistakes.splice(index, 1);
    saveState();
  });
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
  document.querySelector("#new-round-button").addEventListener("click", () => {
    if (state.players.length < 4) {
      alert("Für eine neue Runde werden mindestens vier Spieler benötigt.");
      return;
    }
    if (confirm("Neue Runde starten? Die Spielhistorie bleibt erhalten.")) {
      startNewRound();
    }
  });

  document.querySelector("#game-type").addEventListener("change", (event) => {
    const type = event.target.value;
    document.querySelector("#ruf-fields").classList.toggle("hidden", type !== "ruf");
    document.querySelector("#solo-fields").classList.toggle("hidden", type !== "solo" && type !== "wenz");
    document.querySelector("#ramsch-fields").classList.toggle("hidden", type !== "ramsch");
    updatePreview();
  });

  document.querySelector("#laufende").addEventListener("input", (event) => {
    const input = event.target;
    if (input.value !== "" && Number(input.value) > 6) input.value = "6";
    updatePreview();
  });
  ["#klopfen", "#schneider-count", "#solo-result"].forEach((selector) => {
    document.querySelector(selector).addEventListener("input", updatePreview);
  });
  document.querySelector("#winner-team").addEventListener("change", updatePreview);
  document.querySelector("#solo-player").addEventListener("change", updatePreview);
  document.querySelector("#ramsch-loser").addEventListener("change", updatePreview);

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
