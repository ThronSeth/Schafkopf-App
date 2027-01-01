const assert = require("node:assert/strict");
const Accounting = require("./accounting.js");

const seats = ["a", "b", "c", "d"];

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

console.log("Accounting tests passed");
