import { redirect } from "next/navigation"
import { createClient } from "@/lib/supabase/server"

/**
 * Root route just decides where to send you — there's no public
 * marketing page on this app, it's an internal operator tool.
 *
 * Logged in → /dashboard
 * Logged out → /login
 */
export default async function HomePage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  redirect(user ? "/dashboard" : "/login")
}
