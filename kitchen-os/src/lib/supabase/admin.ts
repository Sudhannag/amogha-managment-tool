import { createClient, type SupabaseClient } from '@supabase/supabase-js'

/**
 * Lazy, shared service-role Supabase client.
 *
 * Bypasses RLS — only call this from server-side code that has already
 * authenticated the request some other way (e.g. the WhatsApp webhook
 * verifies Meta's HMAC signature before reaching this client). NEVER
 * expose the service-role key to the browser.
 *
 * Lazy-init avoids a build-time crash when env vars are missing during
 * `next build` in CI or in environments that haven't been configured yet.
 */
let _adminClient: SupabaseClient | null = null

export function supabaseAdmin(): SupabaseClient {
  if (!_adminClient) {
    _adminClient = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
    )
  }
  return _adminClient
}
