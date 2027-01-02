const UI_PREFS_KEY_PROD = "schafkopf-ui-prefs-v1";
const UI_PREFS_KEY_LOCAL = "schafkopf-ui-prefs-local-test-v1";

const VALID_VIEWS = new Set(["game", "day", "history", "players", "stats"]);
const VALID_GAME_TYPES = new Set(["ruf", "solo", "wenz", "ramsch"]);
const VALID_HISTORY_FILTER_TYPES = new Set(["all", "ruf", "solo", "wenz", "ramsch"]);
const VALID_SUITS = new Set(["eichel", "gras", "herz", "schellen"]);
const VALID_OUTCOMES = new Set(["won", "lost", "sixtySixty"]);

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function normalizeNullableString(value) {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function normalizeNonEmptyString(value, fallback) {
  return typeof value === "string" && value.trim() !== "" ? value : fallback;
}

function normalizeStringArray(value) {
  if (!Array.isArray(value)) return [];
  return value.filter((item) => typeof item === "string" && item.trim() !== "");
}

function normalizeNonNegativeInt(value, fallback = 0) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.floor(num);
}

function normalizeFiniteNumber(value, fallback = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function cloneJsonSafe(value, fallback = null) {
  if (value === null || value === undefined) return fallback;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return fallback;
  }
}

function normalizeDraft(raw) {
  if (!isPlainObject(raw)) return null;
  const type = VALID_GAME_TYPES.has(raw.type) ? raw.type : "ruf";
  const suit = VALID_SUITS.has(raw.suit) ? raw.suit : null;
  const outcome = VALID_OUTCOMES.has(raw.outcome) ? raw.outcome : "won";
  const editingBockCount =
    raw.editingBockCount === null || raw.editingBockCount === undefined
      ? null
      : normalizeNonNegativeInt(raw.editingBockCount, 0);

  return {
    type,
    caller: normalizeNullableString(raw.caller),
    partner: normalizeNullableString(raw.partner),
    suit,
    soloPlayer: normalizeNullableString(raw.soloPlayer),
    ramschLoser: normalizeNullableString(raw.ramschLoser),
    jungfrauPlayers: normalizeStringArray(raw.jungfrauPlayers),
    outcome,
    knockers: normalizeStringArray(raw.knockers),
    extraDoublings: normalizeNonNegativeInt(raw.extraDoublings, 0),
    schneiderCount: normalizeNonNegativeInt(raw.schneiderCount, 0),
    laufende: normalizeNonNegativeInt(raw.laufende, 0),
    editingBockCount,
    editingLegacyNoSuit: Boolean(raw.editingLegacyNoSuit)
  };
}

function normalizeLastSavedUndo(raw) {
  if (!isPlainObject(raw)) return null;
  const gameId = normalizeNullableString(raw.gameId);
  if (!gameId) return null;
  return {
    gameId,
    previousBock: isPlainObject(raw.previousBock) ? cloneJsonSafe(raw.previousBock, null) : null,
    previousDealerId: normalizeNullableString(raw.previousDealerId),
    previousSeatIds: normalizeStringArray(raw.previousSeatIds)
  };
}

function normalizeUiPrefs(raw) {
  const defaults = createDefaultUiPrefs();
  if (!isPlainObject(raw)) return defaults;

  return {
    activeView: VALID_VIEWS.has(raw.activeView) ? raw.activeView : defaults.activeView,
    draft: normalizeDraft(raw.draft),
    lastSavedUndo: normalizeLastSavedUndo(raw.lastSavedUndo),
    dayTableExpanded:
      typeof raw.dayTableExpanded === "boolean"
        ? raw.dayTableExpanded
        : defaults.dayTableExpanded,
    historyTableExpanded:
      typeof raw.historyTableExpanded === "boolean"
        ? raw.historyTableExpanded
        : defaults.historyTableExpanded,
    historyFilterDayId: normalizeNonEmptyString(
      raw.historyFilterDayId,
      defaults.historyFilterDayId
    ),
    historyFilterType: VALID_HISTORY_FILTER_TYPES.has(raw.historyFilterType)
      ? raw.historyFilterType
      : defaults.historyFilterType,
    historyFilterPlayerId: normalizeNonEmptyString(
      raw.historyFilterPlayerId,
      defaults.historyFilterPlayerId
    ),
    statsPlayerId: normalizeNullableString(raw.statsPlayerId),
    statsScope: normalizeNonEmptyString(raw.statsScope, defaults.statsScope)
  };
}

function normalizeBockLayersSnapshot(layers) {
  if (!Array.isArray(layers)) return [];
  return layers
    .filter((layer) => isPlainObject(layer))
    .map((layer) => ({
      remaining: normalizeNonNegativeInt(layer.remaining, 0),
      total: normalizeNonNegativeInt(layer.total, 0),
      reason: typeof layer.reason === "string" ? layer.reason : ""
    }));
}

function normalizeNumericMap(raw) {
  if (!isPlainObject(raw)) return {};
  const result = {};
  Object.entries(raw).forEach(([key, value]) => {
    const num = Number(value);
    if (Number.isFinite(num)) result[key] = num;
  });
  return result;
}

function compareDesc(left, right) {
  if (right > left) return 1;
  if (right < left) return -1;
  return 0;
}

export function getUiPrefsKey(isLocalTestMode) {
  return isLocalTestMode ? UI_PREFS_KEY_LOCAL : UI_PREFS_KEY_PROD;
}

