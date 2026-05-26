import { sendTextMessage } from '@/lib/whatsapp/meta-api'
import { decrypt } from '@/lib/whatsapp/encryption'
import {
  sanitizePhoneForMeta,
  isValidE164,
  phoneVariants,
  isRecipientNotAllowedError,
} from '@/lib/whatsapp/phone-utils'
import { supabaseAdmin } from '@/lib/supabase/admin'

// ------------------------------------------------------------
// Service-role-side WhatsApp text sender.
//
// Used by the meal-token webhook handler to reply to customers. Unlike
// wacrm's engineSendText this version does NOT persist the outbound
// message — Kitchen OS doesn't store conversation history (the
// meal_redemptions table is the audit trail). If we add an inbox
// later, this is where message logging would land.
//
// Phone-variant retry mirrors wacrm's behavior for sandbox numbers
// that were registered with/without a leading trunk 0.
// ------------------------------------------------------------

interface SendArgs {
  userId: string
  customerId: string
  text: string
}

export async function sendWhatsAppText(args: SendArgs): Promise<{ messageId: string }> {
  const db = supabaseAdmin()

  const { data: customer, error: cErr } = await db
    .from('customers')
    .select('id, phone')
    .eq('id', args.customerId)
    .eq('user_id', args.userId)
    .maybeSingle()
  if (cErr || !customer?.phone) {
    throw new Error('customer not found for this user')
  }

  const sanitized = sanitizePhoneForMeta(customer.phone)
  if (!isValidE164(sanitized)) {
    throw new Error(`customer phone invalid: ${customer.phone}`)
  }

  const { data: config, error: configErr } = await db
    .from('whatsapp_config')
    .select('phone_number_id, access_token')
    .eq('user_id', args.userId)
    .single()
  if (configErr || !config) {
    throw new Error('WhatsApp not configured for this account')
  }

  const accessToken = decrypt(config.access_token)

  // Variant retry — try the sanitized number first, then plausible
  // trunk-0 variants if Meta returns "recipient not in allowed list".
  // First success wins; on success we update the customer row so the
  // working format is used directly next time.
  const variants = phoneVariants(sanitized)
  let workingPhone = sanitized
  let messageId = ''
  let lastError: unknown = null

  for (const v of variants) {
    try {
      const r = await sendTextMessage({
        phoneNumberId: config.phone_number_id,
        accessToken,
        to: v,
        text: args.text,
      })
      messageId = r.messageId
      workingPhone = v
      lastError = null
      break
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (!isRecipientNotAllowedError(msg)) throw err
      lastError = err
    }
  }
  if (lastError) throw lastError

  if (workingPhone !== sanitized) {
    await db.from('customers').update({ phone: workingPhone }).eq('id', customer.id)
  }

  return { messageId }
}
