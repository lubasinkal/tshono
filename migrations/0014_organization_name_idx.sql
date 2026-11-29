-- /api/companies/[name] matches on lower(name); a plain index cannot serve that.
create index if not exists organization_lower_name_idx on organization (lower(name));
