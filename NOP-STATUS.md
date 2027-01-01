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

### Phase 2, part 2: Properties (tested)
- Cards (`src/lib/nop/properties.ts`): photo, value, loan owed (from the schedule),
  rent (signed leases; an unsigned lease shows with its start date), average monthly
  costs over the last 12 months, insurance status, warnings. Ridglea shows as leased
  in with rent paid; never value or loan.
- Property page: details, plain-words warnings, rooms at 115 W. River with stated
  rent and a ballpark at the lease's rate per sq ft, values and property tax by year
  (tax paid from bank lines coded 6500; protest fees from 6450), loan, leases,
  insurance (the package's "missing" placeholder is hidden once a real policy is
  on file), income and expenses, documents, inventory.
- No night log: the owners did not keep one (OWNER_USE warning says so).
- Inventory at 115 W. River, 4121 Middlebrook and 526 Broadway, Meridian (not an
  NOP property): quick entry with camera, "Gone" for sold items, CSV, a printable
  list (`/api/nop/inventory?format=print`), and January 1 totals by place and owner.
- Photos: upload (stored privately as Photos documents). Street View works once
  `GOOGLE_MAPS_API_KEY` is set in Vercel; without it the button is off.
- Update files (`src/lib/nop/update.ts`, Settings step 3): later facts load as a
  small JSON file, never in code. The first one (sent to the owner, not in git)
  carries 115 W. River's appraisal record R20592 (2016 to 2026) and the 2026-27
  Wesco/AmTrust policy WBP2131242 00, and clears "insurance not confirmed".
- Setup adds columns (values detail, photos, inventory location) and `update_run`,
  so Settings asks to run setup again after this deploy.

### Phase 2, part 3: Documents and Overview (tested)
- Documents: choose several files or a zip; zips open in the browser and each
  file is filed from its name and folder (`src/lib/nop/classify.ts`, rules only,
  no AI): category, property (street number and name, appraisal account,
  insurer, or the county or town of a single owned property), year, and
  "highly confidential" for EIN letters. The owner checks every row before
  saving; a file the rules cannot place waits for a category. Duplicates are
  skipped by fingerprint. Filters by property, year and category, search,
  re-filing, and a 30-day trash (removed for good after 30 days, with its
  pieces; every step audited). A "Prospects" category holds prospect files
  until the Prospects tab (phase 6).
- Overview: needs attention (overdue reminders, rent not in after the 5th,
  bank lines waiting for an account, insurance missing or renewing within 45
  days, leases and loans ending within 90 days, open questions marked "now"),
  the next five due dates with Done, cash, this month's rent and loan
  payments (paid or not), and net income so far this year; quick buttons.
- Reminders: each reminder in the calendar becomes a task when it is within
  45 days (`src/lib/nop/overview.ts`); "next business day" rolls past
  weekends only (not holidays). Emails arrive in phase 5.
- Update files can now close open questions they answer ("answered").

### Phase 3: Leases, Loans, Insurance, lease templates (tested)
- Leases (`src/lib/nop/leases.ts`): NOP collecting and NOP paying views; each
  lease shows parties, term, rent (base plus taxes-and-insurance estimate for
  triple net), deposit, related-party badge, signed copy, versions, consent,
  fair rent support, rent history and balance due. Monthly charges are made
  for active leases through the current month (a lease with no start date
  starts with the first month of the books). Rent lines in the books (4000 for
  rent NOP collects, 6550 for rent it pays) are applied to the oldest open
  charges; one deposit can cover several charges or part of one. A related
  lease paid from an owner's personal account (ending 0394) is flagged.
- Late fees are suggested only for homes NOP rents out, only when the lease
  has late-fee terms, never above the limit in the tax and law rules, and
  nothing is charged until an owner approves it. Charges can be waived with a
  reason (audited).
- Yearly taxes-and-insurance true-up for triple net leases: estimate billed vs
  property taxes and insurance paid on the property × the tenant's share, a
  printable statement, and a charge or credit.
- Templates (`src/lib/nop/templates.ts`, `lease-docs.ts`): templates 01–06 are
  read from Documents (category Templates). Form prefilled from the property,
  lease or loan; refuses blank required fields; preview PDF; saving keeps the
  Word file and PDF with the lease and creates or updates the draft lease. A
  lease turns active only after its signed copy is uploaded and confirmed.
  Related-party leases and loans get the company consent from template 06.
  115 W. River: a term over three years or a purchase option / right of first
  refusal is refused, with the reason. The templates' gold fill-in marking is
  removed from filled values; their wording is unchanged.
- Loans (`src/lib/nop/loans.ts`): NOP paying and NOP collecting views; balance,
  rate, payment, maturity and the balloon due then, holder history and change
  of holder (the original schedule never changes), documents, interest and
  principal by year. Payments in the books are matched to the schedule in
  order (one payment can cover two months); rows before the books are marked
  so. Record a payment as one balanced entry: split the interest out of a bank
  payment put wholly on the loan account, or record one an owner paid
  personally (owner contribution). Interest = balance × rate ÷ 12 per month,
  to the cent, editable. "Terms not confirmed" warning until an owner marks
  them confirmed. Add a loan with a live schedule (the last payment absorbs
  rounding and any balloon); it gets its own account. Yearly interest summary
  (loans NOP pays) and year-end letter (loans NOP made), printable.
