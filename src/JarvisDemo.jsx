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
  const [micSupported] = useState(() => Boolean(window.SpeechRecognition || window.webkitSpeechRecognition))
  const audioRef = useRef(null)
  const speechQueue = useRef(Promise.resolve())
  useEffect(() => () => { recognition.current?.abort(); if (audioRef.current) { audioRef.current.pause(); audioRef.current.src = '' } }, [])
  function unlockAudioFromTap() {
    const audio=audioRef.current
    if(!audio)return
    const sampleRate=8000,samples=800,buffer=new ArrayBuffer(44+samples),view=new DataView(buffer)
    const write=(offset,value)=>{for(let i=0;i<value.length;i++)view.setUint8(offset+i,value.charCodeAt(i))}
    write(0,'RIFF');view.setUint32(4,36+samples,true);write(8,'WAVE');write(12,'fmt ');view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,sampleRate,true);view.setUint32(28,sampleRate,true);view.setUint16(32,1,true);view.setUint16(34,8,true);write(36,'data');view.setUint32(40,samples,true)
    new Uint8Array(buffer,44).fill(128)
    audio.muted=true;audio.src=URL.createObjectURL(new Blob([buffer],{type:'audio/wav'}))
    audio.play().then(()=>{audio.pause();audio.currentTime=0;audio.muted=false}).catch(()=>{audio.muted=false})
  }
  function splitSpeech(text) {
    const clean=String(text||'').replace(/[*_#]/g,' ').replace(/https?:\/\/\S+/g,'link omitted').replace(/\s+/g,' ').trim()
    const sentences=clean.match(/[^.!?]+[.!?]?/g)||[clean],chunks=[]
    let chunk=''
    for(const sentence of sentences){
      for(const word of sentence.trim().split(/\s+/)){
        if(!word||word.length>180)continue
        if(chunk&&chunk.length+word.length+1>180){chunks.push(chunk);chunk=''}
        chunk=chunk?chunk+' '+word:word
      }
    }
    if(chunk)chunks.push(chunk)
    return chunks.slice(0,12)
  }
  async function playChunk(text) {
    const response=await fetch('/api/tts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text})})
    if(!response.ok){const data=await response.json().catch(()=>({}));throw new Error(data.error||'TTS service could not generate audio.')}
    const audio=audioRef.current
    if(!audio)throw new Error('Audio player is unavailable.')
    const blob=await response.blob(),previous=audio.dataset.objectUrl
    if(previous)URL.revokeObjectURL(previous)
    const url=URL.createObjectURL(blob)
    audio.dataset.objectUrl=url;audio.src=url;audio.muted=false
    await audio.play()
    await new Promise((resolve,reject)=>{audio.onended=resolve;audio.onerror=()=>reject(new Error('Audio playback failed. Tap Test generated voice to enable sound on this device.'))})
  }
  function speak(text) {
    if(!voiceEnabled)return
    const chunks=splitSpeech(text)
    if(!chunks.length)return
    speechQueue.current=speechQueue.current.then(async()=>{
      setVoiceStatus('Generating voice…')
      for(const chunk of chunks)await playChunk(chunk)
      setVoiceStatus('Voice ready')
    }).catch(err=>{setVoiceStatus('Audio playback failed');setError(err.message||'JARVIS could not play audio. Tap Test generated voice and try again.')})
  }
  async function testVoice() {
    setError('');setVoiceStatus('Testing generated audio…');unlockAudioFromTap()
    try{await playChunk('Hello. JARVIS systems are online and ready.');setVoiceStatus('Voice ready')}
    catch(err){setVoiceStatus('Test failed');setError(err.message||'Could not generate or play test audio.')}
  }
  function toggleVoice() {
    const next=!voiceEnabled
    setVoiceEnabled(next)
    try{localStorage.setItem('jarvis-voice-enabled',String(next))}catch{/* Storage unavailable */}
    if(!next){if(audioRef.current)audioRef.current.pause();setVoiceStatus('Voice output off')}
    else{unlockAudioFromTap();testVoice()}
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
        <div className="demoVoiceControls"><button type="button" onClick={toggleVoice} aria-pressed={voiceEnabled}>{voiceEnabled ? "Voice output: ON" : "Voice output: OFF"}</button><button type="button" onClick={testVoice}>Test generated voice</button>{voiceStatus && <span className="demoVoiceStatus" role="status">{voiceStatus}</span>}<button type="button" onClick={toggleMic} disabled={!micSupported || busy} aria-pressed={listening}>{listening ? "Stop listening" : "Use microphone"}</button></div><form className="demoComposer" onSubmit={e => { e.preventDefault(); send(input) }}><label className="demoInputLabel" htmlFor="demoInput">Message JARVIS</label><input id="demoInput" value={input} maxLength={1000} disabled={busy} onChange={e => setInput(e.target.value)} placeholder="Type your message to JARVIS…" autoComplete="off" /><button type="submit" disabled={busy || !input.trim()}>SEND ↗</button></form>
        <audio ref={audioRef} preload="none" playsInline aria-hidden="true" style={{display:"none"}} /><p className="demoFooter">Powered by Groq · Please don't share sensitive information.</p>
      </div>
    </section>
  </main>
}
