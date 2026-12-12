-- Lift status now comes from gastein.com, which groups lifts and slopes per area ("Berg").
alter table public.lift_status
  add column area text,
  add column position int not null default 0;

-- Rows from the old Intermaps feed have no area; the next run replaces them.
delete from public.lift_status where area is null;
