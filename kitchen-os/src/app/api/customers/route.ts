import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { sanitizePhoneForMeta, isValidE164 } from '@/lib/whatsapp/phone-utils'

/**
 * GET /api/customers — list customers (newest first).
 *   ?q=<search>   filter by name or phone substring
 *   ?limit=<n>    cap (default 200, max 1000)
 *
 * POST /api/customers — create a customer manually.
 *   Body: { phone, name?, notes? }
 *   Phone is sanitized to digits-only and validated as E.164 before insert.
 */
export async function GET(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { searchParams } = new URL(request.url)
  const q = searchParams.get('q')?.trim() ?? ''
  const limitParam = Number(searchParams.get('limit'))
  const limit = Number.isFinite(limitParam)
    ? Math.min(1000, Math.max(1, Math.floor(limitParam)))
    : 200

  let query = supabase
    .from('customers')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit)

  if (q) {
    const term = `%${q}%`
    query = query.or(`name.ilike.${term},phone.ilike.${term}`)
  }

  const { data, error } = await query
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ customers: data ?? [] })
}

export async function POST(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await request.json().catch(() => null)
  if (!body) return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })

  const rawPhone = typeof body.phone === 'string' ? body.phone : ''
  // Sanitize first — strips spaces/dashes/+ — then validate. Doing it
  // in this order means the operator can paste "+91 98765 43210" or
  // "919876543210" and either works.
  const phone = sanitizePhoneForMeta(rawPhone)
  if (!phone) {
    return NextResponse.json({ error: 'phone is required' }, { status: 400 })
  }
  if (!isValidE164(phone)) {
    return NextResponse.json(
      { error: 'phone must be a valid international number (digits only, 7–15 long)' },
      { status: 400 },
    )
  }

  const name = typeof body.name === 'string' ? body.name.trim() : ''
  const notes = typeof body.notes === 'string' ? body.notes.trim() : ''

  // UNIQUE(user_id, phone) means a duplicate insert returns 23505.
  // Surface this as a readable 409 instead of a generic 500.
  const { data, error } = await supabase
    .from('customers')
    .insert({
      user_id: user.id,
      phone,
      name: name || null,
      notes: notes || null,
    })
    .select('*')
    .single()

  if (error) {
    if (error.code === '23505') {
      return NextResponse.json(
        { error: 'A customer with that phone number already exists' },
        { status: 409 },
      )
    }
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  return NextResponse.json({ customer: data }, { status: 201 })
}
