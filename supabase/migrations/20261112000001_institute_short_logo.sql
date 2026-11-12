-- A second, compact (square) logo for tight spaces such as the collapsed sidebar.
-- Stored in the public "branding" bucket like logo_path; the existing row policies cover it.
alter table public.institute_settings add column if not exists logo_short_path text;
