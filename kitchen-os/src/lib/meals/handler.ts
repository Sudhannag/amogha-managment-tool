/**
 * Meal-token WhatsApp handler — inbound state machine.
 *
 *   (no open redemption) + "MENU"-style keyword
 *     → list active meals, open redemption with status=awaiting_selection
 *
 *   awaiting_selection + numeric reply (1..N)
 *     → set meal_id, status=awaiting_confirmation, ask for YES/NO
 *
 *   awaiting_confirmation + YES
 *     → atomically decrement balance + mark redemption confirmed,
 *       reply with the remaining count
 *
 *   awaiting_confirmation + NO
 *     → mark redemption cancelled, no balance change
 *
 * Service-role only — the webhook hands us userId/customerId after
 * it has authenticated the request via Meta's HMAC.
 */

import { supabaseAdmin } from '@/lib/supabase/admin'
import { sendWhatsAppText } from './whatsapp-send'
import type { Meal, MealRedemption } from '@/types'

// "MENU", "FOOD", "ORDER", "MEAL", or "MEALS" as the entire message
// kicks off a redemption. Anchored regex so accidental customer
// chatter ("I'd like to order more soon") doesn't open a session.
const MENU_KEYWORD_RE = /^\s*(menu|food|order|meal|meals)\s*$/i
const YES_RE = /^\s*(yes|y|confirm|ok|okay)\s*$/i
const NO_RE = /^\s*(no|n|cancel|stop)\s*$/i

export interface HandleInput {
  userId: string
  customerId: string
  /** Raw inbound text. Empty string for non-text messages — those
   *  bypass the handler entirely. */
  text: string
}

export interface HandleResult {
  handled: boolean
  reason?: string
}

export async function handleMealMessage(input: HandleInput): Promise<HandleResult> {
  const text = (input.text ?? '').trim()
  if (!text) return { handled: false, reason: 'empty text' }

  const db = supabaseAdmin()

  // The customer's most recent open redemption. If there are several
  // (rare — only if a previous flow was abandoned and a new one started
  // before cleanup), the newest wins.
  const { data: openRows } = await db
    .from('meal_redemptions')
    .select('*')
    .eq('user_id', input.userId)
    .eq('customer_id', input.customerId)
    .in('status', ['awaiting_selection', 'awaiting_confirmation'])
    .order('created_at', { ascending: false })
    .limit(1)
  const open = (openRows?.[0] as MealRedemption | undefined) ?? null

  // ---------- awaiting_confirmation ----------
  if (open?.status === 'awaiting_confirmation') {
    if (YES_RE.test(text)) return await confirmRedemption(input, open)
    if (NO_RE.test(text)) return await cancelRedemption(input, open, 'customer declined')
    // Anything else: gentle reminder. Random text is NOT treated as a
    // re-selection — that would be confusing and could mis-pick.
    await reply(input, 'Please reply *YES* to confirm your meal or *NO* to cancel.')
    return { handled: true, reason: 'reminded yes/no' }
  }

  // ---------- awaiting_selection ----------
  if (open?.status === 'awaiting_selection') {
    const num = parseChoice(text)
    if (num != null) {
      return await applySelection(input, open, num)
    }
    if (NO_RE.test(text)) return await cancelRedemption(input, open, 'customer cancelled')
    // Any other text while awaiting selection: re-show the menu so
    // the customer doesn't get stuck in a dead state.
    return await sendMenu(input)
  }

  // ---------- no open redemption: did they ask for the menu? ----------
  if (MENU_KEYWORD_RE.test(text)) {
    return await startRedemption(input)
  }

  return { handled: false, reason: 'no menu keyword, no open redemption' }
}

// ------------------------------------------------------------
// State transitions
// ------------------------------------------------------------

async function startRedemption(input: HandleInput): Promise<HandleResult> {
  const db = supabaseAdmin()

  // Block start when the customer has no balance — sending a menu they
  // can't redeem against is more confusing than telling them outright.
  const { data: balance } = await db
    .from('meal_balances')
    .select('total_tokens, used_tokens')
    .eq('user_id', input.userId)
    .eq('customer_id', input.customerId)
    .maybeSingle()

  const remaining = balance ? balance.total_tokens - balance.used_tokens : 0
  if (!balance || remaining <= 0) {
    await reply(
      input,
      "You don't have any meal tokens available right now. Please contact us if this looks wrong.",
    )
    return { handled: true, reason: 'no balance' }
  }

  const { data: meals } = await db
    .from('meals')
    .select('*')
    .eq('user_id', input.userId)
    .eq('is_active', true)
    .order('sort_order', { ascending: true })
    .order('name', { ascending: true })

  if (!meals || meals.length === 0) {
    await reply(input, 'Our menu is empty right now. Please check back soon!')
    return { handled: true, reason: 'menu empty' }
  }

  const { data: created, error } = await db
    .from('meal_redemptions')
    .insert({
      user_id: input.userId,
      customer_id: input.customerId,
      status: 'awaiting_selection',
      source: 'whatsapp',
    })
    .select('*')
    .single()
  if (error || !created) {
    console.error('[meals] failed to open redemption:', error)
    return { handled: false, reason: 'insert failed' }
  }

  await sendMenuFor(input, meals as Meal[], remaining)
  return { handled: true, reason: 'menu sent' }
}

