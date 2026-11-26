import type { Sql } from "postgres"

/** Table names for one store. */
export interface Tables {
  workflows: string
  events: string
  checkpoints: string
  migrations: string
  /** The `NOTIFY` channel appends are announced on. */
  channel: string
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
