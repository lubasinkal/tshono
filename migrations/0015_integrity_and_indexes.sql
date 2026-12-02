-- Integrity, automation and partial indexes. Constraints are NOT VALID: they
-- guard every new write without failing on rows that predate them; run
-- `alter table ... validate constraint ...` once old data is cleaned.

-- updated_at maintained by the database, so no writer can forget it.
-- (jobs is left out: indexing stamps indexed_at and must not bump updated_at.)
alter table employer_profiles add column if not exists updated_at timestamptz not null default now();

create or replace function set_updated_at() returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

drop trigger if exists applications_updated_at on applications;
create trigger applications_updated_at before update on applications
  for each row execute function set_updated_at();
drop trigger if exists jobseeker_profiles_updated_at on jobseeker_profiles;
create trigger jobseeker_profiles_updated_at before update on jobseeker_profiles
  for each row execute function set_updated_at();
drop trigger if exists employer_profiles_updated_at on employer_profiles;
create trigger employer_profiles_updated_at before update on employer_profiles
  for each row execute function set_updated_at();

-- Relations: a payment keeps pointing at the company it credited.
alter table polar_orders
  add column if not exists organization_id text references "organization"(id) on delete set null;

-- Value rules.
alter table jobs
  add constraint jobs_min_years_chk check (min_years >= 0) not valid,
  add constraint jobs_vacancies_chk check (vacancies >= 1) not valid,
  add constraint jobs_salary_chk check (salary_min >= 0 and salary_max >= coalesce(salary_min, 0)) not valid,
  add constraint jobs_employer_org_chk check (source <> 'employer' or organization_id is not null) not valid;
alter table employer_profiles
  add constraint employer_credits_chk check (featured_credits >= 0) not valid,
  add constraint employer_plan_chk check (plan in ('free', 'monthly', 'pass', 'annual')) not valid;
alter table polar_orders add constraint polar_orders_credits_chk check (credits >= 0) not valid;
alter table jobseeker_experience
  add constraint experience_dates_chk check (end_date is null or end_date >= start_date) not valid;

-- Better Auth's member table is hit on every employer/jobseeker request.
create index if not exists member_user_idx on member ("userId");
create index if not exists member_org_idx on member ("organizationId", "createdAt");

-- Partial indexes: only the rows the queries actually read.
drop index if exists jobs_status_idx;
create index if not exists jobs_live_posted_idx on jobs (posted_at desc) where status = 'live';
create index if not exists jobs_org_live_idx on jobs (organization_id) where status = 'live';
-- Featured boosts that lapsed after the job was last indexed (see scripts/expire-jobs.ts).
create index if not exists jobs_featured_idx on jobs (featured_until) where status = 'live' and featured_until is not null;
create index if not exists jobs_expiring_idx on jobs (closing) where status = 'live' and closing is not null;
drop index if exists jobs_dedupe_idx;
create index if not exists jobs_dedupe_idx on jobs (dedupe_key) where dedupe_key is not null;

-- Keyset pagination for candidate search: (updated_at, user_id) is a total order.
drop index if exists jobseeker_profiles_visible_idx;
create index if not exists jobseeker_profiles_visible_idx
  on jobseeker_profiles (updated_at desc, user_id desc) where visible_to_employers;
create index if not exists applications_user_page_idx on applications (user_id, created_at desc, id desc);
create index if not exists applications_job_page_idx on applications (job_id, created_at desc, id desc);
