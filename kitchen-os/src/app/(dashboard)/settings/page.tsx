"use client"

import { useEffect, useState } from "react"
import { toast } from "sonner"
import { Loader2, MessageSquare, Save, RotateCcw, CheckCircle2, AlertCircle } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

interface ConfigStatus {
  connected: boolean
  reason?: string
  message?: string
  needs_reset?: boolean
  phone_info?: { display_phone_number?: string; verified_name?: string }
}

/**
 * WhatsApp Cloud API configuration.
 *
 * The phone_number_id and access_token are mandatory; verify_token is
 * optional but Meta requires it during the initial webhook setup.
 * Both tokens are encrypted server-side before storage (AES-256-GCM,
 * see src/lib/whatsapp/encryption.ts).
 *
 * The status indicator at the top runs a live check against Meta's
 * Graph API on every page load — if the saved credentials no longer
 * work (revoked, expired) you'll see it here before a customer's
 * MENU message silently fails.
 */
export default function SettingsPage() {
  const [status, setStatus] = useState<ConfigStatus | null>(null)
  const [phoneNumberId, setPhoneNumberId] = useState("")
  const [wabaId, setWabaId] = useState("")
  const [accessToken, setAccessToken] = useState("")
  const [verifyToken, setVerifyToken] = useState("")
  const [saving, setSaving] = useState(false)
  const [resetting, setResetting] = useState(false)

  async function checkStatus() {
    try {
      const res = await fetch("/api/whatsapp/config")
      const body = (await res.json()) as ConfigStatus
      setStatus(body)
    } catch {
      setStatus({ connected: false, reason: "fetch_error", message: "Could not load status" })
    }
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    checkStatus()
  }, [])

  async function save() {
    if (!phoneNumberId.trim() || !accessToken.trim()) {
      toast.error("Phone Number ID and Access Token are required")
      return
    }
    setSaving(true)
    const res = await fetch("/api/whatsapp/config", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        phone_number_id: phoneNumberId.trim(),
        waba_id: wabaId.trim() || null,
        access_token: accessToken.trim(),
        verify_token: verifyToken.trim() || null,
      }),
    })
    setSaving(false)
    const body = await res.json().catch(() => ({}))
    if (!res.ok) {
      toast.error(body?.error ?? "Failed to save")
      return
    }
    toast.success("WhatsApp connected")
    // Wipe the form so the secrets don't sit in the DOM. The token is
    // already encrypted in the DB and the status panel will show the
    // verified phone info on the next reload.
    setAccessToken("")
    setVerifyToken("")
    checkStatus()
  }

  async function reset() {
    if (!confirm("Delete the saved WhatsApp configuration? You'll need to re-save the credentials.")) {
      return
    }
    setResetting(true)
    const res = await fetch("/api/whatsapp/config", { method: "DELETE" })
    setResetting(false)
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      toast.error(body?.error ?? "Failed to reset")
      return
    }
    toast.success("Configuration cleared")
    checkStatus()
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Settings</h1>
        <p className="mt-1 text-sm text-slate-400">
          Connect your WhatsApp Cloud API credentials so customers can redeem
          meal tokens.
        </p>
      </div>

      {/* Status banner */}
      <StatusBanner status={status} />

      <div className="rounded-xl border border-slate-800 bg-slate-900 p-6">
        <div className="mb-4 flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-violet-400" />
          <h2 className="text-sm font-semibold text-white">WhatsApp Cloud API</h2>
        </div>

        <div className="grid gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="pnid">Phone Number ID *</Label>
            <Input
              id="pnid"
              value={phoneNumberId}
              onChange={(e) => setPhoneNumberId(e.target.value)}
              placeholder="123456789012345"
              autoComplete="off"
            />
            <p className="text-xs text-slate-500">
              Meta for Developers → WhatsApp → API Setup → Phone Number ID
            </p>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="waba">WhatsApp Business Account ID</Label>
            <Input
              id="waba"
              value={wabaId}
              onChange={(e) => setWabaId(e.target.value)}
              placeholder="Optional"
              autoComplete="off"
            />
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="token">Access Token *</Label>
            <Input
              id="token"
              type="password"
              value={accessToken}
              onChange={(e) => setAccessToken(e.target.value)}
              placeholder="EAA…"
              autoComplete="off"
            />
            <p className="text-xs text-slate-500">
              Use a permanent system-user token, not the temporary 24-hour one.
            </p>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="vtoken">Verify Token</Label>
            <Input
              id="vtoken"
              value={verifyToken}
              onChange={(e) => setVerifyToken(e.target.value)}
              placeholder="Any random string you choose"
              autoComplete="off"
            />
            <p className="text-xs text-slate-500">
              Paste the same value into Meta&apos;s webhook configuration screen.
            </p>
          </div>
        </div>

        <div className="mt-6 flex items-center gap-2">
          <Button
            onClick={save}
            disabled={saving}
            className="bg-violet-600 text-white hover:bg-violet-700"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            Save & verify
          </Button>
          {status?.connected || status?.needs_reset ? (
            <Button
              variant="outline"
              onClick={reset}
              disabled={resetting}
              className="border-slate-700 text-slate-300 hover:bg-slate-800"
            >
              {resetting ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
              Reset
            </Button>
          ) : null}
        </div>
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-6 text-sm text-slate-400">
        <h3 className="mb-2 font-semibold text-white">Webhook URL</h3>
        <p className="mb-2">In Meta&apos;s WhatsApp configuration, set the webhook URL to:</p>
        <code className="block rounded bg-slate-950 px-3 py-2 font-mono text-xs text-violet-300">
          {typeof window !== "undefined" ? window.location.origin : "https://your-domain"}
          /api/whatsapp/webhook
        </code>
        <p className="mt-3 text-xs">
          Subscribe to <code className="text-violet-300">messages</code> only — Kitchen OS
          ignores status updates (it uses meal_redemptions as the source of truth).
        </p>
      </div>
    </div>
  )
}

function StatusBanner({ status }: { status: ConfigStatus | null }) {
  if (!status) {
    return (
      <div className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-900 p-4">
        <Loader2 className="h-4 w-4 animate-spin text-violet-500" />
        <span className="text-sm text-slate-400">Checking connection…</span>
      </div>
    )
  }

  if (status.connected) {
    return (
      <div className="flex items-center gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4">
        <CheckCircle2 className="h-4 w-4 text-emerald-400" />
        <div className="text-sm">
          <p className="font-medium text-emerald-300">Connected</p>
          {status.phone_info?.display_phone_number && (
            <p className="text-xs text-emerald-400/80">
              {status.phone_info.verified_name ?? ""} ·{" "}
              {status.phone_info.display_phone_number}
            </p>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
      <AlertCircle className="h-4 w-4 flex-shrink-0 text-amber-400" />
      <div className="text-sm">
        <p className="font-medium text-amber-300">
          {status.reason === "no_config" ? "Not configured" : "Not connected"}
        </p>
        <p className="mt-0.5 text-xs text-amber-400/80">
          {status.message ?? "Add your credentials below to get started."}
        </p>
      </div>
    </div>
  )
}
