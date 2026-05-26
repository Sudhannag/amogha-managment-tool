import { NextResponse } from 'next/server'
import { decrypt, encrypt, isLegacyFormat } from '@/lib/whatsapp/encryption'
import { normalizePhone, phonesMatch } from '@/lib/whatsapp/phone-utils'
import { verifyMetaWebhookSignature } from '@/lib/whatsapp/webhook-signature'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { handleMealMessage } from '@/lib/meals/handler'

/**
 * Meta WhatsApp Cloud API webhook.
 *
 *   GET  — Meta's verification challenge during initial setup.
 *   POST — inbound messages and status updates.
 *
 * The POST handler is HMAC-verified (x-hub-signature-256) before any
 * DB write. Without verification anyone who knows the URL could fake
 * inbound messages and burn tokens. META_APP_SECRET is required —
 * we fail closed if it's not configured.
 *
 * Once verified, we find-or-create the customer row and fire the
 * meal-token state machine. Outbound replies are sent from inside
 * handleMealMessage. The webhook acks Meta with 200 immediately and
 * processes work in the background so a slow Meta send can't trigger
 * a webhook-delivery retry.
 */

interface WhatsAppMessage {
  id: string
  from: string
  timestamp: string
  type: string
  text?: { body: string }
}

interface WhatsAppWebhookEntry {
  id: string
  changes: Array<{
    value: {
      messaging_product: string
      metadata: {
        display_phone_number: string
        phone_number_id: string
      }
      contacts?: Array<{
        profile: { name: string }
        wa_id: string
      }>
      messages?: WhatsAppMessage[]
      statuses?: Array<{
        id: string
        status: string
        timestamp: string
        recipient_id: string
      }>
    }
    field: string
  }>
}

