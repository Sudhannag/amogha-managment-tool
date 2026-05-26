import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { sanitizePhoneForMeta, isValidE164 } from '@/lib/whatsapp/phone-utils'

/**
 * PATCH /api/customers/[id]   partial update of name / phone / notes
 * DELETE /api/customers/[id]  cascade-deletes balances + nulls history FKs
 *
 * Note the Promise<{ id }> on params — Next.js 16 made route params
 * async. Forgetting the `await` is a sneaky source of "Cannot read
 * property 'id' of Promise" errors.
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

  const update: Record<string, unknown> = {}
  if (typeof body.name === 'string') {
    update.name = body.name.trim() || null
  }
  if (typeof body.phone === 'string') {
    const phone = sanitizePhoneForMeta(body.phone)
    if (!isValidE164(phone)) {
      return NextResponse.json({ error: 'invalid phone' }, { status: 400 })
    }
    update.phone = phone
  }
  if ('notes' in body) {
    update.notes = typeof body.notes === 'string' ? body.notes.trim() || null : null
  }

  if (Object.keys(update).length === 0) {
    return NextResponse.json({ error: 'no updatable fields' }, { status: 400 })
  }

  const { data, error } = await supabase
    .from('customers')
    .update(update)
    .eq('id', id)
    .select('*')
    .maybeSingle()

  if (error) {
    if (error.code === '23505') {
      return NextResponse.json(
        { error: 'A customer with that phone number already exists' },
        { status: 409 },
      )
    }
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  return NextResponse.json({ customer: data })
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

  const { error } = await supabase.from('customers').delete().eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
