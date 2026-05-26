import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

/**
 * GET /api/meals — list all menu items for the current operator.
 * POST /api/meals — create a new menu item.
 *
 * RLS scopes the rows to auth.uid() automatically; no service-role
 * needed here, this is plain user CRUD.
 */
export async function GET() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data, error } = await supabase
    .from('meals')
    .select('*')
    .order('sort_order', { ascending: true })
    .order('name', { ascending: true })

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ meals: data ?? [] })
}

export async function POST(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await request.json().catch(() => null)
  if (!body) return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })

  const name = typeof body.name === 'string' ? body.name.trim() : ''
  if (!name) {
    return NextResponse.json({ error: 'name is required' }, { status: 400 })
  }
  // Cap meal names so the WhatsApp menu list stays one-line per item
  // on most phone screens.
  if (name.length > 60) {
    return NextResponse.json(
      { error: 'name must be 60 characters or fewer' },
      { status: 400 },
    )
  }

  const { data, error } = await supabase
    .from('meals')
    .insert({
      user_id: user.id,
      name,
      description:
        typeof body.description === 'string' && body.description.trim()
          ? body.description.trim()
          : null,
      sort_order: Number.isFinite(body.sort_order) ? Number(body.sort_order) : 0,
      is_active: typeof body.is_active === 'boolean' ? body.is_active : true,
    })
    .select('*')
    .single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ meal: data }, { status: 201 })
}
