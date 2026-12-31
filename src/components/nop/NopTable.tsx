"use client";

import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Download, Search } from "lucide-react";
import { fmtMoney } from "@/lib/nop/format";

/**
 * The one table every NOP tab uses: search, sort by any column, an optional
 * filter, CSV export, money right-aligned with negatives in parentheses, and
 * on a phone each row becomes a readable card.
 */
export type NopColumn<T> = {
  key: string;
  label: string;
  /** The value used for sorting, searching and the CSV. */
  value: (row: T) => string | number | null;
  /** What to show, if different from the value. */
  render?: (row: T) => React.ReactNode;
  money?: boolean;
  align?: "right";
};

export function NopTable<T>({ rows, columns, rowKey, csvName, empty, filter, initialSort, testId, select, tools }: {
  rows: T[];
  columns: NopColumn<T>[];
  rowKey: (row: T) => string | number;
  csvName: string;
  empty: React.ReactNode;
  filter?: { label: string; options: string[]; value: (row: T) => string };
  initialSort?: { key: string; dir: "asc" | "desc" };
  testId?: string;
  /** Tick boxes on each row; the header box ticks every row the search shows. */
  select?: { ids: Set<string | number>; onChange: (ids: Set<string | number>) => void; disabled?: (row: T) => boolean };
  /** Extra controls in the tool bar (for example, actions on the ticked rows). */
  tools?: React.ReactNode;
}) {
  const [q, setQ] = useState("");
  const [sort, setSort] = useState(initialSort ?? null);
  const [only, setOnly] = useState("");
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    let out = rows.filter((r) => (!only || filter?.value(r) === only) && (!needle || columns.some((c) => String(c.value(r) ?? "").toLowerCase().includes(needle))));
    if (sort) {
      const col = columns.find((c) => c.key === sort.key);
      if (col) out = [...out].sort((a, b) => {
        const x = col.value(a), y = col.value(b);
        const r = typeof x === "number" && typeof y === "number" ? x - y : String(x ?? "").localeCompare(String(y ?? ""), undefined, { numeric: true });
        return sort.dir === "asc" ? r : -r;
      });
    }
    return out;
  }, [rows, columns, q, sort, only, filter]);

  function exportCsv() {
    const esc = (v: unknown) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const lines = [columns.map((c) => esc(c.label)).join(","), ...shown.map((r) => columns.map((c) => esc(c.value(r))).join(","))];
    const url = URL.createObjectURL(new Blob([lines.join("\r\n")], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url; a.download = `${csvName}-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
    URL.revokeObjectURL(url);
  }
  const cell = (c: NopColumn<T>, r: T) => (c.render ? c.render(r) : c.money ? fmtMoney(c.value(r) as number) : c.value(r));

  if (rows.length === 0) return <div className="nop-empty" data-testid={testId ? `${testId}-empty` : undefined}>{empty}</div>;
  return (
    <div className="nop-table" data-testid={testId}>
      <div className="nop-table-tools">
        <label className="nop-search"><Search size={15} aria-hidden="true" /><span className="sr-only">Search</span>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" />
        </label>
        {filter && (
          <label className="nop-filter"><span>{filter.label}</span>
            <select value={only} onChange={(e) => setOnly(e.target.value)}>
              <option value="">All</option>
              {filter.options.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          </label>
        )}
        {tools}
        <span className="nop-count">{select && select.ids.size ? `${select.ids.size} ticked · ` : ""}{shown.length} of {rows.length}</span>
        <button type="button" className="nop-btn nop-btn-quiet" onClick={exportCsv}><Download size={15} aria-hidden="true" /> CSV</button>
      </div>
      <table>
        <thead>
          <tr>
            {select && (() => {
              const can = shown.filter((r) => !select.disabled?.(r));
              const all = can.length > 0 && can.every((r) => select.ids.has(rowKey(r)));
              return (
                <th scope="col" className="nop-tick">
                  <input type="checkbox" aria-label="Tick every row shown" checked={all} onChange={() => {
                    const next = new Set(select.ids);
                    for (const r of can) { if (all) next.delete(rowKey(r)); else next.add(rowKey(r)); }
                    select.onChange(next);
                  }} />
                </th>
              );
            })()}
            {columns.map((c) => {
              const active = sort?.key === c.key;
              return (
                <th key={c.key} scope="col" className={c.money || c.align === "right" ? "num" : ""} aria-sort={active ? (sort!.dir === "asc" ? "ascending" : "descending") : "none"}>
                  <button type="button" onClick={() => setSort(active && sort!.dir === "asc" ? { key: c.key, dir: "desc" } : { key: c.key, dir: "asc" })}>
                    {c.label}
                    {active && (sort!.dir === "asc" ? <ArrowUp size={12} aria-label="sorted ascending" /> : <ArrowDown size={12} aria-label="sorted descending" />)}
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => (
            <tr key={rowKey(r)}>
              {select && (
                <td className="nop-tick" data-label="Tick">
                  <input type="checkbox" aria-label="Tick this row" disabled={select.disabled?.(r)} checked={select.ids.has(rowKey(r))} onChange={(e) => {
                    const next = new Set(select.ids);
                    if (e.target.checked) next.add(rowKey(r)); else next.delete(rowKey(r));
                    select.onChange(next);
                  }} />
                </td>
              )}
              {columns.map((c) => (
                <td key={c.key} data-label={c.label} className={c.money || c.align === "right" ? "num" : ""}>{cell(c, r)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {shown.length === 0 && <p className="nop-muted nop-pad">Nothing matches that search.</p>}
    </div>
  );
}
