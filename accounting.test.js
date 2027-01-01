const assert = require("node:assert/strict");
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

console.log("Accounting tests passed");
