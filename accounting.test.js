const assert = require("node:assert/strict");
const { describe, it } = require("node:test");
const Accounting = require("./accounting.js");

const seats = ["a", "b", "c", "d"];

// Legacy compatibility tests
const ruf = Accounting.calculateGame({
  type: "ruf",
  seats,
  winners: ["a", "b"]
});
assert.deepEqual(ruf.changes, { a: 10, b: 10, c: -10, d: -10 });

const solo = Accounting.calculateGame({
  type: "solo",
  seats,
  soloPlayer: "a",
  result: "won"
});
assert.deepEqual(solo.changes, { a: 30, b: -10, c: -10, d: -10 });

const ramsch = Accounting.calculateGame({
  type: "ramsch",
  seats,
  ramschLoser: "d"
});
assert.deepEqual(ramsch.changes, { a: 10, b: 10, c: 10, d: -30 });

const factors = Accounting.calculateGame({
  type: "wenz",
  seats,
  soloPlayer: "a",
  result: "won",
  laufende: 2,
  klopfen: 1,
  schneiderCount: 1
});
assert.equal(factors.cents, 80);
assert.equal(Object.values(factors.changes).reduce((sum, value) => sum + value, 0), 0);

const multipleSchneider = Accounting.calculateGame({
  type: "ruf",
  seats,
  winners: ["a", "b"],
  schneiderCount: 3
});
assert.equal(multipleSchneider.cents, 40);

const cappedLaufende = Accounting.calculateGame({
  type: "ruf",
  seats,
  winners: ["a", "b"],
  laufende: 7
});
assert.equal(cappedLaufende.cents, 70);

const schneiderBeforeDoubling = Accounting.calculateGame({
  type: "ruf",
  seats,
  winners: ["a", "b"],
  baseCents: 30,
  schneiderCount: 2,
  klopfen: 1
});
assert.equal(schneiderBeforeDoubling.cents, 100);
assert.deepEqual(schneiderBeforeDoubling.changes, { a: 100, b: 100, c: -100, d: -100 });

const configuredBase = Accounting.calculateGame({
  type: "ruf",
  seats,
  winners: ["a", "b"],
  baseCents: 25
});
assert.equal(configuredBase.cents, 25);
assert.deepEqual(configuredBase.changes, { a: 25, b: 25, c: -25, d: -25 });

// New contextual rules tests: Rufspiel caller + partner + suit + knockers + Bock
const rufContextualWon = Accounting.calculateGame({
  type: "ruf",
  seats,
  caller: "a",
  partner: "c",
  suit: "eichel",
  result: "won",
  knockers: ["a", "b"],
  bockCount: 1,
  laufende: 3,
  schneiderCount: 1,
  baseCents: 10
});
// Base 10 + 30 (Laufende) + 10 (Schneider) = 50; *2 *2 (2 knockers) *2 (1 bock) = 400
assert.equal(rufContextualWon.cents, 400);
assert.deepEqual(rufContextualWon.changes, { a: 400, b: -400, c: 400, d: -400 });

const rufContextualLost = Accounting.calculateGame({
  type: "ruf",
  seats,
  caller: "a",
  partner: "c",
  suit: "gras",
  result: "lost",
  isSixtySixty: true,
  baseCents: 10
});
assert.deepEqual(rufContextualLost.changes, { a: -10, b: 10, c: -10, d: 10 });

assert.throws(() => Accounting.calculateGame({
  type: "ruf",
  seats,
  caller: "a",
  partner: "b",
  suit: "herz",
  result: "won"
}), /Herz/);

assert.throws(() => Accounting.calculateGame({
  type: "ruf",
  seats,
  caller: "a",
  partner: "a",
  result: "won"
}), /verschiedene/);

assert.throws(() => Accounting.calculateGame({
  type: "ruf",
  seats,
  caller: "a",
  partner: "b",
  result: "won",
  isSixtySixty: true
}), /60:60/);

// Wenz Laufende capped at 4
const wenzCapped = Accounting.calculateGame({
  type: "wenz",
  seats,
  soloPlayer: "b",
  result: "won",
  baseCents: 30,
  laufende: 6
});
assert.equal(wenzCapped.cents, 70);