- Insurance (`src/lib/nop/insurance.ts`): every policy by property, add and
  edit (audited), insurance documents, red "No policy on file" for an owned
  property with no active policy.
- Checked: rebuilt schedules match the package's schedules row for row
  (Middlebrook 118 of 119 rows; its last package row leaves the $342,393.51
  balloon outside the schedule).

### Phase 4: Reports and the accountant package (tested)

- Reports (`src/lib/nop/reports.ts`, layouts in `report-render.ts`): general
  ledger (filter by account, property or vendor; opening and running balances),
  rent roll and unpaid rent, loan balances and interest by year (checked against
  the loan accounts), owner contributions and draws, payments by vendor for 1099
  review, and income and expense by property in the Schedule E line order,
  marked "For the accountant to review".
- Profit and loss, balance sheet and cash summary compare with the prior period
  or the same dates a year earlier.
- Every number and line opens the ledger behind it (by-month cells open that
  month; by-property cells that property; balance-sheet lines their full history).
- Excel downloads (`src/lib/nop/xlsx.ts`, a small writer, no new package): one
  report, or every report as one workbook.
- Taxes tab: Accountant package and 1099s.
- Accountant package (`src/lib/nop/package.ts`): checklist; one zip with a cover
  page (totals, checklist, every open question, contents), all reports as PDF
  and Excel, the general ledger, loan schedules, asset list and inventory, the
  night-log note, the mileage log, the 1099 review and the chosen documents.
  Saved under Documents → Tax returns; it cannot be refiled or trashed. "Sent"
  date and recipient are recorded.
- The accountant's link: `/nop-package/<token>`, no login, 7, 14 or 30 days.
  Only a hash of the token is stored; the full link is shown once. Making a new
  link ends every other live link, so one package is open at a time. Opens and
  downloads are counted and logged. Unknown, ended or expired links get "not
  found". The page is not indexed and sends no referrer.
- Loan pages now say when scheduled payments are inside the opening balance
  (4121 Middlebrook: January to March 2026), with the interest that is therefore
  not in the 2026 expenses, for the accountant.
- Setup: adds columns to `nop.accountant_package` and the `nop.package_link`
  table. Press "Set up NOP" once more after this update.

### Phase 5: Taxes, reminder emails, the yearly rule update (tested)

- Reminder engine (`src/lib/nop/tasks.ts`): reads each reminder's due rule
  (once, monthly day N, yearly MM-DD, "next business day"), federal holidays
  (observed dates, plus DC Emancipation Day for IRS dates), and conditions
  (filing type, extensions filed). Tasks are created 45 days ahead (or the
  longest reminder lead); creating them twice adds nothing.
- Taxes → This year: every tax and property tax item by month with status,
  steps, proof and official source; "show every reminder" adds the monthly ones.
  Extension checkboxes for the prior tax year.
- Task page `/admin/nop/tasks/<id>`: what to do, steps, source, and Mark done
  (with optional proof document and note), Snooze, Not needed this time (needs
  a reason), Open it again. Opening the page, including the email's Mark done
  link, changes nothing; only the button does. Signed-in owners only.
- Taxes → Property tax: by property and year — notice value, protest, final
  value, bill, date paid, receipts (Property tax documents for that year), and
  what the books show paid (that year and the next January). Editable, audited.
- Taxes → Rules: the current rule set with value, source, date checked and who
  approved it; Approve for a proposed set. Past versions never change.
- Taxes → Yearly update (`src/lib/nop/rules.ts`): Copy prompt (filled with the
  date, tax year, properties and counties, filing type, rules JSON, reminders
  JSON); paste Claude's answer; the app checks the format, shows current and
  proposed side by side (changed, new, unconfirmed, kept), and saves a new
  approved version only on Approve. Reminder changes apply to future dates.
  Approving closes the open "ask Claude" task. The app calls no AI service.
- Reminder emails (`src/lib/nop/reminders.ts`, job at `/api/cron/nop-reminders`):
  Vercel calls it at 12:00 and 13:00 UTC; it sends only once it is 7:00 a.m. or
  later in Central time, so 7:00 holds in winter and summer. One email per day
  combining everything due; each reminder has its own dedupe key in
  `nop.email_log`, so a second run sends nothing. After missed days, only the
  latest reminder per task goes out. Overdue items repeat every 3 days (per
  reminder). Done, skipped, snoozed, paused and no-longer-applicable tasks send
  nothing. Failed sends are tried 3 times, retried on the next run, and warned
  about on the Overview and in Settings. Monthly summary on the 1st. Numbers of
  6+ digits are removed from emails (dates and phone numbers kept). Plain text
  and HTML versions, NOP header image, Open task and Mark done buttons.
- Settings → Reminders and email: recipients, Send test email, Send today's
  reminders now, last run, recent emails, and every reminder with Add, Edit,
  Pause and Test. Settings also has the federal filing type (audited); setting
  it closes the "confirm how the LLC files" task.
