create type public.app_role as enum ('admin','user');

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  display_name text,
  avatar_url text,
  credits bigint not null default 0,
  ads_watched int not null default 0,
  blocked boolean not null default false,
  block_reason text,
  created_at timestamptz not null default now()
);
grant select on public.profiles to authenticated;
grant all on public.profiles to service_role;
alter table public.profiles enable row level security;
create policy "own profile" on public.profiles for select to authenticated using (auth.uid() = id);

create table public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade not null,
  role app_role not null,
  unique (user_id, role)
);
grant select on public.user_roles to authenticated;
grant all on public.user_roles to service_role;
alter table public.user_roles enable row level security;
create policy "own roles" on public.user_roles for select to authenticated using (auth.uid() = user_id);

create or replace function public.has_role(_user_id uuid, _role app_role)
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.user_roles where user_id = _user_id and role = _role) $$;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, display_name, avatar_url)
  values (new.id, new.email,
          coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', split_part(new.email,'@',1)),
          new.raw_user_meta_data->>'avatar_url');
  insert into public.user_roles (user_id, role) values (new.id, 'user');
  if (select count(*) from public.user_roles where role = 'admin') = 0 then
    insert into public.user_roles (user_id, role) values (new.id, 'admin');
  end if;
  return new;
end; $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

create table public.ads (
  id uuid primary key default gen_random_uuid(),
  platform text not null check (platform in ('tiktok','twitter')),
  embed_id text not null,
  company text not null,
  description text,
  hashtags text[] not null default '{}',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (platform, embed_id)
);
grant select on public.ads to authenticated;
grant all on public.ads to service_role;
alter table public.ads enable row level security;
create policy "read active ads" on public.ads for select to authenticated using (active or public.has_role(auth.uid(),'admin'));

create table public.watch_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  ad_id uuid not null references public.ads(id) on delete cascade,
  started_at timestamptz not null default now(),
  claimed_at timestamptz
);
grant select on public.watch_sessions to authenticated;
grant all on public.watch_sessions to service_role;
alter table public.watch_sessions enable row level security;
create policy "own sessions" on public.watch_sessions for select to authenticated using (auth.uid() = user_id);

create table public.credit_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  ad_id uuid references public.ads(id) on delete set null,
  credits int not null,
  response_text text,
  created_at timestamptz not null default now()
);
create unique index credit_log_user_ad on public.credit_log(user_id, ad_id);
grant select on public.credit_log to authenticated;
grant all on public.credit_log to service_role;
alter table public.credit_log enable row level security;
create policy "own credit log" on public.credit_log for select to authenticated using (auth.uid() = user_id);

create table public.api_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  name text not null,
  key_hash text not null unique,
  prefix text not null,
  credits_used bigint not null default 0,
  last_used_at timestamptz,
  revoked boolean not null default false,
  created_at timestamptz not null default now()
);
grant select on public.api_keys to authenticated;
grant all on public.api_keys to service_role;
alter table public.api_keys enable row level security;
create policy "own keys" on public.api_keys for select to authenticated using (auth.uid() = user_id);

create table public.api_usage (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  key_id uuid,
  model text not null,
  cost int not null,
  created_at timestamptz not null default now()
);
grant select on public.api_usage to authenticated;
grant all on public.api_usage to service_role;
alter table public.api_usage enable row level security;
create policy "own usage" on public.api_usage for select to authenticated using (auth.uid() = user_id);

create table public.device_fingerprints (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  ip_hash text not null,
  device_hash text not null,
  is_vpn boolean not null default false,
  country text,
  created_at timestamptz not null default now()
);
create index on public.device_fingerprints(ip_hash);
create index on public.device_fingerprints(device_hash);
grant all on public.device_fingerprints to service_role;
alter table public.device_fingerprints enable row level security;

-- atomic reward claim (service role only)
create or replace function public.claim_watch(_session uuid, _user uuid, _text text, _reward int, _min_seconds int)
returns bigint language plpgsql security definer set search_path = public as $$
declare s record; new_total bigint; today_count int;
begin
  select * into s from public.watch_sessions where id = _session and user_id = _user for update;
  if not found then raise exception 'SESSION_NOT_FOUND'; end if;
  if s.claimed_at is not null then raise exception 'ALREADY_CLAIMED'; end if;
  if now() - s.started_at < make_interval(secs => _min_seconds) then raise exception 'TOO_FAST'; end if;
  if (select blocked from public.profiles where id = _user) then raise exception 'BLOCKED'; end if;
  select count(*) into today_count from public.credit_log where user_id = _user and created_at > now() - interval '24 hours';
  if today_count >= 50 then raise exception 'DAILY_LIMIT'; end if;
  if exists (select 1 from public.credit_log where user_id = _user and ad_id = s.ad_id) then raise exception 'ALREADY_CREDITED'; end if;
  update public.watch_sessions set claimed_at = now() where id = _session;
  insert into public.credit_log (user_id, ad_id, credits, response_text) values (_user, s.ad_id, _reward, _text);
  update public.profiles set credits = credits + _reward, ads_watched = ads_watched + 1 where id = _user returning credits into new_total;
  return new_total;
end; $$;

create or replace function public.spend_credits(_user uuid, _key uuid, _model text, _cost int)
returns bigint language plpgsql security definer set search_path = public as $$
declare remaining bigint;
begin
  update public.profiles set credits = credits - _cost where id = _user and credits >= _cost and not blocked returning credits into remaining;
  if not found then raise exception 'INSUFFICIENT_CREDITS'; end if;
  update public.api_keys set credits_used = credits_used + _cost, last_used_at = now() where id = _key;
  insert into public.api_usage (user_id, key_id, model, cost) values (_user, _key, _model, _cost);
  return remaining;
end; $$;

revoke execute on function public.claim_watch(uuid,uuid,text,int,int) from public, anon, authenticated;
revoke execute on function public.spend_credits(uuid,uuid,text,int) from public, anon, authenticated;
grant execute on function public.claim_watch(uuid,uuid,text,int,int) to service_role;
grant execute on function public.spend_credits(uuid,uuid,text,int) to service_role;

insert into public.ads (platform, embed_id, company, description, hashtags) values
('tiktok','7707968616741817633','ElevenLabs','Seedance 2.5 Flash is live in ElevenCreative — faster, cheaper video generation.', '{elevenlabs,ai,video}'),
('tiktok','7655322647202385174','ElevenLabs','Seedance 2.0 4K is now live in ElevenCreative.', '{elevenlabs,elevencreative}'),
('tiktok','7502027829299645718','ElevenLabs','Make your very own Voice Clone with Professional Voice Cloning.', '{elevenlabs,voiceclone}'),
('tiktok','7595879201673219351','ElevenLabs','AI short film made with Eleven Music, v3 TTS and SFX.', '{madewithelevenlabs,aifilm}'),
('tiktok','7470590218844769558','ElevenLabs','Where the Robots Grow — one of the first fully AI-animated feature films.', '{aifilm,aivoice}'),
('tiktok','7475388381669690646','ElevenLabs','Two AI agents chatting in GibberLink mode.', '{gibberlink,ai}'),
('twitter','2120217467100541396','ElevenLabs','Introducing Scribe v3 and Scribe v3 Live: our most accurate Speech to Text models yet.', '{elevenlabs,speechtotext}');