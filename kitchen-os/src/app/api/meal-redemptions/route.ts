import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/supabase/admin'

/**
 * GET /api/meal-redemptions
 *   List redemptions (newest first). Optional query params:
 *     ?status=confirmed                 single status filter
 *     ?status=confirmed,cancelled       multi-status (comma-separated)
 *     ?customer_id=<uuid>               filter to one customer
 *     ?limit=50                         default 100, max 500
 *
 * POST /api/meal-redemptions
 *   Manual ("at the counter") redemption. Body: { customer_id, meal_id, notes? }.
 *   Creates the row already in 'awaiting_confirmation' so the atomic
 *   confirm RPC finalizes it in the same request.
 */
export async function GET(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { searchParams } = new URL(request.url)
  const statusParam = searchParams.get('status')
  const customerId = searchParams.get('customer_id')
  const limitParam = Number(searchParams.get('limit'))
  const limit = Number.isFinite(limitParam)
    ? Math.min(500, Math.max(1, Math.floor(limitParam)))
    : 100

  let query = supabase
    .from('meal_redemptions')
    .select('*, customer:customers(id, name, phone), meal:meals(id, name)')
    .order('created_at', { ascending: false })
    .limit(limit)

  if (statusParam) {
    const list = statusParam
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    if (list.length > 0) query = query.in('status', list)
  }
  if (customerId) query = query.eq('customer_id', customerId)

  const { data, error } = await query
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ redemptions: data ?? [] })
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
  const mealId = typeof body.meal_id === 'string' ? body.meal_id : ''
  if (!customerId || !mealId) {
    return NextResponse.json(
      { error: 'customer_id and meal_id are required' },
      { status: 400 },
    )
  }

  // Pre-flight: verify ownership of both inputs through RLS-scoped
  // reads, AND check there's a balance to draw from. The RPC would
  // fail on the balance check anyway; doing it here just gives a
  // friendlier error.
  const [customerRes, mealRes, balanceRes] = await Promise.all([
    supabase.from('customers').select('id').eq('id', customerId).maybeSingle(),
    supabase.from('meals').select('id, name').eq('id', mealId).maybeSingle(),
    supabase
      .from('meal_balances')
      .select('total_tokens, used_tokens')
      .eq('customer_id', customerId)
      .maybeSingle(),
  ])
  if (!customerRes.data) {
    return NextResponse.json({ error: 'Customer not found' }, { status: 404 })
  }
  if (!mealRes.data) {
    return NextResponse.json({ error: 'Meal not found' }, { status: 404 })
  }
  if (!balanceRes.data) {
    return NextResponse.json(
      { error: 'Customer has no token balance — issue tokens first' },
      { status: 400 },
    )
  }
  if (balanceRes.data.used_tokens >= balanceRes.data.total_tokens) {
    return NextResponse.json(
      { error: 'Customer has no tokens remaining' },
      { status: 400 },
    )
  }

  // Create the row already at awaiting_confirmation so the RPC's
  // status guard accepts it. source='manual' separates counter-side
  // serves from WhatsApp flows in history.
  const { data: created, error: insErr } = await supabase
    .from('meal_redemptions')
    .insert({
      user_id: user.id,
      customer_id: customerId,
      meal_id: mealId,
      status: 'awaiting_confirmation',
      source: 'manual',
      notes: typeof body.notes === 'string' ? body.notes : null,
    })
    .select('*')
    .single()

  if (insErr || !created) {
    return NextResponse.json(
      { error: insErr?.message ?? 'failed to create redemption' },
      { status: 500 },
    )
  }

  // The RPC needs to lock both rows transactionally. We use the
  // service-role client here; ownership is already verified above.
  const admin = supabaseAdmin()
  const { data: rpcResult, error: rpcErr } = await admin.rpc('confirm_meal_redemption', {
    p_redemption_id: created.id,
  })
  if (rpcErr) {
    // Roll the awaiting row back to cancelled so we don't leave orphans.
    await admin
      .from('meal_redemptions')
      .update({
        status: 'cancelled',
        cancelled_at: new Date().toISOString(),
        notes: 'manual confirm rpc failed',
      })
      .eq('id', created.id)
    return NextResponse.json({ error: rpcErr.message }, { status: 500 })
  }

  const row = Array.isArray(rpcResult) ? rpcResult[0] : rpcResult
  return NextResponse.json(
    {
      redemption: { ...created, status: 'confirmed' },
      remaining_tokens: row?.remaining_tokens ?? null,
      meal_name: row?.meal_name ?? null,
    },
    { status: 201 },
  )
}
