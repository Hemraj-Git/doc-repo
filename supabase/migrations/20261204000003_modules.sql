-- =============================================================================
-- Optional features. "Students & certificates" can be switched off for clients
-- that are not institutes: Students, Certificate Types, the Verification Log and
-- the public verification pages are then hidden. Their records are kept.
-- =============================================================================

alter table public.institute_settings add column students_enabled boolean not null default true;

-- The signed-in context carries the switches, so pages need no extra query.
create or replace function public.my_context()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'profile', jsonb_build_object(
      'id', p.id,
      'full_name', p.full_name,
      'email', p.email,
      'employee_code', p.employee_code,
      'designation', p.designation,
      'is_active', p.is_active,
      'must_change_password', p.must_change_password
    ),
    'department', jsonb_build_object('id', d.id, 'name', d.name, 'code', d.code),
    'is_hod', coalesce(d.head_user_id = p.id, false),
    'has_subordinates', exists (select 1 from public.profiles s where s.reports_to_id = p.id and s.is_active),
    'roles', coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'system_key', r.system_key) order by r.name)
      from public.user_roles ur
      join public.roles r on r.id = ur.role_id
      where ur.user_id = p.id
    ), '[]'::jsonb),
    'permissions', case when p.is_active then coalesce((
      select jsonb_agg(distinct rp.permission_key)
      from public.user_roles ur
      join public.role_permissions rp on rp.role_id = ur.role_id
      where ur.user_id = p.id
    ), '[]'::jsonb) else '[]'::jsonb end,
    'modules', jsonb_build_object(
      'students', coalesce((select s.students_enabled from public.institute_settings s limit 1), true)
    )
  )
  from public.profiles p
  join public.departments d on d.id = p.department_id
  where p.id = auth.uid();
$$;

-- The public verification pages check the switch first.
create or replace function public.public_institute()
returns jsonb language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('name', institute_name, 'address', address, 'contact_email', contact_email, 'logo_path', logo_path,
                            'students_enabled', students_enabled)
  from public.institute_settings limit 1;
$$;
