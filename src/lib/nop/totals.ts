import "server-only";
import { sql } from "drizzle-orm";
import { rowsOf, type Runner } from "./audit";

/** The numbers the brief's control-totals table lists, read back from the database. */
export type ControlTotals = {
  bankTransactions: number;
  journalEntries: number;
  cash3137: number;
  income: number;
  expenses: number;
  net: number;
  uncoded: number;
  middlebrookLoan: number;
  nicholsLoan: number;
  tbDebit: number;
  tbCredit: number;
  /** Credit-positive net for every account, as 08-control-totals.json writes it. */
  accountNets: Record<string, number>;
};

const n = (v: unknown) => Math.round(Number(v ?? 0) * 100) / 100;

/**
 * Totals for the entries the 2026 import created (source = 'seed-2026'), so a
 * later re-import is checked against the same data even after new entries are
 * added by hand.
 */
export async function seedTotals(run: Runner, source = "seed-2026", cashAsOf = "2026-12-31"): Promise<ControlTotals> {
  const counts = rowsOf<{ entries: number; bank: number }>(await run.execute(sql`
    select count(*)::int as entries, count(bank_txn_id)::int as bank from nop.journal_entry where source = ${source} and status = 'posted'`))[0];
  const nets = rowsOf<{ number: string; type: string; net: string }>(await run.execute(sql`
    select a.number, a.type, coalesce(sum(l.credit - l.debit), 0) as net
    from nop.account a
    left join nop.journal_line l on l.account_number = a.number
      and l.entry_id in (select id from nop.journal_entry where source = ${source} and status = 'posted')
    group by a.number, a.type order by a.number`));
  const cash = rowsOf<{ v: string }>(await run.execute(sql`
    select coalesce(sum(l.debit - l.credit), 0) as v from nop.journal_line l join nop.journal_entry e on e.id = l.entry_id
    where e.source = ${source} and e.status = 'posted' and l.account_number = '1000' and e.entry_date <= ${cashAsOf}::date`))[0];
  const accountNets: Record<string, number> = {};
  let income = 0, expenses = 0, uncoded = 0, tbDebit = 0, tbCredit = 0;
  for (const r of nets) {
    const v = n(r.net);
    accountNets[r.number] = v;
    if (r.type === "Income") income += v;
    if (r.type === "Expense") expenses -= v;
    if (r.type === "Uncoded") uncoded += v;
    if (v < 0) tbDebit -= v; else tbCredit += v;
  }
  return {
    bankTransactions: counts?.bank ?? 0,
    journalEntries: counts?.entries ?? 0,
    cash3137: n(cash?.v),
    income: n(income),
    expenses: n(expenses),
    net: n(income - expenses),
    uncoded: n(uncoded),
    middlebrookLoan: accountNets["2500"] ?? 0,
    nicholsLoan: accountNets["2510"] ?? 0,
    tbDebit: n(tbDebit),
    tbCredit: n(tbCredit),
    accountNets,
  };
}

export type Check = { label: string; expected: number; actual: number; ok: boolean; money: boolean };

/** Compare with 08-control-totals.json, exactly to the cent. */
export function compareTotals(t: ControlTotals, control: Record<string, unknown>, loans?: { middlebrook?: number; nichols?: number }): Check[] {
  const c = (label: string, expected: unknown, actual: number, money = true): Check => {
    const e = n(expected);
    return { label, expected: e, actual, ok: Math.abs(e - actual) < 0.005, money };
  };
  const checks: Check[] = [
    c("Bank transactions", control.bank_transactions, t.bankTransactions, false),
    c("Journal entries", control.journal_entries, t.journalEntries, false),
    c("Cash, account ending 3137, December 31, 2026", control.cash_3137_2026_12_31, t.cash3137),
    c("2026 income", control.income, t.income),
    c("2026 expenses", control.expenses, t.expenses),
    c("Net income", control.net_before_uncoded, t.net),
    c("Uncoded, net", control.uncoded_net, t.uncoded),
    c("Middlebrook loan balance", loans?.middlebrook ?? (control.account_net_amounts as Record<string, number> | undefined)?.["2500"], t.middlebrookLoan),
    c("Nichols loan balance", loans?.nichols ?? (control.account_net_amounts as Record<string, number> | undefined)?.["2510"], t.nicholsLoan),
    c("Trial balance, debit side", control.trial_balance_each_side, t.tbDebit),
    c("Trial balance, credit side", control.trial_balance_each_side, t.tbCredit),
  ];
  const nets = (control.account_net_amounts ?? {}) as Record<string, number>;
  for (const [acct, want] of Object.entries(nets)) checks.push(c(`Account ${acct} net`, want, t.accountNets[acct] ?? 0));
  return checks;
}
