# New Orleans Properties, LLC (NOP): status

The NOP section of the admin portal, built in phases from the NOP portal
package brief. This file says what is done, what is next, the decisions made,
and known problems, so the work can continue in another chat.

## Where it lives

- Live on the production branch `claude/maxwell-smith-firm-site-ddb4g1` (and the
  session branch `claude/maxwell-smith-firm-site-6hcesd`), at the owner's request.
- Pages: `src/app/admin/(panel)/nop/` (one folder per tab), styles in `nop.css`.
- Code: `src/lib/nop/`, components in `src/components/nop/`, API routes in `src/app/api/nop/`.
- Database: its own `nop` schema, created by `src/lib/nop/ddl.ts` when an owner
  presses "Set up NOP" in NOP → Settings. It only adds (create if not exists);
  nothing the law firm uses is changed or removed. Never added to the law firm's
  "Database updates".

## Done

### Phase 1: foundation (tested)
- Owners-only access. `NOP_OWNER_EMAILS` (Vercel env var) lists the owners; when
  unset, only max@texaslawsmith.com. Checked in the Edge middleware and again on
  the server in the layout, every action and every API route, against the login
  table. Everyone else, including law-firm owners and editors, gets 404 from every
  NOP page, API route and file link. Not part of User Management, so no admin can
  grant it.
- Sidebar item with the fleur-de-lis (owners only); NOP logo header; the eleven
  tabs with their own addresses; brand colors scoped to NOP; tabs scroll on a
  phone; tables turn into cards on a phone.
- Shared table (`NopTable`): search, sort, filter, CSV export, money right-aligned
  with negatives in parentheses.
- Database plan from `specs/schema.sql`, adapted (see the comment at the top of
  `ddl.ts`), with the balance and locked-month triggers.
- Import of seed 01–13 from the portal package zip, read in the browser (the data
  never goes into git). One transaction; every control total in
  `08-control-totals.json` must match to the cent or nothing is kept. Running it
  again adds nothing.
- Private files: stored in `nop.file_chunk` (database), uploaded in 3 MB pieces,
  checked by SHA-256, opened only through `/api/nop/file/<id>` with a link signed
  for one owner that expires in 5 minutes. Duplicate warning.
- EIN: AES-256-GCM with `NOP_DATA_KEY`; only the last four digits are shown or logged.
- Audit log (`nop.audit_log`) with before and after values; Settings shows it.

### Pulled forward from phase 4: financial statements (tested)
- Reports tab: Profit and Loss, by Property, by Month, Balance Sheet, Cash Summary,
  Trial Balance and Notes, for any date range, computed from the ledger.
- CSV (one or all), PDF (one or all; the by-month page prints landscape), Print.
  PDFs use the same headless Chromium as the engagement letters.
- Draft badge until every month in the range is locked.
- The 2026 numbers match `documents-current/NOP-2026-Financial-Statements.pdf` line by line.

### Phase 2, part 1: Bookkeeping (tested)
- Bank CSV import (`src/lib/nop/bank.ts`, `books.ts`): preview of every line before
  saving; duplicates by fingerprint (account, date, amount, description with spaces
  collapsed, running balance), so two real same-day charges are both kept; same
  date/amount/description with a different balance is a "possible duplicate" the
  owner must tick to keep; a pending item is matched when it posts and its entry
  moves to the posted date; lines in a closed month are skipped.
- Coding suggestions: owner transfers (personal checking 0394) are contributions or
  draws; then saved rules; then how earlier lines from the same vendor were coded.
  Checks and plain deposits always ask.
- To review (Ask, Guess, Likely), tick and accept, Code (optionally save a rule),
  Split (parts must add up to the bank amount), Ledger with dates.
- Close months: only when nothing is marked Ask and the bank balance matches the
  books. Reopen needs a reason. A line in a closed month is fixed by a correcting
  entry in an open month (cash untouched).
- Mileage log (NOP, TMS Law, Personal) with yearly totals.
- Setup adds `nop.bank_import` and rewrites existing bank fingerprints to the shared
  rule, so Settings asks to run setup once more after this deploy.

## Next

- Phase 2, rest: Overview (needs attention, due dates, rent and loan figures),
  Properties (cards, property pages, spaces, values, inventory, night log), Documents
  (search, filters, preview, 30-day trash, receipts attached to ledger lines, filing
  the owners' records).
- Phase 3: Leases, Loans, Insurance, lease templates.
- Phase 4: the remaining reports, comparisons, drill-down, accountant package.
- Phase 5: Taxes, reminder emails, the yearly rule update.
- Phase 6: Prospects, polish.

## Decisions

- Owners are set by environment variable, not by a User Management permission,
  so no admin can grant NOP to themselves.
- Files are stored in the database rather than the site's Blob storage (which
  is public), so no new service is needed. Neon storage use grows with the files.
- The seed data is loaded by upload, not committed to git.
- Statement account labels come from the chart of accounts (for example "Cost of
  115 W River"); renaming an account renames its line.
- Statement notes are edited per year on the Reports → Notes tab.

## Environment variables

| Name | Needed for | Value |
|---|---|---|
| `NOP_OWNER_EMAILS` | Who can see NOP | Comma-separated sign-in emails. Unset means max@texaslawsmith.com only. |
| `NOP_DATA_KEY` | Encrypting the EIN | 32 random bytes as 64 hex characters (for example `openssl rand -hex 32`). |
| `DATABASE_URL`, `AUTH_SECRET` | Already set | — |

## Known problems and open points

- Jessica's sign-in email is needed for `NOP_OWNER_EMAILS`. Create her admin login
  first, then add her email; until then a person who creates a login with that
  email first would get access.
- The PDF engine has not been run on Vercel for NOP (it is the same engine the
  engagement letters use).
- The 115 W. River policy (AmTrust, 2026–27) and the owners' source documents are
  to be entered through the app (Insurance in phase 3, Documents in phase 2).