// Ramsch with Jungfrau (each Jungfrau doubles!) + Bock + Klopfen
const ramschJungfrau = Accounting.calculateGame({
  type: "ramsch",
  seats,
  ramschLoser: "d",
  jungfrauPlayers: ["a", "b"],
  knockers: ["c"],
  bockCount: 1,
  baseCents: 10,
  laufende: 4, // ignored in Ramsch
  schneiderCount: 2 // ignored in Ramsch
});
// Base 10, doublings = 2 (Jungfrau) + 1 (knocker) + 1 (bock) = 4 => 10 * 16 = 160
assert.equal(ramschJungfrau.cents, 160);
assert.deepEqual(ramschJungfrau.changes, { a: 160, b: 160, c: 160, d: -480 });

assert.throws(() => Accounting.calculateGame({
  type: "ramsch",
  seats,
  ramschLoser: "d",
  jungfrauPlayers: ["d"]
}), /Jungfrau/);

// Automatic Bockrunde detection & progression
const trigger6060 = Accounting.detectBockTrigger({ type: "ruf", isSixtySixty: true, result: "lost" });
assert.equal(trigger6060.triggered, true);
assert.deepEqual(trigger6060.reasons, ["60:60"]);

const triggerLostSolo = Accounting.detectBockTrigger({ type: "solo", result: "lost" });
assert.equal(triggerLostSolo.triggered, true);
assert.deepEqual(triggerLostSolo.reasons, ["Verlorenes Solo"]);

const noTriggerWonSolo = Accounting.detectBockTrigger({ type: "solo", result: "won", schneiderCount: 1 });
assert.equal(noTriggerWonSolo.triggered, false);

// Extend mode progression
let bock = Accounting.normalizeBockState(null);
assert.equal(Accounting.getActiveBockCount(bock), 0);
bock = Accounting.advanceBockState(bock, ["60:60"], { overlapMode: "extend" });
assert.equal(Accounting.getActiveBockCount(bock), 1);
assert.equal(bock.layers[0].remaining, 4);
// Play 1 game without new trigger -> 3 remaining
bock = Accounting.advanceBockState(bock, [], { overlapMode: "extend" });
assert.equal(bock.layers[0].remaining, 3);
// Trigger during active bock -> 3 - 1 + 4 = 6 remaining, still 1 layer (x2)
bock = Accounting.advanceBockState(bock, ["Schwarz"], { overlapMode: "extend" });
assert.equal(Accounting.getActiveBockCount(bock), 1);
assert.equal(bock.layers[0].remaining, 6);

// Stack mode progression (Doppel-Bock x4)
let stackBock = Accounting.advanceBockState(null, ["60:60"], { overlapMode: "stack" });
stackBock = Accounting.advanceBockState(stackBock, ["Verlorenes Solo"], { overlapMode: "stack" });
assert.equal(Accounting.getActiveBockCount(stackBock), 2);
assert.equal(stackBock.layers[0].remaining, 3);
assert.equal(stackBock.layers[1].remaining, 4);

// Dealer & 5-player table rotation
const table4 = Accounting.computeTableState(["a", "b", "c", "d"], "b");
assert.equal(table4.dealerId, "b");
assert.deepEqual(table4.activeSeats, ["a", "b", "c", "d"]);
assert.deepEqual(table4.sittingOut, []);

const table5 = Accounting.computeTableState(["a", "b", "c", "d", "e"], "a");
assert.equal(table5.dealerId, "a");
assert.deepEqual(table5.activeSeats, ["b", "c", "d", "e"]);
assert.deepEqual(table5.sittingOut, ["a"]);

const nextD = Accounting.nextDealerId(["a", "b", "c", "d", "e"], "a");
assert.equal(nextD, "b");
const table5Next = Accounting.computeTableState(["a", "b", "c", "d", "e"], nextD);
assert.deepEqual(table5Next.activeSeats, ["c", "d", "e", "a"]);
assert.deepEqual(table5Next.sittingOut, ["b"]);

// Settlement calculation ("Wer zahlt wem?")
assert.deepEqual(Accounting.calculateSettlement({ a: 0, b: 0, c: 0, d: 0 }), []);

const simpleSettlement = Accounting.calculateSettlement({ a: -140, b: 140, c: -60, d: 60 });
assert.deepEqual(simpleSettlement, [
  { from: "a", to: "b", cents: 140 },
  { from: "c", to: "d", cents: 60 }
]);

