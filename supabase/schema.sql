create extension if not exists "pgcrypto";

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  nim text,
  ai_mode text not null default 'platform' check (ai_mode in ('platform', 'byok')),
  ai_provider text not null default 'gemini' check (ai_provider in ('gemini', 'cerebras', 'groq', 'openrouter')),
  encrypted_api_key text,
  plan_tier text not null default 'free' check (plan_tier in ('free', 'paid')),
  platform_credits_used int not null default 0,
  credits_reset_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles
  add column if not exists ai_mode text not null default 'platform' check (ai_mode in ('platform', 'byok')),
  add column if not exists ai_provider text not null default 'gemini',
  add column if not exists plan_tier text not null default 'free' check (plan_tier in ('free', 'paid')),
  add column if not exists platform_credits_used int not null default 0,
  add column if not exists credits_reset_at timestamptz not null default now();

alter table public.profiles enable row level security;

drop policy if exists "Pengguna dapat melihat profil sendiri" on public.profiles;
create policy "Pengguna dapat melihat profil sendiri"
  on public.profiles for select
  using (auth.uid() = id);

drop policy if exists "Pengguna dapat membuat profil sendiri" on public.profiles;
drop policy if exists "Pengguna dapat mengubah profil sendiri" on public.profiles;

revoke all on public.profiles from anon, authenticated;
grant select (
  id,
  full_name,
  nim,
  ai_mode,
  ai_provider,
  plan_tier,
  platform_credits_used,
  credits_reset_at,
  created_at,
  updated_at
) on public.profiles to authenticated;

create or replace function public.guard_profile_billing_columns()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if current_user in ('postgres', 'supabase_admin', 'service_role') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.plan_tier := 'free';
    new.platform_credits_used := 0;
    new.credits_reset_at := now();
    return new;
  end if;

  if new.plan_tier is distinct from old.plan_tier
    or new.platform_credits_used is distinct from old.platform_credits_used
    or new.credits_reset_at is distinct from old.credits_reset_at then
    raise exception 'Tidak diizinkan mengubah paket atau kuota kredit secara langsung.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_profile_billing on public.profiles;
create trigger trg_guard_profile_billing
  before insert or update on public.profiles
  for each row execute procedure public.guard_profile_billing_columns();

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', ''))
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

