import assert from "node:assert/strict";
import test from "node:test";
import { siteClockLabel } from "./site-clock";

test("shows the configured site time and offset, including fractional offsets and DST", () => {
  const instant = new Date("2026-07-01T12:30:00Z");
  assert.equal(siteClockLabel(instant, "Africa/Accra"), "12:30 · UTC+0");
  assert.equal(siteClockLabel(instant, "Asia/Kolkata"), "18:00 · UTC+5:30");
  assert.equal(siteClockLabel(instant, "Europe/London"), "13:30 · UTC+1");
  assert.equal(siteClockLabel(new Date("2026-01-01T12:30:00Z"), "Europe/London"), "12:30 · UTC+0");
  assert.equal(siteClockLabel(instant, "America/New_York"), "08:30 · UTC-4");
});

test("invalid timezone or instant is reported as unavailable", () => {
  assert.equal(siteClockLabel(new Date(), "Invalid/Zone"), null);
  assert.equal(siteClockLabel(new Date(NaN), "Africa/Accra"), null);
});
