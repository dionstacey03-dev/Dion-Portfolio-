const MAX_TEXT = 200
const WINDOW_MS = 10 * 60 * 1000
const MAX_REQUESTS_PER_WINDOW = 40
const MAX_RATE_BUCKETS = 5000
// Best-effort per-instance throttling. Serverless instances are ephemeral; use a
// shared store (for example Upstash Redis) for enforceable cross-instance limits.
const requestBuckets = new Map()
function isRateLimited(req, res) {
  const forwarded = req.headers?.['x-forwarded-for']
  const forwardedIp = Array.isArray(forwarded) ? forwarded[0] : String(forwarded || '').split(',')[0]
  const ip = String(req.ip || forwardedIp || 'unknown').trim().slice(0, 128) || 'unknown'
  const now = Date.now()
  let bucket = requestBuckets.get(ip)

  if (bucket && now - bucket.startedAt >= WINDOW_MS) {
    requestBuckets.delete(ip)
    bucket = undefined
  }

  if (!bucket) {
    if (requestBuckets.size >= MAX_RATE_BUCKETS) {
      for (const [key, value] of requestBuckets) {
        if (now - value.startedAt >= WINDOW_MS) requestBuckets.delete(key)
      }
    }
    if (requestBuckets.size >= MAX_RATE_BUCKETS) {
      res.setHeader('Retry-After', String(Math.ceil(WINDOW_MS / 1000)))
      res.setHeader('RateLimit-Limit', String(MAX_REQUESTS_PER_WINDOW))
      res.setHeader('RateLimit-Remaining', '0')
      return true
    }
    bucket = { startedAt: now, count: 0 }
    requestBuckets.set(ip, bucket)
  }

  bucket.count += 1
  res.setHeader('RateLimit-Limit', String(MAX_REQUESTS_PER_WINDOW))
  res.setHeader('RateLimit-Remaining', String(Math.max(0, MAX_REQUESTS_PER_WINDOW - bucket.count)))
  return bucket.count > MAX_REQUESTS_PER_WINDOW
}
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  if (isRateLimited(req, res)) {
    res.setHeader('Retry-After', String(Math.ceil(WINDOW_MS / 1000)))
    return res.status(429).json({ error: 'Too many voice requests. Please wait a few minutes before trying again.' })
  }
  const rawKey = process.env.GROQ_API_KEY || process.env.Groq_Api_Key || ''
  const key = rawKey.trim().replace(/^Bearer\s+/i, '').replace(/\s+/g, '')
  if (!key) return res.status(503).json({ error: 'Voice is not configured. Add GROQ_API_KEY in Vercel Environment Variables.' })
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : ''
  if (!text || text.length > MAX_TEXT) return res.status(400).json({ error: 'Speech text must be between 1 and 200 characters.' })
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 25000)
    let upstream, audio
    try {
      upstream = await fetch('https://api.groq.com/openai/v1/audio/speech', {
        method: 'POST', signal: controller.signal,
        headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'canopylabs/orpheus-v1-english', voice: 'hannah', input: text, response_format: 'wav' })
      })
      if (upstream.ok) audio = Buffer.from(await upstream.arrayBuffer())
    } finally { clearTimeout(timer) }
    if (!upstream.ok) {
      const details = await upstream.text().catch(() => '')
      let providerMessage = ''
      try { providerMessage = JSON.parse(details)?.error?.message || JSON.parse(details)?.message || '' } catch { providerMessage = '' }
      const message = upstream.status === 401 ? 'Groq rejected the API key.' : upstream.status === 429 ? 'Groq voice generation is rate limited. Please try again shortly.' : providerMessage ? 'Groq TTS: ' + providerMessage.slice(0, 240) : 'Groq voice generation failed (status ' + upstream.status + ').'
      console.error('Groq TTS rejected request:', { status: upstream.status, message: providerMessage.slice(0, 240) })
      return res.status(502).json({ error: message })
    }
    res.setHeader('Content-Type', 'audio/wav')
    res.setHeader('Content-Length', String(audio.length))
    res.setHeader('Content-Disposition', 'inline; filename="jarvis-voice.wav"')
    return res.status(200).send(audio)
  } catch (error) {
    console.error('JARVIS TTS request failed:', { name: error?.name || 'Error' })
    return res.status(502).json({ error: error?.name === 'AbortError' ? 'Voice generation timed out. Please try again.' : 'Could not generate voice audio.' })
  }
}