create table if not exists public.signup_attestations (
  email text primary key,
  token_hash text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

alter table public.signup_attestations enable row level security;
revoke all on public.signup_attestations from anon, authenticated;

create or replace function public.guard_disposable_signup()
returns trigger
language plpgsql
security definer set search_path = public, extensions
as $$
declare
  v_email text;
  v_domain text;
  v_tld text;
  v_token text;
  v_hash text;
  v_provider text;
  v_matched int;
begin
  if new.email is null then
    return new;
  end if;

  v_email := lower(trim(new.email));
  v_domain := split_part(v_email, '@', 2);
  v_tld := split_part(v_domain, '.', array_length(string_to_array(v_domain, '.'), 1));

  if v_domain = ''
    or char_length(v_email) > 254
    or v_domain !~ '^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$'
    or v_tld = any(array['local', 'internal', 'localhost', 'lan', 'home', 'arpa', 'example', 'invalid', 'test', 'onion'])
  then
    raise exception 'Format email tidak valid.' using errcode = '22023';
  end if;

  if v_domain = any(array[
    'mailinator.com',
    'tempmail.com',
    'temp-mail.org',
    '10minutemail.com',
    'guerrillamail.com',
    'guerrillamailblock.com',
    'yopmail.com',
    'throwawaymail.com',
    'trashmail.com',
    'fakeinbox.com',
    'getnada.com',
    'sharklasers.com',
    'dispostable.com',
    'maildrop.cc',
    'mohmal.com',
    'mintemail.com',
    'mytemp.email',
    'tempail.com',
    'emailondeck.com',
    'burnermail.io'
  ]) then
    raise exception 'Alamat email sementara tidak diizinkan untuk pendaftaran.' using errcode = '42501';
  end if;

  if tg_op = 'INSERT' then
    v_provider := coalesce(new.raw_app_meta_data->>'provider', 'email');
    if v_provider = 'email' then
      delete from public.signup_attestations where expires_at < now();
      v_token := coalesce(new.raw_user_meta_data->>'signup_attestation', '');
      if v_token = '' then
        raise exception 'Pendaftaran harus dilakukan melalui halaman resmi aplikasi.' using errcode = '42501';
      end if;
      v_hash := encode(digest(v_token, 'sha256'), 'hex');
      delete from public.signup_attestations
      where email = v_email
        and token_hash = v_hash
        and expires_at >= now();
      get diagnostics v_matched = row_count;
      if v_matched = 0 then
        raise exception 'Token verifikasi pendaftaran tidak valid atau sudah kedaluwarsa.' using errcode = '42501';
      end if;
      new.raw_user_meta_data := coalesce(new.raw_user_meta_data, '{}'::jsonb) - 'signup_attestation';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_disposable_signup on auth.users;
create trigger trg_guard_disposable_signup
  before insert or update of email on auth.users
  for each row execute procedure public.guard_disposable_signup();

drop function if exists public.consume_platform_credits_atomic(uuid, int, int, int);
create or replace function public.consume_platform_credits_atomic(
  p_user_id uuid,
  p_amount int,
  p_free_limit int default 5,
  p_paid_limit int default 150
)
returns table (
  allowed boolean,
  charged boolean,
  plan_tier text,
  credits_used int,
  credits_limit int,
  ai_mode text
)
language plpgsql
security definer set search_path = ''
as $$
declare
  v_profile public.profiles%rowtype;
  v_used int;
  v_reset_at timestamptz;
  v_limit int;
begin
  if p_amount < 0 then
    raise exception 'Jumlah kredit tidak boleh negatif.' using errcode = '22023';
  end if;

  insert into public.profiles (id)
  values (p_user_id)
  on conflict (id) do nothing;

  select * into v_profile
  from public.profiles
  where id = p_user_id
  for update;

  v_used := coalesce(v_profile.platform_credits_used, 0);
  v_reset_at := coalesce(v_profile.credits_reset_at, now());

  if v_reset_at < now() - interval '30 days' then
    v_used := 0;
    v_reset_at := now();
    update public.profiles
    set platform_credits_used = 0,
        credits_reset_at = v_reset_at,
        updated_at = now()
    where id = p_user_id;
  end if;

  v_limit := case when v_profile.plan_tier = 'paid' then p_paid_limit else p_free_limit end;

  if v_profile.ai_mode <> 'platform' then
    return query select false, false, v_profile.plan_tier, v_used, v_limit, v_profile.ai_mode;
    return;
  end if;

  if p_amount > 0 and (v_used + p_amount > v_limit) then
    return query select false, false, v_profile.plan_tier, v_used, v_limit, v_profile.ai_mode;
    return;
  end if;

  if p_amount > 0 then
    v_used := v_used + p_amount;
    update public.profiles
    set platform_credits_used = v_used,
        credits_reset_at = v_reset_at,
        updated_at = now()
    where id = p_user_id;
    return query select true, true, v_profile.plan_tier, v_used, v_limit, v_profile.ai_mode;
    return;
  end if;

  return query select true, false, v_profile.plan_tier, v_used, v_limit, v_profile.ai_mode;
end;
$$;

create or replace function public.refund_platform_credits(
  p_user_id uuid,
  p_amount int
)
returns void
language plpgsql
security definer set search_path = ''
as $$
begin
  if p_amount <= 0 then
    return;
  end if;

  update public.profiles
  set platform_credits_used = greatest(0, platform_credits_used - p_amount),
      updated_at = now()
  where id = p_user_id;
end;
$$;

revoke all on function public.consume_platform_credits_atomic(uuid, int, int, int) from public, anon, authenticated;
grant execute on function public.consume_platform_credits_atomic(uuid, int, int, int) to service_role;

revoke all on function public.refund_platform_credits(uuid, int) from public, anon, authenticated;
grant execute on function public.refund_platform_credits(uuid, int) to service_role;

create table if not exists public.subjects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) <= 120),
  course_code text check (course_code is null or char_length(course_code) <= 30),
  exam_type text not null default 'mcq_50' check (exam_type in ('mcq_50', 'essay_5')),
  created_at timestamptz not null default now()
);

