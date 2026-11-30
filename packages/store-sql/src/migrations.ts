import type { Sql } from "postgres"

/** Table names for one store. */
export interface Tables {
  workflows: string
  events: string
  checkpoints: string
  migrations: string
  /** The `NOTIFY` channel appends are announced on. */
  channel: string
  grants: string
  tickets: string
  idempotency: string
}

const NAME = /^[a-z_][a-z0-9_]{0,40}$/

export function tablesFor(prefix: string): Tables {
  if (!NAME.test(prefix)) {
    throw new TypeError(`store-sql: prefix "${prefix}" must be lowercase letters, digits and "_", up to 41 characters.`)
  }
  return {
    workflows: `${prefix}workflows`,
    events: `${prefix}events`,
    checkpoints: `${prefix}checkpoints`,
    migrations: `${prefix}migrations`,
    channel: `${prefix}events`,
    grants: `${prefix}grants`,
    tickets: `${prefix}tickets`,
    idempotency: `${prefix}idempotency`,
  }
}

/**
 * Each migration, in order. Never edit one that has shipped: add the next. `{p}` is replaced with the prefix,
 * which `tablesFor` has validated as a plain identifier.
 */
const MIGRATIONS: readonly string[] = [
  `
  create table {p}workflows (
    id text primary key,
    last_seq integer not null default 0,
    created_at timestamptz not null default now()
  );
  create table {p}events (
    workflow_id text not null references {p}workflows (id),
    seq integer not null,
    id uuid not null unique,
    at timestamptz not null,
    type text not null,
    actor jsonb not null,
    capability text,
    data jsonb,
    redacted text[],
    idempotency_key text,
    policy jsonb not null,
    primary key (workflow_id, seq),
    unique (workflow_id, idempotency_key)
  );
  create table {p}checkpoints (
    workflow_id text not null references {p}workflows (id),
    seq integer not null,
    state jsonb,
    at timestamptz not null,
    id bigserial primary key
  );
  create index {p}checkpoints_latest on {p}checkpoints (workflow_id, seq desc, id desc);
  `,
  `
  create table {p}grants (
    token_hash text primary key,
    id text not null unique,
    user_id text not null,
    session_id text not null,
    agent jsonb not null,
    scopes text[] not null,
    created_at timestamptz not null,
    expires_at timestamptz not null,
    revoked_at timestamptz
  );
  create index {p}grants_user on {p}grants (user_id, created_at);
  create table {p}tickets (
    hash text primary key,
    session_id text not null,
    capability text not null,
    expires_at timestamptz not null
  );
  create index {p}tickets_expiry on {p}tickets (expires_at);
  `,
  `
  alter table {p}workflows add column updated_at timestamptz;
  update {p}workflows w set updated_at = coalesce(
    (select max(at) from {p}events e where e.workflow_id = w.id), w.created_at);
  alter table {p}workflows alter column updated_at set not null, alter column updated_at set default now();
  create index {p}workflows_recent on {p}workflows (updated_at desc, id desc) where last_seq > 0;
  `,
  `
  alter table {p}grants add column binding text not null default 'session' check (binding in ('session', 'user'));
  `,
  `
  alter table {p}events add column redacted_output jsonb;
  `,
  `
  create index {p}grants_ended on {p}grants ((least(expires_at, coalesce(revoked_at, expires_at))));
  `,
  `
  create table {p}idempotency (
    key text primary key,
    capability text not null,
    lease_until timestamptz not null,
    status integer,
    response jsonb,
    expires_at timestamptz
  );
  create index {p}idempotency_free on {p}idempotency ((coalesce(expires_at, lease_until)));
  `,
]

/** The schema version this package writes. */
export const SCHEMA_VERSION: number = MIGRATIONS.length

/**
 * Create or upgrade the store's tables. Safe to run from several processes at once: they take turns on an
 * advisory lock, and each migration runs once.
 */
export async function migrate(sql: Sql, options: { prefix?: string } = {}): Promise<void> {
  const prefix = options.prefix ?? "route_sdk_"
  const tables = tablesFor(prefix)
  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${tables.migrations}))`
    await tx`create table if not exists ${tx(tables.migrations)} (
      version integer primary key,
      applied_at timestamptz not null default now()
    )`
    const [row] = await tx<{ version: number | null }[]>`select max(version) as version from ${tx(tables.migrations)}`
    const current = row?.version ?? 0
    if (current > MIGRATIONS.length) {
      throw new Error(
        `store-sql: the database is at schema version ${current}, newer than this package's ${MIGRATIONS.length}. Upgrade @route-sdk/store-sql.`,
      )
    }
    for (const [index, statements] of MIGRATIONS.entries()) {
      const version = index + 1
      if (version <= current) continue
      await tx.unsafe(statements.replaceAll("{p}", prefix))
      await tx`insert into ${tx(tables.migrations)} (version) values (${version})`
    }
  })
}
