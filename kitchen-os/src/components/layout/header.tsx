"use client"

import { usePathname } from "next/navigation"
import { Menu } from "lucide-react"

const titles: Record<string, string> = {
  "/dashboard": "Meal Tokens",
  "/settings": "Settings",
}

function pageTitle(pathname: string): string {
  if (titles[pathname]) return titles[pathname]
  const match = Object.entries(titles).find(([p]) => pathname.startsWith(p))
  return match ? match[1] : "Kitchen OS"
}

interface HeaderProps {
  onOpenSidebar?: () => void
}

export function Header({ onOpenSidebar }: HeaderProps) {
  const pathname = usePathname()
  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b border-slate-800 bg-slate-950 px-4 lg:px-6">
      {/* Hamburger — mobile only. 40px hit target for thumb-friendly tapping. */}
      <button
        type="button"
        onClick={onOpenSidebar}
        aria-label="Open menu"
        className="flex h-10 w-10 items-center justify-center rounded-md text-slate-300 transition-colors hover:bg-slate-800 hover:text-white lg:hidden"
      >
        <Menu className="h-5 w-5" />
      </button>
      <h1 className="truncate text-base font-semibold text-white sm:text-lg">
        {pageTitle(pathname)}
      </h1>
    </header>
  )
}
