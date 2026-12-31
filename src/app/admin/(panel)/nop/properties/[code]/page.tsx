import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, ArrowLeft, Building2 } from "lucide-react";
import { requireNopOwner } from "@/lib/nop/guard";
import { nopTablesReady } from "@/lib/nop/setup";
import { fileLink } from "@/lib/nop/files";
import { fmtDate, fmtMoney } from "@/lib/nop/format";
import { INVENTORY_CATEGORIES, INVENTORY_CONDITIONS, INVENTORY_OWNERS, inventory, inventoryLocations, propertyDetail, streetViewReady } from "@/lib/nop/properties";
import { Inventory, PhotoButtons } from "@/components/nop/NopProperties";

export const dynamic = "force-dynamic";
const money = (c: number | null | undefined) => (c == null ? "" : fmtMoney(c / 100));
const DETAIL_LABELS: [string, string][] = [
  ["use", "Use"], ["legal", "Legal description"], ["cad", "Appraisal district"], ["cad_account", "Appraisal account"], ["cad_note", "Appraisal note"],
  ["deed_date", "Deed date"], ["deed_instrument", "Deed instrument"], ["closing_date", "Closing date"], ["title_file", "Title file"],
  ["year_built", "Year built"], ["building_sqft", "Building, sq ft"], ["cad_building_sqft", "Building per appraisal district, sq ft"], ["land_sqft", "Land, sq ft"], ["tax_consultant", "Tax consultant"],
  ["purchase_price_status", "Purchase price"], ["owner", "Owner"],
];
const POLICY_DETAILS: [string, string][] = [["form", "Coverage"], ["building_limits", "Building limits"], ["deductible", "Deductibles"], ["liability", "Liability"], ["payments", "Payments"], ["lender", "Lender"]];
const typeLabel = (t: string) => t.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
const LEASE_STATUS: Record<string, string> = { draft: "Ready to sign, not signed", active: "Active", month_to_month: "Month to month", unconfirmed: "To confirm", ended: "Ended" };

