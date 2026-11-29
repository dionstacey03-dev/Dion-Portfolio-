import { useState, useRef, useEffect } from 'react'
import './JarvisDemo.css'

export default function JarvisDemo() {
  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const bottom = useRef(null)
  const recognition = useRef(null)
  const [listening,setListening] = useState(false)
  const [voiceEnabled,setVoiceEnabled] = useState(() => { try { return localStorage.getItem('jarvis-voice-enabled') === 'true' } catch { return false } })
  const [voiceStatus,setVoiceStatus] = useState('')
  const [voiceSupported] = useState(() => 'speechSynthesis' in window)
  const [micSupported] = useState(() => Boolean(window.SpeechRecognition || window.webkitSpeechRecognition))
  const [availableVoices,setAvailableVoices] = useState([])
  const [selectedVoice,setSelectedVoice] = useState(() => { try { return localStorage.getItem('jarvis-voice-choice') || 'auto' } catch { return 'auto' } })
  useEffect(() => {
    if (!('speechSynthesis' in window)) return () => { recognition.current?.abort() }
    const synth = window.speechSynthesis
    const loadVoices = () => {
      const voices = synth.getVoices().filter(v => /^en[-_]/i.test(v.lang))
      setAvailableVoices(voices)
      if (voices.length) setVoiceStatus('Voice ready')
    }
    loadVoices()
    synth.addEventListener?.('voiceschanged', loadVoices)
    // iOS may populate its voice list after the page has loaded.
    const retry = window.setInterval(loadVoices, 500)
    window.setTimeout(() => window.clearInterval(retry), 5000)
    return () => {
      window.clearInterval(retry)
      synth.removeEventListener?.('voiceschanged', loadVoices)
      recognition.current?.abort()
      synth.cancel()
    }
  }, [])
  function chooseVoice(voices) {
    return (selectedVoice !== 'auto' ? voices.find(v => `${v.voiceURI}|${v.name}|${v.lang}` === selectedVoice) : null)
      || voices.find(v => /en[-_]GB/i.test(v.lang))
      || voices.find(v => /en[-_]US/i.test(v.lang))
      || voices.find(v => /^en[-_]/i.test(v.lang))
      || null
  }
  function speak(text, fromUserGesture = false) {
    if (!voiceEnabled || !('speechSynthesis' in window)) return
    const cleanText = String(text || '').replace(/```[\s\S]*?```/g, ' code block omitted ').replace(/[*_#`]/g, '').trim()
    if (!cleanText) return
    const synth = window.speechSynthesis
    // Avoid cancel()+speak() in the same tick; Safari/iOS can drop the new utterance.
    synth.cancel()
    const utterance = new SpeechSynthesisUtterance(cleanText.slice(0, 3500))
    utterance.lang = chooseVoice(synth.getVoices())?.lang || 'en-US'
    utterance.rate = 0.94
    utterance.pitch = 0.83
    utterance.volume = 1
    utterance.voice = chooseVoice(synth.getVoices())
    utterance.onstart = () => setVoiceStatus('Speaking')
    utterance.onend = () => setVoiceStatus('Voice ready')
    utterance.onerror = event => {
      if (event.error !== 'canceled' && event.error !== 'interrupted') {
        setVoiceStatus('Voice playback failed. Tap Test voice to restart audio.')
        setError('JARVIS replied, but mobile speech playback failed. Tap Test voice, then try again.')
      }
    }
    const start = () => {
      try {
        synth.resume()
        synth.speak(utterance)
        setVoiceStatus('Starting voice…')
      } catch {
        setVoiceStatus('Tap Test voice to enable audio')
      }
    }
    if (fromUserGesture) start()
    else window.setTimeout(start, 180)
  }
  function testVoice() {
    if (!('speechSynthesis' in window)) return
    setError('')
    setVoiceStatus('Testing voice…')
    // On iOS Safari, cancel() immediately before speak() can cancel the
    // newly queued utterance as well. Keep the test in the tap's user gesture
    // and do not clear the queue unless something is actually speaking.
    const synth = window.speechSynthesis
    if (synth.speaking || synth.pending) synth.cancel()
    const utterance = new SpeechSynthesisUtterance('Hello. JARVIS systems are online and ready.')
    const voice = chooseVoice(window.speechSynthesis.getVoices())
    if (voice) { utterance.voice = voice; utterance.lang = voice.lang }
    else utterance.lang = 'en-US'
    utterance.rate = 0.94
    utterance.pitch = 0.83
    utterance.onstart = () => setVoiceStatus('Speaking test')
    utterance.onend = () => setVoiceStatus('Voice ready')
    utterance.onerror = event => setVoiceStatus(event.error === 'not-allowed' ? 'Audio permission blocked' : 'Test failed — tap again')
    try { synth.resume(); synth.speak(utterance) }
    catch { setVoiceStatus('Tap again to enable audio') }
  }
  function toggleVoice() {
    const next = !voiceEnabled
    setVoiceEnabled(next)
    try { localStorage.setItem('jarvis-voice-enabled', String(next)) } catch { /* Storage unavailable */ }
    if (!next) {
      window.speechSynthesis?.cancel()
      setVoiceStatus('Voice output off')
    } else {
      // Prime speech from this explicit tap; iOS may block later async speech otherwise.
      testVoice()
    }
  }
  function toggleMic() {
    if (listening) { recognition.current?.stop(); return }
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!Recognition) { setError('Voice input is not supported in this browser. Try Chrome or use the text box.'); return }
    try {
      const session = new Recognition()
      recognition.current = session
      session.lang = 'en-US'
      session.interimResults = false
      session.maxAlternatives = 1
      session.onresult = event => { const transcript = event.results?.[0]?.[0]?.transcript; if (transcript) setInput(transcript) }
      session.onerror = event => { setError(event.error === 'not-allowed' ? 'Microphone access was denied. Enable it in browser settings.' : 'Voice recognition failed. You can still type your message.') }
      session.onend = () => setListening(false)
      setError('')
      setListening(true)
      session.start()
    } catch { setListening(false); setError('Microphone could not start. You can still type your message.') }
  }
  useEffect(() => { bottom.current?.scrollIntoView({ behavior: 'smooth' }) }, [messages, busy])
  async function send(value) {
    const question = value.trim()
    if (!question || busy || question.length > 1000) return
    const next = [...messages, { role: 'user', content: question }].slice(-12)
    setMessages(next)
    setInput('')
    setError('')
    setBusy(true)
    try {
      const response = await fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages: next }) })
      const data = await response.json()
      if (!response.ok || typeof data.answer !== 'string') throw new Error(data.error || 'JARVIS is unavailable. Try again later.')
      setMessages(current => [...current, { role: 'assistant', content: data.answer }])
      speak(data.answer)
    } catch (err) { setError(err.message || 'JARVIS is unavailable.') }
    finally { setBusy(false) }
  }
  return <main className="demoShell">
    <div className="demoAtmosphere" aria-hidden="true" />
    <header className="demoTopbar"><a className="demoBack" href="/#projects">← Back to Portfolio</a><div className="demoBrand">J.A.R.V.I.S <span>/ LIVE DEMO</span></div><div className="demoStatus"><span className="demoStatusDot" /> WEB INTERFACE</div></header>
    <section className="demoWorkspace" aria-label="JARVIS interactive demo">
      <aside className="demoSide">
        <div className="demoSideHeading">ASSISTANT CONSOLE <span>01 / 01</span></div>
        <div className={busy ? "reactor3d isThinking" : "reactor3d"} aria-hidden="true"><div className="reactor3dStage"><div className="reactor3dRing reactor3dOuter" /><div className="reactor3dRing reactor3dMiddle" /><div className="reactor3dRing reactor3dInner" /><div className="reactor3dHeart">J</div></div></div>
        <h1>JARVIS <span>AI</span></h1><p>Intelligent portfolio interface</p>
        <div className="demoDetail"><span>ENGINE</span><strong>Groq AI</strong></div>
        <div className="demoDetail"><span>MODE</span><strong>Text + optional voice</strong></div>
        <div className="demoDetail"><span>ACCESS</span><strong>Browser demo</strong></div>
        <p className="demoNotice">Web-only demo. Microphone access is optional and only used for browser speech recognition. JARVIS cannot control your computer or access local files.</p>
      </aside>
      <div className="demoChat">
        <div className="demoChatHead"><div><small>COMMUNICATION CHANNEL</small><h2>Talk to JARVIS</h2></div><span className="demoLive">● INTERACTIVE</span></div>
        <div className="demoMessages" aria-live="polite" aria-label="Conversation">
          {messages.length === 0 && <div className="demoWelcome"><div className="demoWelcomeIcon">✦</div><h3>Welcome to JARVIS.</h3><p>Ask about Dion's latest projects, technologies, and software engineering journey. Explore VELTRIX Marketplace, NEXORA AI, GreenRoute AI, and more.</p><div className="demoPrompts">{['Introduce yourself','Tell me about VELTRIX Marketplace','What is NEXORA AI?','Tell me about GreenRoute AI','What has Dion built?'].map(p => <button key={p} type="button" onClick={() => send(p)} disabled={busy}>{p} ↗</button>)}</div></div>}
          {messages.map((m,i) => <div key={i} className={'demoMessage ' + (m.role === 'user' ? 'fromUser' : 'fromJarvis')}><span>{m.role === 'user' ? 'YOU' : 'JARVIS'}</span><p>{m.content}</p></div>)}
          {busy && <p className="demoThinking" role="status">JARVIS is thinking…</p>}<div ref={bottom} />
        </div>
        {error && <div className="demoError" role="alert">{error}</div>}
        <div className="demoVoiceControls"><button type="button" onClick={toggleVoice} disabled={!voiceSupported} aria-pressed={voiceEnabled}>{voiceEnabled ? 'Voice output: ON' : 'Voice output: OFF'}</button><label htmlFor="jarvisVoiceChoice" style={{display:"inline-flex",alignItems:"center",gap:8,flexWrap:"wrap"}}>Voice <select id="jarvisVoiceChoice" aria-label="JARVIS speech voice" disabled={!voiceSupported} value={selectedVoice} onChange={e => { const choice=e.target.value; setSelectedVoice(choice); window.speechSynthesis?.cancel(); try { localStorage.setItem("jarvis-voice-choice",choice) } catch { /* Storage unavailable */ } }}><option value="auto">Original automatic voice</option>{availableVoices.map(v => <option key={`${v.voiceURI}|${v.name}|${v.lang}`} value={`${v.voiceURI}|${v.name}|${v.lang}`}>{v.name} ({v.lang})</option>)}</select></label><button type="button" disabled={!voiceSupported} onClick={testVoice}>Test voice</button>{voiceStatus && <span className="demoVoiceStatus" role="status">{voiceStatus}</span>}<button type="button" onClick={toggleMic} disabled={!micSupported || busy} aria-pressed={listening}>{listening ? 'Stop listening' : 'Use microphone'}</button></div><form className="demoComposer" onSubmit={e => { e.preventDefault(); send(input) }}><label className="demoInputLabel" htmlFor="demoInput">Message JARVIS</label><input id="demoInput" value={input} maxLength={1000} disabled={busy} onChange={e => setInput(e.target.value)} placeholder="Type your message to JARVIS…" autoComplete="off" /><button type="submit" disabled={busy || !input.trim()}>SEND ↗</button></form>
        <p className="demoFooter">Powered by Groq · Please don't share sensitive information.</p>
      </div>
    </section>
  </main>
}