// ============================================================
// GET — verification handshake
// ============================================================
export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const mode = searchParams.get('hub.mode')
    const challenge = searchParams.get('hub.challenge')
    const verifyToken = searchParams.get('hub.verify_token')

    if (mode !== 'subscribe' || !challenge || !verifyToken) {
      return NextResponse.json(
        { error: 'Missing verification parameters' },
        { status: 400 },
      )
    }

    // Find a config whose stored verify_token decrypts to the value
    // Meta is sending. We can't query by ciphertext (every encrypt()
    // call uses a fresh IV) so we scan all configs and decrypt each.
    // Single-tenant in practice means one row anyway.
    const { data: configs, error: configError } = await supabaseAdmin()
      .from('whatsapp_config')
      .select('id, verify_token')

    if (configError || !configs) {
      console.error('Error fetching configs for verification:', configError)
      return NextResponse.json({ error: 'Verification failed' }, { status: 403 })
    }

    let matchedConfigId: string | null = null
    let matchedLegacyToken: string | null = null
    for (const config of configs) {
      if (!config.verify_token) continue
      try {
        if (decrypt(config.verify_token) === verifyToken) {
          matchedConfigId = config.id
          if (isLegacyFormat(config.verify_token)) {
            matchedLegacyToken = config.verify_token
          }
          break
        }
      } catch {
        // Wrong-key token, malformed row — keep checking.
      }
    }

    if (matchedConfigId) {
      // Opportunistic CBC → GCM upgrade for legacy rows. Fire-and-forget.
      if (matchedLegacyToken) {
        void supabaseAdmin()
          .from('whatsapp_config')
          .update({ verify_token: encrypt(verifyToken) })
          .eq('id', matchedConfigId)
          .then(({ error }: { error: unknown }) => {
            if (error) {
              console.warn(
                '[webhook] verify_token GCM upgrade failed:',
                (error as { message?: string })?.message ?? error,
              )
            }
          })
      }
      return new Response(challenge, {
        status: 200,
        headers: { 'Content-Type': 'text/plain' },
      })
    }

    return NextResponse.json({ error: 'Verification token mismatch' }, { status: 403 })
  } catch (error) {
    console.error('Error in webhook GET verification:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// ============================================================
// POST — inbound messages
// ============================================================
export async function POST(request: Request) {
  // Read the raw body BEFORE parsing JSON so we can HMAC-verify the
  // exact bytes Meta signed. request.json() would re-encode and break
  // the signature check.
  const rawBody = await request.text()
  const signature = request.headers.get('x-hub-signature-256')

  if (!verifyMetaWebhookSignature(rawBody, signature)) {
    // 401 (not 200) so failures show up loudly in Meta's delivery
    // dashboard if a misconfiguration causes signatures to stop matching.
    console.warn('[webhook] rejected request with invalid signature')
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }

  let body: { entry?: WhatsAppWebhookEntry[] }
  try {
    body = JSON.parse(rawBody)
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  // Process asynchronously so we ack Meta within their timeout.
  processWebhook(body).catch((error) => {
    console.error('Error processing webhook:', error)
  })

  return NextResponse.json({ status: 'received' }, { status: 200 })
}

async function processWebhook(body: { entry?: WhatsAppWebhookEntry[] }) {
  if (!body.entry) return

  for (const entry of body.entry) {
    for (const change of entry.changes) {
      const value = change.value

      // Status updates (sent/delivered/read/failed). We don't store
      // outbound messages so there's nothing to mirror them onto —
      // ignore them silently rather than hitting the DB for nothing.
      if (value.statuses) continue

      if (!value.messages || !value.contacts) continue

      const phoneNumberId = value.metadata.phone_number_id

      // Find the operator whose phone_number_id this is. UNIQUE on
      // whatsapp_config means at most one row matches.
      const { data: config, error: configError } = await supabaseAdmin()
        .from('whatsapp_config')
        .select('user_id')
        .eq('phone_number_id', phoneNumberId)
        .single()

      if (configError || !config) {
        console.error('No config found for phone_number_id:', phoneNumberId)
        continue
      }

      for (let i = 0; i < value.messages.length; i++) {
        const message = value.messages[i]
        const contact = value.contacts[i] || value.contacts[0]
        await processMessage(message, contact, config.user_id)
      }
    }
  }
}

async function processMessage(
  message: WhatsAppMessage,
  contact: { profile: { name: string }; wa_id: string },
  userId: string,
) {
  // Only text messages drive the meal-token flow. Media/location/etc
  // are silently ignored — we just don't do anything with them.
  if (message.type !== 'text' || !message.text?.body) return

  const senderPhone = normalizePhone(message.from)
  const inboundText = message.text.body

  const customer = await findOrCreateCustomer(userId, senderPhone, contact.profile.name)
  if (!customer) return

  // Run the state machine. It owns sending replies via WhatsApp.
  await handleMealMessage({
    userId,
    customerId: customer.id,
    text: inboundText,
  })
}

interface CustomerRow {
  id: string
  user_id: string
  phone: string
  name: string | null
}

async function findOrCreateCustomer(
  userId: string,
  phone: string,
  name: string,
): Promise<CustomerRow | null> {
  const { data: customers, error: fetchErr } = await supabaseAdmin()
    .from('customers')
    .select('*')
    .eq('user_id', userId)

  if (fetchErr) {
    console.error('Error fetching customers:', fetchErr)
    return null
  }

  // Use phonesMatch (last-8-digits fallback) so customers added via the
  // dashboard with/without a trunk-0 prefix still match WhatsApp's
  // canonical international format.
  const existing = (customers ?? []).find((c: CustomerRow) =>
    phonesMatch(c.phone, phone),
  )

  if (existing) {
    if (name && name !== existing.name) {
      await supabaseAdmin()
        .from('customers')
        .update({ name, updated_at: new Date().toISOString() })
        .eq('id', existing.id)
    }
    return existing
  }

  const { data: created, error: insertErr } = await supabaseAdmin()
    .from('customers')
    .insert({ user_id: userId, phone, name: name || null })
    .select()
    .single()

  if (insertErr) {
    console.error('Error creating customer:', insertErr)
    return null
  }
  return created as CustomerRow
}
