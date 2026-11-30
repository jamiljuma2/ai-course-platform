// ============================================================
// M-PESA DARAJA API INTEGRATION
// Supports: STK Push, Callback Processing, Query Status
// ============================================================

import axios from 'axios'
import crypto from 'crypto'
import type { MpesaSTKPushRequest, MpesaSTKPushResponse } from '@/types'

const MPESA_ENV = process.env.MPESA_ENV || 'sandbox'
const BASE_URL = MPESA_ENV === 'production'
  ? 'https://api.safaricom.co.ke'
  : 'https://sandbox.safaricom.co.ke'

function hasDarajaConfig() {
  return Boolean(
    process.env.MPESA_CONSUMER_KEY &&
    process.env.MPESA_CONSUMER_SECRET &&
    process.env.MPESA_SHORTCODE &&
    process.env.MPESA_PASSKEY &&
    process.env.MPESA_CALLBACK_URL
  )
}

function hasLipanaConfig() {
  return Boolean(process.env.LIPANA_API_KEY)
}

function hasPayHeroConfig() {
  return Boolean(
    process.env.PAYHERO_CHANNEL_ID &&
    (process.env.PAYHERO_AUTH_TOKEN ||
      (process.env.PAYHERO_USERNAME && process.env.PAYHERO_PASSWORD))
  )
}

export function isPayHeroConfigured() {
  return hasPayHeroConfig()
}

function getPayHeroAuthorization() {
  const authToken = process.env.PAYHERO_AUTH_TOKEN?.replace(/^Basic\s+/i, '').trim()
  const credentials = authToken || Buffer.from(
    `${process.env.PAYHERO_USERNAME}:${process.env.PAYHERO_PASSWORD}`
  ).toString('base64')

  return `Basic ${credentials}`
}

export async function queryPayHeroTransactionStatus(reference: string) {
  const response = await axios.get(
    process.env.PAYHERO_STATUS_API_URL || 'https://backend.payhero.co.ke/api/v2/transaction-status',
    {
      params: { reference },
      headers: { Authorization: getPayHeroAuthorization() },
      timeout: 8000,
    }
  )

  return response.data as Record<string, unknown>
}

// Generate OAuth access token
async function getAccessToken(): Promise<string> {
  const credentials = Buffer.from(
    `${process.env.MPESA_CONSUMER_KEY}:${process.env.MPESA_CONSUMER_SECRET}`
  ).toString('base64')

  const response = await axios.get(
    `${BASE_URL}/oauth/v1/generate?grant_type=client_credentials`,
    { headers: { Authorization: `Basic ${credentials}` } }
  )
  return response.data.access_token
}

// Generate timestamp: YYYYMMDDHHmmss
function getTimestamp(): string {
  const now = new Date()
  const pad = (n: number) => n.toString().padStart(2, '0')
  return [
    now.getFullYear(),
    pad(now.getMonth() + 1),
    pad(now.getDate()),
    pad(now.getHours()),
    pad(now.getMinutes()),
    pad(now.getSeconds()),
  ].join('')
}

// Generate password: base64(shortcode + passkey + timestamp)
function generatePassword(timestamp: string): string {
  const raw = `${process.env.MPESA_SHORTCODE}${process.env.MPESA_PASSKEY}${timestamp}`
  return Buffer.from(raw).toString('base64')
}

function getCallbackUrl(): string {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, '')
  const supabaseWebhookUrl = supabaseUrl
    ? `${supabaseUrl}/functions/v1/payhero-webhook${process.env.PAYHERO_WEBHOOK_SECRET
      ? `?secret=${encodeURIComponent(process.env.PAYHERO_WEBHOOK_SECRET)}`
      : ''}`
    : undefined

  return (
    process.env.PAYHERO_CALLBACK_URL ||
    supabaseWebhookUrl ||
    process.env.MPESA_CALLBACK_URL ||
    (process.env.NEXT_PUBLIC_APP_URL
      ? `${process.env.NEXT_PUBLIC_APP_URL.replace(/\/$/, '')}/api/webhook/mpesa`
      : 'http://localhost:3000/api/webhook/mpesa')
  )
}

