import { expect, it } from "vitest";
import { monthOf, weekOf } from "../../src/utils/periods.ts";

const at = (iso: string) => new Date(iso);
const days = (p: { start: Date; end: Date }) => [p.start.toISOString(), p.end.toISOString()];

it("weeks run from Monday 00:00 UTC", () => {
  const week = ["2026-12-21T00:00:00.000Z", "2026-12-28T00:00:00.000Z"];
  for (const inside of ["2026-12-21T00:00:00Z", "2026-12-24T12:00:00Z", "2026-12-27T23:59:59.999Z"]) {
    expect(days(weekOf(at(inside)))).toEqual(week);
  }
  expect(days(weekOf(at("2026-12-28T00:00:00Z")))[0]).toBe("2026-12-28T00:00:00.000Z");
  // Monday morning in India is still Sunday in UTC.
  expect(days(weekOf(at("2026-12-28T04:00:00+05:30")))).toEqual(week);
  expect(days(weekOf(at("2027-01-01T10:00:00Z")))).toEqual(["2026-12-28T00:00:00.000Z", "2027-01-04T00:00:00.000Z"]);
});

it("months run from the first day 00:00 UTC, also in leap years and at the end of the year", () => {
  expect(days(monthOf(at("2028-02-29T23:59:59.999Z")))).toEqual(["2028-02-01T00:00:00.000Z", "2028-03-01T00:00:00.000Z"]);
  expect(days(monthOf(at("2026-12-31T23:59:59Z")))).toEqual(["2026-12-01T00:00:00.000Z", "2027-01-01T00:00:00.000Z"]);
  expect(monthOf(at("2027-01-01T00:00:00Z")).name).not.toBe(monthOf(at("2026-12-31T23:59:59Z")).name);
});
