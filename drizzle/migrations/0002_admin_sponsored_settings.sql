-- ads: sponsored direct video support
alter table public.ads drop constraint if exists ads_platform_check;
alter table public.ads add constraint ads_platform_check check (platform in ('tiktok','twitter','video'));
alter table public.ads add column if not exists video_url text;
alter table public.ads add column if not exists click_url text;
alter table public.ads add column if not exists sponsored boolean not null default false;
alter table public.ads add column if not exists max_views_per_user int not null default 1;
alter table public.ads add column if not exists impressions int not null default 0;
alter table public.ads add column if not exists source text not null default 'manual';

drop index if exists public.credit_log_user_ad;
create index if not exists credit_log_user_ad_idx on public.credit_log(user_id, ad_id);

-- richer device / location info for admin
alter table public.device_fingerprints add column if not exists ip text;
alter table public.device_fingerprints add column if not exists city text;
alter table public.device_fingerprints add column if not exists region text;
alter table public.device_fingerprints add column if not exists user_agent text;
alter table public.device_fingerprints add column if not exists isp text;
alter table public.device_fingerprints add column if not exists last_seen timestamptz not null default now();
alter table public.profiles add column if not exists last_seen_at timestamptz;

-- app settings (admin-only, read through server)
create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
grant all on public.app_settings to service_role;
alter table public.app_settings enable row level security;
insert into public.app_settings(key, value) values
  ('sponsor_every_n', '3'::jsonb),
  ('last_x_sync', '0'::jsonb)
on conflict do nothing;

-- admin is a fixed email
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, display_name, avatar_url)
  values (new.id, new.email,
          coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', split_part(new.email,'@',1)),
          new.raw_user_meta_data->>'avatar_url');
  insert into public.user_roles (user_id, role) values (new.id, 'user');
  if lower(new.email) = 'gsal4066@gmail.com' then
    insert into public.user_roles (user_id, role) values (new.id, 'admin') on conflict do nothing;
  end if;
  return new;
end; $$;

create or replace function public.claim_watch(_session uuid, _user uuid, _text text, _reward int, _min_seconds int)
returns bigint language plpgsql security definer set search_path = public as $$
declare s record; a record; new_total bigint; today_count int; prior int;
begin
  select * into s from public.watch_sessions where id = _session and user_id = _user for update;
  if not found then raise exception 'SESSION_NOT_FOUND'; end if;
  if s.claimed_at is not null then raise exception 'ALREADY_CLAIMED'; end if;
  if now() - s.started_at < make_interval(secs => _min_seconds) then raise exception 'TOO_FAST'; end if;
  if (select blocked from public.profiles where id = _user) then raise exception 'BLOCKED'; end if;
  select count(*) into today_count from public.credit_log where user_id = _user and created_at > now() - interval '24 hours';
  if today_count >= 50 then raise exception 'DAILY_LIMIT'; end if;
  select * into a from public.ads where id = s.ad_id;
  select count(*) into prior from public.credit_log where user_id = _user and ad_id = s.ad_id;
  if prior >= greatest(1, coalesce(a.max_views_per_user, 1)) then raise exception 'ALREADY_CREDITED'; end if;
  update public.watch_sessions set claimed_at = now() where id = _session;
  insert into public.credit_log (user_id, ad_id, credits, response_text) values (_user, s.ad_id, _reward, _text);
  update public.ads set impressions = impressions + 1 where id = s.ad_id;
  update public.profiles set credits = credits + _reward, ads_watched = ads_watched + 1 where id = _user returning credits into new_total;
  return new_total;
end; $$;
revoke execute on function public.claim_watch(uuid,uuid,text,int,int) from public, anon, authenticated;
grant execute on function public.claim_watch(uuid,uuid,text,int,int) to service_role;