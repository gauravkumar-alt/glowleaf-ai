"use client";

import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import type { Creator, Invitation } from "@/lib/domain/types";
import type { SheetPreview, ValidationIssue } from "@/lib/domain/workbook";

interface ValidateResponse {
  valid: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  creators?: Creator[];
  invitations?: Invitation[];
  preview?: { Creators?: SheetPreview; Invitations?: SheetPreview } | null;
}
type Grid = {
  name: string;
  headers: string[];
  rows: { rowNumber: number; cells: string[] }[];
};
type Sheets = Record<"Creators" | "Invitations", Grid | undefined>;

const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/\(.*?\)/g, "")
    .replace(/[^a-z0-9]/g, "");

function toGrids(p: ValidateResponse["preview"]): Sheets {
  const g = (s?: SheetPreview): Grid | undefined =>
    s
      ? {
          name: s.name,
          headers: [...s.headers],
          rows: s.rows.map((r) => ({
            rowNumber: r.rowNumber,
            cells: [...r.cells],
          })),
        }
      : undefined;
  return { Creators: g(p?.Creators), Invitations: g(p?.Invitations) };
}

/** Plain CSV of all problems, for sharing or fixing offline. */
function downloadReport(fileName: string | undefined, r: ValidateResponse) {
  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = [
    [
      "Type",
      "Code",
      "Sheet",
      "Row",
      "Column",
      "Problem",
      "Why it matters",
      "How to fix",
    ]
      .map(esc)
      .join(","),
  ];
  for (const [type, list] of [
    ["Error", r.errors],
    ["Warning", r.warnings],
  ] as const) {
    for (const i of list)
      lines.push(
        [type, i.code, i.sheet, i.row, i.column, i.message, i.why, i.fix]
          .map(esc)
          .join(","),
      );
  }
  const url = URL.createObjectURL(
    new Blob([lines.join("\n")], { type: "text/csv" }),
  );
  const a = Object.assign(document.createElement("a"), {
    href: url,
    download: `${(fileName ?? "workbook").replace(/\.xlsx?$/i, "")}-validation-report.csv`,
  });
  a.click();
  URL.revokeObjectURL(url);
}

