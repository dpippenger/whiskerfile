import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Copy, Plus, ScanText, X } from "lucide-react";
import { useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Link, useLocation } from "wouter";
import type { Analyte, LabReport, Vet } from "../../server/db/schema";
import type { LabReportWithResults } from "../../server/routes/labs";
import { formatDate, localToday } from "../../shared/dates";
import type { LabDraft, Unmatched } from "../../shared/lab-import";
import {
  ANALYTE_CATEGORIES,
  CATEGORY_LABEL,
  flagResult,
  LAB_SOURCE_LABEL,
  LAB_SOURCES,
  labReportInput,
  parseLabValue,
  prefillFor,
} from "../../shared/labs";
import { matchPrintedVet, vetLabel } from "../../shared/vets";
import { FileChip, FilePicker, fileRef, storedRef, uploadOriginal, type FileRef } from "../components/attachments";
import { Page } from "../components/page";
import { DeleteButton } from "../components/record-forms";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card } from "../components/ui/card";
import { Field, Input, Select, Textarea } from "../components/ui/field";
import { VetPicker } from "../components/vets";
import { api, ApiError } from "../lib/api";
import { downsizeImage } from "../lib/image";
import { useAnalytes, useLabs, usePet, useRecords, useVets } from "../lib/queries";
import {
  applyDraftResults,
  limitErrors,
  limitText,
  parseLimit,
  resultsBody,
  rowErrors,
  type Errors,
  type KeptValue,
  type Row,
} from "../lib/lab-rows";

const COLUMNS = ["valueText", "unit", "refLow", "refHigh"] as const;
type Column = (typeof COLUMNS)[number];

let nextKey = 1;

/** The API reads images up to this many pixels on the long edge; more only costs more. */
const READ_IMAGE_EDGE = 2576;

/** The server's limit for one image to read, measured after base64 encoding (see lab-import.ts). */
const MAX_READ_IMAGE_BASE64_BYTES = 10 * 1024 * 1024;

const startsWith = (head: Uint8Array, bytes: number[]) => bytes.every((b, i) => head[i] === b);

/**
 * The copy of a document to send for reading, identified by its first bytes,
 * never its name or declared type. A PDF goes as it is; so does a PNG or GIF
 * small enough for the API, since re-encoding a screenshot can soften its
 * text; any other image is scaled down, which also drops its metadata.
 * Throws before anything is uploaded when the file can't be read.
 */
async function readPayload(file: File): Promise<File> {
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (startsWith(head, [0x25, 0x50, 0x44, 0x46, 0x2d])) return file; // %PDF-
  const sharp = startsWith(head, [0x89, 0x50, 0x4e, 0x47]) || startsWith(head, [0x47, 0x49, 0x46, 0x38]); // PNG, GIF8
  if (sharp && Math.ceil(file.size / 3) * 4 <= MAX_READ_IMAGE_BASE64_BYTES) {
    try {
      const bitmap = await createImageBitmap(file);
      const edge = Math.max(bitmap.width, bitmap.height);
      bitmap.close();
      if (edge <= READ_IMAGE_EDGE) return file;
    } catch {
      // Fall through: downsizeImage explains an image the browser can't decode.
    }
  }
  return downsizeImage(file, READ_IMAGE_EDGE);
}

/** Sends the prepared copy of a document to be read into a draft. */
async function readDocument(payload: File): Promise<LabDraft> {
  const form = new FormData();
  form.append("file", payload);
  return api<LabDraft>("/labs/import", { method: "POST", body: form });
}

/**
 * What a reading did about the vet printed on the document: the saved vet it
 * selected, or the vet as printed when no saved vet, or more than one, matched.
 */
type ImportedVet = { label: string; outcome: "selected" | "none" | "several" };
type Imported = { name: string; count: number; unmatched: Unmatched[]; kept: KeptValue[]; vet: ImportedVet | null };

