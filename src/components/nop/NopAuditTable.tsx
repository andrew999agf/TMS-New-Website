"use client";

import { NopTable } from "./NopTable";

type Row = { id: number; at: string; actor: string; action: string; entity: string; entity_id: string | null; before: unknown; after: unknown };
const brief = (v: unknown) => (v == null ? "" : JSON.stringify(v).slice(0, 160));

export function NopAuditTable({ rows }: { rows: Row[] }) {
  return (
    <NopTable
      rows={rows}
      rowKey={(r) => r.id}
      csvName="nop-audit-log"
      testId="nop-audit"
      empty={<><h3>No changes yet</h3><p>Every change to the company&apos;s records will be listed here.</p></>}
      initialSort={{ key: "at", dir: "desc" }}
      filter={{ label: "Action", options: [...new Set(rows.map((r) => r.action))].sort(), value: (r) => r.action }}
      columns={[
        { key: "at", label: "When", value: (r) => r.at, render: (r) => new Date(r.at).toLocaleString("en-US", { timeZone: "America/Chicago" }) },
        { key: "actor", label: "Who", value: (r) => r.actor },
        { key: "action", label: "Action", value: (r) => r.action },
        { key: "entity", label: "What", value: (r) => `${r.entity}${r.entity_id ? ` #${r.entity_id}` : ""}` },
        { key: "before", label: "Before", value: (r) => brief(r.before) },
        { key: "after", label: "After", value: (r) => brief(r.after) },
      ]}
    />
  );
}
