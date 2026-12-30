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
  schneider: true
});
assert.equal(factors.cents, 120);
assert.equal(Object.values(factors.changes).reduce((sum, value) => sum + value, 0), 0);

const configuredBase = Accounting.calculateGame({
  type: "ruf",
  seats,
  winners: ["a", "b"],
  baseCents: 25
});
assert.equal(configuredBase.cents, 25);
assert.deepEqual(configuredBase.changes, { a: 25, b: 25, c: -25, d: -25 });

console.log("Accounting tests passed");
