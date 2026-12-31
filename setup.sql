-- 仓库库位看板：在 Supabase 的 SQL Editor 里运行一次
create table if not exists public.wh_docs (path text primary key, data jsonb, v bigint not null, at timestamptz not null default now());
create index if not exists wh_docs_v on public.wh_docs (v);
create sequence if not exists public.wh_v;
create table if not exists public.wh_keys (key text primary key, role text not null unique check (role in ('staff','admin')));
-- 两张表都不开放直接读写，只能带着链接里的密钥走下面三个函数
alter table public.wh_docs enable row level security;
alter table public.wh_keys enable row level security;
revoke all on public.wh_docs, public.wh_keys from public, anon, authenticated;
revoke all on sequence public.wh_v from public, anon, authenticated;

create or replace function public.wh_role(k text) returns text language plpgsql stable security definer set search_path = '' as $$
declare r text; begin
  select role into r from public.wh_keys where key = k;
  if r is null then raise exception 'bad key' using errcode = '28000'; end if;
  return r; end $$;

-- 上次之后有什么变化（不含大块的库存数据）
create or replace function public.wh_poll(k text, since bigint) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r text := public.wh_role(k); begin
  return jsonb_build_object('role', r, 'v', coalesce((select max(v) from public.wh_docs), 0),
    'docs', coalesce((select jsonb_agg(jsonb_build_object('p', path, 'd', data) order by v) from public.wh_docs
      where v > since and path !~ '^(snaps|base)/' and (since > 0 or data is not null)), '[]'::jsonb)); end $$;

create or replace function public.wh_get(k text, paths text[]) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin perform public.wh_role(k);
  return coalesce((select jsonb_object_agg(path, data) from public.wh_docs where path = any(paths) and data is not null), '{}'::jsonb); end $$;

-- 员工只能写自己的标记，管理员才能更新库存
create or replace function public.wh_put(k text, items jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare r text := public.wh_role(k); i jsonb; p text; d jsonb; begin
  if jsonb_typeof(items) <> 'array' or jsonb_array_length(items) > 100 then raise exception 'bad items'; end if;
  perform pg_catalog.pg_advisory_xact_lock(727001); -- 排队写，别人才不会漏掉变化
  for i in select * from jsonb_array_elements(items) loop
    p := i->>'p'; d := nullif(i->'d', 'null'::jsonb);
    if p is null or p !~ '^[a-z]+(/[A-Za-z0-9_-]{1,80}){1,3}$' or length(d::text) > 600000 then raise exception 'bad item'; end if;
    if r <> 'admin' and (p !~ '^(ticks|diffs|marks|counts|aisles|found|zero)/[A-Za-z0-9_-]{1,80}$' or length(d::text) > 8000) then raise exception 'not allowed' using errcode = '42501'; end if;
    if d is null and p ~ '^(snaps|base)/' then delete from public.wh_docs where path = p;
    else insert into public.wh_docs (path, data, v) values (p, d, nextval('public.wh_v'))
      on conflict (path) do update set data = excluded.data, v = excluded.v, at = now(); end if;
  end loop; end $$;

revoke all on function public.wh_role(text), public.wh_poll(text, bigint), public.wh_get(text, text[]), public.wh_put(text, jsonb) from public, anon, authenticated;
grant execute on function public.wh_poll(text, bigint), public.wh_get(text, text[]), public.wh_put(text, jsonb) to anon;

insert into public.wh_keys (key, role) select replace(gen_random_uuid()::text, '-', ''), x from unnest(array['staff','admin']) x on conflict (role) do nothing;
select role, '#k=' || key as link_ending from public.wh_keys order by role desc;
