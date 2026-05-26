"use client"

import { useEffect, useState } from "react"
import { toast } from "sonner"
import { Loader2, FileText, CheckCircle2, X } from "lucide-react"

import type { MealRedemption, MealRedemptionStatus } from "@/types"
import { Button } from "@/components/ui/button"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { StatusBadge, formatRelativeTime } from "./overview-tab"

const STATUS_FILTERS: { value: "all" | MealRedemptionStatus; label: string }[] = [
  { value: "all", label: "All" },
  { value: "confirmed", label: "Served" },
  { value: "awaiting_confirmation", label: "Confirming" },
  { value: "awaiting_selection", label: "Picking" },
  { value: "cancelled", label: "Cancelled" },
]

/**
 * Full redemption log with status filter and inline confirm/cancel
 * for stuck rows (awaiting_* states that never closed because the
 * customer abandoned the WhatsApp thread).
 */
export function HistoryTab({
  refreshKey,
  onAfterAction,
}: {
  refreshKey: number
  onAfterAction: () => void
}) {
  const [redemptions, setRedemptions] = useState<MealRedemption[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<(typeof STATUS_FILTERS)[number]["value"]>("all")
  const [busyId, setBusyId] = useState<string | null>(null)

  async function load() {
    try {
      const url =
        filter === "all"
          ? "/api/meal-redemptions?limit=200"
          : `/api/meal-redemptions?status=${filter}&limit=200`
      const res = await fetch(url)
      const body = await res.json()
      if (!res.ok) throw new Error(body?.error ?? "Failed to load")
      setRedemptions(body.redemptions as MealRedemption[])
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load")
    }
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, refreshKey])

  async function action(r: MealRedemption, kind: "confirm" | "cancel") {
    setBusyId(r.id)
    const res = await fetch(`/api/meal-redemptions/${r.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: kind }),
    })
    const body = await res.json().catch(() => ({}))
    setBusyId(null)
    if (!res.ok) {
      toast.error(body?.error ?? `Failed to ${kind}`)
      return
    }
    if (kind === "confirm") {
      const remaining = body?.remaining_tokens ?? null
      toast.success(
        remaining != null
          ? `Served. ${remaining} token${remaining === 1 ? "" : "s"} left.`
          : "Served",
      )
    } else {
      toast.success("Cancelled")
    }
    load()
    onAfterAction()
  }

  if (error) {
    return (
      <div className="rounded-xl border border-red-500/30 bg-red-500/5 p-4 text-sm text-red-300">
        {error}
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {STATUS_FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            onClick={() => setFilter(f.value)}
            className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
              filter === f.value
                ? "border-violet-500/50 bg-violet-500/10 text-violet-300"
                : "border-slate-800 bg-slate-900 text-slate-400 hover:text-white"
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {redemptions === null ? (
        <div className="flex h-48 items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-violet-500" />
        </div>
      ) : redemptions.length === 0 ? (
        <div className="flex h-48 flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 bg-slate-900/40">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-violet-500/10">
            <FileText className="h-6 w-6 text-violet-500" />
          </div>
          <p className="mt-3 text-sm font-medium text-white">
            No redemptions match this filter
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900">
          <Table>
            <TableHeader>
              <TableRow className="border-slate-800 hover:bg-transparent">
                <TableHead className="text-slate-400">Customer</TableHead>
                <TableHead className="text-slate-400">Meal</TableHead>
                <TableHead className="hidden text-slate-400 sm:table-cell">
                  Source
                </TableHead>
                <TableHead className="text-slate-400">Status</TableHead>
                <TableHead className="hidden text-slate-400 md:table-cell">
                  When
                </TableHead>
                <TableHead className="text-right text-slate-400">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {redemptions.map((r) => {
                const isOpen =
                  r.status === "awaiting_selection" ||
                  r.status === "awaiting_confirmation"
                return (
                  <TableRow
                    key={r.id}
                    className="border-slate-800 hover:bg-slate-800/40"
                  >
                    <TableCell className="text-white">
                      {r.customer?.name || r.customer?.phone || (
                        <span className="italic text-slate-500">Unknown</span>
                      )}
                    </TableCell>
                    <TableCell className="text-slate-300">
                      {r.meal?.name ?? (
                        <span className="italic text-slate-500">
                          {r.status === "awaiting_selection" ? "—" : "(deleted meal)"}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="hidden text-xs text-slate-400 sm:table-cell">
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 uppercase tracking-wide">
                        {r.source}
                      </span>
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={r.status} />
                    </TableCell>
                    <TableCell className="hidden text-xs text-slate-400 md:table-cell">
                      {formatRelativeTime(r.created_at)}
                    </TableCell>
                    <TableCell className="text-right">
                      {isOpen ? (
                        <div className="inline-flex items-center gap-1">
                          {r.status === "awaiting_confirmation" && (
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={busyId === r.id}
                              onClick={() => action(r, "confirm")}
                              className="text-emerald-400 hover:bg-emerald-500/10 hover:text-emerald-300"
                            >
                              {busyId === r.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <CheckCircle2 className="h-3.5 w-3.5" />
                              )}
                              Confirm
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={busyId === r.id}
                            onClick={() => action(r, "cancel")}
                            className="text-slate-400 hover:bg-slate-700 hover:text-white"
                          >
                            <X className="h-3.5 w-3.5" />
                            Cancel
                          </Button>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-600">—</span>
                      )}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  )
}
