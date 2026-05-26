-- ============================================================
-- 001_initial.sql — Kitchen OS initial schema
--
-- Single-tenant operator + customers + meal-token tracker.
-- Idempotent — safe to re-run. Uses IF NOT EXISTS on tables/indexes
-- and DROP IF EXISTS before CREATE on policies/triggers/functions
-- (Postgres has no CREATE POLICY IF NOT EXISTS).
-- ============================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ============================================================
-- updated_at trigger function — used by every table that has the
-- column. Keeps the value fresh on every UPDATE without app code.
-- ============================================================
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ============================================================
-- PROFILES — one row per operator account.
--
-- This app is single-tenant in spirit (one owner runs it for their
-- kitchen) but the schema is multi-tenant-shaped so adding a staff
-- account later is a one-line config change in Supabase Auth, not
-- a schema migration. Every operational table has user_id and RLS
-- scopes data by it.
-- ============================================================
CREATE TABLE IF NOT EXISTS profiles (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL,
  avatar_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id)
);

ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can view own profile" ON profiles;
DROP POLICY IF EXISTS "Users can update own profile" ON profiles;
DROP POLICY IF EXISTS "Users can insert own profile" ON profiles;
CREATE POLICY "Users can view own profile" ON profiles FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Users can update own profile" ON profiles FOR UPDATE USING (auth.uid() = user_id);
CREATE POLICY "Users can insert own profile" ON profiles FOR INSERT WITH CHECK (auth.uid() = user_id);

DROP TRIGGER IF EXISTS set_updated_at ON profiles;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON profiles
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Auto-create profile on signup. SECURITY DEFINER lets the trigger
-- bypass the WITH CHECK policy (the row's user_id == auth.uid() check
-- doesn't apply during signup since auth.uid() is null in this context).
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
DROP FUNCTION IF EXISTS public.handle_new_user();

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (user_id, full_name, email)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
    NEW.email
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Don't break signup if the profile insert fails for some reason —
  -- the user can still log in and we can fix the profile later.
  RAISE WARNING 'Failed to create profile for user %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.handle_new_user() OWNER TO postgres;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ============================================================
-- WHATSAPP_CONFIG — encrypted Meta credentials
--
-- access_token and verify_token are stored as AES-256-GCM ciphertexts
-- (see src/lib/whatsapp/encryption.ts). The plaintext never lives at
-- rest. UNIQUE(user_id) enforces one config per operator.
-- ============================================================
CREATE TABLE IF NOT EXISTS whatsapp_config (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  phone_number_id TEXT NOT NULL,
  waba_id TEXT,
  access_token TEXT NOT NULL,
  verify_token TEXT,
  status TEXT NOT NULL DEFAULT 'disconnected' CHECK (status IN ('connected', 'disconnected')),
  connected_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id)
);

ALTER TABLE whatsapp_config ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage own config" ON whatsapp_config;
CREATE POLICY "Users can manage own config" ON whatsapp_config FOR ALL USING (auth.uid() = user_id);

DROP TRIGGER IF EXISTS set_updated_at ON whatsapp_config;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON whatsapp_config
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- CUSTOMERS — minimal (phone + name) on purpose
--
-- This is intentionally simpler than wacrm's contacts table: no
-- email, company, tags, custom fields. The meal-token use case
-- doesn't need any of that. The webhook auto-creates rows when an
-- unknown phone messages in.
-- ============================================================
CREATE TABLE IF NOT EXISTS customers (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  phone TEXT NOT NULL,
  name TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, phone)
);

CREATE INDEX IF NOT EXISTS idx_customers_user ON customers(user_id);
CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers(phone);

ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage own customers" ON customers;
CREATE POLICY "Users can manage own customers" ON customers FOR ALL USING (auth.uid() = user_id);

DROP TRIGGER IF EXISTS set_updated_at ON customers;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON customers
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- MEALS — the menu the user offers via WhatsApp
-- ============================================================
CREATE TABLE IF NOT EXISTS meals (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_meals_user ON meals(user_id);
-- Hot lookup in the WhatsApp handler: list active meals in display order.
CREATE INDEX IF NOT EXISTS idx_meals_user_active
  ON meals(user_id, sort_order) WHERE is_active = TRUE;

ALTER TABLE meals ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage own meals" ON meals;
CREATE POLICY "Users can manage own meals" ON meals FOR ALL USING (auth.uid() = user_id);

DROP TRIGGER IF EXISTS set_updated_at ON meals;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON meals
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- MEAL_BALANCES — per-customer token wallet
--
-- Two integer counters instead of a single "remaining" so the
-- dashboard shows issued vs used at a glance, and so a redemption
-- log entry never goes "missing" if the balance is later increased.
-- The CHECK constraints are belt-and-suspenders for the atomic
-- confirm function below — used should never be able to exceed total.
-- ============================================================
CREATE TABLE IF NOT EXISTS meal_balances (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  used_tokens INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, customer_id),
  CHECK (total_tokens >= 0),
  CHECK (used_tokens >= 0),
  CHECK (used_tokens <= total_tokens)
);

