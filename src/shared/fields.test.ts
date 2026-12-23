import { expect, test } from "bun:test";
import { addDays } from "./dates";
import { date, optionalDate, optionalText, optionalTime, pastDate, pastOptionalDate } from "./fields";

const messages = (result: { error?: { issues: { message: string }[] } }) => result.error?.issues.map((i) => i.message);
const future = addDays(new Date().toISOString().slice(0, 10), 30);

test("an empty optional field is stored as null", () => {
  for (const field of [optionalDate, pastOptionalDate, optionalTime, optionalText(5)]) {
    expect(field.parse("")).toBeNull();
    expect(field.parse(null)).toBeNull();
  }
  expect(date.safeParse("").success).toBe(false);
  expect(pastDate.safeParse("").success).toBe(false);
});

test("only the past-only dates refuse a future day", () => {
  expect(date.parse(future)).toBe(future);
  expect(optionalDate.parse(future)).toBe(future);
  for (const field of [pastDate, pastOptionalDate]) {
    expect(field.parse("2024-02-29")).toBe("2024-02-29");
    expect(messages(field.safeParse(future))).toEqual(["Can't be in the future"]);
  }
});

test("a date that does not exist is reported once, as invalid", () => {
  for (const field of [date, optionalDate, pastDate, pastOptionalDate]) {
    expect(messages(field.safeParse("9999-02-30"))).toEqual(["Use a valid date"]);
  }
});

test("a time is a 24-hour clock time", () => {
  expect(optionalTime.parse("09:30")).toBe("09:30");
  expect(messages(optionalTime.safeParse("24:00"))).toEqual(["Use a valid time"]);
});

test("optional text is trimmed, limited and checked only when present", () => {
  const word = optionalText(5, [(s) => /^\w+$/.test(s), "One word"]);
  expect(word.parse("  abc ")).toBe("abc");
  expect(word.parse("   ")).toBeNull();
  expect(messages(word.safeParse("a b"))).toEqual(["One word"]);
  expect(word.safeParse("abcdef").success).toBe(false);
});
