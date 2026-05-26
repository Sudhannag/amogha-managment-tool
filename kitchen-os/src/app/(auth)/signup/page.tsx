import Link from "next/link"
import { Utensils } from "lucide-react"

import { supabaseAdmin } from "@/lib/supabase/admin"
import { SignupForm } from "./signup-form"

/**
 * First-user signup. Single-tenant in spirit: once one operator
 * account exists, this page locks itself with a "Setup complete"
 * message and points you to /login. Re-enable it manually by deleting
 * the row from `auth.users` in Supabase if you really need to start over.
 *
 * The lock check uses the service-role client because RLS hides
 * profiles from anonymous viewers (which is what we want — but we
 * still need a count). Server component, runs on every request.
 */
export default async function SignupPage() {
  const admin = supabaseAdmin()
  // count = 'exact', head = true is the cheapest way to get just a count.
  const { count, error } = await admin
    .from("profiles")
    .select("id", { count: "exact", head: true })

  if (error) {
    console.error("[signup] failed to check profiles count:", error)
    // Fall through to render the form — better to allow signup than
    // hard-block it on a transient DB error during initial setup.
  }

  const setupComplete = (count ?? 0) > 0

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900 p-6 shadow-xl">
      <div className="mb-6 flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-violet-500">
          <Utensils className="h-5 w-5 text-white" />
        </div>
        <div>
          <h1 className="text-lg font-semibold text-white">Kitchen OS</h1>
          <p className="text-xs text-slate-400">
            {setupComplete ? "Setup is complete" : "Create the operator account"}
          </p>
        </div>
      </div>

      {setupComplete ? (
        <div className="space-y-3">
          <p className="text-sm text-slate-300">
            An operator account already exists. Sign in to continue.
          </p>
          <Link
            href="/login"
            className="inline-flex h-9 w-full items-center justify-center rounded-md bg-violet-600 px-4 text-sm font-medium text-white hover:bg-violet-700"
          >
            Go to sign in
          </Link>
          <p className="text-xs text-slate-500">
            Need to add a staff account? Create them via the Supabase
            dashboard (Authentication → Users → Add user).
          </p>
        </div>
      ) : (
        <SignupForm />
      )}
    </div>
  )
}
