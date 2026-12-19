import { test } from "node:test";
import assert from "node:assert/strict";
import { count, solvedTotal, countMilestones } from "../js/analytics.js";

test("solvedTotal adds course and practice solves", () => {
  assert.equal(solvedTotal({ course: { solved: { 0: 10, 3: 5 } }, practice: { solved: 2 } }), 4);
});

test("countMilestones sends each crossed milestone once", () => {
  const sent = [];
  globalThis.goatcounter = { count: (e) => sent.push(e) };
  assert.deepEqual(countMilestones(0, 1), [1]);
  assert.deepEqual(countMilestones(1, 2), []);
  assert.deepEqual(countMilestones(4, 5), [5]);
  assert.deepEqual(countMilestones(5, 9), []);
  assert.deepEqual(sent, [
    { path: "solved-1", event: true },
    { path: "solved-5", event: true },
  ]);
  delete globalThis.goatcounter;
});

test("count does nothing when the counter isn't loaded", () => {
  assert.doesNotThrow(() => count("export"));
});
