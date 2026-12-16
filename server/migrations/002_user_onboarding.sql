-- SI-Tutor Migration 002: Track post-signup onboarding completion per user

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS onboarding_completed BOOLEAN NOT NULL DEFAULT FALSE;