export function UploadWorkbook({ liveEmail = false }: { liveEmail?: boolean }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState<"validate" | "start" | null>(null);
  const [dragging, setDragging] = useState(false);
  const [result, setResult] = useState<ValidateResponse | null>(null);
  const [grids, setGrids] = useState<Sheets>({
    Creators: undefined,
    Invitations: undefined,
  });
  const [edited, setEdited] = useState(false);
  const [startKey, setStartKey] = useState("");
  const [startError, setStartError] = useState<string | null>(null);

  async function validate(body: BodyInit, headers?: HeadersInit) {
    setBusy("validate");
    setStartError(null);
    try {
      const res = await fetch("/api/workbook/validate", {
        method: "POST",
        body,
        headers,
      });
      const data = (await res.json()) as ValidateResponse;
      setResult(data);
      if (data.preview) setGrids(toGrids(data.preview));
      setStartKey(crypto.randomUUID());
    } catch {
      setResult({
        valid: false,
        errors: [
          {
            code: "UNREADABLE_FILE",
            message: "Could not reach the server. Please try again.",
          },
        ],
        warnings: [],
      });
    } finally {
      setBusy(null);
    }
  }

  function pick(f: File) {
    setFile(f);
    setResult(null);
    setEdited(false);
    setGrids({ Creators: undefined, Invitations: undefined });
    const body = new FormData();
    body.append("file", f);
    validate(body);
  }

  const sheetsJson = () => {
    const out: Record<string, string[][]> = {};
    for (const key of ["Creators", "Invitations"] as const) {
      const g = grids[key];
      if (g) out[g.name] = [g.headers, ...g.rows.map((r) => r.cells)];
    }
    return JSON.stringify({ sheets: out });
  };

  function revalidate() {
    validate(sheetsJson(), { "content-type": "application/json" });
    setEdited(true);
  }

  function editCell(
    sheet: "Creators" | "Invitations",
    rowIdx: number,
    col: number,
    value: string,
  ) {
    setGrids((g) => {
      const grid = g[sheet];
      if (!grid) return g;
      const rows = grid.rows.map((r, i) =>
        i === rowIdx
          ? { ...r, cells: r.cells.map((c, j) => (j === col ? value : c)) }
          : r,
      );
      return { ...g, [sheet]: { ...grid, rows } };
    });
    setEdited(true);
  }

  async function start() {
    if (!result?.valid || busy) return;
    setBusy("start");
    setStartError(null);
    try {
      // Same key on every retry of this click, so a double-click or network retry can't start twice.
      const headers: HeadersInit = { "Idempotency-Key": startKey };
      let res: Response;
      if (edited || !file) {
        res = await fetch("/api/campaigns", {
          method: "POST",
          body: sheetsJson(),
          headers: { ...headers, "content-type": "application/json" },
        });
      } else {
        const body = new FormData();
        body.append("file", file);
        res = await fetch("/api/campaigns", { method: "POST", body, headers });
      }
      const data = await res.json();
      if (!res.ok) {
        setStartError(data?.error?.message ?? "Could not start the campaign.");
        if (data?.validation)
          setResult({
            ...result,
            valid: false,
            errors: data.validation.errors,
            warnings: data.validation.warnings,
          });
        return;
      }
      router.push("/simulator");
      router.refresh();
    } catch {
      setStartError("Could not reach the server. It is safe to try again.");
    } finally {
      setBusy(null);
    }
  }

  function reset() {
    setFile(null);
    setResult(null);
    setEdited(false);
    setGrids({ Creators: undefined, Invitations: undefined });
    if (inputRef.current) inputRef.current.value = "";
  }

  const issues = useMemo(
    () => [...(result?.errors ?? []), ...(result?.warnings ?? [])],
    [result],
  );
  const alreadyStarted = result?.warnings.some(
    (w) => w.code === "ALREADY_STARTED",
  );

  return (
    <div className="space-y-6">
      {/* Drop zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          const f = e.dataTransfer.files?.[0];
          if (f) pick(f);
        }}
        className={`glass rounded-2xl border-2 border-dashed px-6 py-10 text-center transition ${dragging ? "border-leaf-400 bg-leaf-50" : "border-stone-200"}`}
      >
        <svg
          viewBox="0 0 24 24"
          className="mx-auto h-9 w-9 text-leaf-500"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          aria-hidden
        >
          <path
            d="M12 16V4m0 0-4 4m4-4 4 4M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <p className="mt-3 text-sm text-stone-700">
          Drag your workbook here, or{" "}
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="font-medium text-leaf-700 underline-offset-2 hover:underline"
          >
            choose a file
          </button>
        </p>
        <p className="mt-1 text-xs text-stone-500">
          .xlsx · Creators and Invitations sheets
        </p>
        <input
          ref={inputRef}
          type="file"
          accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) pick(f);
          }}
        />
        <div className="mt-5 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs">
          <a
            href="/samples/glowleaf-sample-data.xlsx"
            download
            className="font-medium text-leaf-700 hover:underline"
          >
            Download sample data
          </a>
        </div>
      </div>

      {busy === "validate" && (
        <div className="flex items-center gap-3 glass rounded-2xl px-5 py-4 text-sm text-stone-600">
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-leaf-200 border-t-leaf-600" />
          Checking {edited ? "your edits" : file?.name}…
        </div>
      )}

      {result && (
        <>
          {/* Status + actions */}
          <section
            className={`overflow-hidden glass rounded-2xl ${result.valid ? "border-leaf-200" : "border-rose-200"}`}
          >
            <div
              className={`flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between ${result.valid ? "" : "bg-rose-50"}`}
            >
              <div>
                <p
                  className={`text-sm font-semibold ${result.valid ? "text-leaf-900" : "text-rose-900"}`}
                >
                  {result.valid
                    ? `Workbook is valid${edited ? " (with your edits)" : file ? ` — ${file.name}` : ""}`
                    : `${result.errors.length} problem${result.errors.length === 1 ? "" : "s"} found${edited ? " after your edits" : file ? ` in ${file.name}` : ""}`}
                </p>
                <p
                  className={`text-xs ${result.valid ? "text-stone-500" : "text-rose-800/80"}`}
                >
                  {result.valid
                    ? `${result.creators?.length ?? 0} creators · ${result.invitations?.length ?? 0} invitations${result.warnings.length ? ` · ${result.warnings.length} warning${result.warnings.length === 1 ? "" : "s"} to review` : ""}`
                    : "No emails have been sent. Fix the highlighted cells below and re-check, or upload a corrected file."}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {issues.length > 0 && (
                  <button
                    onClick={() => downloadReport(file?.name, result)}
                    className="glass-pill rounded-full px-3 py-2 text-sm text-stone-700"
                  >
                    Download error report (CSV)
                  </button>
                )}
                <button
                  onClick={reset}
                  className="glass-pill rounded-full px-3 py-2 text-sm text-stone-700"
                >
                  Upload another file
                </button>
                {result.valid && (
                  <button
                    onClick={start}
                    disabled={busy !== null}
                    className="btn-primary rounded-full px-4 py-2 text-sm font-medium text-white disabled:cursor-wait disabled:opacity-60"
                  >
                    {busy === "start"
                      ? "Starting…"
                      : `${alreadyStarted ? "Start again anyway · " : liveEmail ? "" : "Start campaign · "}${liveEmail ? `Send ${result.invitations?.length ?? 0} real emails` : `send ${result.invitations?.length ?? 0} offers`}`}
                  </button>
                )}
              </div>
            </div>
            {startError && (
              <p className="border-t border-rose-100 bg-rose-50 px-5 py-2 text-sm text-rose-800">
                {startError}
              </p>
            )}
            {result.valid && <Summary result={result} />}
          </section>

          {/* Issues with why / how to fix */}
          {issues.length > 0 && (
            <section className="overflow-hidden glass rounded-2xl">
              <h2 className="border-b border-white/70 px-5 py-3 text-sm font-semibold text-stone-800">
                {result.errors.length ? `Errors (${result.errors.length})` : ""}
                {result.errors.length && result.warnings.length ? " · " : ""}
                {result.warnings.length
                  ? `Warnings (${result.warnings.length})`
                  : ""}
              </h2>
              <ul className="divide-y divide-white/70">
                {issues.map((i, idx) => {
                  const isError = idx < result.errors.length;
                  return (
                    <li key={idx} className="px-5 py-3">
                      <div className="flex flex-col gap-1.5 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
                        <p className="text-sm text-stone-900">
                          <span
                            className={`mr-2 rounded px-1.5 py-0.5 text-[11px] font-semibold ${isError ? "bg-rose-100 text-rose-800" : "bg-amber-100 text-amber-900"}`}
                          >
                            {isError ? "Error" : "Warning"}
                          </span>
                          {i.message}
                        </p>
                        <IssueLocation i={i} />
                      </div>
                      {(i.why || i.fix) && (
                        <dl className="mt-1.5 grid gap-x-4 gap-y-0.5 text-xs sm:grid-cols-[auto_1fr]">
                          {i.why && (
                            <>
                              <dt className="text-stone-400">Why it matters</dt>
                              <dd className="text-stone-600">{i.why}</dd>
                            </>
                          )}
                          {i.fix && (
                            <>
                              <dt className="text-stone-400">How to fix</dt>
                              <dd className="text-stone-700">{i.fix}</dd>
                            </>
                          )}
                        </dl>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {/* Editable sheets with highlighted cells */}
          {(grids.Creators || grids.Invitations) && (
            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-stone-600">
                  {result.valid
                    ? ""
                    : "Fix the highlighted cells, then re-check."}
                </p>
                <button
                  onClick={revalidate}
                  disabled={busy !== null}
                  className="rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-800 disabled:opacity-50"
                >
                  {busy === "validate" ? "Checking…" : "Re-check edits"}
                </button>
              </div>
              {(["Creators", "Invitations"] as const).map((key) =>
                grids[key] ? (
                  <EditableSheet
                    key={key}
                    grid={grids[key]!}
                    issues={issues}
                    errorsCount={result.errors.length}
                    onEdit={(r, c, v) => editCell(key, r, c, v)}
                  />
                ) : null,
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}

function IssueLocation({ i }: { i: ValidationIssue }) {
  const parts = [i.sheet, i.row ? `Row ${i.row}` : null, i.column].filter(
    Boolean,
  );
  if (!parts.length) return null;
  return (
    <div className="flex shrink-0 flex-wrap gap-1">
      {parts.map((p) => (
        <span
          key={p}
          className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-[11px] text-stone-600"
        >
          {p}
        </span>
      ))}
    </div>
  );
}

function EditableSheet({
  grid,
  issues,
  errorsCount,
  onEdit,
}: {
  grid: Grid;
  issues: ValidationIssue[];
  errorsCount: number;
  onEdit: (rowIdx: number, col: number, value: string) => void;
}) {
  // Map issues to cells: by sheet + row + (column header, loosely matched). Unknown column → whole row.
  const cellIssues = new Map<string, { msg: string; error: boolean }>();
  issues.forEach((i, idx) => {
    if (i.sheet !== grid.name || !i.row) return;
    const col = i.column
      ? grid.headers.findIndex(
          (h) =>
            norm(h) === norm(i.column!) || norm(h).includes(norm(i.column!)),
        )
      : -1;
    const key = `${i.row}:${col}`;
    const prev = cellIssues.get(key);
    cellIssues.set(key, {
      msg: prev ? `${prev.msg}\n${i.message}` : i.message,
      error: (prev?.error ?? false) || idx < errorsCount,
    });
  });
  const rowsWithIssues = grid.rows.filter((r) =>
    [...cellIssues.keys()].some((k) => k.startsWith(`${r.rowNumber}:`)),
  ).length;

  return (
    <div className="overflow-hidden glass rounded-2xl">
      <p className="border-b border-white/70 px-5 py-2.5 text-sm font-semibold text-stone-800">
        {grid.name}{" "}
        <span className="font-normal text-stone-500">
          · {grid.rows.length} rows
          {rowsWithIssues ? ` · ${rowsWithIssues} with issues` : ""}
        </span>
      </p>
      <div className="max-h-[420px] overflow-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead className="sticky top-0 bg-stone-50 text-left text-xs text-stone-500">
            <tr>
              <th className="w-14 px-3 py-2 font-medium">Row</th>
              {grid.headers.map((h, i) => (
                <th key={i} className="px-2 py-2 font-medium">
                  {h || <span className="text-stone-300">(blank)</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-white/70">
            {grid.rows.map((r, ri) => {
              const rowIssue = cellIssues.get(`${r.rowNumber}:-1`);
              return (
                <tr
                  key={r.rowNumber}
                  className={
                    rowIssue
                      ? rowIssue.error
                        ? "bg-rose-50/60"
                        : "bg-amber-50/60"
                      : ""
                  }
                  title={rowIssue?.msg}
                >
                  <td className="px-3 py-1 font-mono text-xs text-stone-400">
                    {r.rowNumber}
                  </td>
                  {r.cells.map((c, ci) => {
                    const issue = cellIssues.get(`${r.rowNumber}:${ci}`);
                    return (
                      <td key={ci} className="px-1 py-1">
                        <input
                          value={c}
                          onChange={(e) => onEdit(ri, ci, e.target.value)}
                          title={issue?.msg}
                          aria-invalid={Boolean(issue?.error)}
                          aria-label={`${grid.name} row ${r.rowNumber} ${grid.headers[ci] ?? ""}`}
                          className={`w-full min-w-[90px] rounded border px-2 py-1 text-sm outline-none focus:border-leaf-400 ${
                            issue
                              ? issue.error
                                ? "border-rose-300 bg-rose-50 text-rose-900"
                                : "border-amber-300 bg-amber-50"
                              : "border-transparent hover:border-stone-200"
                          }`}
                        />
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Summary({ result }: { result: ValidateResponse }) {
  const creators = result.creators ?? [];
  const invitations = result.invitations ?? [];
  const byId = new Map(creators.map((c) => [c.creatorId, c]));
  const std = invitations.reduce(
    (s, i) => s + (byId.get(i.creatorId)?.standardFee ?? 0),
    0,
  );
  const max = invitations.reduce(
    (s, i) => s + (byId.get(i.creatorId)?.maxFee ?? 0),
    0,
  );
  return (
    <div className="grid grid-cols-2 border-t border-white/70 sm:grid-cols-4">
      {[
        ["Invitations", String(invitations.length)],
        ["Creators", String(creators.length)],
        ["Budget at standard fees", inr(std)],
        ["Budget ceiling (max fees)", inr(max)],
      ].map(([label, value]) => (
        <div
          key={label}
          className="border-white/70 px-5 py-3 [&:not(:first-child)]:border-l"
        >
          <p className="text-xs text-stone-500">{label}</p>
          <p className="mt-1 text-lg font-semibold tabular-nums text-stone-900">
            {value}
          </p>
        </div>
      ))}
    </div>
  );
}