alter table public.subjects enable row level security;

drop policy if exists "Pengguna mengelola mata kuliah sendiri" on public.subjects;
revoke all on public.subjects from anon, authenticated;

create or replace function public.enforce_free_subject_limit()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
declare
  v_plan_tier text;
  v_count int;
begin
  insert into public.profiles (id)
  values (new.user_id)
  on conflict (id) do nothing;

  select plan_tier into v_plan_tier
  from public.profiles
  where id = new.user_id
  for update;

  if coalesce(v_plan_tier, 'free') <> 'paid' then
    select count(*) into v_count
    from public.subjects
    where user_id = new.user_id;

    if v_count >= 3 then
      raise exception 'FREE_SUBJECT_LIMIT_REACHED' using errcode = 'P0001';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_free_subject_limit on public.subjects;
create trigger trg_enforce_free_subject_limit
  before insert on public.subjects
  for each row execute procedure public.enforce_free_subject_limit();

create table if not exists public.resources (
  id uuid primary key default gen_random_uuid(),
  subject_id uuid not null references public.subjects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  file_name text not null check (char_length(file_name) <= 200),
  file_type text not null check (char_length(file_type) <= 20),
  storage_path text,
  status text not null default 'ready' check (status in ('processing', 'ready', 'error')),
  chunk_count int not null default 0,
  created_at timestamptz not null default now()
);

alter table public.resources enable row level security;

drop policy if exists "Pengguna mengelola materi sendiri" on public.resources;
revoke all on public.resources from anon, authenticated;

create or replace function public.enforce_resource_limit()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
declare
  v_plan_tier text;
  v_limit int;
  v_count int;
begin
  perform pg_advisory_xact_lock(hashtextextended(new.subject_id::text || ':resources', 0));

  insert into public.profiles (id)
  values (new.user_id)
  on conflict (id) do nothing;

  select plan_tier into v_plan_tier
  from public.profiles
  where id = new.user_id
  for share;

  v_limit := case when coalesce(v_plan_tier, 'free') = 'paid' then 100 else 10 end;

  select count(*) into v_count
  from public.resources
  where subject_id = new.subject_id
    and user_id = new.user_id;

  if v_count >= v_limit then
    raise exception 'RESOURCE_LIMIT_REACHED' using errcode = 'P0001';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_resource_limit on public.resources;
create trigger trg_enforce_resource_limit
  before insert on public.resources
  for each row execute procedure public.enforce_resource_limit();

create table if not exists public.resource_chunks (
  id uuid primary key default gen_random_uuid(),
  resource_id uuid not null references public.resources(id) on delete cascade,
  subject_id uuid not null references public.subjects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  topic_label text not null check (char_length(topic_label) <= 120),
  chunk_index int not null,
  content text not null check (char_length(content) <= 20000),
  created_at timestamptz not null default now()
);

create index if not exists idx_resource_chunks_subject on public.resource_chunks(subject_id, topic_label);

alter table public.resource_chunks enable row level security;

drop policy if exists "Pengguna mengelola potongan materi sendiri" on public.resource_chunks;
revoke all on public.resource_chunks from anon, authenticated;

