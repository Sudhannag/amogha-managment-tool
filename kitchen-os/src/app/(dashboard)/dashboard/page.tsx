"use client"

import { useState } from "react"
import { Utensils } from "lucide-react"

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { OverviewTab } from "@/components/meal-tokens/overview-tab"
import { CustomersTab } from "@/components/meal-tokens/customers-tab"
import { MenuTab } from "@/components/meal-tokens/menu-tab"
import { HistoryTab } from "@/components/meal-tokens/history-tab"

/**
 * Meal Tokens dashboard — the entire operator surface lives here.
 *
 * Four tabs map to four operator workflows:
 *   Overview   — "how's the program going" stats + recent activity
 *   Customers  — issue/adjust tokens; manual "mark served" at counter
 *   Menu       — manage the items customers can pick over WhatsApp
 *   History    — full redemption log, filterable by status
 *
 * Each tab fetches its own data — keeps the initial render light and
 * means switching tabs always shows fresh numbers without a full reload.
 */
export default function MealTokensPage() {
  // Lifted "refresh me" counter so cross-tab actions (e.g. serving a
  // meal from the Customers tab) can nudge the Overview tab to refetch
  // without a hard reload. Each tab subscribes to the same number; a
  // bump anywhere triggers a refetch everywhere.
  const [refreshCounter, setRefreshCounter] = useState(0)
  const bumpRefresh = () => setRefreshCounter((n) => n + 1)

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">Meal Tokens</h1>
          <p className="mt-1 text-sm text-slate-400">
            Issue meal tokens to customers and let them redeem on WhatsApp®.
            Reply{" "}
            <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-xs text-violet-300">
              MENU
            </span>{" "}
            triggers the menu, then a number to pick, then{" "}
            <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-xs text-violet-300">
              YES
            </span>{" "}
            to confirm.
          </p>
        </div>
        <div className="hidden items-center gap-2 rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 sm:flex">
          <Utensils className="h-4 w-4 text-violet-400" />
          <span className="text-xs text-slate-400">Powered by WhatsApp Cloud API</span>
        </div>
      </div>

      <Tabs defaultValue="overview" className="w-full">
        <TabsList className="bg-slate-900 text-slate-400">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="customers">Customers</TabsTrigger>
          <TabsTrigger value="menu">Menu</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="mt-4">
          <OverviewTab refreshKey={refreshCounter} />
        </TabsContent>
        <TabsContent value="customers" className="mt-4">
          <CustomersTab refreshKey={refreshCounter} onAfterAction={bumpRefresh} />
        </TabsContent>
        <TabsContent value="menu" className="mt-4">
          <MenuTab />
        </TabsContent>
        <TabsContent value="history" className="mt-4">
          <HistoryTab refreshKey={refreshCounter} onAfterAction={bumpRefresh} />
        </TabsContent>
      </Tabs>
    </div>
  )
}
