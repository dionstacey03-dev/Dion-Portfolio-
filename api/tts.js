const MAX_TEXT = 200
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed' })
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
      const message = upstream.status === 401 ? 'Groq rejected the API key.' : upstream.status === 429 ? 'Groq voice generation is rate limited. Please try again shortly.' : 'Groq voice generation failed (status ' + upstream.status + ').'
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