create table if not exists public.topic_summaries (
  id uuid primary key default gen_random_uuid(),
  subject_id uuid not null references public.subjects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  topic_label text not null check (char_length(topic_label) <= 120),
  summary_md text not null check (char_length(summary_md) <= 100000),
  key_terms text[] not null default '{}',
  style_tag text,
  source text not null default 'ai' check (source in ('ai', 'mcp')),
  created_at timestamptz not null default now(),
  unique (subject_id, user_id, topic_label)
);

alter table public.topic_summaries
  add column if not exists style_tag text,
  add column if not exists source text not null default 'ai' check (source in ('ai', 'mcp'));

alter table public.topic_summaries enable row level security;

drop policy if exists "Pengguna mengelola ringkasan topik sendiri" on public.topic_summaries;
revoke all on public.topic_summaries from anon, authenticated;

create or replace function public.enforce_topic_summary_limit()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
declare
  v_plan_tier text;
  v_limit int;
  v_count int;
begin
  perform pg_advisory_xact_lock(hashtextextended(new.subject_id::text || ':summaries', 0));

  -- Allow in-place ON CONFLICT updates of an existing topic_label even when at cap.
  if exists (
    select 1
    from public.topic_summaries
    where subject_id = new.subject_id
      and user_id = new.user_id
      and topic_label = new.topic_label
  ) then
    return new;
  end if;

  insert into public.profiles (id)
  values (new.user_id)
  on conflict (id) do nothing;

  select plan_tier into v_plan_tier
  from public.profiles
  where id = new.user_id
  for share;

  v_limit := case when coalesce(v_plan_tier, 'free') = 'paid' then 200 else 30 end;

  select count(*) into v_count
  from public.topic_summaries
  where subject_id = new.subject_id
    and user_id = new.user_id;

  if v_count >= v_limit then
    raise exception 'TOPIC_SUMMARY_LIMIT_REACHED' using errcode = 'P0001';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_topic_summary_limit on public.topic_summaries;
create trigger trg_enforce_topic_summary_limit
  before insert on public.topic_summaries
  for each row execute procedure public.enforce_topic_summary_limit();

create table if not exists public.exam_attempts (
  id uuid primary key default gen_random_uuid(),
  subject_id uuid not null references public.subjects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  exam_type text not null default 'mcq_50' check (exam_type in ('mcq_50', 'essay_5')),
  duration_minutes int,
  started_at timestamptz not null default now(),
  grading_started_at timestamptz,
  submitted_at timestamptz,
  status text not null default 'in_progress' check (status in ('in_progress', 'grading', 'submitted')),
  score numeric(5,2),
  max_score numeric(5,2) not null default 100,
  source text not null default 'ai' check (source in ('ai', 'mcp')),
  billing_mode text not null default 'platform' check (billing_mode in ('platform', 'byok', 'mcp')),
  batches_generated int not null default 0,
  questions_reserved int not null default 0,
  next_question_index int not null default 0,
  grading_attempts int not null default 0
);

alter table public.exam_attempts
  add column if not exists source text not null default 'ai' check (source in ('ai', 'mcp')),
  add column if not exists billing_mode text not null default 'platform' check (billing_mode in ('platform', 'byok', 'mcp')),
  add column if not exists status text not null default 'in_progress' check (status in ('in_progress', 'grading', 'submitted')),
  add column if not exists grading_started_at timestamptz,
  add column if not exists batches_generated int not null default 0,
  add column if not exists questions_reserved int not null default 0,
  add column if not exists next_question_index int not null default 0,
  add column if not exists grading_attempts int not null default 0;

alter table public.exam_attempts enable row level security;

drop policy if exists "Pengguna mengelola percobaan ujian sendiri" on public.exam_attempts;
revoke all on public.exam_attempts from anon, authenticated;

create or replace function public.enforce_exam_attempt_limit()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
declare
  v_plan_tier text;
  v_limit int;
  v_count int;
