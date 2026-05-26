"use client"

import { useEffect, useState } from "react"
import {
  Loader2,
  Coins,
  CheckCircle2,
  Clock,
  Users,
  TrendingUp,
  Utensils,
} from "lucide-react"

import { createClient } from "@/lib/supabase/client"
import type { MealBalance, MealRedemption } from "@/types"

interface Stats {
  totalIssued: number
  totalUsed: number
  servedToday: number
  servedThisWeek: number
  activeCustomers: number
  pendingCount: number
}

interface MealCount {
  meal_id: string | null
  meal_name: string
  count: number
}

/**
 * Overview = the "tracker" the user actually asked for.
 *
 * Reads the two source-of-truth tables directly via the browser
 * Supabase client (RLS scopes to the user). Aggregations are computed
 * client-side on at-most a few hundred rows — well below any threshold
 * where a server-side rollup would help.
 */
export function OverviewTab({ refreshKey }: { refreshKey: number }) {
  const [stats, setStats] = useState<Stats | null>(null)
  const [recent, setRecent] = useState<MealRedemption[]>([])
  const [topMeals, setTopMeals] = useState<MealCount[]>([])
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const supabase = createClient()

    async function load() {
      try {
        const [balRes, redRes] = await Promise.all([
          supabase.from("meal_balances").select("total_tokens, used_tokens"),
          supabase
            .from("meal_redemptions")
            .select("*, customer:customers(id, name, phone), meal:meals(id, name)")
            .order("created_at", { ascending: false })
            .limit(200),
        ])

        if (balRes.error) throw balRes.error
        if (redRes.error) throw redRes.error

        const balances = (balRes.data ?? []) as Pick<
          MealBalance,
          "total_tokens" | "used_tokens"
        >[]
        const redemptions = (redRes.data ?? []) as MealRedemption[]

        const totalIssued = balances.reduce((s, b) => s + b.total_tokens, 0)
        const totalUsed = balances.reduce((s, b) => s + b.used_tokens, 0)
        const activeCustomers = balances.filter(
          (b) => b.total_tokens > b.used_tokens,
        ).length

        const startOfDay = new Date()
        startOfDay.setHours(0, 0, 0, 0)
        const startOfWeek = new Date()
        startOfWeek.setDate(startOfWeek.getDate() - 7)

        const confirmed = redemptions.filter((r) => r.status === "confirmed")
        const servedToday = confirmed.filter(
          (r) => r.confirmed_at && new Date(r.confirmed_at) >= startOfDay,
        ).length
        const servedThisWeek = confirmed.filter(
          (r) => r.confirmed_at && new Date(r.confirmed_at) >= startOfWeek,
        ).length
        const pendingCount = redemptions.filter(
          (r) =>
            r.status === "awaiting_selection" ||
            r.status === "awaiting_confirmation",
        ).length

        // Tally meals by id. Map preserves the meal_id key so deletions
        // that null the FK get grouped under "(deleted meal)" instead
        // of double-counting unrelated rows.
        const counts = new Map<string, MealCount>()
        for (const r of confirmed) {
          if (!r.meal_id) continue
          const name = r.meal?.name ?? "(deleted meal)"
          const key = r.meal_id
          const ex = counts.get(key)
          if (ex) ex.count += 1
          else counts.set(key, { meal_id: key, meal_name: name, count: 1 })
        }
        const top = [...counts.values()].sort((a, b) => b.count - a.count).slice(0, 5)

        if (cancelled) return
        setStats({
          totalIssued,
          totalUsed,
          servedToday,
          servedThisWeek,
          activeCustomers,
          pendingCount,
        })
        setTopMeals(top)
        setRecent(redemptions.slice(0, 10))
      } catch (err) {
        if (cancelled) return
        setError(err instanceof Error ? err.message : "Failed to load stats")
      }
    }

    load()
    return () => {
      cancelled = true
    }
  }, [refreshKey])

  if (error) {
    return (
      <div className="rounded-xl border border-red-500/30 bg-red-500/5 p-4 text-sm text-red-300">
        {error}
      </div>
    )
  }

  if (!stats) {
    return (
      <div className="flex h-48 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-violet-500" />
      </div>
    )
  }

  const remaining = stats.totalIssued - stats.totalUsed

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatCard icon={Coins} label="Tokens Issued" value={stats.totalIssued} tint="violet" />
        <StatCard icon={CheckCircle2} label="Tokens Used" value={stats.totalUsed} tint="emerald" />
        <StatCard icon={TrendingUp} label="Tokens Remaining" value={remaining} tint="blue" />
        <StatCard icon={Utensils} label="Served Today" value={stats.servedToday} tint="amber" />
        <StatCard icon={Users} label="Active Customers" value={stats.activeCustomers} tint="violet" />
        <StatCard
          icon={Clock}
          label="In Progress"
          value={stats.pendingCount}
          tint="slate"
          hint="Awaiting selection or confirmation"
        />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="rounded-xl border border-slate-800 bg-slate-900 lg:col-span-2">
          <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
            <h2 className="text-sm font-semibold text-white">Recent activity</h2>
            <span className="text-xs text-slate-500">last 10</span>
          </div>
          {recent.length === 0 ? (
            <div className="flex h-32 items-center justify-center text-sm text-slate-500">
              No redemptions yet.
            </div>
          ) : (
            <ul className="divide-y divide-slate-800">
              {recent.map((r) => (
                <li
                  key={r.id}
                  className="flex items-center justify-between gap-3 px-4 py-3"
                >
                  <div className="min-w-0">
                    <div className="truncate text-sm text-white">
                      {r.customer?.name || r.customer?.phone || "Unknown"}{" "}
                      <span className="text-slate-500">·</span>{" "}
                      <span className="text-slate-400">
                        {r.meal?.name ?? "(no meal)"}
                      </span>
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      {formatRelativeTime(r.created_at)}
                      {r.source === "manual" && (
                        <span className="ml-2 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-slate-400">
                          manual
                        </span>
                      )}
                    </div>
                  </div>
                  <StatusBadge status={r.status} />
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900">
          <div className="border-b border-slate-800 px-4 py-3">
            <h2 className="text-sm font-semibold text-white">Top meals</h2>
          </div>
          {topMeals.length === 0 ? (
            <div className="flex h-32 items-center justify-center text-sm text-slate-500">
              No meals served yet.
            </div>
          ) : (
            <ul className="divide-y divide-slate-800">
              {topMeals.map((m, i) => {
                const max = topMeals[0].count
                const pct = max > 0 ? Math.round((m.count / max) * 100) : 0
                return (
                  <li key={m.meal_id ?? i} className="px-4 py-3">
                    <div className="flex items-center justify-between text-sm">
                      <span className="truncate text-white">{m.meal_name}</span>
                      <span className="tabular-nums text-slate-400">{m.count}</span>
                    </div>
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-800">
                      <div
                        className="h-1.5 rounded-full bg-violet-500"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  )
}

// ------------------------------------------------------------
// Local helpers
// ------------------------------------------------------------

const TINT_CLASSES: Record<string, { bg: string; fg: string }> = {
  violet: { bg: "bg-violet-500/10", fg: "text-violet-400" },
  emerald: { bg: "bg-emerald-500/10", fg: "text-emerald-400" },
  blue: { bg: "bg-blue-500/10", fg: "text-blue-400" },
  amber: { bg: "bg-amber-500/10", fg: "text-amber-400" },
  slate: { bg: "bg-slate-700/40", fg: "text-slate-300" },
}

function StatCard({
  icon: Icon,
  label,
  value,
  tint,
  hint,
}: {
  icon: typeof Coins
  label: string
  value: number
  tint: keyof typeof TINT_CLASSES | string
  hint?: string
}) {
  const klass = TINT_CLASSES[tint] ?? TINT_CLASSES.slate
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-xs text-slate-400">{label}</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-white">
            {value.toLocaleString()}
          </p>
          {hint && <p className="mt-1 text-[11px] text-slate-500">{hint}</p>}
        </div>
        <div
          className={`flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg ${klass.bg}`}
        >
          <Icon className={`h-4 w-4 ${klass.fg}`} />
        </div>
      </div>
    </div>
  )
}

export function StatusBadge({ status }: { status: MealRedemption["status"] }) {
  const map: Record<MealRedemption["status"], { label: string; cls: string }> = {
    awaiting_selection: {
      label: "Picking",
      cls: "border-amber-500/30 bg-amber-500/10 text-amber-300",
    },
    awaiting_confirmation: {
      label: "Confirming",
      cls: "border-blue-500/30 bg-blue-500/10 text-blue-300",
    },
    confirmed: {
      label: "Served",
      cls: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
    },
    cancelled: {
      label: "Cancelled",
      cls: "border-slate-500/30 bg-slate-500/10 text-slate-300",
    },
  }
  const m = map[status]
  return (
    <span
      className={`inline-flex flex-shrink-0 items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${m.cls}`}
    >
      {m.label}
    </span>
  )
}

export function formatRelativeTime(iso: string): string {
  const then = new Date(iso).getTime()
  if (Number.isNaN(then)) return ""
  const sec = Math.round((Date.now() - then) / 1000)
  if (sec < 60) return "just now"
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`
  if (sec < 2_592_000) return `${Math.floor(sec / 86400)}d ago`
  return new Date(iso).toLocaleDateString()
}
