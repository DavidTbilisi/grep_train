import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDeepLink } from "../js/deep-link.js";
import { LEVELS } from "../js/game-data.js";

test("a known skill opens focused practice", () => {
  assert.deepEqual(parseDeepLink("?skill=grep-i"), { mode: "practice", skill: "grep-i" });
});

test("a known incident opens that incident", () => {
  assert.deepEqual(parseDeepLink("?incident=break-in"), { mode: "incident", incident: "break-in" });
});

test("course level N starts at the first challenge of that level", () => {
  assert.deepEqual(parseDeepLink("?mode=course"), { mode: "course", index: 0 });
  assert.deepEqual(parseDeepLink("?mode=course&level=1"), { mode: "course", index: 0 });
  const level4 = LEVELS[0].challenges.length + LEVELS[1].challenges.length + LEVELS[2].challenges.length;
  assert.deepEqual(parseDeepLink("?mode=course&level=4"), { mode: "course", index: level4 });
});

test("unknown or malformed links fall back to the menu", () => {
  for (const search of ["", "?skill=nope", "?skill=", "?incident=nope", "?mode=course&level=0",
    `?mode=course&level=${LEVELS.length + 1}`, "?mode=course&level=2.5", "?mode=course&level=x", "?mode=practice", "?foo=1"]) {
    assert.equal(parseDeepLink(search), null, search);
  }
});