- Setup: adds `nop.tax_year_status`, `nop.reminder_run`, and columns on
  `nop.email_log` and `nop.task`. Press "Set up NOP" once more after this update.
- Fixed: a few screens used the server's date (UTC) for "this year", which is
  wrong on New Year's Eve evening in Texas; they now use Central time.

### Phase 6: Prospects, Settings, phone layout (tested)

- Prospects (`src/lib/nop/prospects.ts`): the package's 13 prospects in their
  three groups, with asking price, appraisal value, repair estimate, offer,
  expected rent, notes and files. Add and edit (audited); the same address
  can't be added twice. Groups where every prospect was passed on are hidden
  until "Show passed groups too".
- Prospect files: the imported Prospects files are matched to a prospect by its
  appraisal ID or address in the file name; the rest show as the group's files
  (by the folder they came from). "Keep here" files one for good
  (`nop.document.prospect_id`). New files upload privately under Documents →
  Prospects and are filed with the prospect.
- Cash-flow calculator: rent less vacancy, the loan payment (down payment,
  rate, years), property tax (tax value × rate), insurance (a quote, or 0.6% of
  price a year as an estimate) and repairs (% of rent); cash in and yearly cash
  return. Recalculates as you type; Save keeps the inputs on the prospect.
- Turn into property: after closing, adds the property as owned (code, county,
  kind, closing date, price), gives it the next free cost account (1540, 1550,
  ...), moves the prospect's files to the property, and marks the prospect
  Closed. It can't be done twice. The purchase itself is still recorded from
  the bank line in Bookkeeping.
- Settings tabs: Setup; Company and members; Contacts; Bank and accounts;
  Reminders and email.
  - Company details (legal name, addresses, registered agent, phones,
    accountant with email and phone, annual meeting, fiscal year end, cash or
    accrual, formation date). The Texas taxpayer number contains the EIN, so
    only its last four digits are kept.
  - Members: saved as a list; shares must add up to 100%.
  - Contacts: add and edit, W-9 status (feeds the 1099 review), tax ID last
    four only; notes refuse a Social Security number or EIN.
  - Bank accounts: last four digits only, linked to an asset account; a full
    account number in the name is refused.
  - Chart of accounts: add, rename, describe, turn off. Numbers never change;
    the type changes only while nothing is posted; the first digit must match
    the type; Cash and accounts used by a bank account can't be turned off.
    Renaming renames the report line. Coding rules stay on Bookkeeping.
- Phone layout: every NOP page (30 checked) fits a 390-pixel screen; table
  cells carry their column names when rows stack on a phone.
- Setup: adds `nop.document.prospect_id` and `nop.prospect.property_id`. Press
  "Set up NOP" once more after this update.

## Next

- Receipts attached to ledger lines (Bookkeeping).
- Later: a customer portal (the owner asked about one at /customer).

## Decisions

- Owners are set by environment variable, not by a User Management permission,
  so no admin can grant NOP to themselves.
- Files are stored in the database rather than the site's Blob storage (which
  is public), so no new service is needed. Neon storage use grows with the files.
- The seed data is loaded by upload, not committed to git.
- Statement account labels come from the chart of accounts (for example "Cost of
  115 W River"); renaming an account renames its line.
- Statement notes are edited per year on the Reports → Notes tab.
- 1099 review: card payments are counted apart (the card company reports them);
  interest of $600 or more to a person is flagged for Form 1099-INT; rent and
  services use the threshold in the tax and law rules ($2,000 for 2026, with its
  IRS source). Payees whose names look like corporations are marked "probably
  not". The accountant decides.
- Schedule E layout puts the loan interest on line 13 (lenders are people, not
  banks); "Other" accounts keep their own names on line 19.

## Environment variables

| Name | Needed for | Value |
|---|---|---|
| `NOP_OWNER_EMAILS` | Who can see NOP | Comma-separated sign-in emails. Unset means max@texaslawsmith.com only. |
| `NOP_DATA_KEY` | Encrypting the EIN | 32 random bytes as 64 hex characters (for example `openssl rand -hex 32`). |
| `CRON_SECRET` | The daily reminder email job | Any long random string (already used by the site's other scheduled jobs; if it is set, nothing to do). |
| `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS` (or `RESEND_API_KEY`) | Sending reminder emails | The firm's existing email settings. |
| `GOOGLE_MAPS_API_KEY` | Optional: Street View photos | A Google Maps Platform key with the Street View Static API enabled. |
| `DATABASE_URL`, `AUTH_SECRET` | Already set | — |

## Known problems and open points

- Jessica's sign-in email is needed for `NOP_OWNER_EMAILS`. Create her admin login
  first, then add her email; until then a person who creates a login with that
  email first would get access.
- The PDF engine has not been run on Vercel for NOP (it is the same engine the
  engagement letters use).
- The 4121 Middlebrook loan terms are still "calculated" until the lender's
  signed confirmation; mark them confirmed on the loan page when it arrives.
- The 4121 Middlebrook lease to TMS Law has no signed lease, start date or fair
  rent support on file; make it from template 02 when ready.