begin
  perform pg_advisory_xact_lock(hashtextextended(new.subject_id::text || ':exam_attempts', 0));

  insert into public.profiles (id)
  values (new.user_id)
  on conflict (id) do nothing;

  select plan_tier into v_plan_tier
  from public.profiles
  where id = new.user_id
  for share;

  v_limit := case when coalesce(v_plan_tier, 'free') = 'paid' then 200 else 20 end;

  select count(*) into v_count
  from public.exam_attempts
  where subject_id = new.subject_id
    and user_id = new.user_id;

  if v_count >= v_limit then
    raise exception 'EXAM_ATTEMPT_LIMIT_REACHED' using errcode = 'P0001';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_exam_attempt_limit on public.exam_attempts;
create trigger trg_enforce_exam_attempt_limit
  before insert on public.exam_attempts
  for each row execute procedure public.enforce_exam_attempt_limit();

create table if not exists public.exam_questions (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null references public.exam_attempts(id) on delete cascade,
  subject_id uuid not null references public.subjects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  question_index int not null,
  topic_label text,
  question_text text not null,
  question_hash text not null,
  options_json jsonb,
  correct_answer text,
  explanation text,
  user_answer text,
  ai_feedback text,
  points_earned numeric(5,2),
  is_correct boolean
);

create index if not exists idx_exam_questions_subject_hash on public.exam_questions(subject_id, question_hash);
create unique index if not exists idx_exam_questions_attempt_idx on public.exam_questions(attempt_id, question_index);

alter table public.exam_questions enable row level security;

drop policy if exists "Pengguna mengelola soal ujian sendiri" on public.exam_questions;
revoke all on public.exam_questions from anon, authenticated;

create or replace function public.enforce_exam_question_cap()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
declare
  v_attempt public.exam_attempts%rowtype;
  v_cap int;
  v_count int;
begin
  select * into v_attempt
  from public.exam_attempts
  where id = new.attempt_id
  for share;

  if not found then
    raise exception 'EXAM_ATTEMPT_NOT_FOUND' using errcode = 'P0001';
  end if;

  if v_attempt.status <> 'in_progress' or v_attempt.submitted_at is not null then
    raise exception 'EXAM_ALREADY_SUBMITTED' using errcode = 'P0001';
  end if;

  v_cap := case when v_attempt.exam_type = 'essay_5' then 5 else 50 end;

  if new.question_index < 0 or new.question_index >= v_cap then
    raise exception 'EXAM_QUESTION_LIMIT_REACHED' using errcode = 'P0001';
  end if;

  select count(*) into v_count
  from public.exam_questions
  where attempt_id = new.attempt_id;

  if v_count >= v_cap then
    raise exception 'EXAM_QUESTION_LIMIT_REACHED' using errcode = 'P0001';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_exam_question_cap on public.exam_questions;
create trigger trg_enforce_exam_question_cap
  before insert on public.exam_questions
  for each row execute procedure public.enforce_exam_question_cap();

drop function if exists public.claim_exam_batch_slot(uuid, uuid, int, int, int);
create or replace function public.claim_exam_batch_slot(
  p_attempt_id uuid,
  p_user_id uuid,
  p_requested_count int,
  p_max_questions int default 50,
  p_max_batches int default 6
)
returns table (
  allowed boolean,
  reason text,
  grant_count int,
  start_index int
)
language plpgsql
security definer set search_path = ''
as $$
declare
  v_attempt public.exam_attempts%rowtype;
  v_existing int;
  v_max_idx int;
  v_start_index int;
  v_in_flight int;
  v_grant int;
