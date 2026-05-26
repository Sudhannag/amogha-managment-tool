import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

/**
 * PATCH /api/meal-balances/[id] — edit notes or set an absolute total.
 *                                 Same total_tokens >= used_tokens guard
 *                                 as the POST endpoint.
 * DELETE /api/meal-balances/[id] — remove a balance row entirely.
 *                                  Past redemptions stay in the log.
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

  const { data: existing } = await supabase
    .from('meal_balances')
    .select('*')
    .eq('id', id)
    .maybeSingle()
  if (!existing) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  const update: Record<string, unknown> = {}

  if (Number.isFinite(body.total_tokens)) {
    const total = Number(body.total_tokens)
    if (!Number.isInteger(total) || total < 0) {
      return NextResponse.json(
        { error: 'total_tokens must be a non-negative integer' },
        { status: 400 },
      )
    }
    if (total < existing.used_tokens) {
      return NextResponse.json(
        {
          error: `total_tokens (${total}) cannot go below already-used (${existing.used_tokens})`,
        },
        { status: 400 },
      )
    }
    update.total_tokens = total
  }

  if ('notes' in body) {
    update.notes = typeof body.notes === 'string' ? body.notes : null
  }

  if (Object.keys(update).length === 0) {
    return NextResponse.json({ error: 'no updatable fields' }, { status: 400 })
  }

  const { data, error } = await supabase
    .from('meal_balances')
    .update(update)
    .eq('id', id)
    .select('*, customer:customers(id, name, phone, notes)')
    .maybeSingle()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ balance: data })
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { error } = await supabase.from('meal_balances').delete().eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