// Format phone to 254XXXXXXXXX
export function formatPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '')
  if (digits.startsWith('0')) return '254' + digits.slice(1)
  if (digits.startsWith('254')) return digits
  if (digits.startsWith('+254')) return digits.slice(1)
  return '254' + digits
}

// Validate Kenyan phone number
export function isValidKenyanPhone(phone: string): boolean {
  const formatted = formatPhone(phone)
  return /^2547[0-9]{8}$/.test(formatted) || /^2541[0-9]{8}$/.test(formatted)
}

// Initiate STK Push (Lipa Na M-Pesa Online)
export async function initiateSTKPush(
  req: MpesaSTKPushRequest
): Promise<MpesaSTKPushResponse> {
  if (hasPayHeroConfig()) {
    return await initiatePayHeroSTKPush(req)
  }

  // If Lipana is configured, prefer Lipana STK push (new provider)
  if (hasLipanaConfig()) {
    return await initiateLipanaSTKPush(req)
  }

  if (!hasDarajaConfig()) {
    throw new Error(
      'Payment provider is not configured. Set LIPANA_API_KEY or MPESA_CONSUMER_KEY, MPESA_CONSUMER_SECRET, MPESA_SHORTCODE, MPESA_PASSKEY, and MPESA_CALLBACK_URL.'
    )
  }

  const accessToken = await getAccessToken()
  const timestamp = getTimestamp()
  const password = generatePassword(timestamp)
  const phone = formatPhone(req.phone)

  if (!isValidKenyanPhone(req.phone)) {
    throw new Error('Invalid Kenyan phone number. Use format: 07XXXXXXXX or 01XXXXXXXX')
  }

  const payload = {
    BusinessShortCode: process.env.MPESA_SHORTCODE,
    Password: password,
    Timestamp: timestamp,
    TransactionType: 'CustomerPayBillOnline',
    Amount: Math.round(req.amount), // M-Pesa requires integer
    PartyA: phone,
    PartyB: process.env.MPESA_SHORTCODE,
    PhoneNumber: phone,
    CallBackURL: process.env.MPESA_CALLBACK_URL,
    AccountReference: req.accountRef.substring(0, 12), // Max 12 chars
    TransactionDesc: req.description.substring(0, 13), // Max 13 chars
  }

  const response = await axios.post(
    `${BASE_URL}/mpesa/stkpush/v1/processrequest`,
    payload,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
    }
  )

  return response.data
}

// ----------------------
// PayHero integration
// ----------------------
async function initiatePayHeroSTKPush(
  req: MpesaSTKPushRequest
): Promise<MpesaSTKPushResponse> {
  const phone = formatPhone(req.phone)
  if (!isValidKenyanPhone(req.phone)) {
    throw new Error('Invalid Kenyan phone number. Use format: 07XXXXXXXX or 01XXXXXXXX')
  }

  const authorization = getPayHeroAuthorization()

  const callbackUrl = getCallbackUrl()
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//i.test(callbackUrl)) {
    throw new Error(
      'PayHero requires a public callback URL. Set PAYHERO_CALLBACK_URL to an HTTPS URL or use an ngrok/tunnel URL.'
    )
  }

  const payload = {
    amount: Math.round(req.amount),
    phone_number: phone,
    channel_id: Number(process.env.PAYHERO_CHANNEL_ID),
    provider: 'm-pesa',
    external_reference: req.accountRef,
    customer_name: req.description,
    callback_url: callbackUrl,
  }

  try {
    const response = await axios.post(
      process.env.PAYHERO_API_URL || 'https://backend.payhero.co.ke/api/v2/payments',
      payload,
      {
        headers: {
          Authorization: authorization,
          'Content-Type': 'application/json',
        },
      }
    )

    const body = response.data || {}
    const data = body.data || body
    const reference = data.reference || data.payment_id || data.id

    if (!reference) {
      throw new Error('PayHero returned no payment reference')
    }

    return {
      CheckoutRequestID: String(reference),
      MerchantRequestID: String(data.merchant_request_id || data.transaction_id || reference),
      ResponseCode: String(data.status || body.status || 'queued'),
      ResponseDescription: String(data.message || body.message || 'PayHero STK push queued'),
      CustomerMessage: String(data.message || body.message || 'Check your phone for the M-Pesa prompt'),
    }
  } catch (error: unknown) {
    if (axios.isAxiosError(error)) {
      const responseData = error.response?.data
      const payHeroMessage =
        responseData?.message ||
        responseData?.error ||
        responseData?.error_message ||
        (typeof responseData === 'string' ? responseData : JSON.stringify(responseData)) ||
        error.message
      throw new Error(`PayHero STK push failed: ${payHeroMessage}`)
    }
    throw error
  }
}

