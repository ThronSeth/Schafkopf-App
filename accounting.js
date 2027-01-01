(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.SchafkopfAccounting = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const BASE_CENTS = 10;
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
    calculateGame
  };
});