begin
  select * into v_attempt
  from public.exam_attempts
  where id = p_attempt_id
    and user_id = p_user_id
  for update;

  if not found or v_attempt.exam_type <> 'mcq_50' then
    return query select false, 'not_found'::text, 0, 0;
    return;
  end if;

  if v_attempt.status <> 'in_progress' or v_attempt.submitted_at is not null then
    return query select false, 'already_submitted'::text, 0, 0;
    return;
  end if;

  if v_attempt.source <> 'ai' then
    return query select false, 'unsupported_source'::text, 0, 0;
    return;
  end if;

  select count(*), coalesce(max(question_index) + 1, 0)
  into v_existing, v_max_idx
  from public.exam_questions
  where attempt_id = p_attempt_id;

  v_start_index := greatest(v_max_idx, coalesce(v_attempt.next_question_index, 0));
  v_in_flight := greatest(v_existing, coalesce(v_attempt.questions_reserved, 0));

  if v_in_flight >= p_max_questions
    or v_start_index >= p_max_questions
    or coalesce(v_attempt.batches_generated, 0) >= p_max_batches
  then
    return query select false, 'limit_reached'::text, 0, v_start_index;
    return;
  end if;

  v_grant := least(
    10,
    greatest(1, p_requested_count),
    p_max_questions - v_in_flight,
    p_max_questions - v_start_index
  );

  update public.exam_attempts
  set questions_reserved = v_in_flight + v_grant,
      next_question_index = v_start_index + v_grant,
      batches_generated = coalesce(batches_generated, 0) + 1
  where id = p_attempt_id;

  return query select true, 'ok'::text, v_grant, v_start_index;
end;
$$;

create or replace function public.release_exam_batch_slot(
  p_attempt_id uuid,
  p_user_id uuid,
  p_unused_questions int,
  p_revert_batch boolean default false
)
returns void
language plpgsql
security definer set search_path = ''
as $$
declare
  v_attempt public.exam_attempts%rowtype;
  v_existing int;
begin
  select * into v_attempt
  from public.exam_attempts
  where id = p_attempt_id
    and user_id = p_user_id
  for update;

  if not found then
    return;
  end if;

  select count(*) into v_existing
  from public.exam_questions
  where attempt_id = p_attempt_id;

  update public.exam_attempts
  set questions_reserved = greatest(
        v_existing,
        coalesce(v_attempt.questions_reserved, 0) - greatest(0, p_unused_questions)
      ),
      batches_generated = case
        when p_revert_batch then greatest(0, coalesce(v_attempt.batches_generated, 0) - 1)
        else coalesce(v_attempt.batches_generated, 0)
      end
  where id = p_attempt_id;
end;
$$;

revoke all on function public.claim_exam_batch_slot(uuid, uuid, int, int, int) from public, anon, authenticated;
grant execute on function public.claim_exam_batch_slot(uuid, uuid, int, int, int) to service_role;

revoke all on function public.release_exam_batch_slot(uuid, uuid, int, boolean) from public, anon, authenticated;
grant execute on function public.release_exam_batch_slot(uuid, uuid, int, boolean) to service_role;

drop function if exists public.claim_exam_grading_lock(uuid, uuid, timestamptz, int);
create or replace function public.claim_exam_grading_lock(
  p_attempt_id uuid,
  p_user_id uuid,
  p_lock_ts timestamptz,
  p_max_essay_attempts int default 1
)
returns table (
  allowed boolean,
  reason text,
  subject_id uuid,
  exam_type text,
  billing_mode text
)
language plpgsql
security definer set search_path = ''
as $$
declare
  v_attempt public.exam_attempts%rowtype;
begin
  select * into v_attempt
  from public.exam_attempts
  where id = p_attempt_id
    and user_id = p_user_id
  for update;

  if not found then
    return query select false, 'not_found'::text, null::uuid, null::text, null::text;
    return;
  end if;

  if v_attempt.status <> 'in_progress' or v_attempt.submitted_at is not null then
    return query select false, 'already_submitted'::text, v_attempt.subject_id, v_attempt.exam_type, v_attempt.billing_mode;
    return;
  end if;

  if v_attempt.exam_type = 'essay_5'
    and coalesce(v_attempt.grading_attempts, 0) >= greatest(1, p_max_essay_attempts)
  then
    return query select false, 'grading_limit_reached'::text, v_attempt.subject_id, v_attempt.exam_type, v_attempt.billing_mode;
    return;
  end if;

  update public.exam_attempts
  set status = 'grading',
      grading_started_at = p_lock_ts,
      grading_attempts = case
        when v_attempt.exam_type = 'essay_5' then coalesce(v_attempt.grading_attempts, 0) + 1
        else coalesce(v_attempt.grading_attempts, 0)
      end
  where id = p_attempt_id;

  return query select true, 'ok'::text, v_attempt.subject_id, v_attempt.exam_type, v_attempt.billing_mode;
