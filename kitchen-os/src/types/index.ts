export interface Profile {
  id: string;
  user_id: string;
  full_name: string;
  email: string;
  avatar_url?: string | null;
  created_at: string;
  updated_at: string;
}

export interface WhatsAppConfig {
  id: string;
  user_id: string;
  phone_number_id: string;
  waba_id?: string | null;
  access_token: string;
  verify_token?: string | null;
  status: 'connected' | 'disconnected';
  connected_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface Customer {
  id: string;
  user_id: string;
  phone: string;
  name?: string | null;
  notes?: string | null;
  created_at: string;
  updated_at: string;
}

export interface Meal {
  id: string;
  user_id: string;
  name: string;
  description?: string | null;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface MealBalance {
  id: string;
  user_id: string;
  customer_id: string;
  total_tokens: number;
  used_tokens: number;
  notes?: string | null;
  created_at: string;
  updated_at: string;
  /** Joined when listed via the dashboard. */
  customer?: Customer;
}

/** Mirrors the redemption state machine used by the WhatsApp handler.
 *  See supabase/migrations/001_initial.sql for the source of truth. */
export type MealRedemptionStatus =
  | 'awaiting_selection'
  | 'awaiting_confirmation'
  | 'confirmed'
  | 'cancelled';

export type MealRedemptionSource = 'whatsapp' | 'manual';

export interface MealRedemption {
  id: string;
  user_id: string;
  /** Nullable on cascade — customer deletion preserves the audit trail
   *  but blanks the FK. */
  customer_id: string | null;
  meal_id: string | null;
  status: MealRedemptionStatus;
  source: MealRedemptionSource;
  requested_at: string;
  confirmed_at?: string | null;
  cancelled_at?: string | null;
  notes?: string | null;
  created_at: string;
  /** Joined for the history view. */
  customer?: Customer;
  meal?: Meal;
}
