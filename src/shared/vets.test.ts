import { expect, test } from "bun:test";
import { isEmail, isPhone, matchPrintedVet, telHref, vetInput, vetLabel } from "./vets";

const blank = { name: "Dr. Okafor", clinic: "", phone: "", email: "", address: "", website: "", notes: "" };
const fields = (input: object) => (vetInput.safeParse(input).error?.issues ?? []).map((i) => i.path.join("."));

test("only the name is required, and blank details are stored as null", () => {
  expect(vetInput.parse({ ...blank, name: "  Dr. Okafor " })).toEqual({
    name: "Dr. Okafor",
    clinic: null,
    phone: null,
    email: null,
    address: null,
    website: null,
    notes: null,
  });
  expect(fields({ ...blank, name: "  " })).toEqual(["name"]);
  expect(fields({ ...blank, name: "x".repeat(121) })).toEqual(["name"]);
});

test("details are trimmed and kept as typed", () => {
  expect(
    vetInput.parse({
      name: "Dr. Okafor",
      clinic: " Northside Animal Hospital ",
      phone: " +1 (555) 010-0199 x12 ",
      email: " front.desk@northside.example ",
      address: "12 Elm Street\nSpringfield",
      website: "https://northside.example/",
      notes: "Closed Sundays",
    }),
  ).toEqual({
    name: "Dr. Okafor",
    clinic: "Northside Animal Hospital",
    phone: "+1 (555) 010-0199 x12",
    email: "front.desk@northside.example",
    address: "12 Elm Street\nSpringfield",
    website: "https://northside.example/",
    notes: "Closed Sundays",
  });
});

test("each detail has a length limit", () => {
  expect(fields({ ...blank, clinic: "x".repeat(121) })).toEqual(["clinic"]);
  expect(fields({ ...blank, address: "x".repeat(301) })).toEqual(["address"]);
  expect(fields({ ...blank, notes: "x".repeat(2001) })).toEqual(["notes"]);
  expect(fields({ ...blank, phone: "5".repeat(41) })).toEqual(["phone"]);
  expect(fields({ ...blank, email: `${"x".repeat(250)}@a.io` })).toEqual(["email"]);
});

test("a phone needs digits and only the punctuation numbers are written with", () => {
  for (const ok of ["555 010 0199", "+44 20 7946 0958", "(555) 010-0199", "555.010.0199", "020/7946 0958", "112"]) {
    expect(isPhone(ok)).toBe(true);
  }
  for (const ok of ["555-0199 x12", "555-0199 ext. 12", "555-0199 EXT 12", "555-0199x12"])
    expect(isPhone(ok)).toBe(true);
  for (const bad of ["call the desk", "55", "555-0199 or 555-0100", "+", "555 0199 x", "x12", "5+55 0199"]) {
    expect(isPhone(bad)).toBe(false);
  }
  expect(fields({ ...blank, phone: "ask at reception" })).toEqual(["phone"]);
});

test("an email is one address with a domain", () => {
  for (const ok of ["desk@northside.example", "a.b+c@sub.vets.co.uk"]) expect(isEmail(ok)).toBe(true);
  for (const bad of ["desk", "desk@northside", "desk@.example", "a@b.example, c@d.example", "a b@c.example", "@c.io"]) {
    expect(isEmail(bad)).toBe(false);
  }
  expect(fields({ ...blank, email: "desk@northside" })).toEqual(["email"]);
});

test("a website is a full http(s) address", () => {
  expect(fields({ ...blank, website: "northside.example" })).toEqual(["website"]);
  expect(fields({ ...blank, website: "javascript:alert(1)" })).toEqual(["website"]);
  expect(fields({ ...blank, website: "http://northside.example" })).toEqual([]);
});

test("a phone link keeps the digits, a leading plus and the extension", () => {
  expect(telHref("+1 (555) 010-0199")).toBe("tel:+15550100199");
  expect(telHref("555.010.0199")).toBe("tel:5550100199");
  expect(telHref("555-0199 ext. 12")).toBe("tel:5550199;ext=12");
  expect(telHref("555-0199x7")).toBe("tel:5550199;ext=7");
});

test("a vet is named with its clinic when it has one", () => {
  expect(vetLabel({ name: "Dr. Okafor", clinic: "Northside Animal Hospital" })).toBe(
    "Dr. Okafor · Northside Animal Hospital",
  );
  expect(vetLabel({ name: "Northside Animal Hospital", clinic: null })).toBe("Northside Animal Hospital");
});

const SAVED = [
  { id: 1, name: "Dr. Okafor", clinic: "Northside Animal Hospital" },
  { id: 2, name: "Dr. Lee", clinic: "Northside Animal Hospital" },
  { id: 3, name: "Dr. Lee", clinic: "Eastside Vets" },
  { id: 4, name: "Dr. Haddad", clinic: null },
  { id: 5, name: "Riverbend Veterinary Clinic", clinic: null },
  { id: 6, name: "Dr. Moreau", clinic: "Hillcrest Vets" },
];
const matched = (vet: string | null, clinic: string | null) => matchPrintedVet({ vet, clinic }, SAVED).map((v) => v.id);

test("a printed vet matches a saved vet by name, ignoring case and punctuation", () => {
  expect(matched("Dr. Okafor", null)).toEqual([1]);
  expect(matched("DR OKAFOR", null)).toEqual([1]);
  expect(matched("  dr.okafor, ", null)).toEqual([1]);
  expect(matched("Dr. Haddad", "Any Clinic")).toEqual([4]);
  // Not the same name: nothing is guessed from a part of it.
  expect(matched("Okafor", null)).toEqual([]);
  expect(matched("Dr. Okafor-Smith", null)).toEqual([]);
});

test("a printed clinic tells apart saved vets with the same name, and rules out a vet at another clinic", () => {
  expect(matched("Dr. Lee", null)).toEqual([2, 3]);
  expect(matched("Dr. Lee", "EASTSIDE VETS.")).toEqual([3]);
  expect(matched("Dr. Lee", "Westside Vets")).toEqual([]);
  expect(matched("Dr. Okafor", "Eastside Vets")).toEqual([]);
});

test("with no vet printed, the clinic matches saved vets at it or named after it", () => {
  expect(matched(null, "hillcrest vets")).toEqual([6]);
  expect(matched(null, "Riverbend Veterinary Clinic")).toEqual([5]);
  expect(matched(null, "Northside Animal Hospital")).toEqual([1, 2]);
  expect(matched(null, "Lakeside Vets")).toEqual([]);
  // A vet printed without a clinic is never matched to a practice by its name.
  expect(matched("Riverbend Veterinary Clinic", null)).toEqual([5]);
  expect(matched("Hillcrest Vets", null)).toEqual([]);
});

test("nothing printed, or only punctuation, matches nothing", () => {
  expect(matched(null, null)).toEqual([]);
  expect(matched(" ", "—")).toEqual([]);
  expect(matchPrintedVet({ vet: "-", clinic: null }, [{ id: 9, name: "-", clinic: "." }])).toEqual([]);
});
