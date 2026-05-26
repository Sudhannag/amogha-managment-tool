"use client"

import { useEffect, useMemo, useState } from "react"
import { toast } from "sonner"
import {
  Plus,
  Pencil,
  Trash2,
  Loader2,
  Users,
  Coins,
  Utensils,
  UserPlus,
} from "lucide-react"

import type { Customer, Meal, MealBalance } from "@/types"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"

interface BalanceRow extends MealBalance {
  customer?: Customer
}

/**
 * Per-customer balance + manual serve flow.
 *
 *   Add Customer  — creates a customer row (phone + name) without
 *                   issuing tokens yet
 *   Issue Tokens  — pick an existing customer and grant N tokens, OR
 *                   add a new customer inline and issue in one step
 *   Adjust        — change the total for an existing balance
 *   Serve         — pick a meal, mark served (no WhatsApp round-trip);
 *                   for in-person redemption at the counter
 *
 * Cross-tab actions bump the parent's refreshKey so the Overview tab's
 * stat cards stay in sync without a full reload.
 */
export function CustomersTab({
  refreshKey,
  onAfterAction,
}: {
  refreshKey: number
  onAfterAction: () => void
}) {
  const [balances, setBalances] = useState<BalanceRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState("")

  const [allocateOpen, setAllocateOpen] = useState(false)
  const [allocatePreset, setAllocatePreset] = useState<BalanceRow | null>(null)
  const [serveOpen, setServeOpen] = useState(false)
  const [serveBalance, setServeBalance] = useState<BalanceRow | null>(null)
  const [pendingDelete, setPendingDelete] = useState<BalanceRow | null>(null)
  const [addCustomerOpen, setAddCustomerOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  async function load() {
    try {
      const res = await fetch("/api/meal-balances")
      const body = await res.json()
      if (!res.ok) throw new Error(body?.error ?? "Failed to load")
      setBalances(body.balances as BalanceRow[])
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load")
    }
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey])

  const filtered = useMemo(() => {
    if (!balances) return []
    const q = search.trim().toLowerCase()
    if (!q) return balances
    return balances.filter((b) => {
      const name = b.customer?.name?.toLowerCase() ?? ""
      const phone = b.customer?.phone?.toLowerCase() ?? ""
      return name.includes(q) || phone.includes(q)
    })
  }, [balances, search])

  async function confirmDelete() {
    if (!pendingDelete) return
    setBusy(true)
    const res = await fetch(`/api/meal-balances/${pendingDelete.id}`, {
      method: "DELETE",
    })
    setBusy(false)
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      toast.error(body?.error ?? "Failed to remove")
      return
    }
    toast.success("Balance removed")
    setPendingDelete(null)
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

  if (balances === null) {
    return (
      <div className="flex h-48 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-violet-500" />
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by name or phone..."
          className="max-w-xs bg-slate-900 text-white placeholder:text-slate-500"
        />
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            onClick={() => setAddCustomerOpen(true)}
            className="border-slate-700 text-slate-300 hover:bg-slate-800"
          >
            <UserPlus className="h-4 w-4" />
            Add Customer
          </Button>
          <Button
            onClick={() => {
              setAllocatePreset(null)
              setAllocateOpen(true)
            }}
            className="bg-violet-600 text-white hover:bg-violet-700"
          >
            <Plus className="h-4 w-4" />
            Issue Tokens
          </Button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="flex h-48 flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 bg-slate-900/40">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-violet-500/10">
            <Users className="h-6 w-6 text-violet-500" />
          </div>
          <p className="mt-3 text-sm font-medium text-white">
            {balances.length === 0
              ? "No customers have tokens yet"
              : "No matches for that search"}
          </p>
          {balances.length === 0 && (
            <>
              <p className="mt-1 text-xs text-slate-400">
                Issue tokens to a customer to get started.
              </p>
              <Button
                onClick={() => setAllocateOpen(true)}
                className="mt-4 bg-violet-600 text-white hover:bg-violet-700"
              >
                <Plus className="h-4 w-4" />
                Issue Tokens
              </Button>
            </>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900">
          <Table>
            <TableHeader>
              <TableRow className="border-slate-800 hover:bg-transparent">
                <TableHead className="text-slate-400">Customer</TableHead>
                <TableHead className="hidden text-slate-400 sm:table-cell">
                  Phone
                </TableHead>
                <TableHead className="text-right text-slate-400">Issued</TableHead>
                <TableHead className="text-right text-slate-400">Used</TableHead>
                <TableHead className="text-right text-slate-400">Remaining</TableHead>
                <TableHead className="text-right text-slate-400">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((b) => {
                const remaining = b.total_tokens - b.used_tokens
                return (
                  <TableRow
                    key={b.id}
                    className="border-slate-800 hover:bg-slate-800/40"
                  >
                    <TableCell className="font-medium text-white">
                      {b.customer?.name || (
                        <span className="italic text-slate-500">Unnamed</span>
                      )}
                    </TableCell>
                    <TableCell className="hidden font-mono text-xs text-slate-300 sm:table-cell">
                      {b.customer?.phone ?? ""}
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-slate-300">
                      {b.total_tokens}
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-slate-300">
                      {b.used_tokens}
                    </TableCell>
                    <TableCell className="text-right">
                      <span
                        className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium tabular-nums ${
                          remaining > 0
                            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                            : "border-slate-500/30 bg-slate-500/10 text-slate-400"
                        }`}
                      >
                        {remaining}
                      </span>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="inline-flex items-center gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setServeBalance(b)
                            setServeOpen(true)
                          }}
                          disabled={remaining <= 0}
                          className="text-emerald-400 hover:bg-emerald-500/10 hover:text-emerald-300 disabled:opacity-40"
                          title={remaining > 0 ? "Mark a meal served" : "No tokens"}
                        >
                          <Utensils className="h-4 w-4" />
                          Serve
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => {
                            setAllocatePreset(b)
                            setAllocateOpen(true)
                          }}
                          className="text-slate-400 hover:text-white"
                          aria-label="Adjust"
                        >
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => setPendingDelete(b)}
                          className="text-slate-400 hover:text-red-400"
                          aria-label="Remove"
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}

      <AddCustomerDialog
        open={addCustomerOpen}
        onOpenChange={setAddCustomerOpen}
        onSaved={() => {
          setAddCustomerOpen(false)
          load()
          onAfterAction()
        }}
      />

      <AllocateDialog
        open={allocateOpen}
        preset={allocatePreset}
        onOpenChange={(v) => {
          setAllocateOpen(v)
          if (!v) setAllocatePreset(null)
        }}
        onSaved={() => {
          setAllocateOpen(false)
          setAllocatePreset(null)
          load()
          onAfterAction()
        }}
      />

      <ServeDialog
        open={serveOpen}
        balance={serveBalance}
        onOpenChange={(v) => {
          setServeOpen(v)
          if (!v) setServeBalance(null)
        }}
        onServed={() => {
          setServeOpen(false)
          setServeBalance(null)
          load()
          onAfterAction()
        }}
      />

      <Dialog
        open={!!pendingDelete}
        onOpenChange={(v) => !v && setPendingDelete(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove balance</DialogTitle>
            <DialogDescription>
              This removes the token balance for{" "}
              <span className="text-white">
                {pendingDelete?.customer?.name ?? pendingDelete?.customer?.phone}
              </span>
              . Past redemptions stay in history. They&apos;ll need a fresh
              allocation to redeem again.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setPendingDelete(null)} disabled={busy}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={confirmDelete} disabled={busy}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
              Remove
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// ------------------------------------------------------------
// Add a new customer (without issuing tokens)
// ------------------------------------------------------------

function AddCustomerDialog({
  open,
  onOpenChange,
  onSaved,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  onSaved: () => void
}) {
  const [phone, setPhone] = useState("")
  const [name, setName] = useState("")
  const [notes, setNotes] = useState("")
  const [saving, setSaving] = useState(false)

  /* eslint-disable react-hooks/set-state-in-effect -- intentional reset on dialog open */
  useEffect(() => {
    if (!open) return
    setPhone("")
    setName("")
    setNotes("")
  }, [open])
  /* eslint-enable react-hooks/set-state-in-effect */

  async function save() {
    if (!phone.trim()) {
      toast.error("Phone is required")
      return
    }
    setSaving(true)
    const res = await fetch("/api/customers", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        phone: phone.trim(),
        name: name.trim() || null,
        notes: notes.trim() || null,
      }),
    })
    setSaving(false)
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      toast.error(body?.error ?? "Failed to add customer")
      return
    }
    toast.success("Customer added")
    onSaved()
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add customer</DialogTitle>
          <DialogDescription>
            Phone is the only thing required — it&apos;s what links them to
            their WhatsApp messages.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="cust-phone">Phone *</Label>
            <Input
              id="cust-phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+91 98765 43210"
              autoComplete="off"
            />
            <p className="text-xs text-slate-500">
              International format. The +, spaces, and dashes are stripped automatically.
            </p>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="cust-name">Name</Label>
            <Input
              id="cust-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Optional"
              autoComplete="off"
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="cust-notes">Notes</Label>
            <Textarea
              id="cust-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Tiffin subscription, weekly delivery"
              rows={2}
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button
            onClick={save}
            disabled={saving}
            className="bg-violet-600 text-white hover:bg-violet-700"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
            Add
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ------------------------------------------------------------
// Allocate / top-up dialog
// ------------------------------------------------------------

function AllocateDialog({
  open,
  preset,
  onOpenChange,
  onSaved,
}: {
  open: boolean
  preset: BalanceRow | null
  onOpenChange: (v: boolean) => void
  onSaved: () => void
}) {
  const [customers, setCustomers] = useState<Customer[]>([])
  const [customerQuery, setCustomerQuery] = useState("")
  const [pickedCustomer, setPickedCustomer] = useState<Customer | null>(null)
  const [amount, setAmount] = useState<number>(1)
  const [notes, setNotes] = useState("")
  const [saving, setSaving] = useState(false)

  /* eslint-disable react-hooks/set-state-in-effect -- form-reset sync from props is intentional */
  useEffect(() => {
    if (!open) return
    if (preset?.customer) {
      setPickedCustomer(preset.customer as Customer)
      setCustomerQuery(preset.customer.name ?? preset.customer.phone)
      setAmount(0) // delta — operator usually wants to add, not reset
      setNotes(preset.notes ?? "")
    } else {
      setPickedCustomer(null)
      setCustomerQuery("")
      setAmount(1)
      setNotes("")
    }
  }, [open, preset])

  // Type-ahead customer picker — hits /api/customers (RLS-scoped).
  // Debounced via the query string change alone; fine for at-most a
  // few thousand customers.
  useEffect(() => {
    if (!open || preset) return
    const q = customerQuery.trim()
    if (!q || q.length < 2) {
      setCustomers([])
      return
    }
    let cancelled = false
    ;(async () => {
      const res = await fetch(`/api/customers?q=${encodeURIComponent(q)}&limit=8`)
      if (!res.ok) return
      const body = await res.json().catch(() => ({}))
      if (!cancelled) setCustomers((body?.customers ?? []) as Customer[])
    })()
    return () => {
      cancelled = true
    }
  }, [customerQuery, open, preset])
  /* eslint-enable react-hooks/set-state-in-effect */

  async function save() {
    if (!pickedCustomer) {
      toast.error("Pick a customer first")
      return
    }
    if (!Number.isInteger(amount) || amount === 0) {
      toast.error(preset ? "Enter a non-zero amount" : "Enter at least 1 token")
      return
    }
    if (!preset && amount < 1) {
      toast.error("Initial allocation must be at least 1")
      return
    }
    setSaving(true)
    const res = await fetch("/api/meal-balances", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        customer_id: pickedCustomer.id,
        add_tokens: amount,
        notes: notes.trim() || null,
      }),
    })
    setSaving(false)
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      toast.error(body?.error ?? "Failed to save")
      return
    }
    toast.success(
      preset ? `Added ${amount} token${amount === 1 ? "" : "s"}` : "Tokens issued",
    )
    onSaved()
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{preset ? "Adjust tokens" : "Issue meal tokens"}</DialogTitle>
          <DialogDescription>
            {preset
              ? "Add (or subtract) tokens for this customer."
              : "Pick a customer and how many meal tokens to grant. They'll be redeemable over WhatsApp immediately."}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3">
          {!preset && (
            <div className="grid gap-1.5">
              <Label htmlFor="alloc-customer">Customer *</Label>
              {pickedCustomer ? (
                <div className="flex items-center justify-between rounded-md border border-slate-800 bg-slate-950/40 px-3 py-2">
                  <div className="min-w-0">
                    <div className="truncate text-sm text-white">
                      {pickedCustomer.name ?? "Unnamed"}
                    </div>
                    <div className="truncate font-mono text-xs text-slate-400">
                      {pickedCustomer.phone}
                    </div>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setPickedCustomer(null)
                      setCustomerQuery("")
                    }}
                  >
                    Change
                  </Button>
                </div>
              ) : (
                <>
                  <Input
                    id="alloc-customer"
                    value={customerQuery}
                    onChange={(e) => setCustomerQuery(e.target.value)}
                    placeholder="Type a name or phone number..."
                    autoComplete="off"
                  />
                  {customers.length > 0 && (
                    <ul className="max-h-48 overflow-auto rounded-md border border-slate-800 bg-slate-950/40">
                      {customers.map((c) => (
                        <li key={c.id}>
                          <button
                            type="button"
                            onClick={() => {
                              setPickedCustomer(c)
                              setCustomerQuery(c.name ?? c.phone)
                              setCustomers([])
                            }}
                            className="flex w-full flex-col items-start px-3 py-2 text-left hover:bg-slate-800/60"
                          >
                            <span className="text-sm text-white">
                              {c.name ?? "Unnamed"}
                            </span>
                            <span className="font-mono text-xs text-slate-400">
                              {c.phone}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {customerQuery.trim().length >= 2 && customers.length === 0 && (
                    <p className="text-xs text-slate-500">
                      No matches. Use the <strong>Add Customer</strong> button
                      to create them first.
                    </p>
                  )}
                </>
              )}
            </div>
          )}

          {preset && (
            <div className="rounded-md border border-slate-800 bg-slate-950/40 px-3 py-2">
              <div className="text-sm text-white">
                {preset.customer?.name ?? "Unnamed"}
              </div>
              <div className="font-mono text-xs text-slate-400">
                {preset.customer?.phone}
              </div>
              <div className="mt-1 text-xs text-slate-500">
                Currently: {preset.total_tokens} issued, {preset.used_tokens} used (
                {preset.total_tokens - preset.used_tokens} remaining)
              </div>
            </div>
          )}

          <div className="grid gap-1.5">
            <Label htmlFor="alloc-amount">
              {preset ? "Add tokens" : "Number of tokens *"}
            </Label>
            <Input
              id="alloc-amount"
              type="number"
              value={amount}
              onChange={(e) => setAmount(Math.floor(Number(e.target.value) || 0))}
              min={preset ? undefined : 1}
            />
            {preset && (
              <p className="text-xs text-slate-500">
                Use a negative number to subtract (e.g. -2). Cannot go below
                already-used.
              </p>
            )}
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="alloc-notes">Notes (optional)</Label>
            <Textarea
              id="alloc-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Weekly subscription, July"
              rows={2}
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button
            onClick={save}
            disabled={saving}
            className="bg-violet-600 text-white hover:bg-violet-700"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Coins className="h-4 w-4" />}
            {preset ? "Save changes" : "Issue tokens"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ------------------------------------------------------------
// Manual "mark served" dialog — for in-person redemption
// ------------------------------------------------------------

function ServeDialog({
  open,
  balance,
  onOpenChange,
  onServed,
}: {
  open: boolean
  balance: BalanceRow | null
  onOpenChange: (v: boolean) => void
  onServed: () => void
}) {
  const [meals, setMeals] = useState<Meal[] | null>(null)
  const [pickedMeal, setPickedMeal] = useState<string>("")
  const [serving, setServing] = useState(false)

  /* eslint-disable react-hooks/set-state-in-effect -- intentional reset on dialog open */
  useEffect(() => {
    if (!open) return
    setPickedMeal("")
    ;(async () => {
      const res = await fetch("/api/meals")
      const body = await res.json().catch(() => ({}))
      const ms = (body?.meals ?? []) as Meal[]
      setMeals(ms.filter((m) => m.is_active))
    })()
  }, [open])
  /* eslint-enable react-hooks/set-state-in-effect */

  async function serve() {
    if (!balance || !balance.customer?.id) return
    if (!pickedMeal) {
      toast.error("Pick a meal")
      return
    }
    setServing(true)
    const res = await fetch("/api/meal-redemptions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        customer_id: balance.customer.id,
        meal_id: pickedMeal,
      }),
    })
    const body = await res.json().catch(() => ({}))
    setServing(false)
    if (!res.ok) {
      toast.error(body?.error ?? "Failed to serve")
      return
    }
    const remaining = body?.remaining_tokens ?? null
    toast.success(
      remaining != null
        ? `Served ${body?.meal_name ?? "meal"}. ${remaining} token${remaining === 1 ? "" : "s"} left.`
        : "Meal served",
    )
    onServed()
  }

  const remaining = balance ? balance.total_tokens - balance.used_tokens : 0

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Mark a meal served</DialogTitle>
          <DialogDescription>
            Use this when the customer is in person. The token is decremented
            immediately and the redemption is recorded as <em>manual</em>.
          </DialogDescription>
        </DialogHeader>

        {balance && (
          <div className="rounded-md border border-slate-800 bg-slate-950/40 px-3 py-2">
            <div className="text-sm text-white">
              {balance.customer?.name ?? "Unnamed"}
            </div>
            <div className="font-mono text-xs text-slate-400">
              {balance.customer?.phone}
            </div>
            <div className="mt-1 text-xs text-slate-500">
              {remaining} token{remaining === 1 ? "" : "s"} remaining
            </div>
          </div>
        )}

        <div className="grid gap-1.5">
          <Label>Meal</Label>
          {meals === null ? (
            <div className="flex h-16 items-center justify-center">
              <Loader2 className="h-4 w-4 animate-spin text-violet-500" />
            </div>
          ) : meals.length === 0 ? (
            <p className="text-sm text-slate-400">
              No active menu items. Add one in the Menu tab first.
            </p>
          ) : (
            <ul className="max-h-56 space-y-1 overflow-auto">
              {meals.map((m) => (
                <li key={m.id}>
                  <label
                    className={`flex cursor-pointer items-start gap-3 rounded-md border px-3 py-2 transition-colors ${
                      pickedMeal === m.id
                        ? "border-violet-500/50 bg-violet-500/10"
                        : "border-slate-800 bg-slate-950/40 hover:border-slate-700"
                    }`}
                  >
                    <input
                      type="radio"
                      name="serve-meal"
                      checked={pickedMeal === m.id}
                      onChange={() => setPickedMeal(m.id)}
                      className="mt-1 accent-violet-500"
                    />
                    <div className="min-w-0">
                      <div className="text-sm text-white">{m.name}</div>
                      {m.description && (
                        <div className="mt-0.5 text-xs text-slate-400">
                          {m.description}
                        </div>
                      )}
                    </div>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={serving}>
            Cancel
          </Button>
          <Button
            onClick={serve}
            disabled={serving || !pickedMeal || remaining <= 0}
            className="bg-emerald-600 text-white hover:bg-emerald-700"
          >
            {serving ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Utensils className="h-4 w-4" />
            )}
            Mark served
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
