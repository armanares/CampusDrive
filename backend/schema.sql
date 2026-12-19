-- Run in Supabase SQL Editor before starting CampusDrive.
create extension if not exists pgcrypto;

create table if not exists tenants (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  invite_code text unique not null,
  created_at timestamptz not null default now()
);

create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  email text unique not null,
  password_hash text not null,
  role text not null check (role in ('owner', 'member')),
  created_at timestamptz not null default now()
);

create table if not exists files (
  id uuid primary key,
  tenant_id uuid not null references tenants(id) on delete cascade,
  name text not null,
  mime_type text not null,
  latest_version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, name)
);

create table if not exists file_versions (
  id uuid primary key default gen_random_uuid(),
  file_id uuid not null references files(id) on delete cascade,
  tenant_id uuid not null references tenants(id) on delete cascade,
  version integer not null,
  size_bytes bigint not null check (size_bytes >= 0),
  storage_path text not null unique,
  is_current boolean not null default true,
  created_at timestamptz not null default now(),
  unique (file_id, version)
);

create table if not exists share_links (
  token text primary key,
  file_id uuid not null references files(id) on delete cascade,
  tenant_id uuid not null references tenants(id) on delete cascade,
  created_by uuid references users(id) on delete set null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create table if not exists activity_logs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  user_id uuid references users(id) on delete set null,
  action text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists files_tenant_idx on files(tenant_id);
create index if not exists versions_tenant_idx on file_versions(tenant_id);
create index if not exists activity_tenant_idx on activity_logs(tenant_id, created_at desc);
create index if not exists shares_expiry_idx on share_links(expires_at);

-- Create a private bucket named campusdrive-files in Storage, or run:
insert into storage.buckets (id, name, public)
values ('campusdrive-files', 'campusdrive-files', false)
on conflict (id) do nothing;

-- Grant only the tables used by the CampusDrive backend.
grant usage on schema public to service_role;
grant select, insert, update, delete on public.tenants, public.users, public.files, public.file_versions, public.share_links, public.activity_logs to service_role;
