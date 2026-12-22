import { z } from "zod";
import { isClockTime, isFutureDate, isIsoDate } from "./dates";

// The form fields that records share. An empty text, date or time field is
// stored as null. This imports only dates.ts, so any shared module can use it.

const NOT_A_DATE = "Use a valid date";
const FUTURE = "Can't be in the future";
const emptyOrDate = z.string().refine((s) => s === "" || isIsoDate(s), NOT_A_DATE);
// An invalid date is reported as invalid only, not as a future one too.
const notFuture = (s: string) => !isIsoDate(s) || !isFutureDate(s);
const emptyToNull = (s: string) => s || null;

export const date = z.string().refine(isIsoDate, NOT_A_DATE);
export const optionalDate = emptyOrDate.transform(emptyToNull).nullable();

/**
 * A day that has already happened. The forms refuse anything after the user's
 * local today first, so the bound here catches direct API calls.
 */
export const pastDate = date.refine(notFuture, FUTURE);
export const pastOptionalDate = emptyOrDate.refine(notFuture, FUTURE).transform(emptyToNull).nullable();

/** A clock time, "HH:MM". */
export const optionalTime = z
  .string()
  .refine((s) => s === "" || isClockTime(s), "Use a valid time")
  .transform(emptyToNull)
  .nullable();

/** Trimmed text of at most `max` characters; text that is not empty must also pass `valid`, a check and its message. */
export const optionalText = (max: number, valid?: [(s: string) => boolean, string]) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((s) => s === "" || !valid || valid[0](s), valid?.[1])
    .transform(emptyToNull)
    .nullable();
