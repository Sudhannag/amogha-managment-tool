"use client"

import { useEffect, useState } from "react"
import { toast } from "sonner"
import { Plus, Pencil, Trash2, Loader2, Utensils } from "lucide-react"

import type { Meal } from "@/types"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

/**
 * Menu management. Simple CRUD on the `meals` table.
 *
 * The list shows ALL meals (active + inactive) so operators can
 * temporarily disable items without losing them. The WhatsApp handler
 * filters to is_active=true so disabled items don't show up in the
 * customer-facing menu.
 */
export function MenuTab() {
  const [meals, setMeals] = useState<Meal[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<Meal | "new" | null>(null)
  const [pendingDelete, setPendingDelete] = useState<Meal | null>(null)
  const [busy, setBusy] = useState(false)

  async function load() {
    try {
      const res = await fetch("/api/meals")
      const body = await res.json()
      if (!res.ok) throw new Error(body?.error ?? "Failed to load")
      setMeals(body.meals as Meal[])
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load")
    }
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load()
  }, [])

  async function toggleActive(meal: Meal, next: boolean) {
    // Optimistic flip — the switch should feel instant. Roll back on
    // server failure.
    setMeals((prev) =>
      prev?.map((m) => (m.id === meal.id ? { ...m, is_active: next } : m)) ?? prev,
    )
    const res = await fetch(`/api/meals/${meal.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ is_active: next }),
    })
    if (!res.ok) {
      setMeals((prev) =>
        prev?.map((m) => (m.id === meal.id ? { ...m, is_active: !next } : m)) ?? prev,
      )
      const body = await res.json().catch(() => ({}))
      toast.error(body?.error ?? "Failed to update")
      return
    }
    toast.success(next ? "Menu item enabled" : "Menu item disabled")
  }

  async function confirmDelete() {
    if (!pendingDelete) return
    setBusy(true)
    const res = await fetch(`/api/meals/${pendingDelete.id}`, { method: "DELETE" })
    setBusy(false)
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      toast.error(body?.error ?? "Failed to delete")
      return
    }
    toast.success("Menu item deleted")
    setPendingDelete(null)
    load()
  }

  if (error) {
    return (
      <div className="rounded-xl border border-red-500/30 bg-red-500/5 p-4 text-sm text-red-300">
        {error}
      </div>
    )
  }

  if (meals === null) {
    return (
      <div className="flex h-48 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-violet-500" />
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-slate-400">
          {meals.length} {meals.length === 1 ? "item" : "items"} on your menu
        </p>
        <Button
          onClick={() => setEditing("new")}
          className="bg-violet-600 text-white hover:bg-violet-700"
        >
          <Plus className="h-4 w-4" />
          Add Menu Item
        </Button>
      </div>

      {meals.length === 0 ? (
        <div className="flex h-48 flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 bg-slate-900/40">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-violet-500/10">
            <Utensils className="h-6 w-6 text-violet-500" />
          </div>
          <p className="mt-3 text-sm font-medium text-white">No menu items yet</p>
          <p className="mt-1 text-xs text-slate-400">
            Add the meals customers can pick from over WhatsApp.
          </p>
          <Button
            onClick={() => setEditing("new")}
            className="mt-4 bg-violet-600 text-white hover:bg-violet-700"
          >
            <Plus className="h-4 w-4" />
            Add your first item
          </Button>
        </div>
      ) : (
        <ul className="space-y-2">
          {meals.map((meal) => (
            <li
              key={meal.id}
              className="flex items-center gap-4 rounded-xl border border-slate-800 bg-slate-900 px-4 py-3"
            >
              <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg bg-violet-500/10">
                <Utensils className="h-5 w-5 text-violet-400" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm font-semibold text-white">
                    {meal.name}
                  </span>
                  {!meal.is_active && (
                    <span className="rounded-full border border-slate-700 px-2 py-0.5 text-[10px] uppercase tracking-wide text-slate-500">
                      disabled
                    </span>
                  )}
                </div>
                {meal.description && (
                  <p className="mt-0.5 truncate text-xs text-slate-400">
                    {meal.description}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Switch
                  checked={meal.is_active}
                  onCheckedChange={(v) => toggleActive(meal, !!v)}
                  aria-label={meal.is_active ? "Disable" : "Enable"}
                />
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setEditing(meal)}
                  className="text-slate-400 hover:text-white"
                  aria-label="Edit"
                >
                  <Pencil className="h-4 w-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setPendingDelete(meal)}
                  className="text-slate-400 hover:text-red-400"
                  aria-label="Delete"
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <MealFormDialog
        open={editing !== null}
        meal={editing === "new" ? null : editing}
        onOpenChange={(v) => !v && setEditing(null)}
        onSaved={() => {
          setEditing(null)
          load()
        }}
      />

      <Dialog
        open={!!pendingDelete}
        onOpenChange={(v) => !v && setPendingDelete(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete menu item</DialogTitle>
            <DialogDescription>
              This permanently removes{" "}
              <span className="text-white">{pendingDelete?.name}</span> from your menu.
              Past redemptions stay in history but show &quot;(deleted meal)&quot;.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setPendingDelete(null)} disabled={busy}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={confirmDelete} disabled={busy}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// ------------------------------------------------------------
// Inline create / edit dialog
// ------------------------------------------------------------

function MealFormDialog({
  open,
  meal,
  onOpenChange,
  onSaved,
}: {
  open: boolean
  meal: Meal | null
  onOpenChange: (v: boolean) => void
  onSaved: () => void
}) {
  const [name, setName] = useState("")
  const [description, setDescription] = useState("")
  const [sortOrder, setSortOrder] = useState(0)
  const [isActive, setIsActive] = useState(true)
  const [saving, setSaving] = useState(false)

  // Reset form when dialog opens. Tracking `open` instead of `meal`
  // alone covers the "switch from edit-A to edit-B without closing"
  // case (rare in this UI but cheap to handle).
  /* eslint-disable react-hooks/set-state-in-effect -- form-reset sync from props is intentional */
  useEffect(() => {
    if (!open) return
    if (meal) {
      setName(meal.name)
      setDescription(meal.description ?? "")
      setSortOrder(meal.sort_order)
      setIsActive(meal.is_active)
    } else {
      setName("")
      setDescription("")
      setSortOrder(0)
      setIsActive(true)
    }
  }, [open, meal])
  /* eslint-enable react-hooks/set-state-in-effect */

  async function save() {
    if (!name.trim()) {
      toast.error("Name is required")
      return
    }
    setSaving(true)
    const url = meal ? `/api/meals/${meal.id}` : "/api/meals"
    const method = meal ? "PATCH" : "POST"
    const res = await fetch(url, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: name.trim(),
        description: description.trim() || null,
        sort_order: sortOrder,
        is_active: isActive,
      }),
    })
    setSaving(false)
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      toast.error(body?.error ?? "Failed to save")
      return
    }
    toast.success(meal ? "Menu item updated" : "Menu item added")
    onSaved()
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{meal ? "Edit menu item" : "Add menu item"}</DialogTitle>
          <DialogDescription>
            What customers see when they ask for the menu over WhatsApp.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="meal-name">Name *</Label>
            <Input
              id="meal-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Veg Thali"
              maxLength={60}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="meal-desc">Description</Label>
            <Textarea
              id="meal-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Short note (optional)"
              rows={2}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="meal-order">Sort order</Label>
            <Input
              id="meal-order"
              type="number"
              value={sortOrder}
              onChange={(e) => setSortOrder(Number(e.target.value) || 0)}
            />
            <p className="text-xs text-slate-500">
              Lower numbers show first on the WhatsApp menu.
            </p>
          </div>
          <label className="flex items-center justify-between rounded-md border border-slate-800 bg-slate-950/40 px-3 py-2">
            <span className="text-sm text-slate-300">Available right now</span>
            <Switch checked={isActive} onCheckedChange={(v) => setIsActive(!!v)} />
          </label>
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
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            {meal ? "Save changes" : "Add"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
