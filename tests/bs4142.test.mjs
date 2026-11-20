import { test } from "node:test";
import assert from "node:assert/strict";
import { atmosphericRate, onTimeCorrection, referenceMinutes } from "../src/client/bs4142.mjs";

test("reference time intervals are 1 h by day and 15 min at night", () => {
  assert.equal(referenceMinutes("day"), 60);
  assert.equal(referenceMinutes("night"), 15);
});

test("a source running the whole reference period has no on-time correction", () => {
  assert.equal(onTimeCorrection("day", 60), 0);
  assert.equal(onTimeCorrection("night", 15), 0);
  // An hour of night-time running is still the whole 15 min reference period (the old code gave -11.8 dB).
  assert.equal(onTimeCorrection("night", 60), 0);
});

test("part-time running is corrected by 10 lg(on-time / reference)", () => {
  assert.ok(Math.abs(onTimeCorrection("day", 30) - -3.0103) < 1e-3);
  assert.ok(Math.abs(onTimeCorrection("night", 7.5) - -3.0103) < 1e-3);
});

test("absorption follows ISO 9613-2 Table 2 at 10 °C, 70 % RH", () => {
  assert.deepEqual(atmosphericRate.map((a) => Math.round(a * 1e4) / 10), [0.1, 0.4, 1, 1.9, 3.7, 9.7, 32.8, 117]);
});
