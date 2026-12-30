// Fills a local dev server (`bun run dev`) with sample pets for trying the UI.
// Usage: bun run seed:dev [base URL, default http://localhost:3000]

import { deflateSync } from "node:zlib";
import { addDays, localToday } from "../src/shared/dates";

const base = process.argv[2] ?? "http://localhost:3000";

async function call<T>(path: string, method: string, body?: unknown): Promise<T> {
  const init: RequestInit =
    body instanceof FormData
      ? { method, body }
      : { method, body: JSON.stringify(body), headers: { "Content-Type": "application/json" } };
  const res = await fetch(new URL(`/api${path}`, base), init);
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
  return res.json() as Promise<T>;
}

/** A small PNG with a diagonal gradient between two colours, encoded by hand. */
function gradientPng(
  size: number,
  from: [number, number, number],
  to: [number, number, number],
): Uint8Array<ArrayBuffer> {
  const raw = new Uint8Array(size * (size * 3 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0; // no filter
    for (let x = 0; x < size; x++) {
      const t = (x + y) / (2 * size - 2);
      for (let c = 0; c < 3; c++) raw[y * (size * 3 + 1) + 1 + x * 3 + c] = from[c]! + (to[c]! - from[c]!) * t;
    }
  }
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(new TextEncoder().encode(type), 4);
    out.set(data, 8);
    view.setUint32(8 + data.length, Bun.hash.crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const header = new Uint8Array(13);
  new DataView(header.buffer).setUint32(0, size);
  new DataView(header.buffer).setUint32(4, size);
  header.set([8, 2, 0, 0, 0], 8); // 8-bit RGB
  return Buffer.concat([
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", new Uint8Array()),
  ]);
}

const registries = await call<{ id: number; name: string }[]>("/chip-registries", "GET");
const registry = (name: string) => registries.find((r) => r.name === name)?.id ?? null;

// One vet with contact details (the phone number is from the fictional 555-01xx range).
const northside = (
  await call<{ id: number }>("/vets", "POST", {
    name: "Dr. Okafor",
    clinic: "Northside Animal Hospital",
    phone: "(555) 010-0142",
    email: "frontdesk@northside.example",
    address: "1200 Northside Avenue\nSpringfield",
    website: "https://northside.example",
    notes: "Open Monday to Saturday. Out of hours: (555) 010-0199.",
  })
).id;

const blank = {
  breed: null,
  sex: "unknown",
  reproductive: "unknown",
  dob: null,
  dobEstimated: false,
  coatColor: null,
  eyeColor: null,
  microchip: null,
  chipRegistryId: null,
  photoFileId: null,
  vetId: null,
  notes: null,
  deceasedOn: null,
};

const pets = [
  {
    ...blank,
    name: "Miso",
    species: "cat",
    breed: "Domestic shorthair",
    sex: "female",
    reproductive: "altered",
    dob: "2014-03-15",
    coatColor: "Calico",
    eyeColor: "Green",
    microchip: "985112345678903",
    chipRegistryId: registry("HomeAgain"),
    vetId: northside,
    photoFileId: await upload(gradientPng(320, [217, 119, 6], [30, 27, 75]), "miso.png"),
    notes: "Hyperthyroid since 2023. Eats a renal diet.\nHates the carrier; spray Feliway 15 minutes before vet trips.",
  },
  {
    ...blank,
    name: "Sir Reginald Fluffington the Third",
    species: "cat",
    breed: "Maine Coon",
    sex: "male",
    reproductive: "altered",
    dob: "2020-06-01",
    dobEstimated: true,
    coatColor: "Brown tabby",
    eyeColor: "Amber",
    photoFileId: await upload(gradientPng(320, [120, 72, 40], [12, 74, 110]), "reggie.png"),
  },
  {
    ...blank,
    name: "Biscuit",
    species: "dog",
    breed: "Beagle",
    sex: "male",
    reproductive: "intact",
    dob: "2025-09-20",
    microchip: "900215004123456",
    chipRegistryId: registry("AKC Reunite"),
    photoFileId: await upload(gradientPng(320, [250, 204, 21], [190, 24, 93]), "biscuit.png"),
  },
  {
    ...blank,
    name: "Pepper",
    species: "cat",
    sex: "female",
    reproductive: "altered",
    dob: "2005-05-05",
    deceasedOn: "2022-01-12",
    coatColor: "Black",
  },
];

for (const pet of pets) {
  const created = await call<{ id: number; name: string }>("/pets", "POST", pet);
  console.log(`Added ${created.name} (#${created.id})`);
}

// Three years of history for the first two pets: monthly weigh-ins, a few vet
// visits and home exams. Dates are relative to today.
const daysAgo = (n: number) => addDays(localToday(), -n);
const ids = await call<{ id: number; name: string }[]>("/pets", "GET");
const idOf = (name: string) => ids.find((p) => p.name === name)!.id;

const history: [string, number, number][] = [
  // name, starting grams, grams per month (Miso is slowly losing weight)
  ["Miso", 4900, -25],
  ["Sir Reginald Fluffington the Third", 7240, 15],
];
for (const [name, start, perMonth] of history) {
  const petId = idOf(name);
  for (let month = 36; month >= 1; month--) {
    const value = start + perMonth * (36 - month) + Math.round(Math.sin(month) * 40);
    await call(`/pets/${petId}/measurements`, "POST", { date: daysAgo(month * 30 + 3), kind: "weight", value });
  }
}

const misoId = idOf("Miso");
const visits = [
  {
    kind: "vet",
    date: daysAgo(200),
    vetId: northside,
    reason: "Senior wellness exam",
    notes: "Mild dental tartar. T4 at top of range; recheck in 6 months.\nBlood pressure 150 systolic.",
    vitals: { weight: 4120, temperature: 38.6, heart_rate: 196, respiratory_rate: 28, body_condition: 5 },
  },
  {
    kind: "home",
    date: daysAgo(45),
    vetId: null,
    reason: "Weekly check",
    notes: "Eating well, drinking a little more than usual.",
    vitals: { weight: 4050, respiratory_rate: 24 },
  },
  {
    kind: "vet",
    date: daysAgo(12),
    vetId: northside,
    reason: "Thyroid recheck",
    notes: "Weight down 70 g since spring. Started methimazole 2.5 mg twice daily.",
    vitals: { weight: 3980, temperature: 38.9, heart_rate: 210, body_condition: 4 },
  },
];
/** A minimal one-page PDF showing a line of text. */
function pdf(text: string): Uint8Array<ArrayBuffer> {
  const stream = `BT /F1 18 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets = objects.map((object, i) => {
    const offset = body.length;
    body += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) body += `${String(offset).padStart(10, "0")} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(body);
}

async function upload(bytes: Uint8Array<ArrayBuffer>, name: string) {
  const form = new FormData();
  form.append("file", new File([bytes], name));
  return (await call<{ id: number }>("/files", "POST", form)).id;
}

const labReport = await upload(pdf("IDEXX Chem 17 + Total T4 (sample)"), "IDEXX results.pdf");
const receipt = await upload(gradientPng(480, [240, 240, 240], [200, 200, 200]), "Receipt.png");
for (const [i, visit] of visits.entries()) {
  // The latest visit comes with its lab report and receipt.
  await call(`/pets/${misoId}/entries`, "POST", i === 2 ? { ...visit, fileIds: [receipt] } : visit);
}
await call(`/pets/${misoId}/attachments`, "POST", {
  fileId: await upload(pdf("Adoption contract (sample)"), "adoption.pdf"),
  label: "Adoption papers",
  date: "2014-06-01",
});
await call(`/pets/${misoId}/measurements`, "POST", { date: daysAgo(2), kind: "weight", value: 3995 });
console.log("Added three years of weights and visits");

// Two lab reports for Miso, linked to her vet visits. The reference ranges
// below are made up for trying the UI; they are not medical guidance.
const analytes = await call<{ id: number; code: string }[]>("/analytes", "GET");
const misoVisits = (
  await call<{ entries: { id: number; kind: string; date: string }[] }>(`/pets/${misoId}/records`, "GET")
).entries.filter((e) => e.kind === "vet");
type Row = [code: string, value: string, unit: string | null, low: number | null, high: number | null];
const results = (rows: Row[]) =>
  rows.map(([code, valueText, unit, refLow, refHigh]) => ({
    analyteId: analytes.find((a) => a.code === code)!.id,
    valueText,
    unit,
    refLow,
    refHigh,
  }));
const labs: { visit: { id: number; date: string }; rows: Row[]; fileIds: number[] }[] = [
  {
    visit: misoVisits.at(-1)!,
    fileIds: [],
    rows: [
      ["CREA", "1.9", "mg/dL", 0.6, 2.4],
      ["BUN", "31", "mg/dL", 16, 37],
      ["SDMA", "12", "µg/dL", null, 14],
      ["PHOS", "4.4", "mg/dL", 3.1, 7.5],
      ["ALT", "88", "U/L", 12, 130],
      ["TT4", "4.6", "µg/dL", 0.8, 4.7],
      ["HCT", "36.2", "%", 30.3, 52.3],
      ["USG", "1.035", null, 1.035, null],
    ],
  },
  {
    visit: misoVisits[0]!,
    fileIds: [labReport],
    rows: [
      ["CREA", "2.1", "mg/dL", 0.6, 2.4],
      ["BUN", "39", "mg/dL", 16, 37],
      ["SDMA", "<0.5", "µg/dL", null, 14],
      ["PHOS", "5.2", "mg/dL", 3.1, 7.5],
      ["ALT", "164", "U/L", 12, 130],
      ["TT4", "7.9", "µg/dL", 0.8, 4.7],
      ["HCT", "33.0", "%", 30.3, 52.3],
      ["WBC", "4.1", "K/µL", 2.87, 17.02],
      ["USG", "1.022", null, 1.035, null],
      ["FELV", "Negative", null, null, null],
    ],
  },
];
for (const lab of labs) {
  await call(`/pets/${misoId}/labs`, "POST", {
    date: lab.visit.date,
    source: "reference_lab",
    lab: "Sample Lab",
    accession: `S-${lab.visit.id}0042`,
    notes: null,
    entryId: lab.visit.id,
    vetId: northside,
    fileIds: lab.fileIds,
    results: results(lab.rows),
  });
}
// An older report for Miso from another lab with a different creatinine
// range, and two for Reggie, the older one with creatinine in µmol/L, so
// charts show a stepping range band and a result left out for its unit.
await call(`/pets/${misoId}/labs`, "POST", {
  date: daysAgo(400),
  source: "in_house",
  lab: "Clinic analyzer",
  accession: null,
  notes: null,
  entryId: null,
  vetId: null,
  results: results([
    ["CREA", "1.6", "mg/dL", 0.8, 2.2],
    ["BUN", "27", "mg/dL", 14, 36],
    ["TT4", "3.9", "µg/dL", 0.8, 4.7],
  ]),
});
// Earlier yearly and half-yearly panels, so her trends run as long as her weights.
for (const [days, crea, bun, tt4, alt, hct] of [
  [1010, "1.3", "22", "2.4", "61", "41.0"],
  [820, "1.4", "24", "2.9", "58", "40.2"],
  [610, "1.7", "25", "3.3", "74", "29.1"],
] as const) {
  await call(`/pets/${misoId}/labs`, "POST", {
    date: daysAgo(days),
    source: "reference_lab",
    lab: "Sample Lab",
    accession: null,
    notes: null,
    entryId: null,
    vetId: northside,
    results: results([
      ["CREA", crea, "mg/dL", 0.6, 2.4],
      ["BUN", bun, "mg/dL", 16, 37],
      ["TT4", tt4, "µg/dL", 0.8, 4.7],
      ["ALT", alt, "U/L", 12, 130],
      ["HCT", hct, "%", 30.3, 52.3],
    ]),
  });
}
const reggieId = idOf("Sir Reginald Fluffington the Third");
for (const [days, crea, unit, low, high] of [
  [300, "141", "µmol/L", 71, 212],
  [60, "1.8", "mg/dL", 0.6, 2.4],
  [5, "<0.5", "mg/dL", 0.6, 2.4],
] as const) {
  await call(`/pets/${reggieId}/labs`, "POST", {
    date: daysAgo(days),
    source: "reference_lab",
    lab: "Sample Lab",
    accession: null,
    notes: null,
    entryId: null,
    vetId: null,
    results: results([["CREA", crea, unit, low, high]]),
  });
}
console.log("Added lab reports");

// Health records. Miso: an old rabies dose superseded by a newer one, an
// overdue FVRCP and a FeLV due soon; Pepper has died, so her overdue
// vaccine and open-ended medication raise nothing.
const daysAhead = (n: number) => daysAgo(-n);
const health: [number, string, object][] = [
  [
    misoId,
    "vaccinations",
    {
      vaccine: "Rabies",
      dateGiven: daysAgo(1100),
      dueDate: daysAgo(400),
      lot: "RB-1102",
      vetId: northside,
      notes: null,
    },
  ],
  [
    misoId,
    "vaccinations",
    {
      vaccine: "rabies",
      dateGiven: daysAgo(380),
      dueDate: daysAhead(715),
      lot: "RB-2290",
      vetId: northside,
      notes: null,
    },
  ],
  [
    misoId,
    "vaccinations",
    {
      vaccine: "FVRCP",
      dateGiven: daysAgo(400),
      dueDate: daysAgo(35),
      lot: null,
      vetId: northside,
      notes: null,
    },
  ],
  [
    misoId,
    "vaccinations",
    { vaccine: "FeLV", dateGiven: daysAgo(350), dueDate: daysAhead(14), lot: null, vetId: null, notes: null },
  ],
  [
    misoId,
    "medications",
    {
      drug: "Methimazole",
      dose: "5 mg",
      doseUnit: "pill",
      amountPerDose: 0.5,
      dosesPerDay: 2,
      frequency: "Twice daily",
      startDate: daysAgo(12),
      endDate: null,
      reason: "Hyperthyroidism",
      notes: "Give with food.",
      // Counted five days ago: eleven days of tablets, inside the two weeks of warning.
      refillsRemaining: 1,
      supplyWarnDays: 14,
      supply: { date: daysAgo(5), quantity: 16 },
    },
  ],
  [
    misoId,
    "medications",
    {
      drug: "Amoxicillin",
      dose: "50 mg/ml",
      doseUnit: "ml",
      amountPerDose: 1,
      frequency: "Twice daily",
      startDate: daysAgo(230),
      endDate: daysAgo(220),
      reason: "Dental extraction",
      notes: null,
    },
  ],
  [
    misoId,
    "conditions",
    { kind: "diagnosis", title: "Hyperthyroidism", date: daysAgo(900), resolvedOn: null, notes: null },
  ],
  [
    misoId,
    "conditions",
    {
      kind: "dental",
      title: "Extraction of lower left premolar",
      date: daysAgo(230),
      resolvedOn: daysAgo(215),
      notes: null,
    },
  ],
  [
    misoId,
    "conditions",
    {
      kind: "allergy",
      title: "Chicken",
      date: daysAgo(1500),
      resolvedOn: null,
      notes: "Itchy skin on chicken-based food.",
    },
  ],
  [
    idOf("Pepper"),
    "vaccinations",
    { vaccine: "Rabies", dateGiven: "2019-06-01", dueDate: "2020-06-01", lot: null, vetId: null, notes: null },
  ],
  [
    idOf("Pepper"),
    "medications",
    {
      drug: "Benazepril",
      dose: "2.5 mg",
      doseUnit: "pill",
      amountPerDose: 1,
      frequency: "Once daily",
      startDate: "2020-03-01",
      endDate: null,
      reason: "Kidney disease",
      notes: null,
    },
  ],
];
for (const [petId, kind, body] of health) await call(`/pets/${petId}/${kind}`, "POST", body);

// Repeating treatments with their dose logs: Miso's flea treatment is overdue
// and her wormer is due soon; Biscuit's was given last week.
const repeating: [string, string, "pill" | "application", number, "week" | "month", number[]][] = [
  ["Miso", "Flea and tick spot-on", "application", 1, "month", [100, 68, 37]],
  ["Miso", "Wormer", "pill", 3, "month", [170, 78]],
  ["Biscuit", "Flea and tick chew", "pill", 12, "week", [7]],
];
for (const [name, drug, doseUnit, repeatEvery, repeatUnit, givenDaysAgo] of repeating) {
  const { id } = await call<{ id: number }>(`/pets/${idOf(name)}/medications`, "POST", {
    drug,
    dose: null,
    doseUnit,
    amountPerDose: 1,
    frequency: null,
    startDate: daysAgo(givenDaysAgo[0]!),
    endDate: null,
    reason: null,
    notes: null,
    repeatEvery,
    repeatUnit,
    dosesOnTimeline: true,
  });
  for (const days of givenDaysAgo) await call(`/medications/${id}/doses`, "POST", { date: daysAgo(days), notes: null });
}
// Given as needed, with what was on hand when it was added: each dose logged since takes one off, and
// the three left are within the four doses of warning.
const trazodone = await call<{ id: number }>(`/pets/${idOf("Biscuit")}/medications`, "POST", {
  drug: "Trazodone",
  dose: "50 mg",
  doseUnit: "pill",
  amountPerDose: 1,
  frequency: "Before fireworks or the vet",
  startDate: daysAgo(40),
  endDate: null,
  reason: "Anxiety",
  notes: null,
  asNeeded: true,
  supplyWarnDoses: 4,
  supply: { date: daysAgo(40), quantity: 6 },
});
for (const days of [31, 9, 2]) {
  await call(`/medications/${trazodone.id}/doses`, "POST", { date: daysAgo(days), notes: null });
}
console.log("Added health records");

// Booked visits for the calendar: one whose day has passed without the visit
// being recorded, one today and two ahead.
const appointments: [string, number, string, string | null][] = [
  ["Miso", -6, "", "Blood pressure recheck"],
  ["Biscuit", 0, "16:15", "Puppy boosters"],
  ["Miso", 9, "09:30", "Thyroid recheck"],
  ["Sir Reginald Fluffington the Third", 23, "", null],
];
for (const [name, days, time, reason] of appointments) {
  await call(`/pets/${idOf(name)}/appointments`, "POST", {
    date: daysAhead(days),
    time,
    vetId: northside,
    reason,
    notes: null,
  });
}
console.log("Added appointments");