function FlagPreview({ row }: { row: Row }) {
  const refLow = parseLimit(row.refLow);
  const refHigh = parseLimit(row.refHigh);
  if (Number.isNaN(refLow) || Number.isNaN(refHigh)) return null;
  const flag = flagResult({ ...parseLabValue(row.valueText), refLow, refHigh });
  if (flag === "high") return <Badge tone="danger">High</Badge>;
  if (flag === "low") return <Badge tone="warning">Low</Badge>;
  return null;
}

/** What a document's reading filled in, and what it couldn't. */
function ImportNotice({
  imported,
  byId,
  onClose,
}: {
  imported: Imported;
  byId: Map<number, Analyte>;
  onClose: () => void;
}) {
  return (
    <div role="status" className="space-y-2 rounded-lg border border-info/30 bg-info/5 p-3 text-sm">
      <div className="flex items-start gap-2">
        <p className="flex-1">
          Read {imported.count} {imported.count === 1 ? "result" : "results"} from{" "}
          <span className="font-medium break-all">{imported.name}</span>.{" "}
          <strong>Check every value and range against the document before saving.</strong>
        </p>
        <button
          type="button"
          onClick={onClose}
          aria-label="Dismiss"
          className="flex size-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-white/5 md:size-7"
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>
      {imported.vet && (
        <p className="text-xs text-muted-foreground">
          {imported.vet.outcome === "selected" ? (
            <>
              Vet set to <span className="font-medium text-foreground-secondary">{imported.vet.label}</span>, the vet
              printed on the document.
            </>
          ) : (
            <>
              The document names <span className="font-medium text-foreground-secondary">{imported.vet.label}</span> as
              the vet, which matches{" "}
              {imported.vet.outcome === "none"
                ? "no saved vet. Choose the vet, or add it with New vet."
                : "more than one saved vet. Choose the vet yourself."}
            </>
          )}
        </p>
      )}
      {imported.kept.length > 0 && (
        <div>
          <p className="text-xs font-medium text-foreground-secondary">Kept as you typed them:</p>
          <ul className="text-xs text-muted-foreground">
            {imported.kept.map((k) => (
              <li key={k.analyteId}>
                {byId.get(k.analyteId)?.code}: you typed <span className="font-mono">{k.typed}</span>, the document says{" "}
                <span className="font-mono">{k.read}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {imported.unmatched.length > 0 && (
        <div>
          <p className="text-xs font-medium text-foreground-secondary">
            Not filled in; add these by hand if you need them:
          </p>
          <ul className="text-xs text-muted-foreground">
            {imported.unmatched.map((u, i) => (
              <li key={i}>
                {u.printedName}{" "}
                <span className="font-mono">
                  {u.valueText}
                  {u.unit && ` ${u.unit}`}
                </span>{" "}
                · {u.reason}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function LabForm({
  petId,
  report,
  analytes,
  reports,
  vets,
}: {
  petId: number;
  report?: LabReportWithResults;
  analytes: Analyte[];
  reports: LabReportWithResults[];
  vets: Vet[];
}) {
  const id = useId();
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();
  const records = useRecords(petId);
  const grid = useRef<HTMLDivElement>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [meta, setMeta] = useState({
    date: report?.date ?? localToday(),
    source: report?.source ?? ("reference_lab" as LabReport["source"]),
    lab: report?.lab ?? "",
    accession: report?.accession ?? "",
    notes: report?.notes ?? "",
    entryId: report?.entryId ? String(report.entryId) : "",
    vetId: report?.vetId ? String(report.vetId) : "",
  });
  const [rows, setRows] = useState<Row[]>(() =>
    (report?.results ?? []).map((r) => ({
      key: nextKey++,
      analyteId: r.analyteId,
      valueText: r.valueText,
      unit: r.unit ?? "",
      refLow: limitText(r.refLow),
      refHigh: limitText(r.refHigh),
    })),
  );
  const [files, setFiles] = useState<FileRef[]>(() => (report?.attachments ?? []).map(fileRef));
  // Report details the reader has changed, which a document's reading never replaces.
  const touched = useRef(new Set<string>());
  const [imported, setImported] = useState<Imported | null>(null);
  const others = reports.filter((r) => r.id !== report?.id);
  const byId = new Map(analytes.map((a) => [a.id, a]));

  const upload = useMutation({
    mutationFn: async (picked: File[]) => {
      for (const file of picked) {
        const stored = await uploadOriginal(file);
        setFiles((list) => (list.some((f) => f.fileId === stored.id) ? list : [...list, storedRef(stored)]));
      }
    },
  });

  /**
   * Attaches a document as the report's original and fills the form from
   * Claude's reading of it. Only details left as they were are filled in, and
   * nothing is saved until the reader checks it and saves.
   */
  const read = useMutation({
    mutationFn: async (file: File) => {
      // Prepare the copy to read first: a file that can't be read is refused
      // before anything is uploaded or attached.
      const payload = await readPayload(file);
      const stored = await uploadOriginal(file);
      const attached = storedRef(stored);
      setFiles((list) => (list.some((f) => f.fileId === stored.id) ? list : [...list, attached]));
      try {
        return await readDocument(payload);
      } catch (err) {
        // 501 means the server has no API key and refused before reading
        // started; don't keep a document attached that was never read. A busy
        // API (503) is a reading that started, so the document stays.
        // Removed by identity: `attached` is in the list only if this reading
        // put it there, whether or not React has run the update above yet.
        if (err instanceof ApiError && err.status === 501) {
          setFiles((list) => list.filter((f) => f !== attached));
        }
        throw err;
      }
    },
    onSuccess: (draft, file) => {
      const fill = <K extends "date" | "source" | "lab" | "accession">(name: K, value: string | null) =>
        value && !touched.current.has(name) && (!report || !meta[name]) ? { [name]: value } : {};
      // The printed vet only ever selects a saved vet, and only when it can be just one;
      // a vet the reader chose, or a choice of none, stays.
      let vet: ImportedVet | null = null;
      let vetId: string | null = null;
      if ((draft.vet || draft.clinic) && !meta.vetId && !touched.current.has("vetId")) {
        const matches = matchPrintedVet(draft, vets);
        if (matches.length === 1) {
          vetId = String(matches[0]!.id);
          vet = { label: vetLabel(matches[0]!), outcome: "selected" };
        } else {
          const label = [draft.vet, draft.clinic].filter(Boolean).join(" · ");
          vet = { label, outcome: matches.length ? "several" : "none" };
        }
      }
      setMeta((m) => ({
        ...m,
        ...fill("date", draft.date && draft.date <= localToday() ? draft.date : null),
        ...fill("source", draft.source),
        ...fill("lab", draft.lab),
        ...fill("accession", draft.accession),
        ...(vetId && { vetId }),
      }));
      const { rows: next, kept } = applyDraftResults(rows, draft.results, () => nextKey++);
      setRows(next);
      // Count only what was filled in: rows added or blank, not results kept as typed.
      const typed = new Set(rows.filter((r) => r.valueText.trim()).map((r) => r.analyteId));
      const filled = draft.results.filter((r) => !typed.has(r.analyteId)).length;
      setImported({ name: file.name, count: filled, unmatched: draft.unmatched, kept, vet });
    },
  });

  /** Adds tests not already on the report, pre-filled from earlier results. */
  const addTests = (ids: number[]) => {
    setRows((current) => {
      const present = new Set(current.map((r) => r.analyteId));
      const added = ids
        .filter((analyteId) => !present.has(analyteId) && byId.has(analyteId))
        .map((analyteId) => {
          const fill = prefillFor(byId.get(analyteId)!, others, meta.lab || null);
          return {
            key: nextKey++,
            analyteId,
            valueText: "",
            unit: fill.unit ?? "",
            refLow: limitText(fill.refLow),
            refHigh: limitText(fill.refHigh),
          };
        });
      return [...current, ...added];
    });
  };

  const latest = [...others].sort((a, b) => (a.date === b.date ? b.id - a.id : a.date < b.date ? 1 : -1))[0];

  const setCell = (key: number, column: Column, value: string) =>
    setRows((current) => current.map((r) => (r.key === key ? { ...r, [column]: value } : r)));

  /** Enter moves down the column, like a spreadsheet, instead of submitting the form. */
  const onCellKey = (e: KeyboardEvent<HTMLInputElement>, index: number, column: Column) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const target = grid.current?.querySelector<HTMLInputElement>(
      `[data-row="${index + (e.shiftKey ? -1 : 1)}"][data-col="${column}"]`,
    );
    target?.focus();
    target?.select();
  };

  // Waits for the pet's data to refetch before leaving, so the next page never shows the
  // report as missing or with its old values; the button stays in its saving state meanwhile.
  const done = async (saved: { id: number }) => {
    void queryClient.invalidateQueries({ queryKey: ["pets"], exact: true });
    await queryClient.invalidateQueries({ queryKey: ["pets", petId] });
    navigate(`/pets/${petId}/labs/${saved.id}`);
  };
  const save = useMutation({
    mutationFn: (body: object) =>
      report
        ? api<LabReport>(`/labs/${report.id}`, { method: "PUT", body })
        : api<LabReport>(`/pets/${petId}/labs`, { method: "POST", body }),
    onSuccess: (saved) => done(saved),
    onError: (err) => err instanceof ApiError && setErrors(rowErrors(err.fields, rows)),
  });
  const remove = useMutation({
    mutationFn: () => api(`/labs/${report!.id}`, { method: "DELETE" }),
    // Leave first: the form's report is gone, so waiting here would show it as missing.
    onSuccess: () => {
      navigate(`/pets/${petId}/labs`);
      void queryClient.invalidateQueries({ queryKey: ["pets", petId] });
      void queryClient.invalidateQueries({ queryKey: ["pets"], exact: true });
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    // Wait for documents still uploading or being read: saving now would leave them out.
    if (upload.isPending || read.isPending) return;
    const body = {
      ...meta,
      entryId: meta.entryId ? Number(meta.entryId) : null,
      vetId: meta.vetId ? Number(meta.vetId) : null,
      fileIds: files.map((f) => f.fileId),
      results: resultsBody(rows),
    };
    const found: Errors = limitErrors(body.results);
    for (const issue of labReportInput.safeParse(body).error?.issues ?? [])
      found[issue.path.join(".")] ??= issue.message;
    if (meta.date > localToday()) found.date ??= "Can't be in the future";
    const mapped = rowErrors(found, rows);
    setErrors(mapped);
    if (Object.keys(mapped).length === 0) save.mutate(body);
  };

  const visits = (records.data?.entries ?? []).filter((e) => e.kind === "vet");
  const metaField = (name: keyof typeof meta) => ({
    id: `${id}-${name}`,
    value: meta[name],
    invalid: !!errors[name],
    onChange: (e: { target: { value: string } }) => {
      touched.current.add(name);
      setMeta((m) => ({ ...m, [name]: e.target.value }));
    },
  });
  const rowError = (row: Row) =>
    COLUMNS.map((c) => errors[`row.${row.key}.${c}`]).find(Boolean) ?? errors[`row.${row.key}.analyteId`];
  const unused = analytes.filter((a) => !rows.some((r) => r.analyteId === a.id));

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <Card className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Sample date" htmlFor={`${id}-date`} error={errors.date}>
          <Input {...metaField("date")} type="date" max={localToday()} />
        </Field>
        <Field label="Tested by" htmlFor={`${id}-source`}>
          <Select {...metaField("source")}>
            {LAB_SOURCES.map((s) => (
              <option key={s} value={s}>
                {LAB_SOURCE_LABEL[s]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Lab" htmlFor={`${id}-lab`} error={errors.lab}>
          <Input {...metaField("lab")} list={`${id}-labs`} placeholder="IDEXX" autoComplete="off" />
          <datalist id={`${id}-labs`}>
            {[...new Set(others.map((r) => r.lab).filter(Boolean))].map((l) => (
              <option key={l} value={l!} />
            ))}
          </datalist>
        </Field>
        <Field label="Accession number" htmlFor={`${id}-accession`} error={errors.accession}>
          <Input {...metaField("accession")} autoComplete="off" className="font-mono" />
        </Field>
        <Field label="Visit" htmlFor={`${id}-entryId`} error={errors.entryId} className="sm:col-span-2">
          <Select {...metaField("entryId")}>
            <option value="">Not linked to a visit</option>
            {visits.map((v) => (
              <option key={v.id} value={v.id}>
                {formatDate(v.date)}
                {v.reason ? ` · ${v.reason}` : ""}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Vet" htmlFor={`${id}-vetId`} error={errors.vetId} className="sm:col-span-2">
          <VetPicker
            id={`${id}-vetId`}
            value={meta.vetId}
            invalid={!!errors.vetId}
            onChange={(vetId) => {
              touched.current.add("vetId");
              setMeta((m) => ({ ...m, vetId }));
            }}
          />
        </Field>
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <span className="text-xs font-medium text-foreground-secondary">Original report</span>
          {files.length > 0 && (
            <ul className="flex flex-wrap gap-2">
              {files.map((f) => (
                <li key={f.fileId} className="max-w-full">
                  <FileChip file={f} onRemove={() => setFiles((list) => list.filter((x) => x.fileId !== f.fileId))} />
                </li>
              ))}
            </ul>
          )}
          <FilePicker
            onPick={(picked) => upload.mutate(picked)}
            busy={upload.isPending}
            multiple
            label="Attach report"
          />
          {(upload.error || errors.fileIds) && (
            <p className="text-xs text-danger">{upload.error?.message ?? errors.fileIds}</p>
          )}
          <FilePicker
            onPick={([file]) => file && read.mutate(file)}
            busy={read.isPending || upload.isPending || save.isPending}
            label="Read results from a document"
            busyLabel="Reading…"
            icon={ScanText}
            accept="application/pdf,image/*"
          />
          <p className="text-xs text-muted-foreground">
            A PDF or photo of the report is sent to Anthropic's API, which fills in the results for you to check.
          </p>
          {read.error && <p className="text-xs text-danger">{read.error.message}</p>}
        </div>
      </Card>

      <Card className="space-y-4">
        {imported && <ImportNotice imported={imported} byId={byId} onClose={() => setImported(null)} />}
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="mr-auto text-sm font-semibold text-foreground-secondary">Results</h2>
          {latest && (
            <Button onClick={() => addTests(latest.results.map((r) => r.analyteId))}>
              <Copy className="size-4" aria-hidden />
              Same tests as {formatDate(latest.date)}
            </Button>
          )}
          <Select
            aria-label="Add a test"
            value=""
            onChange={(e) => e.target.value && addTests([Number(e.target.value)])}
            className="w-auto md:min-w-56"
          >
            <option value="">Add a test…</option>
            {ANALYTE_CATEGORIES.map((category) => (
              <optgroup key={category} label={CATEGORY_LABEL[category]}>
                {unused
                  .filter((a) => a.category === category)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code} · {a.name}
                    </option>
                  ))}
              </optgroup>
            ))}
          </Select>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {ANALYTE_CATEGORIES.map((category) => (
            <button
              key={category}
              type="button"
              onClick={() => addTests(analytes.filter((a) => a.category === category).map((a) => a.id))}
              className="inline-flex min-h-9 items-center gap-1 rounded-full border border-border-strong px-3 text-xs text-foreground-secondary hover:bg-white/5 md:min-h-7"
            >
              <Plus className="size-3" aria-hidden />
              {CATEGORY_LABEL[category]}
            </button>
          ))}
        </div>

        {rows.length === 0 ? (
          <p className="py-6 text-center text-muted-foreground">Add the tests on the report to enter their results.</p>
        ) : (
          // Laid out by the grid's own width, so a narrow main area beside the sidebar gets cards.
          <div className="@container/results">
            <div ref={grid} role="table" aria-label="Results" className="space-y-2 @2xl/results:space-y-0">
              <div
                role="row"
                className="hidden gap-2 px-1 pb-1 text-xs text-muted-foreground @2xl/results:grid @2xl/results:grid-cols-[minmax(0,2fr)_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,0.9fr)_minmax(0,0.9fr)_4rem_2.25rem]"
              >
                <span role="columnheader">Test</span>
                <span role="columnheader">Result as printed</span>
                <span role="columnheader">Unit</span>
                <span role="columnheader">Ref. low</span>
                <span role="columnheader">Ref. high</span>
                <span role="columnheader">
                  <span className="sr-only">Flag</span>
                </span>
                <span role="columnheader">
                  <span className="sr-only">Remove</span>
                </span>
              </div>
              {rows.map((row, index) => {
                const analyte = byId.get(row.analyteId);
                const error = rowError(row);
                // Last in the row's Tab order, so a row added by mistake can be removed by keyboard.
                const removeButton = (
                  <button
                    type="button"
                    onClick={() => setRows((current) => current.filter((r) => r.key !== row.key))}
                    aria-label={`Remove ${analyte?.name ?? "test"}`}
                    className="flex size-11 items-center justify-center rounded-lg text-muted-foreground hover:bg-white/5 hover:text-foreground @2xl/results:size-9"
                  >
                    <X className="size-4" aria-hidden />
                  </button>
                );
                const cell = (column: Column, label: string, extra: string) => (
                  <label className="flex flex-col gap-1">
                    <span className="text-xs text-muted-foreground @2xl/results:sr-only">{label}</span>
                    <Input
                      data-row={index}
                      data-col={column}
                      aria-label={`${analyte?.name ?? "Test"} ${label.toLowerCase()}`}
                      value={row[column]}
                      invalid={!!errors[`row.${row.key}.${column}`]}
                      onChange={(e) => setCell(row.key, column, e.target.value)}
                      onKeyDown={(e) => onCellKey(e, index, column)}
                      enterKeyHint="next"
                      autoComplete="off"
                      className={extra}
                    />
                  </label>
                );
                return (
                  <div
                    key={row.key}
                    role="row"
                    className="rounded-lg border border-border p-3 @2xl/results:rounded-none @2xl/results:border-0 @2xl/results:border-t @2xl/results:px-1 @2xl/results:py-1.5"
                  >
                    <div className="grid grid-cols-2 items-end gap-2 @2xl/results:grid-cols-[minmax(0,2fr)_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,0.9fr)_minmax(0,0.9fr)_4rem_2.25rem] @2xl/results:items-center">
                      <div
                        role="cell"
                        className="col-span-2 flex min-w-0 items-center justify-between gap-2 @2xl/results:col-span-1"
                      >
                        <span className="min-w-0">
                          <span className="block truncate">{analyte?.name ?? "Unknown test"}</span>
                          <span className="block font-mono text-xs text-muted-foreground">{analyte?.code}</span>
                        </span>
                        {/* Phones: flag and remove sit beside the test name. */}
                        <span className="flex items-center gap-1 @2xl/results:hidden">
                          <FlagPreview row={row} />
                          {removeButton}
                        </span>
                      </div>
                      <div role="cell" className="col-span-2 @2xl/results:col-span-1">
                        {cell("valueText", "Result", "font-mono tabular-nums")}
                      </div>
                      <div role="cell" className="col-span-2 @2xl/results:col-span-1">
                        {cell("unit", "Unit", "")}
                      </div>
                      <div role="cell">{cell("refLow", "Ref. low", "font-mono tabular-nums")}</div>
                      <div role="cell">{cell("refHigh", "Ref. high", "font-mono tabular-nums")}</div>
                      <div role="cell" className="hidden @2xl/results:block">
                        <FlagPreview row={row} />
                      </div>
                      <div role="cell" className="hidden justify-end @2xl/results:flex">
                        {removeButton}
                      </div>
                    </div>
                    {error && <p className="mt-1 text-xs text-danger">{error}</p>}
                  </div>
                );
              })}
            </div>
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          Type each result exactly as printed, such as 1.20, &lt;0.5 or Negative. Rows left blank aren't saved. Press
          Enter to move down a column.
        </p>
        {errors.results && <p className="text-danger">{errors.results}</p>}
      </Card>

      <Card>
        <Field label="Notes" htmlFor={`${id}-notes`} error={errors.notes}>
          <Textarea {...metaField("notes")} rows={3} />
        </Field>
      </Card>

      <div className="flex flex-wrap items-center gap-2 max-md:sticky max-md:bottom-16 max-md:z-10 max-md:-mx-4 max-md:border-t max-md:border-border max-md:bg-background max-md:px-4 max-md:py-3">
        {report && <DeleteButton onConfirm={() => remove.mutate()} pending={remove.isPending} />}
        {(save.error || remove.error) && !Object.keys(errors).length && (
          <p className="text-danger">{(save.error ?? remove.error)!.message}</p>
        )}
        {Object.keys(errors).length > 0 && <p className="text-danger">Check the highlighted fields.</p>}
        <div className="ml-auto flex gap-2">
          <Link
            href={report ? `/pets/${petId}/labs/${report.id}` : `/pets/${petId}/labs`}
            className="inline-flex min-h-11 items-center rounded-lg px-4 text-sm font-medium text-muted-foreground hover:bg-white/5 hover:text-foreground md:min-h-9"
          >
            Cancel
          </Link>
          <Button type="submit" variant="primary" disabled={save.isPending || upload.isPending || read.isPending}>
            {save.isPending
              ? "Saving…"
              : upload.isPending
                ? "Uploading…"
                : read.isPending
                  ? "Reading…"
                  : "Save results"}
          </Button>
        </div>
      </div>
    </form>
  );
}

/** Add or edit a lab report for a pet. */
export function LabEntry({ petId, reportId }: { petId: number; reportId?: number }) {
  const pet = usePet(petId);
  const analytes = useAnalytes();
  const labs = useLabs(petId);
  // Loaded before the form opens, so a reading can match the vet a document prints.
  const vets = useVets();
  const error = pet.error ?? analytes.error ?? labs.error ?? vets.error;
  const report = reportId ? labs.data?.find((r) => r.id === reportId) : undefined;
  const title = `${reportId ? "Edit" : "Add"} lab results${pet.data ? ` · ${pet.data.name}` : ""}`;

  return (
    <Page
      title={title}
      actions={
        <Link
          href={`/pets/${petId}/labs`}
          className="inline-flex min-h-11 items-center gap-2 text-muted-foreground hover:text-foreground md:min-h-9"
        >
          <ArrowLeft className="size-4" aria-hidden />
          Lab reports
        </Link>
      }
    >
      {error && <p className="text-danger">{error.message}</p>}
      {reportId && labs.data && !report && <p className="text-danger">This lab report doesn't exist.</p>}
      {analytes.data && labs.data && vets.data && (!reportId || report) && (
        <LabForm petId={petId} report={report} analytes={analytes.data} reports={labs.data} vets={vets.data} />
      )}
    </Page>
  );
}
