/**
 * The New Orleans Properties database: its own `nop` schema, apart from every
 * law-firm table. Adapted from specs/schema.sql in the NOP portal package.
 *
 * Every statement can be run again safely. Nothing here runs on its own: the
 * owner creates the tables from NOP → Settings ("Set up NOP"); it only adds,
 * never changes or removes an existing table. Money is numeric(14,2); posted entries are never deleted,
 * only reversed.
 *
 * Additions to the package's plan:
 *  - journal_entry.source_ref: the import's key for each seeded entry, so the
 *    import can run again without making duplicates.
 *  - unique keys on member, contact, open_item, prospect, bank_account and
 *    insurance policies, for the same reason.
 *  - document.deleted_at (30-day trash), upload_state and original_name; the
 *    file bytes live in nop.file_chunk (private: never in a public folder).
 *  - task_template.first_due, loan_holder.holder_name, mileage, import_run.
 */
export const NOP_DDL: string[] = [
  `create schema if not exists nop`,

  `create table if not exists nop.company (
    id int primary key default 1 check (id = 1),
    legal_name text not null, settings jsonb not null default '{}',
    ein_encrypted bytea, ein_last4 char(4),
    federal_filing_type text not null default 'unconfirmed' check (federal_filing_type in ('unconfirmed','form_1065','schedule_e_joint','other')),
    reminder_email text not null, updated_at timestamptz not null default now())`,
  `create table if not exists nop.member (id bigint generated always as identity primary key, name text not null unique, percent numeric(5,2) not null, roles text[] not null default '{}', capital_contribution numeric(14,2))`,
  `create table if not exists nop.contact (
    id bigint generated always as identity primary key, name text not null unique, role text, email text, phone text, address text,
    tax_form_status text not null default 'unknown', tax_id_last4 char(4), is_1099_eligible boolean, notes text)`,
  `create table if not exists nop.property (
    id bigint generated always as identity primary key, code text unique not null, address text not null, county text, type text not null,
    status text not null check (status in ('owned','leased_in','leased_in_unconfirmed','sold','prospect')),
    acquired_on date, purchase_price numeric(14,2), land_basis numeric(14,2), building_basis numeric(14,2),
    details jsonb not null default '{}', flags text[] not null default '{}')`,
  `create table if not exists nop.property_space (
    id bigint generated always as identity primary key, property_id bigint not null references nop.property, letter text, name text not null, sqft numeric(10,2), use text,
    details jsonb not null default '{}', unique (property_id, letter))`,
  `create table if not exists nop.property_value (
    id bigint generated always as identity primary key, property_id bigint not null references nop.property, tax_year int not null,
    notice_value numeric(14,2), final_total numeric(14,2), final_land numeric(14,2), final_improvements numeric(14,2),
    tax_billed numeric(14,2), tax_paid_on date, protest_status text, unique (property_id, tax_year))`,
  `create table if not exists nop.asset (
    id bigint generated always as identity primary key, property_id bigint references nop.property, room text, name text not null, category text,
    serial_number text, acquired_on date, cost numeric(14,2), condition text, owner text not null default 'NOP', disposed_on date, notes text)`,
  `create table if not exists nop.loan (
    id bigint generated always as identity primary key, code text unique not null,
    direction text not null check (direction in ('nop_paying','nop_collecting')),
    property_id bigint references nop.property, counterparty_id bigint references nop.contact, original_party text,
    note_date date not null, principal numeric(14,2) not null check (principal > 0), annual_rate numeric(8,6) not null check (annual_rate >= 0),
    rate_status text not null default 'unconfirmed', payment numeric(14,2) not null, first_payment date not null, due_day int not null check (due_day between 1 and 31),
    amortization_months int, maturity date not null, related_party boolean not null default false, details jsonb not null default '{}')`,
  `create table if not exists nop.loan_holder (
    id bigint generated always as identity primary key, loan_id bigint not null references nop.loan, contact_id bigint references nop.contact,
    holder_name text not null, from_date date, to_date date, details jsonb not null default '{}', unique (loan_id, holder_name))`,
  `create table if not exists nop.loan_schedule (
    loan_id bigint not null references nop.loan, no int not null, due date not null, payment numeric(14,2) not null, interest numeric(14,2) not null,
    principal numeric(14,2) not null, balance numeric(14,2) not null, primary key (loan_id, no), check (payment = interest + principal))`,
  `create table if not exists nop.lease (
    id bigint generated always as identity primary key, code text unique not null,
    direction text not null check (direction in ('nop_collecting','nop_paying','informational')),
    property_id bigint not null references nop.property, counterparty_id bigint references nop.contact,
    status text not null check (status in ('draft','active','month_to_month','unconfirmed','ended')),
    rent_type text not null check (rent_type in ('gross','modified_gross','triple_net','other')),
    base_rent numeric(14,2) not null, nnn_estimate numeric(14,2) not null default 0, due_day int not null default 1,
    starts_on date, ends_on date, deposit numeric(14,2) not null default 0, related_party boolean not null default false,
    market_support jsonb not null default '[]', details jsonb not null default '{}', check (ends_on is null or starts_on is null or ends_on >= starts_on))`,
  `create table if not exists nop.rent_charge (
    id bigint generated always as identity primary key, lease_id bigint not null references nop.lease, due date not null,
    kind text not null check (kind in ('base','nnn','true_up','late','other')), amount numeric(14,2) not null, waived_reason text, unique (lease_id, due, kind))`,
  `create table if not exists nop.account (number text primary key, name text not null, type text not null check (type in ('Asset','Liability','Equity','Income','Expense','Uncoded')), use text, active boolean not null default true)`,
  `create table if not exists nop.bank_account (id bigint generated always as identity primary key, name text not null, last4 char(4) not null unique, account_number text not null references nop.account, active boolean not null default true)`,
  `create table if not exists nop.period (month date primary key check (extract(day from month) = 1), status text not null default 'open' check (status in ('open','locked')), locked_by text, locked_at timestamptz, unlock_reason text)`,
  `create table if not exists nop.bank_txn (
    id bigint generated always as identity primary key, bank_account_id bigint not null references nop.bank_account, posted_on date not null, type text, description text not null,
    amount numeric(14,2) not null, balance numeric(14,2), pending boolean not null default false,
    fingerprint text not null, occurrence int not null default 1,
    import_id bigint, unique (bank_account_id, fingerprint, occurrence))`,
  `create table if not exists nop.journal_entry (
    id bigint generated always as identity primary key, entry_date date not null, memo text, source text not null, source_ref text unique, bank_txn_id bigint unique references nop.bank_txn,
    status text not null default 'posted' check (status in ('draft','posted','reversed')), reverses_id bigint references nop.journal_entry, created_by text not null, created_at timestamptz not null default now())`,
  `create table if not exists nop.journal_line (
    id bigint generated always as identity primary key, entry_id bigint not null references nop.journal_entry, account_number text not null references nop.account,
    debit numeric(14,2) not null default 0 check (debit >= 0), credit numeric(14,2) not null default 0 check (credit >= 0), check ((debit = 0) <> (credit = 0)),
    property_id bigint references nop.property, contact_id bigint references nop.contact, loan_id bigint references nop.loan, lease_id bigint references nop.lease,
    coding_status text not null default 'clear' check (coding_status in ('clear','likely','guess','ask')), vendor text, note text)`,
  `create index if not exists journal_line_account_idx on nop.journal_line (account_number)`,
  `create index if not exists journal_line_entry_idx on nop.journal_line (entry_id)`,
  `create index if not exists journal_entry_date_idx on nop.journal_entry (entry_date)`,
  `create table if not exists nop.rent_payment (id bigint generated always as identity primary key, charge_id bigint not null references nop.rent_charge, journal_line_id bigint not null references nop.journal_line, amount numeric(14,2) not null check (amount > 0))`,
  `create table if not exists nop.coding_rule (id bigint generated always as identity primary key, priority int not null default 100, pattern text not null, account_number text not null references nop.account, property_id bigint references nop.property, contact_id bigint references nop.contact, auto_post boolean not null default false)`,
  `create table if not exists nop.insurance_policy (
    id bigint generated always as identity primary key, property_id bigint references nop.property, insurer text, agent text, policy_number text, starts_on date, ends_on date,
    premium numeric(14,2), lender_named boolean, status text, details jsonb not null default '{}')`,
  `create unique index if not exists insurance_policy_key on nop.insurance_policy (coalesce(property_id, 0), coalesce(policy_number, ''), coalesce(starts_on, '1900-01-01'))`,
  `create table if not exists nop.use_log (id bigint generated always as identity primary key, property_id bigint not null references nop.property, night date not null, person text not null, purpose text not null, notes text, unique (property_id, night, person))`,
  `create table if not exists nop.mileage (
    id bigint generated always as identity primary key, trip_date date not null, miles numeric(8,1) not null check (miles > 0), place text not null, purpose text not null,
    company text not null check (company in ('NOP','TMS Law','Personal')), vehicle text, notes text, created_by text not null, created_at timestamptz not null default now())`,
  `create table if not exists nop.document (
    id bigint generated always as identity primary key, title text not null, original_name text, category text not null, storage_key text not null, sha256 text not null, bytes bigint not null, mime text not null,
    tax_year int, property_id bigint references nop.property, loan_id bigint references nop.loan, lease_id bigint references nop.lease, journal_entry_id bigint references nop.journal_entry,
    confidential boolean not null default true, highly_confidential boolean not null default false, notes text,
    upload_state text not null default 'uploading' check (upload_state in ('uploading','ready')),
    uploaded_by text not null, uploaded_at timestamptz not null default now(), deleted_at timestamptz, deleted_by text)`,
  `create index if not exists document_sha_idx on nop.document (sha256)`,
  `create table if not exists nop.file_chunk (document_id bigint not null references nop.document on delete cascade, no int not null, data bytea not null, primary key (document_id, no))`,
  `create table if not exists nop.task_template (
    code text primary key, title text not null, category text not null, due_rule text not null, first_due date, applies_if text not null, remind_days_before int[] not null,
    overdue_every_days int not null default 3, steps jsonb not null, source text, note text, recipients text[] not null, active boolean not null default true)`,
  `create table if not exists nop.task (
    id bigint generated always as identity primary key, template_code text references nop.task_template, title text not null, due date not null, period_key text not null,
    steps jsonb not null default '[]', status text not null default 'open' check (status in ('open','done','skipped')), snoozed_until date, done_by text, done_at timestamptz,
    proof_document_id bigint references nop.document, notes text, unique (template_code, period_key))`,
  `create table if not exists nop.email_log (id bigint generated always as identity primary key, dedupe_key text unique not null, task_id bigint references nop.task, recipient text not null, subject text not null, status text not null, provider_id text, error text, attempts int not null default 0, created_at timestamptz not null default now(), sent_at timestamptz)`,
  `create table if not exists nop.tax_rule_set (id bigint generated always as identity primary key, tax_year int not null, version int not null, payload jsonb not null, status text not null default 'proposed' check (status in ('proposed','approved','retired')), checked_on date not null, approved_by text, approved_at timestamptz, unique (tax_year, version))`,
  `create table if not exists nop.open_item (id bigint generated always as identity primary key, item text not null unique, owner text, priority text, answer text, status text not null default 'open', created_at timestamptz not null default now(), closed_at timestamptz)`,
  `create table if not exists nop.prospect (id bigint generated always as identity primary key, group_name text, address text not null unique, status text not null, cad text, figures jsonb not null default '{}', notes text)`,
  `alter table nop.document add column if not exists prospect_id bigint references nop.prospect`,
  `alter table nop.prospect add column if not exists property_id bigint references nop.property`,
  `create table if not exists nop.accountant_package (id bigint generated always as identity primary key, tax_year int not null, built_at timestamptz not null default now(), storage_key text not null, totals jsonb not null, sent_on date, sent_to text)`,
  `create table if not exists nop.audit_log (id bigint generated always as identity primary key, at timestamptz not null default now(), actor text not null, action text not null, entity text not null, entity_id text, before jsonb, after jsonb)`,
  `create table if not exists nop.bank_import (id bigint generated always as identity primary key, at timestamptz not null default now(), actor text not null, file_name text, rows int not null default 0, added int not null default 0, duplicates int not null default 0, updated int not null default 0, skipped int not null default 0)`,
  // Bank-line fingerprints: account | date | amount | description (single spaces, upper case) | running balance.
  // Brings lines saved before that rule into line with it (see bankFingerprint in bank.ts).
  `update nop.bank_txn t set fingerprint = f.fp from (
     select id, encode(sha256(convert_to(bank_account_id::text || '|' || to_char(posted_on, 'YYYY-MM-DD') || '|' || to_char(amount, 'FM9999999999990.00') || '|' ||
       upper(btrim(regexp_replace(description, '\\s+', ' ', 'g'))) || '|' || coalesce(to_char(balance, 'FM9999999999990.00'), ''), 'UTF8')), 'hex') as fp from nop.bank_txn) f
   where f.id = t.id and t.fingerprint <> f.fp`,
  // Phase 2: appraisal detail by year, property photos, and inventory at any location (not only NOP's properties).
  `alter table nop.property_value add column if not exists assessed numeric(14,2)`,
  `alter table nop.property_value add column if not exists cap_loss numeric(14,2)`,
  `alter table nop.property_value add column if not exists source text`,
  `alter table nop.property add column if not exists photo_document_id bigint references nop.document`,
  `alter table nop.asset add column if not exists location text`,
  `alter table nop.asset add column if not exists photo_document_id bigint references nop.document`,
  `alter table nop.asset add column if not exists created_by text`,
  `alter table nop.asset add column if not exists created_at timestamptz not null default now()`,
  // Accountant package: what each one holds, the saved copy, and its expiring links (only a hash of each link is kept).
  `alter table nop.accountant_package add column if not exists document_id bigint references nop.document`,
  `alter table nop.accountant_package add column if not exists built_by text`,
  `alter table nop.accountant_package add column if not exists draft boolean not null default true`,
  `alter table nop.accountant_package add column if not exists contents jsonb not null default '[]'`,
  `alter table nop.accountant_package add column if not exists sent_by text`,
  `alter table nop.accountant_package add column if not exists note text`,
  // Reminders: which extensions were filed each tax year (some reminders depend on it), and each run of the reminder job.
  `create table if not exists nop.tax_year_status (tax_year int primary key, extension_filed boolean not null default false, owner_extension_filed boolean not null default false, updated_by text, updated_at timestamptz not null default now())`,
  `create table if not exists nop.reminder_run (id bigint generated always as identity primary key, at timestamptz not null default now(), trigger text not null, run_date date not null, result jsonb not null default '{}')`,
  `alter table nop.email_log add column if not exists kind text not null default 'task'`,
  `alter table nop.email_log add column if not exists run_date date`,
  `alter table nop.task add column if not exists skipped_reason text`,
  `create table if not exists nop.package_link (id bigint generated always as identity primary key, package_id bigint not null references nop.accountant_package, token_hash text not null unique, expires_at timestamptz not null, created_by text not null, created_at timestamptz not null default now(), revoked_at timestamptz, revoked_by text, last_opened_at timestamptz, opened_count int not null default 0)`,
  `create table if not exists nop.update_run (id bigint generated always as identity primary key, at timestamptz not null default now(), actor text not null, file_name text, result jsonb not null default '{}')`,
  `create table if not exists nop.statement_note (year int primary key, body text not null default '', updated_by text, updated_at timestamptz not null default now())`,
  `create table if not exists nop.import_run (id bigint generated always as identity primary key, at timestamptz not null default now(), actor text not null, source text not null, result text not null, inserted jsonb not null default '{}', checks jsonb not null default '[]')`,

  // Every posted entry must balance, and locked months cannot change.
  `create or replace function nop.check_entry() returns trigger language plpgsql as $$
declare e bigint := coalesce(new.entry_id, old.entry_id); d numeric; c numeric;
begin
  select coalesce(sum(debit),0), coalesce(sum(credit),0) into d, c from nop.journal_line where entry_id = e;
  if d <> c and exists (select 1 from nop.journal_entry where id = e and status <> 'draft') then
    raise exception 'Entry % does not balance: debits %, credits %', e, d, c;
  end if;
  return null;
end $$`,
  `do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'entry_balances' and tgrelid = 'nop.journal_line'::regclass) then
    create constraint trigger entry_balances after insert or update or delete on nop.journal_line deferrable initially deferred for each row execute function nop.check_entry();
  end if;
end $$`,
  `create or replace function nop.check_period() returns trigger language plpgsql as $$
begin
  if tg_op <> 'INSERT' and exists (select 1 from nop.period where month = date_trunc('month', old.entry_date)::date and status = 'locked') then raise exception 'That month is locked'; end if;
  if tg_op <> 'DELETE' and exists (select 1 from nop.period where month = date_trunc('month', new.entry_date)::date and status = 'locked') then raise exception 'That month is locked'; end if;
  return coalesce(new, old);
end $$`,
  `create or replace trigger entry_period before insert or update or delete on nop.journal_entry for each row execute function nop.check_period()`,
  `create or replace function nop.check_line_period() returns trigger language plpgsql as $$
begin
  if exists (select 1 from nop.journal_entry e join nop.period p on p.month = date_trunc('month', e.entry_date)::date
             where e.id = coalesce(new.entry_id, old.entry_id) and p.status = 'locked') then raise exception 'That month is locked'; end if;
  return coalesce(new, old);
end $$`,
  `create or replace trigger line_period before insert or update or delete on nop.journal_line for each row execute function nop.check_line_period()`,
];
