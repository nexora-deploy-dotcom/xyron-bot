-- Xyron Bot dashboard schema (Neon Postgres) — per detailed prompt.
-- Apply with: psql "$DATABASE_URL" -f db/migrations/001_init.sql
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  discord_id text NOT NULL UNIQUE,
  username text NOT NULL,
  global_name text,
  avatar text,
  locale text NOT NULL DEFAULT 'ar',
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  user_agent text,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS oauth_states (
  state text PRIMARY KEY,
  code_verifier text,
  redirect_to text,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS guilds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  guild_id text NOT NULL UNIQUE,
  name text NOT NULL,
  icon text,
  owner_discord_id text,
  member_count integer NOT NULL DEFAULT 0,
  bot_present boolean NOT NULL DEFAULT false,
  last_synced_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS bot_config (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  guild_id text NOT NULL UNIQUE REFERENCES guilds(guild_id) ON DELETE CASCADE,
  prefix text NOT NULL DEFAULT '$' CHECK (char_length(prefix) BETWEEN 1 AND 5),
  language text NOT NULL DEFAULT 'ar' CHECK (language IN ('ar','en')),
  timezone text NOT NULL DEFAULT 'Africa/Cairo',
  bot_enabled boolean NOT NULL DEFAULT true,
  log_channel_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS commands (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  guild_id text NOT NULL REFERENCES guilds(guild_id) ON DELETE CASCADE,
  name text NOT NULL CHECK (name ~ '^[a-z0-9_-]{1,32}$'),
  description text NOT NULL CHECK (char_length(description) BETWEEN 1 AND 100),
  enabled boolean NOT NULL DEFAULT true,
  allowed_roles text[] NOT NULL DEFAULT '{}',
  allowed_channels text[] NOT NULL DEFAULT '{}',
  denied_channels text[] NOT NULL DEFAULT '{}',
  discord_command_id text,
  is_synced boolean NOT NULL DEFAULT false,
  updated_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (guild_id, name)
);
CREATE TABLE IF NOT EXISTS custom_commands (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  guild_id text NOT NULL REFERENCES guilds(guild_id) ON DELETE CASCADE,
  name text NOT NULL CHECK (name ~ '^[a-z0-9_-]{1,32}$'),
  response_type text NOT NULL CHECK (response_type IN ('text','embed')),
  response_text text CHECK (char_length(response_text) <= 2000),
  embed_title text CHECK (char_length(embed_title) <= 256),
  embed_color text CHECK (embed_color ~ '^#[0-9A-Fa-f]{6}$'),
  image_url text,
  required_permission text NOT NULL DEFAULT 'everyone' CHECK (required_permission IN ('everyone','moderator','admin')),
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (guild_id, name)
);
CREATE TABLE IF NOT EXISTS aliases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  guild_id text NOT NULL REFERENCES guilds(guild_id) ON DELETE CASCADE,
  alias text NOT NULL CHECK (alias ~ '^[a-z0-9_-]{1,32}$'),
  command_id uuid NOT NULL REFERENCES commands(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (guild_id, alias)
);
CREATE TABLE IF NOT EXISTS role_permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  guild_id text NOT NULL REFERENCES guilds(guild_id) ON DELETE CASCADE,
  role_id text NOT NULL,
  role_name text NOT NULL,
  role_position integer NOT NULL DEFAULT 0,
  command_id uuid REFERENCES commands(id) ON DELETE CASCADE,
  permission_level text NOT NULL CHECK (permission_level IN ('view','use','manage')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (guild_id, role_id, command_id)
);
CREATE TABLE IF NOT EXISTS welcome_config (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  guild_id text NOT NULL UNIQUE REFERENCES guilds(guild_id) ON DELETE CASCADE,
  welcome_enabled boolean NOT NULL DEFAULT false,
  welcome_channel_id text,
  welcome_message text NOT NULL DEFAULT 'أهلاً بك {user} في {server}، أنت العضو رقم {count}' CHECK (char_length(welcome_message) <= 500),
  welcome_image_url text,
  leave_enabled boolean NOT NULL DEFAULT false,
  leave_channel_id text,
  leave_message text NOT NULL DEFAULT 'غادرنا {user}، نتمنى له التوفيق' CHECK (char_length(leave_message) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS audit_log (
  id bigserial PRIMARY KEY,
  guild_id text NOT NULL REFERENCES guilds(guild_id) ON DELETE CASCADE,
  actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  actor_discord_id text NOT NULL,
  action text NOT NULL,
  entity text,
  entity_id text,
  before_data jsonb,
  after_data jsonb,
  undone boolean NOT NULL DEFAULT false,
  undone_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sync_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  guild_id text NOT NULL REFERENCES guilds(guild_id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('running','success','failed')),
  trigger text NOT NULL CHECK (trigger IN ('manual','auto')),
  commands_pushed integer NOT NULL DEFAULT 0,
  permissions_pushed integer NOT NULL DEFAULT 0,
  error_code text,
  error_message text,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX IF NOT EXISTS idx_audit_guild_created ON audit_log (guild_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_commands_guild_enabled ON commands (guild_id, enabled);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions (expires_at);
CREATE INDEX IF NOT EXISTS idx_sync_guild_started ON sync_runs (guild_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_role_perms_guild_role ON role_permissions (guild_id, role_id);
