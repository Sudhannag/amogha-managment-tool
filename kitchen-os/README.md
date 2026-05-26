# Kitchen OS

Single-tenant kitchen-management app for **Amogha** — manages meal-token allocations and lets customers redeem on WhatsApp.

Customers send `MENU` to your WhatsApp number, pick a meal by number, then reply `YES` to confirm. The token is decremented atomically. Operators see a live tracker, manage the menu, and can serve walk-ins manually from the dashboard.

This app lives in the `kitchen-os/` subdirectory of the `amogha-managment-tool` repo. The static landing page (`index.html`) and design mockup (`admin.html`) at the repo root are independent of this app — keep them as your marketing/design references.

---

## Stack

- **Next.js 16** (App Router) + **React 19** + **TypeScript**
- **Tailwind 4** + **shadcn/ui** (`base-nova`, `lucide` icons)
- **Supabase** — Postgres + Auth + RLS (no other DB needed)
- **Meta WhatsApp Cloud API** for inbound/outbound

---

## Quick start

### 1. Install

```bash
cd kitchen-os
npm install
```

### 2. Set up Supabase (~5 min)

1. Create a project at [supabase.com](https://supabase.com)
2. Project Settings → API → copy the values into `.env.local` (see step 4)
3. SQL Editor → paste `supabase/migrations/001_initial.sql` → Run

### 3. Set up Meta WhatsApp (~10 min)

1. [developers.facebook.com](https://developers.facebook.com) → My Apps → Create app → "Business" type
2. Add the **WhatsApp** product
3. Note your `Phone Number ID` (Step-by-step: WhatsApp → API Setup)
4. Generate a **permanent** access token (System User → grant `whatsapp_business_messaging` and `whatsapp_business_management`)
5. App Settings → Basic → reveal the **App Secret**

### 4. Configure environment

Copy `.env.local.example` to `.env.local` and fill it in:

```bash
cp .env.local.example .env.local
```

Generate `ENCRYPTION_KEY`:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### 5. Run locally

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). On first load, you'll be sent to `/signup` to create the operator account. After that, signup is locked.

### 6. Connect WhatsApp

1. Sign in → go to **Settings**
2. Paste your Meta credentials (Phone Number ID, Access Token, Verify Token)
3. Click **Save & verify** — Meta validates the credentials before they're stored
4. In Meta's webhook configuration, set:
   - **Callback URL**: `https://your-deployment.com/api/whatsapp/webhook`
   - **Verify Token**: same value you saved in Settings
   - Subscribe to: `messages` only

### 7. Try it

1. Dashboard → **Menu** tab → add 3-4 meal items
2. Dashboard → **Customers** tab → **Add Customer** with your test phone number
3. Same tab → **Issue Tokens** → grant 5 tokens to that customer
4. From your phone, message your WhatsApp Business number with `MENU`
5. The bot should list your meals; reply with a number, then `YES`

---

## How the WhatsApp flow works

```
Customer: MENU
   Bot: Here's today's menu (you have 5 meal tokens left):
        1. Veg Thali
           Rice, dal, sabzi, raita
        2. Chicken Biryani
           Hyderabad-style with raita
        ...
        Reply with the number of the meal you want.

Customer: 2
   Bot: You picked *Chicken Biryani*. Reply YES to confirm, or NO to cancel.

Customer: YES
   Bot: Confirmed! Enjoy *Chicken Biryani*. You have 4 meal tokens remaining.
```

The state machine (`src/lib/meals/handler.ts`) tracks which step each customer is on via the `meal_redemptions` table. Anything other than the expected response gets a gentle nudge or re-shows the menu.

The token decrement happens inside a Postgres function (`confirm_meal_redemption`) that takes row-level locks before incrementing — two parallel `YES` confirmations against the same balance can't double-spend.

---

## Deploying

This is a standard Next.js app — deploys cleanly to **Vercel**, **Hostinger**, or any Node host:

1. Set the env vars from `.env.local.example` in your deployment dashboard
2. Build: `npm run build`
3. Start: `npm run start` (or let Vercel auto-handle it)
4. Update Meta's webhook URL to point at your deployment

Important: keep `SUPABASE_SERVICE_ROLE_KEY` and `ENCRYPTION_KEY` secret. They're server-only.

---

## Repo layout

```
kitchen-os/
├── supabase/migrations/        Database schema
├── src/
│   ├── app/
│   │   ├── (auth)/             /login, /signup
│   │   ├── (dashboard)/        /dashboard, /settings
│   │   └── api/                Server-side routes
│   ├── components/
│   │   ├── meal-tokens/        The four dashboard tabs
│   │   ├── layout/             Sidebar, header
│   │   └── ui/                 shadcn primitives
│   ├── lib/
│   │   ├── meals/              State machine + WhatsApp send
│   │   ├── whatsapp/           Meta API helpers, encryption, signature verification
│   │   └── supabase/           Browser, server, and admin clients
│   └── types/                  Shared TypeScript types
├── .env.local.example
└── README.md
```

---

## Adding staff later

The schema is multi-tenant-shaped (`user_id` on every operational row, RLS policies scoped to `auth.uid()`) but signup is intentionally locked to the first user.

To add a staff account, create them via the Supabase dashboard (Authentication → Users → Add user) — they'll get their own RLS-isolated workspace. If you'd rather staff share data with the owner, that's a one-line policy change.
