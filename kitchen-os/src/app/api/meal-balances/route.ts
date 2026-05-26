import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

/**
 * GET /api/meal-balances
 *   List balances joined with customer details so the dashboard table
 *   renders in one round-trip.
 *
 * POST /api/meal-balances
 *   Issue or top up tokens. Body shape:
 *     { customer_id, add_tokens, notes? }       // increment by N
 *     { customer_id, total_tokens, notes? }     // set absolute total
 *
 *   `add_tokens` is the natural action — "give John 5 more tokens this
 *   week" — and avoids a read-modify-write race. Setting an absolute
 *   `total_tokens` is supported for corrections (typo, refund) but is
 *   range-checked to never go below `used_tokens` (the CHECK on the
 *   table would reject it, but rejecting it here gives a friendlier
 *   error).
 */
export async function GET() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data, error } = await supabase
    .from('meal_balances')
    .select('*, customer:customers(id, name, phone, notes)')
    .order('updated_at', { ascending: false })

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ balances: data ?? [] })
}

export async function POST(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await request.json().catch(() => null)
  if (!body) return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })

  const customerId = typeof body.customer_id === 'string' ? body.customer_id : ''
  if (!customerId) {
    return NextResponse.json({ error: 'customer_id is required' }, { status: 400 })
  }

  const hasAdd = Number.isFinite(body.add_tokens)
  const hasSet = Number.isFinite(body.total_tokens)
  if (!hasAdd && !hasSet) {
    return NextResponse.json(
      { error: 'provide add_tokens or total_tokens' },
      { status: 400 },
    )
  }

  // Verify the customer belongs to this user. RLS would block the
  // write anyway but a 404 here is more useful than "no rows updated".
  const { data: customer, error: cErr } = await supabase
    .from('customers')
    .select('id')
    .eq('id', customerId)
    .maybeSingle()
  if (cErr) return NextResponse.json({ error: cErr.message }, { status: 500 })
  if (!customer) return NextResponse.json({ error: 'Customer not found' }, { status: 404 })

  const notes = typeof body.notes === 'string' ? body.notes : null

  // Read-then-write rather than upsert because we need the current
  // counters to validate "you can't lower total below used".
  const { data: existing } = await supabase
    .from('meal_balances')
    .select('*')
    .eq('customer_id', customerId)
    .maybeSingle()

  if (existing) {
    let newTotal: number
    if (hasAdd) {
      const add = Number(body.add_tokens)
      if (!Number.isInteger(add)) {
        return NextResponse.json(
          { error: 'add_tokens must be a whole number' },
          { status: 400 },
        )
      }
      newTotal = existing.total_tokens + add
    } else {
      const set = Number(body.total_tokens)
      if (!Number.isInteger(set) || set < 0) {
        return NextResponse.json(
          { error: 'total_tokens must be a non-negative integer' },
          { status: 400 },
        )
      }
      newTotal = set
    }

    if (newTotal < existing.used_tokens) {
      return NextResponse.json(
        {
          error: `total_tokens (${newTotal}) cannot go below already-used (${existing.used_tokens})`,
        },
        { status: 400 },
      )
    }

    const { data, error } = await supabase
      .from('meal_balances')
      .update({
        total_tokens: newTotal,
        ...(notes !== null ? { notes } : {}),
      })
      .eq('id', existing.id)
      .select('*, customer:customers(id, name, phone, notes)')
      .maybeSingle()

    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ balance: data })
  }

  // First-time allocation for this customer.
  const initial = hasAdd ? Number(body.add_tokens) : Number(body.total_tokens)
  if (!Number.isInteger(initial) || initial < 0) {
    return NextResponse.json(
      { error: 'token amount must be a non-negative integer' },
      { status: 400 },
    )
  }

  const { data, error } = await supabase
    .from('meal_balances')
    .insert({
      user_id: user.id,
      customer_id: customerId,
      total_tokens: initial,
      used_tokens: 0,
      notes,
    })
    .select('*, customer:customers(id, name, phone, notes)')
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ balance: data }, { status: 201 })
}
