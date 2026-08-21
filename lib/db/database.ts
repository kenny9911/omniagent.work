import Database from "better-sqlite3";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";

const globalForDatabase = globalThis as unknown as {
  omniagentDatabase?: Database.Database;
};

function databasePath() {
  const configured = process.env.DATABASE_PATH ?? ".data/omniagent.sqlite";
  return isAbsolute(configured)
    ? configured
    : join(/* turbopackIgnore: true */ process.cwd(), configured);
}

function createDatabase() {
  const path = databasePath();
  const directory = dirname(path);
  if (!existsSync(directory)) mkdirSync(directory, { recursive: true });

  const database = new Database(path);
  database.pragma("journal_mode = WAL");
  database.pragma("foreign_keys = ON");
  database.pragma("busy_timeout = 5000");
  migrate(database);
  return database;
}

function migrate(database: Database.Database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      locale TEXT NOT NULL DEFAULT 'en',
      avatar_url TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS organizations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      plan TEXT NOT NULL DEFAULT 'starter',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS memberships (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'builder', 'viewer')),
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, organization_id)
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS invitations (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      email TEXT NOT NULL COLLATE NOCASE,
      role TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      accepted_at TEXT,
      invited_by TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS provider_configs (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      provider TEXT NOT NULL,
      label TEXT NOT NULL,
      base_url TEXT,
      api_key_encrypted TEXT,
      default_model TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      is_default INTEGER NOT NULL DEFAULT 0,
      created_by TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      created_by TEXT NOT NULL REFERENCES users(id),
      name TEXT NOT NULL,
      summary TEXT NOT NULL,
      objective TEXT NOT NULL,
      stage TEXT NOT NULL DEFAULT 'discovery',
      brief_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS agents (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      goal TEXT NOT NULL,
      model TEXT NOT NULL,
      tools_json TEXT NOT NULL DEFAULT '[]',
      guardrails_json TEXT NOT NULL DEFAULT '[]',
      color TEXT NOT NULL DEFAULT '#D8FF52',
      position INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workflows (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      version INTEGER NOT NULL DEFAULT 1,
      definition_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS runs (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      workflow_id TEXT REFERENCES workflows(id) ON DELETE SET NULL,
      created_by TEXT NOT NULL REFERENCES users(id),
      status TEXT NOT NULL DEFAULT 'queued',
      mode TEXT NOT NULL DEFAULT 'safe',
      input TEXT NOT NULL,
      codex_thread_id TEXT,
      codex_turn_id TEXT,
      runtime_kind TEXT,
      execution_phase TEXT NOT NULL DEFAULT 'initial',
      attempt INTEGER NOT NULL DEFAULT 0,
      worker_id TEXT,
      lease_token TEXT,
      lease_expires_at TEXT,
      heartbeat_at TEXT,
      next_attempt_at TEXT,
      failure_code TEXT,
      failure_message TEXT,
      result_json TEXT,
      event_sequence INTEGER NOT NULL DEFAULT 0,
      started_at TEXT,
      completed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS run_events (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
      sequence INTEGER NOT NULL,
      type TEXT NOT NULL,
      source TEXT NOT NULL,
      message TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      UNIQUE (run_id, sequence)
    );

    CREATE TABLE IF NOT EXISTS approvals (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
      event_id TEXT REFERENCES run_events(id) ON DELETE SET NULL,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      risk TEXT NOT NULL DEFAULT 'medium',
      status TEXT NOT NULL DEFAULT 'pending',
      requested_at TEXT NOT NULL,
      resolved_at TEXT,
      resolved_by TEXT REFERENCES users(id),
      resolution_note TEXT
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      ip_address TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_projects_org ON projects(organization_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_runs_project ON runs(project_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_run_events_run ON run_events(run_id, sequence);
    CREATE INDEX IF NOT EXISTS idx_approvals_run ON approvals(run_id, status);
    CREATE INDEX IF NOT EXISTS idx_audit_org ON audit_logs(organization_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);
  `);

  migrateRunQueue(database);
  migrateSecurityConstraints(database);
}

function migrateRunQueue(database: Database.Database) {
  database.exec("BEGIN IMMEDIATE");
  try {
    const columns = new Set(
      (database.prepare("PRAGMA table_info(runs)").all() as Array<{ name: string }>).map((column) => column.name),
    );
    const additions: Array<[string, string]> = [
      ["runtime_kind", "TEXT"],
      ["execution_phase", "TEXT NOT NULL DEFAULT 'initial'"],
      ["attempt", "INTEGER NOT NULL DEFAULT 0"],
      ["worker_id", "TEXT"],
      ["lease_token", "TEXT"],
      ["lease_expires_at", "TEXT"],
      ["heartbeat_at", "TEXT"],
      ["next_attempt_at", "TEXT"],
      ["failure_code", "TEXT"],
      ["failure_message", "TEXT"],
      ["result_json", "TEXT"],
      ["event_sequence", "INTEGER NOT NULL DEFAULT 0"],
    ];
    for (const [name, definition] of additions) {
      if (!columns.has(name)) database.exec(`ALTER TABLE runs ADD COLUMN ${name} ${definition}`);
    }

    database.exec(`
      UPDATE runs
      SET event_sequence = (
        SELECT COALESCE(MAX(e.sequence), 0)
        FROM run_events e
        WHERE e.run_id = runs.id
      )
      WHERE event_sequence = 0;

      CREATE INDEX IF NOT EXISTS idx_runs_queue
      ON runs(status, next_attempt_at, lease_expires_at, created_at);

      INSERT OR IGNORE INTO schema_migrations (version, applied_at)
      VALUES (2, CURRENT_TIMESTAMP);
    `);
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

function migrateSecurityConstraints(database: Database.Database) {
  database.exec("BEGIN IMMEDIATE");
  try {
    database.exec(`
      UPDATE provider_configs
      SET is_default = 0
      WHERE enabled <> 1 AND is_default = 1;

      UPDATE provider_configs AS provider
      SET is_default = 0
      WHERE provider.is_default = 1
        AND EXISTS (
          SELECT 1
          FROM provider_configs AS preferred
          WHERE preferred.organization_id = provider.organization_id
            AND preferred.is_default = 1
            AND (
              preferred.created_at < provider.created_at
              OR (preferred.created_at = provider.created_at AND preferred.id < provider.id)
            )
        );

      UPDATE provider_configs AS provider
      SET is_default = 1
      WHERE provider.enabled = 1
        AND provider.id = (
          SELECT candidate.id
          FROM provider_configs AS candidate
          WHERE candidate.organization_id = provider.organization_id
            AND candidate.enabled = 1
          ORDER BY candidate.created_at ASC, candidate.id ASC
          LIMIT 1
        )
        AND NOT EXISTS (
          SELECT 1
          FROM provider_configs AS current_default
          WHERE current_default.organization_id = provider.organization_id
            AND current_default.is_default = 1
        );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_provider_one_default_per_org
      ON provider_configs(organization_id)
      WHERE is_default = 1;

      CREATE TRIGGER IF NOT EXISTS trg_provider_default_requires_enabled_insert
      BEFORE INSERT ON provider_configs
      WHEN NEW.is_default = 1 AND NEW.enabled <> 1
      BEGIN
        SELECT RAISE(ABORT, 'default provider must be enabled');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_provider_default_requires_enabled_update
      BEFORE UPDATE OF enabled, is_default ON provider_configs
      WHEN NEW.is_default = 1 AND NEW.enabled <> 1
      BEGIN
        SELECT RAISE(ABORT, 'default provider must be enabled');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_memberships_keep_active_owner_update
      BEFORE UPDATE OF role, status ON memberships
      WHEN OLD.role = 'owner'
        AND OLD.status = 'active'
        AND NOT (NEW.role = 'owner' AND NEW.status = 'active')
        AND (
          SELECT COUNT(*)
          FROM memberships
          WHERE organization_id = OLD.organization_id
            AND role = 'owner'
            AND status = 'active'
        ) <= 1
      BEGIN
        SELECT RAISE(ABORT, 'organization must keep an active owner');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_memberships_keep_active_owner_delete
      BEFORE DELETE ON memberships
      WHEN OLD.role = 'owner'
        AND OLD.status = 'active'
        AND EXISTS (
          SELECT 1 FROM organizations WHERE id = OLD.organization_id
        )
        AND (
          SELECT COUNT(*)
          FROM memberships
          WHERE organization_id = OLD.organization_id
            AND role = 'owner'
            AND status = 'active'
        ) <= 1
      BEGIN
        SELECT RAISE(ABORT, 'organization must keep an active owner');
      END;

      INSERT OR IGNORE INTO schema_migrations (version, applied_at)
      VALUES (3, CURRENT_TIMESTAMP);
    `);
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

export function getDatabase() {
  if (!globalForDatabase.omniagentDatabase) {
    globalForDatabase.omniagentDatabase = createDatabase();
  }
  return globalForDatabase.omniagentDatabase;
}

export function getDatabaseHealth() {
  const database = getDatabase();
  const result = database.prepare("SELECT 1 AS ok").get() as { ok: number };
  return result.ok === 1 ? "connected" : "error";
}

export function closeDatabaseForTests() {
  globalForDatabase.omniagentDatabase?.close();
  globalForDatabase.omniagentDatabase = undefined;
}