const multiSettlement = Accounting.calculateSettlement({ a: -100, b: -50, c: -50, d: 200 });
assert.equal(multiSettlement.length, 3);
const netAfterSettlement = { a: -100, b: -50, c: -50, d: 200 };
multiSettlement.forEach((t) => {
  netAfterSettlement[t.from] += t.cents;
  netAfterSettlement[t.to] -= t.cents;
});
assert.deepEqual(netAfterSettlement, { a: 0, b: 0, c: 0, d: 0 });

// ============================================================================
// Statistics & Aggregation Tests: computePlayerStats & computeStandingsRows
// ============================================================================

const testPlayers = [
  { id: "p1", name: "Anna" },
  { id: "p2", name: "Basti" },
  { id: "p3", name: "Clara" },
  { id: "p4", name: "Dieter" },
  { id: "p5", name: "Eva" }
];

function makeTestDataset() {
  const closedDays = [
    {
      id: "day-1",
      name: "Auftakt",
      date: "2026-01-10",
      closedAt: "2026-01-10T23:00:00.000Z",
      playerIds: ["p1", "p2", "p3", "p4"],
      mistakes: [
        { playerId: "p1", amountCents: 50, createdAt: "2026-01-10T20:10:00.000Z" },
        { playerId: "p2", amountCents: 100, createdAt: "2026-01-10T21:10:00.000Z" }
      ]
    },
    {
      id: "day-2",
      name: "Februar-Runde",
      date: "2026-02-14",
      closedAt: "2026-02-14T22:30:00.000Z",
      playerIds: ["p1", "p2", "p3", "p4", "p5"],
      mistakes: [
        { playerId: "p1", createdAt: "2026-02-14T21:00:00.000Z" } // defaults to 50 cents
      ]
    },
    {
      id: "day-3",
      name: "Zuschauer-Abend",
      date: "2026-02-20",
      closedAt: "2026-02-20T21:00:00.000Z",
      playerIds: ["p1", "p2", "p3", "p4"],
      mistakes: []
    }
  ];

  const currentDay = {
    id: "day-active",
    name: "Heute",
    date: "2026-03-01",
    openedAt: "2026-03-01T19:00:00.000Z",
    playerIds: ["p1", "p2", "p3", "p4"],
    mistakes: [
      { playerId: "p1", amountCents: 50, createdAt: "2026-03-01T19:30:00.000Z" },
      { playerId: "p4", amountCents: 50, createdAt: "2026-03-01T19:45:00.000Z" }
    ]
  };

  // Intentionally mixed chronological order to test createdAt sorting for streaks
  const games = [
    // day-1: Rufspiel p1 (caller) + p2 (partner) WON, suit eichel, p1 knocked, schneider=1, laufende=3
    {
      id: "g1",
      dayId: "day-1",
      createdAt: "2026-01-10T20:00:00.000Z",
      type: "ruf",
      seats: ["p1", "p2", "p3", "p4"],
      caller: "p1",
      partner: "p2",
      suit: "eichel",
      result: "won",
      knockers: ["p1"],
      bockCount: 0,
      laufende: 3,
      schneiderCount: 1,
      isSixtySixty: false,
      triggeredBock: false,
      changes: { p1: 100, p2: 100, p3: -100, p4: -100 },
      winners: ["p1", "p2"]
    },
    // day-1: Rufspiel p2 (caller) + p1 (partner) LOST, suit gras, 60:60, triggeredBock
    {
      id: "g2",
      dayId: "day-1",
      createdAt: "2026-01-10T20:20:00.000Z",
      type: "ruf",
      seats: ["p1", "p2", "p3", "p4"],
      caller: "p2",
      partner: "p1",
      suit: "gras",
      result: "lost",
      knockers: ["p1", "p3"],
      bockCount: 0,
      laufende: 0,
      schneiderCount: 0,
      isSixtySixty: true,
      triggeredBock: true,
      changes: { p1: -40, p2: -40, p3: 40, p4: 40 },
      winners: ["p3", "p4"]
    },
    // day-1: Rufspiel p3 (caller) + p4 (partner) LOST -> p1 is opponent & WON, Bock active
    {
      id: "g3",
      dayId: "day-1",
      createdAt: "2026-01-10T20:40:00.000Z",
      type: "ruf",
      seats: ["p1", "p2", "p3", "p4"],
      caller: "p3",
      partner: "p4",
      suit: "schellen",
      result: "lost",
      knockers: [],
      bockCount: 1,
      laufende: 0,
      schneiderCount: 2, // schwarz
      isSixtySixty: false,
      triggeredBock: true,
      changes: { p1: 60, p2: 60, p3: -60, p4: -60 },
      winners: ["p1", "p2"]
    },
    // day-2: Solo p1 (soloPlayer) WON, suit herz, laufende=5, bockCount=1
    {
      id: "g4",
      dayId: "day-2",
      createdAt: "2026-02-14T20:00:00.000Z",
      type: "solo",
      seats: ["p1", "p2", "p3", "p4"],
      soloPlayer: "p1",
      suit: "herz",
      result: "won",
      knockers: ["p1"],
      bockCount: 1,
      laufende: 5,
      schneiderCount: 0,
      isSixtySixty: false,
      triggeredBock: false,
      changes: { p1: 300, p2: -100, p3: -100, p4: -100 },
      winners: ["p1"]
    },
    // day-2: Solo p3 (soloPlayer) WON -> p1 is defender & LOST, suit eichel (should NOT count in p1 suitCounts)
    {
      id: "g5",
      dayId: "day-2",
      createdAt: "2026-02-14T20:30:00.000Z",
      type: "solo",
      seats: ["p1", "p2", "p3", "p4"],
      soloPlayer: "p3",
      suit: "eichel",
      result: "won",
      knockers: [],
      bockCount: 0,
      laufende: 0,
      schneiderCount: 0,
      isSixtySixty: false,
      triggeredBock: false,
      changes: { p1: -50, p2: -50, p3: 150, p4: -50 },
      winners: ["p3"]
    },
    // day-2: Wenz p1 (soloPlayer) LOST, triggeredBock
    {
      id: "g6",
      dayId: "day-2",
      createdAt: "2026-02-14T21:00:00.000Z",
      type: "wenz",
      seats: ["p1", "p2", "p3", "p4"],
      soloPlayer: "p1",
      suit: null,
      result: "lost",
      knockers: [],
      bockCount: 0,
      laufende: 2,
      schneiderCount: 0,
      isSixtySixty: false,
      triggeredBock: true,
      changes: { p1: -150, p2: 50, p3: 50, p4: 50 },
      winners: ["p2", "p3", "p4"]
    },
    // day-2: Wenz p4 (soloPlayer) LOST -> p1 is defender & WON
    {
      id: "g7",
      dayId: "day-2",
      createdAt: "2026-02-14T21:15:00.000Z",
      type: "wenz",
      seats: ["p1", "p2", "p3", "p4"],
      soloPlayer: "p4",
      suit: null,
      result: "lost",
      knockers: [],
      bockCount: 0,
      laufende: 0,
      schneiderCount: 0,
      isSixtySixty: false,
      triggeredBock: true,
      changes: { p1: 50, p2: 50, p3: 50, p4: -150 },
      winners: ["p1", "p2", "p3"]
    },
    // day-2: Ramsch p1 is ramschLoser (LOST), p2 is jungfrau
    {
      id: "g8",
      dayId: "day-2",
      createdAt: "2026-02-14T21:30:00.000Z",
      type: "ramsch",
      seats: ["p1", "p2", "p3", "p4"],
      ramschLoser: "p1",
      jungfrauPlayers: ["p2"],
      knockers: [],
      bockCount: 0,
      laufende: 0,
      schneiderCount: 0,
      isSixtySixty: false,
      triggeredBock: false,
      changes: { p1: -60, p2: 20, p3: 20, p4: 20 },
      winners: ["p2", "p3", "p4"]
    },
    // day-active: Ramsch p4 is ramschLoser, p1 is jungfrau (WON)
    {
      id: "g9",
      dayId: "day-active",
      createdAt: "2026-03-01T19:15:00.000Z",
      type: "ramsch",
      seats: ["p1", "p2", "p3", "p4"],
      ramschLoser: "p4",
      jungfrauPlayers: ["p1"],
      knockers: [],
      bockCount: 0,
      laufende: 0,
      schneiderCount: 0,
      isSixtySixty: false,
      triggeredBock: false,
      changes: { p1: 40, p2: 40, p3: 40, p4: -120 },
      winners: ["p1", "p2", "p3"]
    },
    // day-active: Rufspiel p1 (caller) + p3 (partner) WON, suit eichel (newer than g9 -> win streak of 2!)
    {
      id: "g10",
      dayId: "day-active",
      createdAt: "2026-03-01T19:40:00.000Z",
      type: "ruf",
      seats: ["p1", "p2", "p3", "p4"],
      caller: "p1",
      partner: "p3",
      suit: "eichel",
      result: "won",
      knockers: [],
      bockCount: 0,
      laufende: 0,
      schneiderCount: 0,
      isSixtySixty: false,
      triggeredBock: false,
      changes: { p1: 120, p2: -120, p3: 120, p4: -120 },
      winners: ["p1", "p3"]
    },
    // day-2: Game without p1 (p5 played instead) -> must be ignored for p1
    {
      id: "g11",
      dayId: "day-2",
      createdAt: "2026-02-14T22:00:00.000Z",
      type: "ruf",
      seats: ["p2", "p3", "p4", "p5"],
      caller: "p5",
      partner: "p2",
      suit: "gras",
      result: "won",
      knockers: [],
      bockCount: 0,
      laufende: 0,
      schneiderCount: 0,
      isSixtySixty: false,
      triggeredBock: false,
      changes: { p2: 30, p3: -30, p4: -30, p5: 30 },
      winners: ["p2", "p5"]
    }
  ];

  return { closedDays, currentDay, games };
}