CREATE INDEX IF NOT EXISTS idx_meal_balances_user ON meal_balances(user_id);
CREATE INDEX IF NOT EXISTS idx_meal_balances_customer ON meal_balances(customer_id);

ALTER TABLE meal_balances ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage own meal balances" ON meal_balances;
CREATE POLICY "Users can manage own meal balances" ON meal_balances FOR ALL USING (auth.uid() = user_id);

DROP TRIGGER IF EXISTS set_updated_at ON meal_balances;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON meal_balances
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- MEAL_REDEMPTIONS — full audit log of every redemption
--
-- customer_id and meal_id are SET NULL on cascade so the
-- historical record survives if the related entity is later
-- deleted. `source` distinguishes WhatsApp-driven flows from
-- manual operator "mark served" actions.
--
-- State machine:
--   awaiting_selection      — customer asked for menu, picking 1..N
--   awaiting_confirmation   — customer picked, awaiting YES/NO
--   confirmed               — meal served, balance decremented
--   cancelled               — customer aborted or operator cancelled
-- ============================================================
CREATE TABLE IF NOT EXISTS meal_redemptions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  customer_id UUID REFERENCES customers(id) ON DELETE SET NULL,
  meal_id UUID REFERENCES meals(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'awaiting_selection'
    CHECK (status IN ('awaiting_selection', 'awaiting_confirmation', 'confirmed', 'cancelled')),
  source TEXT NOT NULL DEFAULT 'whatsapp'
    CHECK (source IN ('whatsapp', 'manual')),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  confirmed_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_meal_redemptions_user_created
  ON meal_redemptions(user_id, created_at DESC);
-- Lookup hotspot: webhook handler asks "does this customer have an
-- in-flight redemption?" on every inbound message. Partial index over
-- only the open states keeps that query O(1) regardless of history size.
CREATE INDEX IF NOT EXISTS idx_meal_redemptions_customer_open
  ON meal_redemptions(customer_id)
  WHERE status IN ('awaiting_selection', 'awaiting_confirmation');

ALTER TABLE meal_redemptions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage own meal redemptions" ON meal_redemptions;
CREATE POLICY "Users can manage own meal redemptions" ON meal_redemptions FOR ALL USING (auth.uid() = user_id);

-- ============================================================
-- confirm_meal_redemption(redemption_id)
--
-- Atomically:
--   1. lock the redemption row
--   2. lock the matching balance row
--   3. increment used_tokens (CHECK constraint guards against overshoot)
--   4. flip the redemption to 'confirmed'
--
-- All in one transaction. Without the FOR UPDATE locks, two parallel
-- confirmations against the same balance could both read used=N and
-- both write used=N+1 — losing one redemption from the count and
-- letting a customer over-redeem. The locks serialize at the row
-- level, not the table.
--
-- Returns the post-decrement remaining count and the meal name so the
-- caller can craft a single confirmation message without a second
-- round-trip.
-- ============================================================
DROP FUNCTION IF EXISTS confirm_meal_redemption(UUID);
CREATE OR REPLACE FUNCTION confirm_meal_redemption(p_redemption_id UUID)
RETURNS TABLE (remaining_tokens INTEGER, meal_name TEXT)
LANGUAGE plpgsql
AS $$
DECLARE
  v_red       meal_redemptions%ROWTYPE;
  v_balance   meal_balances%ROWTYPE;
  v_meal_name TEXT;
BEGIN
  SELECT * INTO v_red FROM meal_redemptions
    WHERE id = p_redemption_id
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'redemption not found';
  END IF;

  IF v_red.status <> 'awaiting_confirmation' THEN
    RAISE EXCEPTION 'redemption is not awaiting confirmation (status=%)', v_red.status;
  END IF;

  IF v_red.customer_id IS NULL THEN
    RAISE EXCEPTION 'redemption has no customer';
  END IF;

  SELECT * INTO v_balance FROM meal_balances
    WHERE user_id = v_red.user_id AND customer_id = v_red.customer_id
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no balance for customer';
  END IF;

  IF v_balance.used_tokens >= v_balance.total_tokens THEN
    RAISE EXCEPTION 'no tokens remaining';
  END IF;

  UPDATE meal_balances
    SET used_tokens = used_tokens + 1, updated_at = NOW()
    WHERE id = v_balance.id;

  UPDATE meal_redemptions
    SET status = 'confirmed', confirmed_at = NOW()
    WHERE id = p_redemption_id;

  SELECT name INTO v_meal_name FROM meals WHERE id = v_red.meal_id;

  remaining_tokens := v_balance.total_tokens - (v_balance.used_tokens + 1);
  meal_name := COALESCE(v_meal_name, 'meal');
  RETURN NEXT;
END;
$$;

-- The function runs as the caller (no SECURITY DEFINER) so RLS policies
-- on meal_redemptions / meal_balances still apply. Service-role calls
-- (from the webhook) bypass RLS as expected; user-context calls
-- (manual confirmation from the dashboard) are scoped by auth.uid().
