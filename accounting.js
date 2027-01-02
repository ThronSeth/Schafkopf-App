(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.SchafkopfAccounting = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const BASE_CENTS = 10;
  const DEFAULT_MISTAKE_CENTS = 50;
  const BOCK_SERIES_LENGTH = 4;

  const DEFAULT_BOCK_RULES = {
    sixtySixty: true,
    lostSoloWenz: true,
    schwarz: true,
    ramsch: false,
    allKnocked: false,
    overlapMode: "extend"
  };

  const SUITS = {
    eichel: { id: "eichel", label: "Eichel" },
    gras: { id: "gras", label: "Gras" },
    herz: { id: "herz", label: "Herz" },
    schellen: { id: "schellen", label: "Schellen" }
  };

  const ALLOWED_SUITS = {
    ruf: ["eichel", "gras", "schellen"],
    solo: ["eichel", "gras", "herz", "schellen"],
    wenz: [],
    ramsch: []
  };

  const LAUFENDE_OPTIONS = {
    ruf: [0, 3, 4, 5, 6],
    solo: [0, 3, 4, 5, 6],
    wenz: [0, 2, 3, 4],
    ramsch: []
  };

  function formatEuro(cents) {
    const sign = cents < 0 ? "-" : "";
    const absolute = Math.abs(cents);
    return `${sign}${Math.floor(absolute / 100)},${String(absolute % 100).padStart(2, "0")} €`;
  }

  function normalizeBockRules(rules) {
    const merged = { ...DEFAULT_BOCK_RULES, ...(rules || {}) };
    merged.overlapMode = merged.overlapMode === "stack" ? "stack" : "extend";
    return merged;
  }

  function normalizeBockState(bock) {
    const rawLayers = Array.isArray(bock?.layers) ? bock.layers : [];
    const layers = rawLayers
      .map((layer) => ({
        remaining: Math.max(0, Number.parseInt(layer?.remaining || 0, 10) || 0),
        total: Math.max(1, Number.parseInt(layer?.total || layer?.remaining || BOCK_SERIES_LENGTH, 10) || BOCK_SERIES_LENGTH),
        reason: String(layer?.reason || "Bockrunde")
      }))
      .filter((layer) => layer.remaining > 0);
    return { layers };
  }

  function getActiveBockCount(bock) {
    return normalizeBockState(bock).layers.length;
  }

  function detectBockTrigger(game, rules) {
    const activeRules = normalizeBockRules(rules);
    const reasons = [];
    if (activeRules.sixtySixty && game.isSixtySixty) {
      reasons.push("60:60");
    }
    if (activeRules.lostSoloWenz && (game.type === "solo" || game.type === "wenz") && game.result === "lost") {
      reasons.push(game.type === "solo" ? "Verlorenes Solo" : "Verlorener Wenz");
    }
    if (activeRules.schwarz && game.type !== "ramsch" && (Number.parseInt(game.schneiderCount || 0, 10) || 0) >= 2) {
      reasons.push("Schwarz");
    }
    if (activeRules.ramsch && game.type === "ramsch") {
      reasons.push("Ramsch");
    }
    const knockerCount = Array.isArray(game.knockers)
      ? game.knockers.length
      : (game.klopfen === true ? 1 : Math.max(0, Number.parseInt(game.klopfen || 0, 10) || 0));
    if (activeRules.allKnocked && knockerCount >= 4) {
      reasons.push("Alle 4 geklopft");
    }
    return { triggered: reasons.length > 0, reasons };
  }

  function appendBockSeries(layers, rules, count, reason) {
    const activeRules = normalizeBockRules(rules);
    const seriesLength = Math.max(1, Number.parseInt(count || BOCK_SERIES_LENGTH, 10) || BOCK_SERIES_LENGTH);
    const nextLayers = layers.map((layer) => ({ ...layer }));
    if (activeRules.overlapMode === "extend" && nextLayers.length > 0) {
      nextLayers[0] = {
        remaining: nextLayers[0].remaining + seriesLength,
        total: nextLayers[0].total + seriesLength,
        reason: reason || nextLayers[0].reason
      };
    } else {
      nextLayers.push({
        remaining: seriesLength,
        total: seriesLength,
        reason: reason || "Bockrunde"
      });
    }
    return { layers: nextLayers };
  }

  function advanceBockState(bock, triggerReasons, rules, seriesLength = BOCK_SERIES_LENGTH) {
    const current = normalizeBockState(bock);
    const decremented = current.layers
      .map((layer) => ({ ...layer, remaining: layer.remaining - 1 }))
      .filter((layer) => layer.remaining > 0);
    if (!Array.isArray(triggerReasons) || triggerReasons.length === 0) {
      return { layers: decremented };
    }
    return appendBockSeries(decremented, rules, seriesLength, triggerReasons.join(", "));
  }

  function addManualBock(bock, rules, count = BOCK_SERIES_LENGTH, reason = "Manuell") {
    const current = normalizeBockState(bock);
    return appendBockSeries(current.layers, rules, count, reason);
  }

  function computeTableState(eveningPlayerIds, dealerId) {
    const uniquePlayers = [];
    const seen = new Set();
    (eveningPlayerIds || []).forEach((id) => {
      if (id && !seen.has(id)) {
        seen.add(id);
        uniquePlayers.push(id);
      }
    });
    if (uniquePlayers.length === 0) {
      return { dealerId: null, activeSeats: [], sittingOut: [] };
    }
    const dealerIndex = Math.max(0, uniquePlayers.indexOf(dealerId));
    const resolvedDealerId = uniquePlayers[dealerIndex];
    if (uniquePlayers.length <= 4) {
      return {
        dealerId: resolvedDealerId,
        activeSeats: uniquePlayers,
        sittingOut: []
      };
    }
    const activeSeats = [];
    for (let offset = 1; offset <= 4; offset += 1) {
      activeSeats.push(uniquePlayers[(dealerIndex + offset) % uniquePlayers.length]);
    }
    const activeSet = new Set(activeSeats);
    const sittingOut = [resolvedDealerId];
    for (let offset = 5; offset < uniquePlayers.length; offset += 1) {
      const candidate = uniquePlayers[(dealerIndex + offset) % uniquePlayers.length];
      if (!activeSet.has(candidate) && candidate !== resolvedDealerId) {
        sittingOut.push(candidate);
      }
    }
    return { dealerId: resolvedDealerId, activeSeats, sittingOut };
  }

  function nextDealerId(eveningPlayerIds, dealerId) {
    const uniquePlayers = Array.from(new Set((eveningPlayerIds || []).filter(Boolean)));
    if (uniquePlayers.length === 0) return null;
    const index = uniquePlayers.indexOf(dealerId);
    if (index < 0) return uniquePlayers[0];
    return uniquePlayers[(index + 1) % uniquePlayers.length];
  }

  function calculateSettlement(balancesMap) {
    const debtors = [];
    const creditors = [];
    Object.entries(balancesMap || {}).forEach(([id, rawCents]) => {
      const cents = Math.trunc(Number(rawCents) || 0);
      if (cents < 0) debtors.push({ id, amount: -cents });
      else if (cents > 0) creditors.push({ id, amount: cents });
    });

    const sortDesc = (a, b) => (b.amount - a.amount) || a.id.localeCompare(b.id);
    const transfers = [];

    while (debtors.length && creditors.length) {
      debtors.sort(sortDesc);
      creditors.sort(sortDesc);
      const debtor = debtors[0];
      const creditor = creditors[0];
      const cents = Math.min(debtor.amount, creditor.amount);
      if (cents > 0) {
        transfers.push({ from: debtor.id, to: creditor.id, cents });
      }
      debtor.amount -= cents;
      creditor.amount -= cents;
      if (debtor.amount <= 0) debtors.shift();
      if (creditor.amount <= 0) creditors.shift();
    }

    return transfers;
  }

  function calculateGame(input) {
    const type = input.type;
    const seats = input.seats;
    if (!seats || seats.length !== 4 || new Set(seats).size !== 4) {
      throw new Error("Für ein Spiel werden genau vier verschiedene Spieler benötigt.");
    }

    if (input.suit) {
      if (type === "ruf" && !ALLOWED_SUITS.ruf.includes(input.suit)) {
        throw new Error("Beim Rufspiel kann Herz nicht gerufen werden.");
      }
      if (type === "solo" && !ALLOWED_SUITS.solo.includes(input.suit)) {
        throw new Error("Ungültige Trumpffarbe beim Solo.");
      }
    }

    const maxLaufende = type === "wenz" ? 4 : 6;
    const laufende = type === "ramsch"
      ? 0
      : Math.min(maxLaufende, Math.max(0, Number.parseInt(input.laufende || 0, 10) || 0));
    const schneiderCount = type === "ramsch"
      ? 0
      : Math.max(0, Number.parseInt(input.schneiderCount || 0, 10) || 0);
    const baseCents = Math.max(1, Number.parseInt(input.baseCents || BASE_CENTS, 10) || BASE_CENTS);

    let klopfenCount = 0;
    if (Array.isArray(input.knockers)) {
      if (new Set(input.knockers).size !== input.knockers.length || input.knockers.some((id) => !seats.includes(id))) {
        throw new Error("Klopfende Spieler müssen am Tisch sitzen.");
      }
      klopfenCount = input.knockers.length;
    } else {
      klopfenCount = input.klopfen === true
        ? 1
        : Math.max(0, Number.parseInt(input.klopfen || 0, 10) || 0);
    }
    const extraDoublings = Math.max(0, Number.parseInt(input.extraDoublings || 0, 10) || 0);
    const bockCount = input.bockCount != null
      ? Math.max(0, Number.parseInt(input.bockCount, 10) || 0)
      : (input.isBock ? 1 : 0);

    let jungfrauCount = 0;
    if (type === "ramsch") {
      if (Array.isArray(input.jungfrauPlayers)) {
        if (
          new Set(input.jungfrauPlayers).size !== input.jungfrauPlayers.length ||
          input.jungfrauPlayers.some((id) => !seats.includes(id))
        ) {
          throw new Error("Jungfrau-Spieler müssen am Tisch sitzen.");
        }
        if (input.ramschLoser && input.jungfrauPlayers.includes(input.ramschLoser)) {
          throw new Error("Der Ramsch-Verlierer kann keine Jungfrau sein.");
        }
        jungfrauCount = input.jungfrauPlayers.length;
      } else {
        jungfrauCount = Math.max(0, Number.parseInt(input.jungfrauCount || 0, 10) || 0);
      }
    }

    const totalDoublings = klopfenCount + extraDoublings + bockCount + jungfrauCount;
    let cents = baseCents + laufende * BASE_CENTS + schneiderCount * BASE_CENTS;
    for (let index = 0; index < totalDoublings; index += 1) cents *= 2;

    const changes = Object.fromEntries(seats.map((id) => [id, 0]));
    let resolvedWinners = [];

    if (type === "ruf") {
      if (input.caller || input.partner) {
        if (!seats.includes(input.caller)) {
          throw new Error("Bitte wählen, wer das Rufspiel spielt.");
        }
        if (!seats.includes(input.partner)) {
          throw new Error("Bitte den Mitspieler (Partner) auswählen.");
        }
        if (input.caller === input.partner) {
          throw new Error("Rufer und Partner müssen verschiedene Spieler sein.");
        }
        const rufResult = input.result === "lost" ? "lost" : "won";
        if (input.isSixtySixty && rufResult !== "lost") {
          throw new Error("Bei 60:60 verliert das Spielerteam.");
        }
        resolvedWinners = rufResult === "won"
          ? [input.caller, input.partner]
          : seats.filter((id) => id !== input.caller && id !== input.partner);
      } else {
        if (!Array.isArray(input.winners) || input.winners.length !== 2) {
          throw new Error("Beim Rufspiel müssen genau zwei Gewinner ausgewählt werden.");
        }
        if (new Set(input.winners).size !== 2 || input.winners.some((id) => !seats.includes(id))) {
          throw new Error("Die Gewinner müssen vier verschiedene Sitzplätze verwenden.");
        }
        resolvedWinners = [...input.winners];
      }
      resolvedWinners.forEach((id) => { changes[id] += cents; });
      seats.filter((id) => !resolvedWinners.includes(id)).forEach((id) => { changes[id] -= cents; });
    } else if (type === "solo" || type === "wenz") {
      if (!seats.includes(input.soloPlayer)) {
        throw new Error("Der Alleinspieler muss an der Runde teilnehmen.");
      }
      const soloWon = input.result === "won";
      if (input.isSixtySixty && soloWon) {
        throw new Error("Bei 60:60 verliert der Alleinspieler.");
      }
      changes[input.soloPlayer] += soloWon ? cents * 3 : -cents * 3;
      seats.filter((id) => id !== input.soloPlayer).forEach((id) => {
        changes[id] += soloWon ? -cents : cents;
      });
      resolvedWinners = soloWon
        ? [input.soloPlayer]
        : seats.filter((id) => id !== input.soloPlayer);
    } else if (type === "ramsch") {
      if (!seats.includes(input.ramschLoser)) {
        throw new Error("Der Ramsch-Verlierer muss an der Runde teilnehmen.");
      }
      changes[input.ramschLoser] -= cents * 3;
      seats.filter((id) => id !== input.ramschLoser).forEach((id) => {
        changes[id] += cents;
      });
      resolvedWinners = seats.filter((id) => id !== input.ramschLoser);
    } else {
      throw new Error("Unbekannte Spielart.");
    }

    const total = Object.values(changes).reduce((sum, value) => sum + value, 0);
    if (total !== 0) throw new Error("Die Abrechnung ergibt keine Summe von 0 Cent.");
    return {
      cents,
      changes,
      totalDoublings,
      klopfenCount,
      bockCount,
      jungfrauCount,
      resolvedWinners
    };
  }

  function calcWinRate(won, played) {
    if (!played) return null;
    return Math.round((won / played) * 1000) / 10;
  }

  function playerInGame(game, playerId) {
    if (!game || !playerId) return false;
    if (Array.isArray(game.seats)) return game.seats.includes(playerId);
    return Object.prototype.hasOwnProperty.call(game.changes || {}, playerId);
  }

  function gameMatchesScope(game, scope, currentDay) {
    if (!game) return false;
    if (scope === "all") return true;
    if (scope === "currentDay") {
      return Boolean(currentDay?.id) && game.dayId === currentDay.id;
    }
    return game.dayId === scope;
  }

  function didPlayerWinGame(game, playerId) {
    const delta = Number(game?.changes?.[playerId]) || 0;
    if (delta > 0) return true;
    if (delta < 0) return false;
    return Array.isArray(game?.winners) && game.winners.includes(playerId);
  }

  function compareGamesNewestFirst(a, b) {
    const timeA = a?.createdAt ? Date.parse(a.createdAt) : NaN;
    const timeB = b?.createdAt ? Date.parse(b.createdAt) : NaN;
    const validA = Number.isFinite(timeA);
    const validB = Number.isFinite(timeB);
    if (validA && validB && timeA !== timeB) return timeB - timeA;
    if (validA !== validB) return validB ? 1 : -1;
    return 0;
  }

  function createRoleBucket() {
    return { played: 0, won: 0, totalCents: 0, winRate: null };
  }

  function recordRoleBucket(bucket, isWin, delta) {
    bucket.played += 1;
    if (isWin) bucket.won += 1;
    bucket.totalCents += delta;
    bucket.winRate = calcWinRate(bucket.won, bucket.played);
  }

  function createTypeBucket() {
    return { played: 0, won: 0, lost: 0, winRate: null, totalCents: 0, avgCents: 0 };
  }

  function recordTypeBucket(bucket, isWin, delta) {
    bucket.played += 1;
    if (isWin) bucket.won += 1;
    else bucket.lost += 1;
    bucket.totalCents += delta;
    bucket.winRate = calcWinRate(bucket.won, bucket.played);
    bucket.avgCents = Math.round(bucket.totalCents / bucket.played);
  }

  function computePlayerStats({
    playerId,
    games = [],
    currentDay = null,
    closedDays = [],
    players = [],
    scope = "all"
  } = {}) {
    const resolvedScope = scope || "all";
    const gamesList = Array.isArray(games) ? games : [];
    const closedList = Array.isArray(closedDays) ? closedDays : [];

    const scopedPlayerGames = gamesList.filter(
      (game) => gameMatchesScope(game, resolvedScope, currentDay) && playerInGame(game, playerId)
    );
    const sortedGames = [...scopedPlayerGames].sort(compareGamesNewestFirst);

    let gamesWon = 0;
    let gamesLost = 0;
    let totalCents = 0;
    let bestGameCents = null;
    let worstGameCents = null;

    const byType = {
      ruf: {
        ...createTypeBucket(),
        asCaller: createRoleBucket(),
        asPartner: createRoleBucket(),
        asOpponent: createRoleBucket()
      },
      solo: {
        ...createTypeBucket(),
        asSoloist: createRoleBucket(),
        asDefender: createRoleBucket()
      },
      wenz: {
        ...createTypeBucket(),
        asSoloist: createRoleBucket(),
        asDefender: createRoleBucket()
      },
      ramsch: {
        ...createTypeBucket(),
        lostCount: 0,
        jungfrauCount: 0
      }
    };

    const suitCounts = { eichel: 0, gras: 0, herz: 0, schellen: 0 };
    const options = {
      knockedCount: 0,
      knockedWon: 0,
      knockedWinRate: null,
      knockedCents: 0,
      bockPlayedCount: 0,
      bockWon: 0,
      bockCents: 0,
      bockTriggeredCount: 0,
      schneiderCount: 0,
      schwarzCount: 0,
      sixtySixtyCount: 0,
      laufendeGamesCount: 0,
      maxLaufende: 0,
      suitCounts,
      favoriteSuit: null
    };

    const partnerMap = new Map();

    scopedPlayerGames.forEach((game) => {
      const delta = Number(game.changes?.[playerId]) || 0;
      const isWin = didPlayerWinGame(game, playerId);

      if (isWin) gamesWon += 1;
      else gamesLost += 1;

      totalCents += delta;
      if (bestGameCents === null || delta > bestGameCents) bestGameCents = delta;
      if (worstGameCents === null || delta < worstGameCents) worstGameCents = delta;

      if (game.type === "ruf") {
        recordTypeBucket(byType.ruf, isWin, delta);
        if (game.caller === playerId) {
          recordRoleBucket(byType.ruf.asCaller, isWin, delta);
        } else if (game.partner === playerId) {
          recordRoleBucket(byType.ruf.asPartner, isWin, delta);
        } else if (game.caller && game.partner) {
          recordRoleBucket(byType.ruf.asOpponent, isWin, delta);
        }

        if (game.caller && game.partner && (game.caller === playerId || game.partner === playerId)) {
          const partnerId = game.caller === playerId ? game.partner : game.caller;
          if (!partnerMap.has(partnerId)) {
            partnerMap.set(partnerId, {
              partnerId,
              played: 0,
              won: 0,
              winRate: null,
              totalCents: 0
            });
          }
          const entry = partnerMap.get(partnerId);
          entry.played += 1;
          if (isWin) entry.won += 1;
          entry.totalCents += delta;
          entry.winRate = calcWinRate(entry.won, entry.played);
        }

        if (game.caller === playerId && Object.prototype.hasOwnProperty.call(suitCounts, game.suit)) {
          suitCounts[game.suit] += 1;
        }
      } else if (game.type === "solo" || game.type === "wenz") {
        const bucket = byType[game.type];
        recordTypeBucket(bucket, isWin, delta);
        if (game.soloPlayer === playerId) {
          recordRoleBucket(bucket.asSoloist, isWin, delta);
        } else if (game.soloPlayer) {
          recordRoleBucket(bucket.asDefender, isWin, delta);
        }
        if (game.type === "solo" && game.soloPlayer === playerId && Object.prototype.hasOwnProperty.call(suitCounts, game.suit)) {
          suitCounts[game.suit] += 1;
        }
      } else if (game.type === "ramsch") {
        recordTypeBucket(byType.ramsch, isWin, delta);
        if (game.ramschLoser === playerId || (!game.ramschLoser && !isWin)) {
          byType.ramsch.lostCount += 1;
        }
        if (Array.isArray(game.jungfrauPlayers) && game.jungfrauPlayers.includes(playerId)) {
          byType.ramsch.jungfrauCount += 1;
        }
      }

      if (Array.isArray(game.knockers) && game.knockers.includes(playerId)) {
        options.knockedCount += 1;
        if (isWin) options.knockedWon += 1;
        options.knockedCents += delta;
      }

      if ((Number.parseInt(game.bockCount || 0, 10) || 0) > 0) {
        options.bockPlayedCount += 1;
        if (isWin) options.bockWon += 1;
        options.bockCents += delta;
      }

      if (game.triggeredBock === true) {
        options.bockTriggeredCount += 1;
      }

      const schneiderVal = Number.parseInt(game.schneiderCount || 0, 10) || 0;
      if (schneiderVal === 1) options.schneiderCount += 1;
      else if (schneiderVal >= 2) options.schwarzCount += 1;

      if (game.isSixtySixty === true) {
        options.sixtySixtyCount += 1;
      }

      const laufendeVal = Number.parseInt(game.laufende || 0, 10) || 0;
      if (laufendeVal > 0) {
        options.laufendeGamesCount += 1;
        if (laufendeVal > options.maxLaufende) options.maxLaufende = laufendeVal;
      }
    });

    options.knockedWinRate = calcWinRate(options.knockedWon, options.knockedCount);

    let maxSuitCount = 0;
    ["eichel", "gras", "herz", "schellen"].forEach((suitKey) => {
      if (suitCounts[suitKey] > maxSuitCount) {
        maxSuitCount = suitCounts[suitKey];
        options.favoriteSuit = suitKey;
      }
    });

    // Current streak based on games sorted newest-first
    let currentStreak = { type: null, count: 0 };
    if (sortedGames.length > 0) {
      const firstType = didPlayerWinGame(sortedGames[0], playerId) ? "won" : "lost";
      let streakCount = 0;
      for (let i = 0; i < sortedGames.length; i += 1) {
        const outcome = didPlayerWinGame(sortedGames[i], playerId) ? "won" : "lost";
        if (outcome === firstType) streakCount += 1;
        else break;
      }
      currentStreak = { type: firstType, count: streakCount };
    }

    // Partners ranking
    const partners = Array.from(partnerMap.values()).sort(
      (a, b) => (b.totalCents - a.totalCents) || (b.played - a.played) || a.partnerId.localeCompare(b.partnerId)
    );
    const bestPartner = partners.length > 0 ? partners[0] : null;
    const mostFrequentPartner = partners.length > 0
      ? [...partners].sort(
        (a, b) => (b.played - a.played) || (b.totalCents - a.totalCents) || a.partnerId.localeCompare(b.partnerId)
      )[0]
      : null;

    // Collect days in scope
    const daysMap = new Map();
    if (currentDay && currentDay.id) {
      if (resolvedScope === "all" || resolvedScope === "currentDay" || resolvedScope === currentDay.id) {
        daysMap.set(currentDay.id, {
          id: currentDay.id,
          name: currentDay.name || currentDay.date || currentDay.id,
          date: currentDay.date || (currentDay.openedAt ? String(currentDay.openedAt).slice(0, 10) : ""),
          closedAt: currentDay.closedAt || currentDay.openedAt || "",
          isActive: true,
          playerIds: Array.isArray(currentDay.playerIds) ? currentDay.playerIds : [],
          mistakes: Array.isArray(currentDay.mistakes) ? currentDay.mistakes : []
        });
      }
    }
    closedList.forEach((day) => {
      if (!day || !day.id || daysMap.has(day.id)) return;
      if (resolvedScope === "all" || resolvedScope === day.id) {
        daysMap.set(day.id, {
          id: day.id,
          name: day.name || day.date || day.id,
          date: day.date || (day.closedAt ? String(day.closedAt).slice(0, 10) : ""),
          closedAt: day.closedAt || "",
          isActive: false,
          playerIds: Array.isArray(day.playerIds) ? day.playerIds : [],
          mistakes: Array.isArray(day.mistakes) ? day.mistakes : []
        });
      }
    });
    scopedPlayerGames.forEach((game) => {
      if (game.dayId && !daysMap.has(game.dayId)) {
        daysMap.set(game.dayId, {
          id: game.dayId,
          name: game.dayId,
          date: game.createdAt ? String(game.createdAt).slice(0, 10) : "",
          closedAt: game.createdAt || "",
          isActive: false,
          playerIds: [],
          mistakes: []
        });
      }
    });

    let mistakesCount = 0;
    let mistakesCents = 0;
    const rawDayBreakdown = [];

    daysMap.forEach((day) => {
      const dayGames = scopedPlayerGames.filter((g) => g.dayId === day.id);
      const dayMistakes = day.mistakes.filter((m) => m && m.playerId === playerId);
      const dayMistakesCents = dayMistakes.reduce(
        (sum, m) => sum + (m.amountCents ?? DEFAULT_MISTAKE_CENTS),
        0
      );
      mistakesCount += dayMistakes.length;
      mistakesCents += dayMistakesCents;

      const participated =
        dayGames.length > 0 ||
        dayMistakes.length > 0 ||
        day.playerIds.includes(playerId);

      if (!participated) return;

      let dayWins = 0;
      let dayCents = 0;
      dayGames.forEach((g) => {
        if (didPlayerWinGame(g, playerId)) dayWins += 1;
        dayCents += Number(g.changes?.[playerId]) || 0;
      });

      rawDayBreakdown.push({
        id: day.id,
        name: day.name,
        date: day.date,
        isActive: day.isActive,
        gamesPlayed: dayGames.length,
        gamesWon: dayWins,
        cents: dayCents,
        mistakesCount: dayMistakes.length,
        mistakesCents: dayMistakesCents,
        _closedAt: day.closedAt
      });
    });

    rawDayBreakdown.sort((a, b) => {
      if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
      const dateCmp = String(b.date || "").localeCompare(String(a.date || ""));
      if (dateCmp !== 0) return dateCmp;
      const closedCmp = String(b._closedAt || "").localeCompare(String(a._closedAt || ""));
      if (closedCmp !== 0) return closedCmp;
      return String(b.id).localeCompare(String(a.id));
    });

    const dayBreakdown = rawDayBreakdown.map(({ _closedAt, ...entry }) => entry);
    const daysPlayed = dayBreakdown.length;

    let bestDay = null;
    let worstDay = null;
    dayBreakdown.forEach((day) => {
      if (day.gamesPlayed <= 0) return;
      if (!bestDay || day.cents > bestDay.cents) {
        bestDay = { id: day.id, name: day.name, cents: day.cents };
      }
      if (!worstDay || day.cents < worstDay.cents) {
        worstDay = { id: day.id, name: day.name, cents: day.cents };
      }
    });

    const gamesPlayed = scopedPlayerGames.length;
    const winRate = calcWinRate(gamesWon, gamesPlayed);
    const avgCentsPerGame = gamesPlayed > 0 ? Math.round(totalCents / gamesPlayed) : 0;

    return {
      playerId,
      scope: resolvedScope,
      gamesPlayed,
      gamesWon,
      gamesLost,
      winRate,
      totalCents,
      avgCentsPerGame,
      bestGameCents,
      worstGameCents,
      mistakesCount,
      mistakesCents,
      daysPlayed,
      bestDay,
      worstDay,
      currentStreak,
      byType,
      options,
      partners,
      bestPartner,
      mostFrequentPartner,
      dayBreakdown
    };
  }

  function computeStandingsRows({
    players = [],
    games = [],
    mistakes = [],
    playerIds = null
  } = {}) {
    const playersList = Array.isArray(players) ? players : [];
    const gamesList = Array.isArray(games) ? games : [];
    const mistakesList = Array.isArray(mistakes) ? mistakes : [];

    const playerNameMap = new Map();
    playersList.forEach((p) => {
      if (p && p.id) playerNameMap.set(p.id, p.name || p.id);
    });

    const includedIds = new Set();
    if (Array.isArray(playerIds) && playerIds.length > 0) {
      playerIds.forEach((id) => {
        if (id) includedIds.add(id);
      });
      gamesList.forEach((game) => {
        if (!game) return;
        if (Array.isArray(game.seats)) {
          game.seats.forEach((id) => { if (id) includedIds.add(id); });
        } else if (game.changes && typeof game.changes === "object") {
          Object.keys(game.changes).forEach((id) => { if (id) includedIds.add(id); });
        }
      });
      mistakesList.forEach((mistake) => {
        if (mistake?.playerId) includedIds.add(mistake.playerId);
      });
    } else {
      playersList.forEach((p) => {
        if (p && p.id) includedIds.add(p.id);
      });
    }

    const rows = Array.from(includedIds).map((playerId) => {
      let gamesPlayed = 0;
      let gamesWon = 0;
      let totalCents = 0;
      const dayIds = new Set();

      gamesList.forEach((game) => {
        if (!playerInGame(game, playerId)) return;
        gamesPlayed += 1;
        if (didPlayerWinGame(game, playerId)) gamesWon += 1;
        totalCents += Number(game.changes?.[playerId]) || 0;
        if (game.dayId) dayIds.add(game.dayId);
      });

      let mistakesCount = 0;
      let mistakesCents = 0;
      mistakesList.forEach((mistake) => {
        if (!mistake || mistake.playerId !== playerId) return;
        mistakesCount += 1;
        mistakesCents += mistake.amountCents ?? DEFAULT_MISTAKE_CENTS;
        if (mistake.dayId) dayIds.add(mistake.dayId);
      });

      return {
        playerId,
        name: playerNameMap.get(playerId) || playerId,
        gamesPlayed,
        gamesWon,
        winRate: calcWinRate(gamesWon, gamesPlayed),
        totalCents,
        mistakesCount,
        mistakesCents,
        daysPlayed: dayIds.size
      };
    });

    rows.sort(
      (a, b) =>
        (b.totalCents - a.totalCents) ||
        (b.gamesPlayed - a.gamesPlayed) ||
        String(a.name).localeCompare(String(b.name), "de")
    );

    return rows;
  }

  return {
    BASE_CENTS,
    BOCK_SERIES_LENGTH,
    DEFAULT_BOCK_RULES,
    SUITS,
    ALLOWED_SUITS,
    LAUFENDE_OPTIONS,
    formatEuro,
    normalizeBockRules,
    normalizeBockState,
    getActiveBockCount,
    detectBockTrigger,
    advanceBockState,
    addManualBock,
    computeTableState,
    nextDealerId,
    calculateSettlement,
    calculateGame,
    computePlayerStats,
    computeStandingsRows
  };
});