describe("computePlayerStats", () => {
  it("handles empty state gracefully", () => {
    const stats = Accounting.computePlayerStats({
      playerId: "p1",
      games: [],
      currentDay: null,
      closedDays: [],
      players: testPlayers
    });

    assert.equal(stats.playerId, "p1");
    assert.equal(stats.scope, "all");
    assert.equal(stats.gamesPlayed, 0);
    assert.equal(stats.gamesWon, 0);
    assert.equal(stats.gamesLost, 0);
    assert.equal(stats.winRate, null);
    assert.equal(stats.totalCents, 0);
    assert.equal(stats.avgCentsPerGame, 0);
    assert.equal(stats.bestGameCents, null);
    assert.equal(stats.worstGameCents, null);
    assert.equal(stats.mistakesCount, 0);
    assert.equal(stats.mistakesCents, 0);
    assert.equal(stats.daysPlayed, 0);
    assert.equal(stats.bestDay, null);
    assert.equal(stats.worstDay, null);
    assert.deepEqual(stats.currentStreak, { type: null, count: 0 });
    assert.equal(stats.byType.ruf.played, 0);
    assert.equal(stats.byType.ruf.winRate, null);
    assert.equal(stats.byType.solo.asSoloist.winRate, null);
    assert.equal(stats.byType.ramsch.jungfrauCount, 0);
    assert.equal(stats.options.knockedWinRate, null);
    assert.equal(stats.options.favoriteSuit, null);
    assert.deepEqual(stats.partners, []);
    assert.equal(stats.bestPartner, null);
    assert.equal(stats.mostFrequentPartner, null);
    assert.deepEqual(stats.dayBreakdown, []);
  });

  it("handles scope currentDay when currentDay is null", () => {
    const { closedDays, games } = makeTestDataset();
    const stats = Accounting.computePlayerStats({
      playerId: "p1",
      games,
      currentDay: null,
      closedDays,
      players: testPlayers,
      scope: "currentDay"
    });
    assert.equal(stats.scope, "currentDay");
    assert.equal(stats.gamesPlayed, 0);
    assert.equal(stats.mistakesCount, 0);
    assert.equal(stats.daysPlayed, 0);
  });

  it("computes comprehensive all-time stats across all game types, roles, options, partners, mistakes, and days", () => {
    const { closedDays, currentDay, games } = makeTestDataset();
    const stats = Accounting.computePlayerStats({
      playerId: "p1",
      games,
      currentDay,
      closedDays,
      players: testPlayers,
      scope: "all"
    });

    // p1 participated in g1..g10 (10 games; g11 excluded)
    // Deltas: +100, -40, +60, +300, -50, -150, +50, -60, +40, +120 => sum = +370
    // Wins: g1, g3, g4, g7, g9, g10 (6 wins, 4 losses => 60%)
    assert.equal(stats.gamesPlayed, 10);
    assert.equal(stats.gamesWon, 6);
    assert.equal(stats.gamesLost, 4);
    assert.equal(stats.winRate, 60);
    assert.equal(stats.totalCents, 370);
    assert.equal(stats.avgCentsPerGame, 37);
    assert.equal(stats.bestGameCents, 300);
    assert.equal(stats.worstGameCents, -150);

    // Mistakes: day-1 (50) + day-2 (default 50) + day-active (50) = 3 mistakes, 150 cents
    assert.equal(stats.mistakesCount, 3);
    assert.equal(stats.mistakesCents, 150);

    // Streak: newest games for p1 are g10 (won), g9 (won), g8 (lost) -> won x2
    assert.deepEqual(stats.currentStreak, { type: "won", count: 2 });

    // byType.ruf: g1 (+100 caller won), g2 (-40 partner lost), g3 (+60 opp won), g10 (+120 caller won)
    assert.equal(stats.byType.ruf.played, 4);
    assert.equal(stats.byType.ruf.won, 3);
    assert.equal(stats.byType.ruf.lost, 1);
    assert.equal(stats.byType.ruf.winRate, 75);
    assert.equal(stats.byType.ruf.totalCents, 240);
    assert.equal(stats.byType.ruf.avgCents, 60);
    assert.deepEqual(stats.byType.ruf.asCaller, { played: 2, won: 2, totalCents: 220, winRate: 100 });
    assert.deepEqual(stats.byType.ruf.asPartner, { played: 1, won: 0, totalCents: -40, winRate: 0 });
    assert.deepEqual(stats.byType.ruf.asOpponent, { played: 1, won: 1, totalCents: 60, winRate: 100 });

    // byType.solo: g4 (+300 soloist won), g5 (-50 defender lost)
    assert.equal(stats.byType.solo.played, 2);
    assert.equal(stats.byType.solo.won, 1);
    assert.equal(stats.byType.solo.lost, 1);
    assert.equal(stats.byType.solo.winRate, 50);
    assert.equal(stats.byType.solo.totalCents, 250);
    assert.deepEqual(stats.byType.solo.asSoloist, { played: 1, won: 1, totalCents: 300, winRate: 100 });
    assert.deepEqual(stats.byType.solo.asDefender, { played: 1, won: 0, totalCents: -50, winRate: 0 });

    // byType.wenz: g6 (-150 soloist lost), g7 (+50 defender won)
    assert.equal(stats.byType.wenz.played, 2);
    assert.equal(stats.byType.wenz.won, 1);
    assert.equal(stats.byType.wenz.lost, 1);
    assert.equal(stats.byType.wenz.totalCents, -100);
    assert.deepEqual(stats.byType.wenz.asSoloist, { played: 1, won: 0, totalCents: -150, winRate: 0 });
    assert.deepEqual(stats.byType.wenz.asDefender, { played: 1, won: 1, totalCents: 50, winRate: 100 });

    // byType.ramsch: g8 (-60 lost), g9 (+40 won, jungfrau)
    assert.equal(stats.byType.ramsch.played, 2);
    assert.equal(stats.byType.ramsch.won, 1);
    assert.equal(stats.byType.ramsch.lost, 1);
    assert.equal(stats.byType.ramsch.lostCount, 1);
    assert.equal(stats.byType.ramsch.jungfrauCount, 1);
    assert.equal(stats.byType.ramsch.totalCents, -20);

    // Options
    // Knocked: g1 (+100 won), g2 (-40 lost), g4 (+300 won) => 3 games, 2 won (66.7%), +360 cents
    assert.equal(stats.options.knockedCount, 3);
    assert.equal(stats.options.knockedWon, 2);
    assert.equal(stats.options.knockedWinRate, 66.7);
    assert.equal(stats.options.knockedCents, 360);

    // Bock played: g3 (+60 won), g4 (+300 won) => 2 played, 2 won, +360 cents
    assert.equal(stats.options.bockPlayedCount, 2);
    assert.equal(stats.options.bockWon, 2);
    assert.equal(stats.options.bockCents, 360);

    // Bock triggered: g2, g3, g6, g7 => 4
    assert.equal(stats.options.bockTriggeredCount, 4);

    // Schneider / Schwarz / 60:60 / Laufende
    assert.equal(stats.options.schneiderCount, 1); // g1
    assert.equal(stats.options.schwarzCount, 1); // g3
    assert.equal(stats.options.sixtySixtyCount, 1); // g2
    assert.equal(stats.options.laufendeGamesCount, 3); // g1 (3), g4 (5), g6 (2)
    assert.equal(stats.options.maxLaufende, 5);

    // Suit counts (only caller in ruf: g1 eichel, g10 eichel; soloist in solo: g4 herz)
    assert.deepEqual(stats.options.suitCounts, { eichel: 2, gras: 0, herz: 1, schellen: 0 });
    assert.equal(stats.options.favoriteSuit, "eichel");

    // Partners:
    // p3: g10 (+120, 1 played, 1 won) -> highest totalCents => bestPartner!
    // p2: g1 (+100), g2 (-40) => +60, 2 played, 1 won -> highest played => mostFrequentPartner!
    assert.equal(stats.partners.length, 2);
    assert.deepEqual(stats.partners[0], { partnerId: "p3", played: 1, won: 1, winRate: 100, totalCents: 120 });
    assert.deepEqual(stats.partners[1], { partnerId: "p2", played: 2, won: 1, winRate: 50, totalCents: 60 });
    assert.equal(stats.bestPartner.partnerId, "p3");
    assert.equal(stats.mostFrequentPartner.partnerId, "p2");

    // Days: day-active (active, +160), day-3 (in playerIds, 0 games), day-2 (+90), day-1 (+120)
    assert.equal(stats.daysPlayed, 4);
    assert.deepEqual(
      stats.dayBreakdown.map((d) => d.id),
      ["day-active", "day-3", "day-2", "day-1"]
    );
    assert.equal(stats.dayBreakdown[0].isActive, true);
    assert.equal(stats.dayBreakdown[0].cents, 160);
    assert.equal(stats.dayBreakdown[1].gamesPlayed, 0);
    // bestDay = day-active (+160), worstDay = day-2 (+90) (day-3 has 0 games)
    assert.deepEqual(stats.bestDay, { id: "day-active", name: "Heute", cents: 160 });
    assert.deepEqual(stats.worstDay, { id: "day-2", name: "Februar-Runde", cents: 90 });
  });

  it("filters accurately by scope: currentDay and specific dayId", () => {
    const { closedDays, currentDay, games } = makeTestDataset();

    const activeStats = Accounting.computePlayerStats({
      playerId: "p1",
      games,
      currentDay,
      closedDays,
      players: testPlayers,
      scope: "currentDay"
    });
    assert.equal(activeStats.scope, "currentDay");
    assert.equal(activeStats.gamesPlayed, 2); // g9, g10
    assert.equal(activeStats.gamesWon, 2);
    assert.equal(activeStats.winRate, 100);
    assert.equal(activeStats.totalCents, 160);
    assert.equal(activeStats.mistakesCount, 1);
    assert.equal(activeStats.mistakesCents, 50);
    assert.equal(activeStats.daysPlayed, 1);
    assert.equal(activeStats.dayBreakdown[0].id, "day-active");

    const day1Stats = Accounting.computePlayerStats({
      playerId: "p1",
      games,
      currentDay,
      closedDays,
      players: testPlayers,
      scope: "day-1"
    });
    assert.equal(day1Stats.scope, "day-1");
    assert.equal(day1Stats.gamesPlayed, 3); // g1, g2, g3
    assert.equal(day1Stats.totalCents, 120);
    assert.equal(day1Stats.mistakesCount, 1);
    assert.equal(day1Stats.mistakesCents, 50);
    assert.equal(day1Stats.daysPlayed, 1);
    assert.equal(day1Stats.dayBreakdown[0].id, "day-1");
    assert.deepEqual(day1Stats.currentStreak, { type: "won", count: 1 }); // g3 won, g2 lost
  });

  it("supports losing streak and legacy games without seats array", () => {
    const legacyGames = [
      {
        id: "lg1",
        dayId: "d1",
        createdAt: "2026-01-01T10:00:00.000Z",
        type: "ruf",
        changes: { p1: 50, p2: 50, p3: -50, p4: -50 }
      },
      {
        id: "lg2",
        dayId: "d1",
        createdAt: "2026-01-01T11:00:00.000Z",
        type: "ruf",
        changes: { p1: -20, p2: -20, p3: 20, p4: 20 }
      },
      {
        id: "lg3",
        dayId: "d1",
        createdAt: "2026-01-01T12:00:00.000Z",
        type: "ruf",
        changes: { p1: -30, p2: -30, p3: 30, p4: 30 }
      }
    ];
    const stats = Accounting.computePlayerStats({
      playerId: "p1",
      games: legacyGames,
      players: testPlayers
    });
    assert.equal(stats.gamesPlayed, 3);
    assert.equal(stats.gamesWon, 1);
    assert.equal(stats.gamesLost, 2);
    assert.equal(stats.totalCents, 0);
    assert.deepEqual(stats.currentStreak, { type: "lost", count: 2 });
    assert.equal(stats.byType.ruf.asCaller.played, 0);
  });
});