end;
$$;

create or replace function public.release_exam_grading_lock(
  p_attempt_id uuid,
  p_user_id uuid,
  p_lock_ts timestamptz,
  p_revert_attempt boolean default false
)
returns void
language plpgsql
security definer set search_path = ''
as $$
begin
  update public.exam_attempts
  set status = 'in_progress',
      grading_started_at = null,
      grading_attempts = case
        when p_revert_attempt and exam_type = 'essay_5' then greatest(0, coalesce(grading_attempts, 0) - 1)
        else coalesce(grading_attempts, 0)
      end
  where id = p_attempt_id
    and user_id = p_user_id
    and status = 'grading'
    and grading_started_at = p_lock_ts;
end;
$$;

create or replace function public.finalize_exam_submission(
  p_attempt_id uuid,
  p_user_id uuid,
  p_lock_ts timestamptz,
  p_score numeric,
  p_submitted_at timestamptz,
  p_grades jsonb
)
returns void
language plpgsql
security definer set search_path = ''
as $$
declare
  v_attempt public.exam_attempts%rowtype;
begin
  select * into v_attempt
  from public.exam_attempts
  where id = p_attempt_id
    and user_id = p_user_id
    and status = 'grading'
    and grading_started_at = p_lock_ts
  for update;

  if not found then
    raise exception 'EXAM_GRADING_LOCK_LOST' using errcode = 'P0001';
  end if;

  update public.exam_questions q
  set user_answer = g.user_answer,
      is_correct = g.is_correct,
      points_earned = g.points_earned,
      ai_feedback = coalesce(g.ai_feedback, q.ai_feedback)
  from (
    select
      (elem->>'id')::uuid as id,
      nullif(elem->>'user_answer', '') as user_answer,
      (elem->>'is_correct')::boolean as is_correct,
      (elem->>'points_earned')::numeric(5,2) as points_earned,
      elem->>'ai_feedback' as ai_feedback
    from jsonb_array_elements(coalesce(p_grades, '[]'::jsonb)) as elem
  ) g
  where q.id = g.id
    and q.attempt_id = p_attempt_id
    and q.user_id = p_user_id;

  update public.exam_attempts
  set status = 'submitted',
      submitted_at = p_submitted_at,
      score = p_score
  where id = p_attempt_id;
end;
$$;

revoke all on function public.claim_exam_grading_lock(uuid, uuid, timestamptz, int) from public, anon, authenticated;
grant execute on function public.claim_exam_grading_lock(uuid, uuid, timestamptz, int) to service_role;

