import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { mkdtemp, readdir, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saveKey } from "./ai/keys";
import { failInterruptedRuns, runBackup, snapshotName, snapshotsToKeep, snapshotTime } from "./backup";
import { openDb } from "./db";
import { backupRuns, users } from "./db/schema";

const at = (iso: string) => snapshotName(new Date(iso));

test("snapshot names round-trip their timestamp", () => {
  const when = new Date("2026-11-18T03:00:07Z");
  expect(snapshotName(new Date(when.getTime() + 1))).not.toBe(snapshotName(when));
  expect(snapshotName(when)).toBe("whiskerfile-20261118T030007000Z.sqlite");
  expect(snapshotTime(snapshotName(when))).toEqual(when);
  expect(snapshotTime("notes.txt")).toBeNull();
});

test("retention keeps 7 daily, 4 weekly and 12 monthly snapshots", () => {
  // One snapshot a day for 400 days, ending Wednesday 2026-11-18.
  const end = Date.parse("2026-11-18T03:00:00Z");
  const names = Array.from({ length: 400 }, (_, i) => snapshotName(new Date(end - i * 86_400_000)));
  const keep = snapshotsToKeep(names);

  for (let i = 0; i < 7; i++) expect(keep.has(names[i]!)).toBe(true);
  // Newest snapshot of each earlier week is its Sunday.
  for (const day of ["2026-11-15", "2026-11-08", "2026-11-01"]) expect(keep.has(at(`${day}T03:00:00Z`))).toBe(true);
  // Newest snapshot of each earlier month is its last day; 12 months reach back to December 2025.
  expect(keep.has(at("2026-10-31T03:00:00Z"))).toBe(true);
  expect(keep.has(at("2025-12-31T03:00:00Z"))).toBe(true);
  expect(keep.has(at("2025-11-30T03:00:00Z"))).toBe(false);
  // 7 daily, 2 more weekly (the 15th is already a daily) and 11 more monthly.
  expect(keep.size).toBe(7 + 2 + 11);
});

test("retention keeps only the newest snapshot of a day and ignores foreign files", () => {
  const names = [at("2026-11-18T03:00:00Z"), at("2026-11-18T15:00:00Z"), "README.txt"];
  expect([...snapshotsToKeep(names)]).toEqual([at("2026-11-18T15:00:00Z")]);
});

test("a backup snapshots the database, copies new uploads and prunes old snapshots", async () => {
  const root = await mkdtemp(join(tmpdir(), "whiskerfile-backup-"));
  const dataDir = join(root, "data");
  const backupDir = join(root, "backups");
  const { sqlite, db } = openDb(dataDir);
  db.insert(users).values({ email: "a@example.com", name: "a", createdAt: 1 }).run();
  await mkdir(join(dataDir, "uploads"));
  await writeFile(join(dataDir, "uploads", "abc123"), "photo");
  const ctx = { sqlite, db, dataDir, backupDir };

  const earlier = await runBackup(ctx, new Date("2026-11-18T03:00:00Z"));
  expect(earlier.status).toBe("ok");
  const later = await runBackup(ctx, new Date("2026-11-18T15:00:00Z"));
  expect(later).toMatchObject({ status: "ok", error: null, file: "whiskerfile-20261118T150000000Z.sqlite" });
  expect(later.sizeBytes).toBeGreaterThan(0);

  expect(await readdir(join(backupDir, "db"))).toEqual([later.file!]);
  expect(await readdir(join(backupDir, "uploads"))).toEqual(["abc123"]);
  expect(
    db
      .select()
      .from(backupRuns)
      .all()
      .map((r) => r.file),
  ).toEqual([null, later.file]);

  const snapshot = new Database(join(backupDir, "db", later.file!), { readonly: true });
  expect(snapshot.query("SELECT email FROM users").all()).toEqual([{ email: "a@example.com" }]);
});

test("the AI providers' keys are not in a backup", async () => {
  const root = await mkdtemp(join(tmpdir(), "whiskerfile-backup-"));
  const dataDir = join(root, "data");
  const backupDir = join(root, "backups");
  const { sqlite, db } = openDb(dataDir);
  const key = "sk-test-0123456789-wxyz";
  saveKey(dataDir, "openai", key);
  await mkdir(join(dataDir, "uploads"));
  await writeFile(join(dataDir, "uploads", "abc123"), "photo");

  const run = await runBackup({ sqlite, db, dataDir, backupDir });
  expect(run.status).toBe("ok");
  const copied = (await readdir(backupDir, { recursive: true, withFileTypes: true })).filter((f) => f.isFile());
  expect(copied.map((f) => f.name).sort()).toEqual(["abc123", run.file!].sort());
  for (const file of copied) {
    expect(Buffer.from(await Bun.file(join(file.parentPath, file.name)).bytes()).includes(key)).toBe(false);
  }
});

