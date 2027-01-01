(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.SchafkopfAccounting = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const BASE_CENTS = 10;

  function formatEuro(cents) {
    const sign = cents < 0 ? "-" : "";
    const absolute = Math.abs(cents);
    return `${sign}${Math.floor(absolute / 100)},${String(absolute % 100).padStart(2, "0")} €`;
  }

  function calculateGame(input) {
    const laufende = Math.min(6, Math.max(0, Number.parseInt(input.laufende || 0, 10) || 0));
    const schneiderCount = Math.max(0, Number.parseInt(input.schneiderCount || 0, 10) || 0);
    const baseCents = Math.max(1, Number.parseInt(input.baseCents || BASE_CENTS, 10) || BASE_CENTS);
    let cents = baseCents + laufende * BASE_CENTS;
    cents += schneiderCount * BASE_CENTS;
    const klopfen = input.klopfen === true
      ? 1
      : Math.max(0, Number.parseInt(input.klopfen || 0, 10) || 0);
    for (let index = 0; index < klopfen; index += 1) cents *= 2;

    const seats = input.seats;
    if (!seats || seats.length !== 4 || new Set(seats).size !== 4) {
      throw new Error("Für ein Spiel werden genau vier verschiedene Spieler benötigt.");
    }

    const changes = Object.fromEntries(seats.map((id) => [id, 0]));

    if (input.type === "ruf") {
      if (!Array.isArray(input.winners) || input.winners.length !== 2) {
        throw new Error("Beim Rufspiel müssen genau zwei Gewinner ausgewählt werden.");
      }
      if (new Set(input.winners).size !== 2 || input.winners.some((id) => !seats.includes(id))) {
        throw new Error("Die Gewinner müssen vier verschiedene Sitzplätze verwenden.");
      }
      input.winners.forEach((id) => { changes[id] += cents; });
      seats.filter((id) => !input.winners.includes(id)).forEach((id) => { changes[id] -= cents; });
    } else if (input.type === "solo" || input.type === "wenz") {
      if (!seats.includes(input.soloPlayer)) {
        throw new Error("Der Alleinspieler muss an der Runde teilnehmen.");
      }
      const soloWon = input.result === "won";
      changes[input.soloPlayer] += soloWon ? cents * 3 : -cents * 3;
      seats.filter((id) => id !== input.soloPlayer).forEach((id) => {
        changes[id] += soloWon ? -cents : cents;
      });
    } else if (input.type === "ramsch") {
      if (!seats.includes(input.ramschLoser)) {
        throw new Error("Der Ramsch-Verlierer muss an der Runde teilnehmen.");
      }
      changes[input.ramschLoser] -= cents * 3;
      seats.filter((id) => id !== input.ramschLoser).forEach((id) => {
        changes[id] += cents;
      });
    } else {
      throw new Error("Unbekannte Spielart.");
    }

    const total = Object.values(changes).reduce((sum, value) => sum + value, 0);
    if (total !== 0) throw new Error("Die Abrechnung ergibt keine Summe von 0 Cent.");
    return { cents, changes };
  }

  return { BASE_CENTS, formatEuro, calculateGame };
});