revoke all on function public.release_exam_grading_lock(uuid, uuid, timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.release_exam_grading_lock(uuid, uuid, timestamptz, boolean) to service_role;

revoke all on function public.finalize_exam_submission(uuid, uuid, timestamptz, numeric, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.finalize_exam_submission(uuid, uuid, timestamptz, numeric, timestamptz, jsonb) to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'subject-resources',
  'subject-resources',
  false,
  5242880,
  array['application/pdf', 'text/plain', 'text/markdown']
)
on conflict (id) do update
set public = false,
    file_size_limit = 5242880,
    allowed_mime_types = array['application/pdf', 'text/plain', 'text/markdown'];

drop policy if exists "Pengguna mengunggah file ke folder sendiri" on storage.objects;
drop policy if exists "Pengguna membaca file dari folder sendiri" on storage.objects;

drop policy if exists "Pengguna menghapus file dari folder sendiri" on storage.objects;
create policy "Pengguna menghapus file dari folder sendiri"
  on storage.objects for delete
  using (
    bucket_id = 'subject-resources'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

create table if not exists public.global_summary_cache (
  content_hash text primary key,
  summary_md text not null,
  key_terms text[] not null default '{}',
  created_at timestamptz not null default now()
);

alter table public.global_summary_cache enable row level security;

drop policy if exists "Pengguna terautentikasi dapat membaca cache ringkasan" on public.global_summary_cache;
drop policy if exists "Pengguna terautentikasi dapat menyimpan cache ringkasan" on public.global_summary_cache;
revoke all on public.global_summary_cache from anon, authenticated;

create table if not exists public.payment_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  plan_tier text not null default 'paid' check (plan_tier = 'paid'),
  base_amount int not null check (base_amount = 15000),
  unique_code int not null check (unique_code between 1 and 999),
  total_amount int not null check (total_amount = base_amount + unique_code),
  qris_payload text not null,
  status text not null default 'pending' check (status in ('pending', 'verified', 'rejected')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours'),
  verified_at timestamptz,
  check (status <> 'pending' or verified_at is null)
);

alter table public.payment_orders
  add column if not exists expires_at timestamptz not null default (now() + interval '24 hours');

create unique index if not exists idx_payment_orders_pending_total
  on public.payment_orders(total_amount)
  where status = 'pending';

create unique index if not exists idx_payment_orders_pending_user
  on public.payment_orders(user_id)
  where status = 'pending';

alter table public.payment_orders enable row level security;

drop policy if exists "Pengguna melihat dan membuat pesanan sendiri" on public.payment_orders;
drop policy if exists "Pengguna membuat pesanan upgrade sendiri" on public.payment_orders;
revoke all on public.payment_orders from anon, authenticated;

create table if not exists public.mcp_api_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) <= 80),
  key_hash text not null unique,
  key_prefix text not null,
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_mcp_api_keys_user on public.mcp_api_keys(user_id);

alter table public.mcp_api_keys enable row level security;

drop policy if exists "Pengguna melihat kunci MCP sendiri" on public.mcp_api_keys;
drop policy if exists "Pengguna membuat kunci MCP sendiri" on public.mcp_api_keys;
drop policy if exists "Pengguna mencabut kunci MCP sendiri" on public.mcp_api_keys;
revoke all on public.mcp_api_keys from anon, authenticated;

create or replace function public.enforce_mcp_key_limit()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
declare
  v_active_count int;
begin
  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text || ':mcp_keys', 0));
  select count(*) into v_active_count
  from public.mcp_api_keys
  where user_id = new.user_id
    and revoked_at is null;

  if v_active_count >= 5 then
    raise exception 'MCP_KEY_LIMIT_REACHED' using errcode = 'P0001';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_mcp_key_limit on public.mcp_api_keys;
create trigger trg_enforce_mcp_key_limit
  before insert on public.mcp_api_keys
  for each row execute procedure public.enforce_mcp_key_limit();

create table if not exists public.module_pages (
  id uuid primary key default gen_random_uuid(),
  resource_id uuid not null references public.resources(id) on delete cascade,
  subject_id uuid not null references public.subjects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  page_number int not null,
  topic_label text not null check (char_length(topic_label) <= 120),
  content text not null check (char_length(content) <= 20000),
  search_vector tsvector generated always as (
    to_tsvector('simple', coalesce(topic_label, '') || ' ' || content)
  ) stored,
  created_at timestamptz not null default now()
);

create index if not exists idx_module_pages_subject_page on public.module_pages(subject_id, page_number);
create index if not exists idx_module_pages_search on public.module_pages using gin(search_vector);

alter table public.module_pages enable row level security;

drop policy if exists "Pengguna mengelola halaman modul sendiri" on public.module_pages;
revoke all on public.module_pages from anon, authenticated;
