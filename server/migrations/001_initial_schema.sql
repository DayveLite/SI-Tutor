-- SI-Tutor Initial PostgreSQL Schema (Migration 001)

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
  uid TEXT PRIMARY KEY,
  email TEXT,
  display_name TEXT NOT NULL,
  audience TEXT NOT NULL DEFAULT 'working_professional',
  experience_level TEXT NOT NULL DEFAULT 'intermediate',
  goals TEXT NOT NULL DEFAULT '',
  subjects_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS classrooms (
  id TEXT PRIMARY KEY,
  invite_code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  topic TEXT NOT NULL,
  mode TEXT NOT NULL,
  is_public BOOLEAN NOT NULL DEFAULT FALSE,
  max_participants INTEGER NOT NULL DEFAULT 15,
  host_id TEXT NOT NULL,
  host_name TEXT NOT NULL,
  orchestration_json JSONB NOT NULL,
  session_summary TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_classrooms_public_updated
  ON classrooms (is_public, updated_at DESC);

CREATE TABLE IF NOT EXISTS classroom_participants (
  room_id TEXT NOT NULL REFERENCES classrooms(id) ON DELETE CASCADE,
  participant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  color TEXT NOT NULL,
  hand_raised BOOLEAN NOT NULL DEFAULT FALSE,
  can_draw BOOLEAN NOT NULL DEFAULT TRUE,
  can_chat BOOLEAN NOT NULL DEFAULT TRUE,
  can_speak BOOLEAN NOT NULL DEFAULT TRUE,
  online BOOLEAN NOT NULL DEFAULT FALSE,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (room_id, participant_id)
);

CREATE TABLE IF NOT EXISTS classroom_attendance (
  room_id TEXT NOT NULL REFERENCES classrooms(id) ON DELETE CASCADE,
  participant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status TEXT NOT NULL DEFAULT 'present',
  PRIMARY KEY (room_id, participant_id)
);

CREATE TABLE IF NOT EXISTS classroom_messages (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES classrooms(id) ON DELETE CASCADE,
  sender_id TEXT NOT NULL,
  sender_name TEXT NOT NULL,
  sender_role TEXT NOT NULL,
  text TEXT NOT NULL,
  type TEXT NOT NULL,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_classroom_messages_room_time
  ON classroom_messages (room_id, timestamp ASC);

CREATE TABLE IF NOT EXISTS whiteboard_elements (
  room_id TEXT NOT NULL REFERENCES classrooms(id) ON DELETE CASCADE,
  element_id TEXT NOT NULL,
  payload JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (room_id, element_id)
);

CREATE TABLE IF NOT EXISTS whiteboard_replay_log (
  id BIGSERIAL PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES classrooms(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  op_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (room_id, seq)
);

CREATE TABLE IF NOT EXISTS whiteboard_snapshots (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES classrooms(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  elements_json JSONB NOT NULL,
  author_name TEXT NOT NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS lesson_orchestrations (
  lesson_id TEXT PRIMARY KEY,
  room_id TEXT REFERENCES classrooms(id) ON DELETE SET NULL,
  user_id TEXT NOT NULL,
  topic TEXT NOT NULL,
  state_json JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS classroom_polls (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES classrooms(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  options_json JSONB NOT NULL,
  voter_ids_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by TEXT NOT NULL,
  is_open BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS classroom_materials (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES classrooms(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  kind TEXT NOT NULL,
  content TEXT NOT NULL,
  uploaded_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS subscriptions (
  user_id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  status TEXT NOT NULL,
  paystack_customer_code TEXT,
  paystack_subscription_code TEXT,
  current_period_end TIMESTAMPTZ NOT NULL,
  last_payment_ref TEXT,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payment_transactions (
  reference TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  email TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  amount_kobo INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'NGN',
  status TEXT NOT NULL,
  channel TEXT,
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payment_transactions_user
  ON payment_transactions (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS processed_webhooks (
  event_key TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  reference TEXT,
  user_id TEXT,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ai_model_registry (
  id TEXT PRIMARY KEY,
  spec_json JSONB NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ai_capability_routes (
  capability TEXT PRIMARY KEY,
  assignment_json JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ai_usage_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  capability TEXT NOT NULL,
  model_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  estimated_cost_usd DOUBLE PRECISION NOT NULL DEFAULT 0,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  fallback_used BOOLEAN NOT NULL DEFAULT FALSE,
  error_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_user_time
  ON ai_usage_logs (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS user_monthly_usage (
  user_id TEXT NOT NULL,
  month_key TEXT NOT NULL,
  lessons_used INTEGER NOT NULL DEFAULT 0,
  tokens_used BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, month_key)
);