async function applySelection(
  input: HandleInput,
  redemption: MealRedemption,
  choice: number,
): Promise<HandleResult> {
  const db = supabaseAdmin()
  const { data: meals } = await db
    .from('meals')
    .select('*')
    .eq('user_id', input.userId)
    .eq('is_active', true)
    .order('sort_order', { ascending: true })
    .order('name', { ascending: true })

  if (!meals || choice < 1 || choice > meals.length) {
    await reply(
      input,
      `That's not a valid number. Please reply with a number from 1 to ${meals?.length ?? 0}.`,
    )
    return { handled: true, reason: 'choice out of range' }
  }

  const meal = meals[choice - 1] as Meal

  const { error } = await db
    .from('meal_redemptions')
    .update({ meal_id: meal.id, status: 'awaiting_confirmation' })
    .eq('id', redemption.id)
  if (error) {
    console.error('[meals] failed to update redemption:', error)
    return { handled: false, reason: 'update failed' }
  }

  await reply(
    input,
    `You picked *${meal.name}*. Reply *YES* to confirm, or *NO* to cancel.`,
  )
  return { handled: true, reason: 'awaiting confirmation' }
}

async function confirmRedemption(
  input: HandleInput,
  redemption: MealRedemption,
): Promise<HandleResult> {
  const db = supabaseAdmin()
  // Atomic decrement + status flip via the SQL function. Row-level
  // locks inside it serialize parallel confirmations against the
  // same balance.
  const { data, error } = await db.rpc('confirm_meal_redemption', {
    p_redemption_id: redemption.id,
  })
  if (error || !data) {
    console.error('[meals] confirm rpc failed:', error)
    await reply(
      input,
      "Sorry — we couldn't confirm that meal. Please try again or contact us.",
    )
    return { handled: true, reason: 'rpc failed' }
  }

  const row = Array.isArray(data) ? data[0] : data
  const remaining = (row?.remaining_tokens as number | undefined) ?? 0
  const mealName = (row?.meal_name as string | undefined) ?? 'your meal'

  await reply(
    input,
    `Confirmed! Enjoy *${mealName}*. You have *${remaining}* meal token${
      remaining === 1 ? '' : 's'
    } remaining.`,
  )
  return { handled: true, reason: 'confirmed' }
}

async function cancelRedemption(
  input: HandleInput,
  redemption: MealRedemption,
  note: string,
): Promise<HandleResult> {
  const db = supabaseAdmin()
  await db
    .from('meal_redemptions')
    .update({
      status: 'cancelled',
      cancelled_at: new Date().toISOString(),
      notes: note,
    })
    .eq('id', redemption.id)
  await reply(input, "No problem — your order has been cancelled. Reply *MENU* anytime to start over.")
  return { handled: true, reason: 'cancelled' }
}

// ------------------------------------------------------------
// Helpers
// ------------------------------------------------------------

async function sendMenu(input: HandleInput): Promise<HandleResult> {
  const db = supabaseAdmin()
  const { data: balance } = await db
    .from('meal_balances')
    .select('total_tokens, used_tokens')
    .eq('user_id', input.userId)
    .eq('customer_id', input.customerId)
    .maybeSingle()
  const remaining = balance ? balance.total_tokens - balance.used_tokens : 0

  const { data: meals } = await db
    .from('meals')
    .select('*')
    .eq('user_id', input.userId)
    .eq('is_active', true)
    .order('sort_order', { ascending: true })
    .order('name', { ascending: true })

  if (!meals || meals.length === 0) {
    await reply(input, 'Our menu is empty right now. Please check back soon!')
    return { handled: true, reason: 'menu empty (re-show)' }
  }

  await sendMenuFor(input, meals as Meal[], remaining)
  return { handled: true, reason: 'menu re-sent' }
}

async function sendMenuFor(
  input: HandleInput,
  meals: Meal[],
  remaining: number,
): Promise<void> {
  const lines = meals.map(
    (m, i) =>
      `${i + 1}. *${m.name}*${m.description ? `\n   ${m.description}` : ''}`,
  )
  const intro = `Here's today's menu (you have *${remaining}* meal token${
    remaining === 1 ? '' : 's'
  } left):`
  const outro = '\nReply with the *number* of the meal you want.'
  await reply(input, `${intro}\n\n${lines.join('\n')}${outro}`)
}

/** Extract a 1-based menu index from "2", "  3 ", or "I'd like #4". */
function parseChoice(text: string): number | null {
  const m = text.match(/(\d+)/)
  if (!m) return null
  const n = Number(m[1])
  return Number.isFinite(n) && n > 0 ? n : null
}

async function reply(input: HandleInput, text: string): Promise<void> {
  try {
    await sendWhatsAppText({
      userId: input.userId,
      customerId: input.customerId,
      text,
    })
  } catch (err) {
    // The webhook returned 200 already; failing to send a reply is
    // logged but not retried — the operator can fix their WhatsApp
    // config and the next inbound message will work.
    console.error('[meals] reply failed:', err instanceof Error ? err.message : err)
  }
}