export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  const actor = await requireNopOwner();
  if (!(await nopTablesReady())) notFound();
  const { code } = await params;
  const d = await propertyDetail(decodeURIComponent(code));
  if (!d) notFound();
  const c = d.card;
  const leasedIn = c.status.startsWith("leased_in");
  const photo = c.photoDocumentId ? fileLink(c.photoDocumentId, actor.id) : null;
  const items = leasedIn ? [] : await inventory();
  const locations = await inventoryLocations();
  const det = d.details as Record<string, unknown>;
  const purchase = (det.purchase_price as number | undefined) ?? null;
  const letTotal = d.spaces.reduce((t, s) => t + (s.statedRent ?? 0), 0);
  const estTotal = d.spaces.reduce((t, s) => t + (s.estimate ?? 0), 0);

  return (
    <>
      <p style={{ margin: "0 0 0.5rem" }}><Link href="/admin/nop/properties" className="nop-mini nop-back"><ArrowLeft size={13} aria-hidden="true" /> All properties</Link></p>
      <h1 className="nop-title">{c.address}</h1>
      <p className="nop-sub">{[typeLabel(c.type), c.county ? `${c.county} County` : null, c.acquiredOn ? `${leasedIn ? "Leased from" : "Owned since"} ${fmtDate(c.acquiredOn)}` : null].filter(Boolean).join(" · ")}</p>

      <div className="nop-hero" style={{ marginTop: "1rem" }}>
        <div>
          <div className="nop-pcard-photo">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {photo ? <img src={photo} alt={`Photo of ${c.address}`} /> : <span aria-hidden="true"><Building2 size={48} /></span>}
          </div>
          <div style={{ marginTop: "0.5rem" }}><PhotoButtons code={c.code} address={c.address} streetView={streetViewReady()} /></div>
        </div>
        <div className="nop-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(10rem, 1fr))" }}>
          {leasedIn ? (
            <div className="nop-stat"><div className="label">Rent paid</div><div className="value">{c.rentPaid ? `${money(c.rentPaid.monthly)}/mo` : "—"}</div><div className="nop-muted nop-mini">Not owned by NOP. Never shown as an owned asset.</div></div>
          ) : (
            <>
              <div className="nop-stat"><div className="label">Value</div><div className="value">{c.value ? money(c.value.cents) : "—"}</div><div className="nop-muted nop-mini">{c.value?.label}{purchase ? ` · bought for ${money(Math.round(purchase * 100))}` : ""}</div></div>
              <div className="nop-stat"><div className="label">Loan owed</div><div className="value">{c.loan ? money(c.loan.balance) : "None"}</div><div className="nop-muted nop-mini">{c.loan ? `${money(c.loan.payment)} a month` : ""}</div></div>
              <div className="nop-stat"><div className="label">Rent</div><div className="value">{c.rent ? `${money(c.rent.monthly)}/mo` : c.draftRent ? `${money(c.draftRent.monthly)}/mo` : "None"}</div><div className="nop-muted nop-mini">{c.rent ? c.rent.note : c.draftRent ? `Lease not signed yet${c.draftRent.startsOn ? `; starts ${fmtDate(c.draftRent.startsOn)}` : ""}` : ""}</div></div>
              <div className="nop-stat"><div className="label">Costs</div><div className="value">{c.monthlyExpenses != null ? `${money(c.monthlyExpenses)}/mo` : "—"}</div><div className="nop-muted nop-mini">Average of the last 12 months, before the loan payment</div></div>
              <div className="nop-stat"><div className="label">Insurance</div><div className="value" style={{ fontSize: "1.05rem" }}>{c.insurance.state === "active" ? <span className="nop-ok-text">✓ Insured</span> : c.insurance.state === "expired" ? <span className="nop-bad-text">Expired</span> : <span className="nop-bad-text">None on file</span>}</div><div className="nop-muted nop-mini">{c.insurance.state === "active" ? `To ${fmtDate(c.insurance.endsOn)}` : c.insurance.endsOn ? `Ended ${fmtDate(c.insurance.endsOn)}` : ""}</div></div>
            </>
          )}
        </div>
      </div>

      {c.flags.length > 0 && (
        <section style={{ marginTop: "1.25rem" }} data-testid="nop-flags">
          {c.flags.map((f) => (
            <div className="nop-flag" key={f.code + f.title}><AlertTriangle size={15} aria-hidden="true" style={{ verticalAlign: "-2px", color: "var(--nop-darkgold)" }} /> <strong>{f.title}.</strong> {f.text}</div>
          ))}
        </section>
      )}

      <section className="nop-section">
        <h2>Details</h2>
        <div className="nop-pad">
          <dl className="nop-kv">
            <dt>Address</dt><dd>{c.address}</dd>
            {DETAIL_LABELS.filter(([k]) => det[k] != null && det[k] !== "").map(([k, label]) => (
              <span key={k} style={{ display: "contents" }}><dt>{label}</dt><dd>{/date$/.test(k) ? fmtDate(String(det[k])) : typeof det[k] === "number" && k !== "year_built" ? Number(det[k]).toLocaleString("en-US") : String(det[k])}</dd></span>
            ))}
            {det.cash_at_closing != null && <><dt>Cash at closing</dt><dd>{money(Math.round(Number(det.cash_at_closing) * 100))}</dd></>}
            {det.closing_costs != null && <><dt>Closing costs</dt><dd>{money(Math.round(Number(det.closing_costs) * 100))}</dd></>}
            {det.survey_cost != null && <><dt>Survey</dt><dd>{money(Math.round(Number(det.survey_cost) * 100))}</dd></>}
          </dl>
        </div>
      </section>

      {d.spaces.length > 0 && (
        <section className="nop-section" data-testid="nop-spaces">
          <h2>Rooms and rent</h2>
          <div className="nop-pad">
            <p className="nop-muted nop-mini" style={{ marginTop: 0 }}>
              Estimates are ballpark figures at {d.ratePerSqftYear ? `$${d.ratePerSqftYear.toFixed(2)} per square foot a year` : "the lease rate"}, the rate in the TMS Law lease for the whole building. Shared rooms carry no rent of their own, and Mr. Nichols&apos;s space is rent free for his lifetime.
            </p>
            <div className="nop-table"><table>
              <thead><tr><th>Room</th><th>Name</th><th className="num">Sq ft</th><th>Used by</th><th className="num">Rent stated</th><th className="num">Estimate a month</th></tr></thead>
              <tbody>{d.spaces.map((s) => (
                <tr key={s.letter}>
                  <td data-label="Room">{s.letter}</td><td data-label="Name">{s.name}</td><td data-label="Sq ft" className="num">{s.sqft ?? ""}</td><td data-label="Used by">{s.use}</td>
                  <td data-label="Rent stated" className="num">{s.statedRent != null ? money(s.statedRent) : s.statedNote ?? ""}</td>
                  <td data-label="Estimate a month" className="num">{s.kind === "life-right" ? "Rent free" : s.kind === "shared" ? <span className="nop-muted">Shared</span> : money(s.estimate)}</td>
                </tr>
              ))}</tbody>
              <tfoot><tr><td colSpan={4}><strong>Total</strong></td><td className="num"><strong>{money(letTotal)}</strong></td><td className="num"><strong>{money(estTotal)}</strong></td></tr></tfoot>
            </table></div>
          </div>
        </section>
      )}

      {!leasedIn && (
        <section className="nop-section" data-testid="nop-years">
          <h2>Values and property tax by year</h2>
          <div className="nop-pad">
            {d.byYear.length === 0 ? <p className="nop-muted" style={{ margin: 0 }}>No values or tax payments yet.</p> : (
              <div className="nop-table"><table>
                <thead><tr><th>Year</th><th className="num">Notice</th><th className="num">Land</th><th className="num">Buildings</th><th className="num">Appraised</th><th className="num">Assessed</th><th className="num">Tax paid by NOP</th><th className="num">Protest fees</th></tr></thead>
                <tbody>{d.byYear.map((y) => (
                  <tr key={y.year}>
                    <td data-label="Year">{y.year}</td><td data-label="Notice" className="num">{money(y.notice)}</td><td data-label="Land" className="num">{money(y.land)}</td>
                    <td data-label="Buildings" className="num">{money(y.improvements)}</td><td data-label="Appraised" className="num">{money(y.appraised)}</td>
                    <td data-label="Assessed" className="num">{money(y.assessed)}{y.capLoss ? <span className="nop-muted nop-mini"> (cap {money(y.capLoss)})</span> : null}</td>
                    <td data-label="Tax paid by NOP" className="num">{y.taxPaid ? money(y.taxPaid) : ""}</td><td data-label="Protest fees" className="num">{y.protestFees ? money(y.protestFees) : ""}</td>
                  </tr>
                ))}</tbody>
              </table></div>
            )}
            {d.taxLines.length > 0 && (
              <ul className="nop-mini" style={{ margin: "0.75rem 0 0", paddingLeft: "1.1rem" }} data-testid="nop-tax-lines">
                {d.taxLines.map((t, i) => <li key={i}>{fmtDate(t.date)}: {money(t.cents)} — {t.note ?? t.vendor}</li>)}
              </ul>
            )}
            <p className="nop-muted nop-mini" style={{ marginBottom: 0 }}>Tax paid comes from the bank lines coded to property taxes. Values before NOP owned the property are the appraisal district&apos;s record for the previous owner.</p>
          </div>
        </section>
      )}

      {d.loans.length > 0 && (
        <section className="nop-section">
          <h2>Loan</h2>
          <div className="nop-pad">{d.loans.map((l) => (
            <dl className="nop-kv" key={l.code} style={{ marginBottom: "0.75rem" }}>
              <dt>Lender</dt><dd>{l.lender ?? "—"}{l.relatedParty ? " (related party)" : ""}</dd>
              <dt>Borrowed</dt><dd>{money(l.principal)} on {fmtDate(l.noteDate)}</dd>
              <dt>Rate</dt><dd>{(l.rate * 100).toFixed(3).replace(/0+$/, "").replace(/\.$/, "")}%{l.rateStatus !== "confirmed" ? <span className="nop-muted"> ({l.rateStatus})</span> : null}</dd>
              <dt>Payment</dt><dd>{money(l.payment)} a month{l.nextDue ? `, next due ${fmtDate(l.nextDue)}` : ""}</dd>
              <dt>Owed now</dt><dd>{money(l.balance)}</dd>
              <dt>Matures</dt><dd>{fmtDate(l.maturity)}</dd>
            </dl>
          ))}</div>
        </section>
      )}

      {d.leases.length > 0 && (
        <section className="nop-section">
          <h2>Leases</h2>
          <div className="nop-pad">{d.leases.map((l) => (
            <dl className="nop-kv" key={l.code} style={{ marginBottom: "0.75rem" }}>
              <dt>{l.direction === "nop_paying" ? "Landlord" : "Tenant"}</dt><dd><Link href={`/admin/nop/leases/${l.code}`}>{l.party ?? "Open the lease"}</Link>{l.relatedParty ? " (related party)" : ""}</dd>
              <dt>Status</dt><dd>{LEASE_STATUS[l.status] ?? l.status}</dd>
              <dt>Rent</dt><dd>{money(l.base)} a month{l.nnn ? ` + about ${money(l.nnn)} for taxes and insurance` : ""} <span className="nop-muted">({l.rentType.replace(/_/g, " ")})</span></dd>
              {(l.startsOn || l.endsOn) && <><dt>Term</dt><dd>{l.startsOn ? fmtDate(l.startsOn) : "—"} to {l.endsOn ? fmtDate(l.endsOn) : "—"}</dd></>}
            </dl>
          ))}<p className="nop-mini" style={{ margin: 0 }}><Link href="/admin/nop/leases">Rent history and balance due are on the Leases tab.</Link></p></div>
        </section>
      )}

      {!leasedIn && (
        <section className="nop-section" data-testid="nop-policies">
          <h2>Insurance</h2>
          <div className="nop-pad">
            {d.policies.length === 0 ? <p className="nop-bad-text" style={{ margin: 0 }}>No policy on file.</p> : d.policies.map((x, i) => (
              <dl className="nop-kv" key={i} style={{ marginBottom: "0.75rem" }}>
                <dt>Insurer</dt><dd>{x.insurer ?? "—"}</dd>
                {x.agent && <><dt>Agent</dt><dd>{x.agent}</dd></>}
                <dt>Policy</dt><dd>{x.policy ?? "—"}</dd>
                <dt>Term</dt><dd>{fmtDate(x.startsOn)} to {fmtDate(x.endsOn)}</dd>
                {x.premium != null && <><dt>Premium</dt><dd>{money(x.premium)}</dd></>}
                {x.status && <><dt>Status</dt><dd>{x.status}</dd></>}
                {POLICY_DETAILS.filter(([k]) => x.details[k] != null && x.details[k] !== "").map(([k, label]) => (
                  <span key={k} style={{ display: "contents" }}><dt>{label}</dt><dd>{Array.isArray(x.details[k]) ? (x.details[k] as unknown[]).map((n) => typeof n === "number" ? money(Math.round(n * 100)) : String(n)).join(" and ") : String(x.details[k])}</dd></span>
                ))}
              </dl>
            ))}
          </div>
        </section>
      )}

      {d.expenseByAccount.length > 0 && (
        <section className="nop-section">
          <h2>Income and expenses</h2>
          <div className="nop-pad">
            <div className="nop-table"><table>
              <thead><tr><th>Year</th><th>Account</th><th className="num">Amount</th></tr></thead>
              <tbody>{d.expenseByAccount.map((e, i) => <tr key={i}><td data-label="Year">{e.year}</td><td data-label="Account">{e.name}</td><td data-label="Amount" className="num">{money(e.cents)}</td></tr>)}</tbody>
            </table></div>
            <p className="nop-muted nop-mini" style={{ marginBottom: 0 }}>Expenses are positive; income shows in parentheses. See Reports for the full statements by property.</p>
          </div>
        </section>
      )}

      <section className="nop-section">
        <h2>Documents</h2>
        <div className="nop-pad">
          {d.documents.length === 0 ? <p className="nop-muted" style={{ margin: 0 }}>None filed under this property yet.</p> : (
            <ul style={{ margin: 0, paddingLeft: "1.1rem" }}>
              {d.documents.map((doc) => <li key={doc.id}><a href={fileLink(doc.id, actor.id)} target="_blank" rel="noopener">{doc.title}</a> <span className="nop-muted nop-mini">{doc.category}</span></li>)}
            </ul>
          )}
          <p style={{ marginBottom: 0 }}><Link href="/admin/nop/documents">Open Documents</Link></p>
        </div>
      </section>

      {!leasedIn && (
        <section className="nop-section" data-testid="nop-property-inventory">
          <h2>Inventory</h2>
          <div className="nop-pad">
            <Inventory items={items} locations={locations} categories={INVENTORY_CATEGORIES} owners={INVENTORY_OWNERS} conditions={INVENTORY_CONDITIONS} fixedLocation={c.address} />
          </div>
        </section>
      )}
    </>
  );
}