export function createDefaultUiPrefs() {
  return {
    activeView: "game",
    draft: null,
    lastSavedUndo: null,
    dayTableExpanded: false,
    historyTableExpanded: false,
    historyFilterDayId: "all",
    historyFilterType: "all",
    historyFilterPlayerId: "all",
    statsPlayerId: null,
    statsScope: "all"
  };
}

export function loadUiPrefs(isLocalTestMode) {
  const defaults = createDefaultUiPrefs();
  if (typeof localStorage === "undefined") return defaults;
  try {
    const rawText = localStorage.getItem(getUiPrefsKey(isLocalTestMode));
    if (!rawText) return defaults;
    const parsed = JSON.parse(rawText);
    return normalizeUiPrefs(parsed);
  } catch {
    return defaults;
  }
}

export function saveUiPrefs(isLocalTestMode, prefs) {
  if (typeof localStorage === "undefined") return false;
  try {
    const normalized = normalizeUiPrefs(prefs);
    localStorage.setItem(getUiPrefsKey(isLocalTestMode), JSON.stringify(normalized));
    return true;
  } catch {
    return false;
  }
}

export function clearUiPrefs(isLocalTestMode) {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem(getUiPrefsKey(isLocalTestMode));
  } catch {
    // Ignore storage access errors in restricted/private environments.
  }
}

export function sortGamesNewestFirst(games) {
  if (!Array.isArray(games)) return [];
  return [...games].sort((left, right) => {
    const leftCreatedAt = typeof left?.createdAt === "string" ? left.createdAt : "";
    const rightCreatedAt = typeof right?.createdAt === "string" ? right.createdAt : "";
    const byTime = compareDesc(leftCreatedAt, rightCreatedAt);
    if (byTime !== 0) return byTime;

    const leftId = typeof left?.id === "string" ? left.id : String(left?.id ?? "");
    const rightId = typeof right?.id === "string" ? right.id : String(right?.id ?? "");
    return compareDesc(leftId, rightId);
  });
}

export function buildGameRecord(fields) {
  const source = isPlainObject(fields) ? fields : {};
  return {
    id: normalizeNullableString(source.id),
    roundId: normalizeNullableString(source.roundId),
    dayId: normalizeNullableString(source.dayId),
    createdAt: normalizeNonEmptyString(source.createdAt, new Date().toISOString()),
    type: VALID_GAME_TYPES.has(source.type) ? source.type : "ruf",
    seats: normalizeStringArray(source.seats),
    suit: VALID_SUITS.has(source.suit) ? source.suit : null,
    caller: normalizeNullableString(source.caller),
    partner: normalizeNullableString(source.partner),
    soloPlayer: normalizeNullableString(source.soloPlayer),
    result: normalizeNullableString(source.result),
    isSixtySixty: Boolean(source.isSixtySixty),
    ramschLoser: normalizeNullableString(source.ramschLoser),
    jungfrauPlayers: normalizeStringArray(source.jungfrauPlayers),
    knockers: normalizeStringArray(source.knockers),
    klopfen: normalizeNonNegativeInt(source.klopfen, 0),
    extraDoublings: normalizeNonNegativeInt(source.extraDoublings, 0),
    bockCount: normalizeNonNegativeInt(source.bockCount, 0),
    laufende: normalizeNonNegativeInt(source.laufende, 0),
    schneiderCount: normalizeNonNegativeInt(source.schneiderCount, 0),
    winners: normalizeStringArray(source.winners),
    cents: normalizeFiniteNumber(source.cents, 0),
    baseCents: normalizeFiniteNumber(source.baseCents, 0),
    changes: normalizeNumericMap(source.changes),
    dealerId: normalizeNullableString(source.dealerId),
    triggeredBock: Boolean(source.triggeredBock),
    triggeredBockReasons: normalizeStringArray(source.triggeredBockReasons),
    sittingOut: normalizeStringArray(source.sittingOut),
    bockLayersSnapshot: normalizeBockLayersSnapshot(source.bockLayersSnapshot),
    updatedAt: normalizeNullableString(source.updatedAt)
  };
}

export function buildClosedDayRecord(day, dayGames, balances) {
  const source = isPlainObject(day) ? day : {};
  const gamesList = Array.isArray(dayGames) ? dayGames : null;
  const fallbackDate = new Date().toISOString().slice(0, 10);

  return {
    id: normalizeNullableString(source.id),
    date: normalizeNonEmptyString(source.date, fallbackDate),
    name: typeof source.name === "string" ? source.name : "",
    comment: typeof source.comment === "string" ? source.comment : "",
    playerIds: normalizeStringArray(source.playerIds),
    openedAt: normalizeNullableString(source.openedAt),
    closedAt: normalizeNonEmptyString(source.closedAt, new Date().toISOString()),
    gameCount: gamesList
      ? gamesList.length
      : normalizeNonNegativeInt(source.gameCount, 0),
    balances: normalizeNumericMap(balances ?? source.balances),
    gameBases: isPlainObject(source.gameBases) ? cloneJsonSafe(source.gameBases, null) : null,
    bockRules: isPlainObject(source.bockRules) ? cloneJsonSafe(source.bockRules, null) : null,
    bock: isPlainObject(source.bock) ? cloneJsonSafe(source.bock, null) : null,
    mistakes: Array.isArray(source.mistakes) ? cloneJsonSafe(source.mistakes, []) : []
  };
}
