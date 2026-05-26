import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/supabase/admin'

/**
 * PATCH /api/meal-redemptions/[id]
 *
 *   { action: 'confirm' }   atomically decrement balance + mark confirmed
 *   { action: 'cancel' }    mark cancelled (no balance change)
 *
 * Used from the History tab to close out stuck redemptions when a
 * customer abandoned the WhatsApp thread.
 *
 * Authorization: ownership is verified via an RLS-scoped read first;
 * the actual mutation uses the service-role client so the RPC can
 * take its row-level locks without the caller's RLS context fighting.
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await request.json().catch(() => null)
  if (!body) return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })

  // RLS-scoped read = ownership check. The admin client below would
  // happily mutate any row in any tenant if this was skipped.
  const { data: existing } = await supabase
    .from('meal_redemptions')
    .select('id, status')
    .eq('id', id)
    .maybeSingle()
  if (!existing) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  const admin = supabaseAdmin()

  if (body.action === 'confirm') {
    if (existing.status !== 'awaiting_confirmation') {
      return NextResponse.json(
        {
          error: `redemption is ${existing.status}, only 'awaiting_confirmation' can be confirmed`,
        },
        { status: 400 },
      )
    }
    const { data: rpcResult, error: rpcErr } = await admin.rpc('confirm_meal_redemption', {
      p_redemption_id: id,
    })
    if (rpcErr) {
      return NextResponse.json({ error: rpcErr.message }, { status: 500 })
    }
    const row = Array.isArray(rpcResult) ? rpcResult[0] : rpcResult
    return NextResponse.json({
      ok: true,
      remaining_tokens: row?.remaining_tokens ?? null,
      meal_name: row?.meal_name ?? null,
    })
  }

  if (body.action === 'cancel') {
    if (existing.status === 'confirmed') {
      return NextResponse.json(
        { error: "can't cancel a redemption that's already confirmed" },
        { status: 400 },
      )
    }
    if (existing.status === 'cancelled') {
      return NextResponse.json({ ok: true, already: true })
    }
    const { error } = await admin
      .from('meal_redemptions')
      .update({
        status: 'cancelled',
        cancelled_at: new Date().toISOString(),
        notes: typeof body.notes === 'string' ? body.notes : 'cancelled by operator',
      })
      .eq('id', id)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ ok: true })
  }

  return NextResponse.json(
    { error: "action must be 'confirm' or 'cancel'" },
    { status: 400 },
  )
}