describe("computeStandingsRows", () => {
  it("returns empty array for empty inputs", () => {
    assert.deepEqual(Accounting.computeStandingsRows(), []);
    assert.deepEqual(Accounting.computeStandingsRows({ players: [], games: [], mistakes: [] }), []);
  });

  it("computes and sorts standings across all players when playerIds is omitted", () => {
    const { games } = makeTestDataset();
    const mistakes = [
      { playerId: "p1", amountCents: 50 },
      { playerId: "p1", amountCents: 50 },
      { playerId: "p2", amountCents: 100 },
      { playerId: "p4", amountCents: 50 }
    ];

    const rows = Accounting.computeStandingsRows({
      players: testPlayers,
      games,
      mistakes
    });

    assert.equal(rows.length, 5);
    // p1: +370, 10 games, 6 wins (60%), 2 mistakes (100c), 3 days (day-1, day-2, day-active)
    assert.deepEqual(rows[0], {
      playerId: "p1",
      name: "Anna",
      gamesPlayed: 10,
      gamesWon: 6,
      winRate: 60,
      totalCents: 370,
      mistakesCount: 2,
      mistakesCents: 100,
      daysPlayed: 3
    });

    // Verify descending totalCents order
    for (let i = 1; i < rows.length; i += 1) {
      assert.ok(rows[i - 1].totalCents >= rows[i].totalCents);
    }

    // p5 played only g11 (+30, 1 game, 1 win, 1 day)
    const evaRow = rows.find((r) => r.playerId === "p5");
    assert.deepEqual(evaRow, {
      playerId: "p5",
      name: "Eva",
      gamesPlayed: 1,
      gamesWon: 1,
      winRate: 100,
      totalCents: 30,
      mistakesCount: 0,
      mistakesCents: 0,
      daysPlayed: 1
    });
  });

  it("respects playerIds filter while still including players from games or mistakes, and tie-breaks by gamesPlayed then name", () => {
    const rows = Accounting.computeStandingsRows({
      players: [
        { id: "p1", name: "Zoe" },
        { id: "p2", name: "Anton" },
        { id: "p3", name: "Berta" },
        { id: "p4", name: "Chris" },
        { id: "p5", name: "Dora" }
      ],
      playerIds: ["p1", "p2"],
      games: [
        {
          id: "gx",
          dayId: "d1",
          type: "ruf",
          seats: ["p1", "p2", "p3", "p4"],
          changes: { p1: 0, p2: 0, p3: 0, p4: 0 },
          winners: []
        }
      ],
      mistakes: [
        { playerId: "p5", amountCents: 50, dayId: "d1" }
      ]
    });

    // All 5 are included: p1,p2 from playerIds; p3,p4 from games; p5 from mistakes
    assert.equal(rows.length, 5);
    // All have totalCents = 0.
    // p1..p4 have gamesPlayed = 1, p5 has gamesPlayed = 0.
    // Among p1..p4, sorted by name asc: Anton (p2), Berta (p3), Chris (p4), Zoe (p1), then Dora (p5).
    assert.deepEqual(
      rows.map((r) => r.playerId),
      ["p2", "p3", "p4", "p1", "p5"]
    );
    assert.equal(rows[4].mistakesCount, 1);
    assert.equal(rows[4].mistakesCents, 50);
    assert.equal(rows[4].winRate, null);
    assert.equal(rows[4].daysPlayed, 1);
  });
});

console.log("Accounting tests passed");