test("half-written files from a cut-off run are never kept or counted", async () => {
  const root = await mkdtemp(join(tmpdir(), "whiskerfile-backup-"));
  const dataDir = join(root, "data");
  const backupDir = join(root, "backups");
  const { sqlite, db } = openDb(dataDir);
  await mkdir(join(dataDir, "uploads"));
  await writeFile(join(dataDir, "uploads", "abc123"), "photo");
  const ctx = { sqlite, db, dataDir, backupDir };

  const good = await runBackup(ctx, new Date("2026-11-18T03:00:00Z"));
  // A later run on the same day died mid-write.
  await writeFile(join(backupDir, "db", snapshotName(new Date("2026-11-18T15:00:00Z")) + ".partial"), "trunc");
  await writeFile(join(backupDir, "uploads", "def456.partial"), "trunc");
  await writeFile(join(dataDir, "uploads", "def456"), "scan");
  // An upload still being written is neither copied nor touched.
  await writeFile(join(dataDir, "uploads", "0a1b2c.partial"), "incoming");

  const next = await runBackup(ctx, new Date("2026-11-19T03:00:00Z"));
  expect(next.status).toBe("ok");
  expect((await readdir(join(backupDir, "db"))).sort()).toEqual([good.file!, next.file!]);
  expect((await readdir(join(backupDir, "uploads"))).sort()).toEqual(["abc123", "def456"]);
  expect(await Bun.file(join(backupDir, "uploads", "def456")).text()).toBe("scan");
  expect(await Bun.file(join(dataDir, "uploads", "0a1b2c.partial")).text()).toBe("incoming");
});

test("an upload repaired after a backup replaces its damaged copy, and a damaged one never replaces a whole copy", async () => {
  const root = await mkdtemp(join(tmpdir(), "whiskerfile-backup-"));
  const dataDir = join(root, "data");
  const backupDir = join(root, "backups");
  const { sqlite, db } = openDb(dataDir);
  const sha256 = new Bun.CryptoHasher("sha256").update("photo").digest("hex");
  const upload = join(dataDir, "uploads", sha256);
  const copy = () => Bun.file(join(backupDir, "uploads", sha256)).text();
  await mkdir(join(dataDir, "uploads"));
  const ctx = { sqlite, db, dataDir, backupDir };

  await writeFile(upload, "pho");
  await runBackup(ctx, new Date("2026-11-18T03:00:00Z"));
  expect(await copy()).toBe("pho");
  await writeFile(upload, "photo");
  expect((await runBackup(ctx, new Date("2026-11-19T03:00:00Z"))).status).toBe("ok");
  expect(await copy()).toBe("photo");

  // Cut short, or with something added to its end.
  for (const [day, damaged] of [
    ["20", ""],
    ["21", "photo and more"],
  ] as const) {
    await writeFile(upload, damaged);
    expect((await runBackup(ctx, new Date(`2026-11-${day}T03:00:00Z`))).status).toBe("ok");
    expect(await copy()).toBe("photo");
  }
});

test("a snapshot that fails its integrity check is discarded", async () => {
  const root = await mkdtemp(join(tmpdir(), "whiskerfile-backup-"));
  const { db } = openDb(join(root, "data"));
  // VACUUM INTO from this stand-in writes a file that is not a database.
  const sqlite = {
    query: () => ({ run: (path: string) => writeFileSync(path, "not a database") }),
  } as unknown as Database;
  const run = await runBackup({ sqlite, db, dataDir: join(root, "data"), backupDir: join(root, "backups") });
  expect(run.status).toBe("failed");
  expect(await readdir(join(root, "backups", "db"))).toEqual([]);
});

test("a failure after the snapshot is written records the snapshot with the run", async () => {
  const root = await mkdtemp(join(tmpdir(), "whiskerfile-backup-"));
  const dataDir = join(root, "data");
  const backupDir = join(root, "backups");
  const { sqlite, db } = openDb(dataDir);
  // The uploads copy fails: the backup's uploads folder is blocked by a file.
  await mkdir(backupDir, { recursive: true });
  await writeFile(join(backupDir, "uploads"), "");

  const run = await runBackup({ sqlite, db, dataDir, backupDir }, new Date("2026-11-18T03:00:00Z"));
  expect(run.status).toBe("failed");
  expect(run.error).toBeTruthy();
  // The snapshot had already passed its check and been renamed; it stays listed and downloadable.
  expect(run.file).toBe("whiskerfile-20261118T030000000Z.sqlite");
  expect(run.sizeBytes).toBeGreaterThan(0);
  expect(await readdir(join(backupDir, "db"))).toEqual([run.file!]);
});

test("a failed backup is recorded with its error", async () => {
  const root = await mkdtemp(join(tmpdir(), "whiskerfile-backup-"));
  const { sqlite, db } = openDb(join(root, "data"));
  await writeFile(join(root, "blocked"), "");
  const run = await runBackup({ sqlite, db, dataDir: join(root, "data"), backupDir: join(root, "blocked") });
  expect(run.status).toBe("failed");
  expect(run.error).toBeTruthy();
});

test("a run cut off by a restart is marked failed at startup; finished runs are left alone", () => {
  const { db } = openDb(":memory:");
  const [done, cutOff] = db
    .insert(backupRuns)
    .values([
      { startedAt: 1000, finishedAt: 2000, status: "ok", file: at("2026-11-18T03:00:00Z"), sizeBytes: 4096 },
      { startedAt: 3000, status: "running" },
    ])
    .returning()
    .all();
  failInterruptedRuns(db);
  const runs = db.select().from(backupRuns).all();
  expect(runs[0]).toEqual(done!);
  expect(runs[1]).toMatchObject({ id: cutOff!.id, status: "failed", error: "Interrupted by a restart" });
  expect(runs[1]!.finishedAt).not.toBeNull();
});