// ----------------------
// Lipana integration
// ----------------------
async function initiateLipanaSTKPush(
  req: MpesaSTKPushRequest
): Promise<MpesaSTKPushResponse> {
  const phone = formatPhone(req.phone)
  if (!isValidKenyanPhone(req.phone)) {
    throw new Error('Invalid Kenyan phone number. Use format: 07XXXXXXXX or 01XXXXXXXX')
  }

  const amount = Math.round(req.amount)
  if (amount < 10) throw new Error('Minimum amount is Ksh 10')

  const callbackUrl = getCallbackUrl()
  const requestPayload = {
    phone,
    amount,
    description: req.description,
    account_ref: req.accountRef,
    accountRef: req.accountRef,
    account_reference: req.accountRef,
    reference: req.accountRef,
    callback_url: callbackUrl,
    callbackUrl,
    callbackURL: callbackUrl,
  }

  let res
  try {
    res = await axios.post(
      'https://api.lipana.dev/v1/transactions/push-stk',
      requestPayload,
      {
        headers: {
          'x-api-key': process.env.LIPANA_API_KEY as string,
          'Content-Type': 'application/json',
        },
      }
    )
  } catch (error: unknown) {
    if (axios.isAxiosError(error)) {
      const lipanaMessage = error.response?.data?.message || error.response?.data?.error || error.message
      throw new Error(`Lipana STK push failed: ${lipanaMessage}`)
    }
    throw error
  }

  // Map Lipana response to the shape callers expect (best-effort)
  const body = res.data || {}
  const data = body.data || {}

  return {
    // Daraja field names expected elsewhere: CheckoutRequestID, MerchantRequestID
    CheckoutRequestID: data.checkoutRequestID || data.checkout_request_id || null,
    MerchantRequestID: data.transactionId || data.transaction_id || null,
    // include raw lipana response for debugging/inspection
    raw: body,
  } as unknown as MpesaSTKPushResponse
}

export function verifyLipanaSignature(rawBody: string, signatureHeader?: string) {
  if (!signatureHeader) return false
  const secret = process.env.LIPANA_WEBHOOK_SECRET
  if (!secret) return false

  const expected = crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('hex')

  try {
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signatureHeader))
  } catch (e) {
    return false
  }
}

// Query STK Push transaction status
export async function querySTKPushStatus(checkoutRequestId: string) {
  const accessToken = await getAccessToken()
  const timestamp = getTimestamp()
  const password = generatePassword(timestamp)

  const response = await axios.post(
    `${BASE_URL}/mpesa/stkpushquery/v1/query`,
    {
      BusinessShortCode: process.env.MPESA_SHORTCODE,
      Password: password,
      Timestamp: timestamp,
      CheckoutRequestID: checkoutRequestId,
    },
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
    }
  )
  return response.data
}

// Parse M-Pesa callback metadata into a flat object
export function parseCallbackMetadata(
  items: Array<{ Name: string; Value: string | number }>
): Record<string, string | number> {
  return items.reduce((acc, item) => {
    acc[item.Name] = item.Value
    return acc
  }, {} as Record<string, string | number>)
}
