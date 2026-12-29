import { useCallback, useEffect, useRef, useState } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three/webgpu'
import { World, END } from './world/World.js'
import { Sound } from './audio.js'
import { createFilm, FILM, script } from './film.js'

const NAMES = ['Egg', 'First division', 'Second division', 'Third division', 'Morula', 'Morula', 'Early blastula', 'Blastula, hollow inside']
const framed = window.self !== window.top // embedded pages cannot start downloads
const params = new URLSearchParams(location.search)
const manual = params.has('manual') // tests step the clock themselves

function Life({ bind }) {
  const { gl, scene, camera } = useThree()
  const world = useRef(null)
  useEffect(() => {
    const w = new World(gl, scene, camera, (type, k) => bind.current.event(type, k))
    world.current = w
    bind.current.world = w
    window.medusa = w
    bind.current.ready()
    if (manual) window.medusaTick = () => bind.current.after(0, gl.domElement)
  }, [])
  const slow = useRef({ n: 0, sum: 0, dpr: 0 })
  useFrame((state, dt) => {
    const w = world.current
    if (!w || manual) return
    bind.current.before(dt)
    w.update(dt)
    w.render()
    bind.current.after(dt, state.gl.domElement)
    // drop resolution if this machine cannot keep up
    const s = slow.current
    if (bind.current.filming || document.hidden) { s.n = s.sum = 0; return }
    if (dt < 0.2) { s.n++; s.sum += dt }
    if (s.n >= 50) {
      const avg = s.sum / s.n, d = s.dpr || state.viewport.dpr
      if (avg > 1 / 42 && d > 0.6) { s.dpr = Math.max(0.6, d * 0.85); state.setDpr(s.dpr) }
      s.n = s.sum = 0
    }
  }, 1)
  return null
}

export default function App() {
  const sound = useRef(null)
  if (!sound.current) sound.current = new Sound()
  const [stage, setStage] = useState({ k: 0, free: false })
  const [hint, setHint] = useState('')
  const [ready, setReady] = useState(false)
  const [muted, setMuted] = useState(false)
  const [film, setFilm] = useState(null)
  const [error, setError] = useState('')
  const num = useRef(), what = useRef(), ring = useRef(), arc = useRef(), stageEl = useRef()
  const mouse = useRef({ x: -99, y: -99 })
  const filmRef = useRef(null)

  const bind = useRef({ world: null, filming: false })

  bind.current.ready = () => { setReady(true); setHint('Press and hold to divide it.') }
  bind.current.event = (type, k) => {
    const s = sound.current
    if (type === 'divide') { s.divide(k); setStage({ k, free: false }); setHint(k === 7 ? 'One more. Hold until it opens.' : k < 3 ? 'Keep holding.' : '') }
    if (type === 'early') setHint('Too soon. It pulled itself back together.')
    if (type === 'unfold') s.chord()
    if (type === 'free') { s.chord(); s.shimmer(); setStage({ k: 8, free: true }); setHint('Move to lead it. Click to light it up. Hold and it swims harder.') }
    if (type === 'flash') s.shimmer()
    if (type === 'rewind') setHint('')
    if (type === 'egg') { s.divide(0); setStage({ k: 0, free: false }); setHint('Press and hold to divide it.') }
  }
  bind.current.before = (dt) => {
    const f = filmRef.current, w = bind.current.world
    if (!f) return
    f.t += dt
    const s = script(f.t)
    w.pointer.set(s.x, s.y); w.pointerOn = true; w.idle = 0
    if (s.hold !== f.hold) { f.hold = s.hold; w.press(s.hold) }
    if (s.tap && !f.tap) { w.press(true); w.press(false) }
    f.tap = s.tap
    if (s.rewind && !f.back) { f.back = true; w.press(false); w.rewind() }
    if (f.t > FILM.seconds) { filmRef.current = null; f.rec.stop() }
  }
  bind.current.after = (dt, canvas) => {
    const w = bind.current.world, g = w.g, k = Math.min(7, Math.floor(g + 1e-6)), f = g - k
    const cells = g > 7.35 ? '' : String(f > 0.6 && k < 7 ? 2 << k : 1 << k)
    const name = cells ? NAMES[Math.log2(+cells)] : g < END ? 'Opening' : 'Medusa'
    if (num.current) {
      if (num.current.textContent !== cells) num.current.textContent = cells
      if (what.current.textContent !== name) what.current.textContent = name
      // the numeral stretches like the cell does
      const p = g < 7 ? Math.sin(Math.min(1, f) * Math.PI) : 0
      num.current.style.fontVariationSettings = `"wdth" ${100 + p * 50}, "wght" ${240 + p * 420}`
    }
    sound.current.update(dt, w.effort, g >= END ? 0 : f, Math.max(0, Math.min(1, g - 7)))
    if (w.mode === 'back') setStage((s) => (s.k === k && !s.free ? s : { k: g > 7 ? 7 : k, free: false }))
    if (ring.current) {
      const m = mouse.current
      ring.current.style.transform = `translate(${m.x}px,${m.y}px) scale(${1 - w.effort * 0.22})`
      arc.current.style.strokeDashoffset = 151 * (1 - (g >= END ? 0 : f))
    }
    if (filmRef.current) filmRef.current.rec.frame(canvas, cells, cells && name)
  }

  const down = useCallback((e) => {
    if (e.button > 0 || filmRef.current) return
    stageEl.current.setPointerCapture?.(e.pointerId)
    move(e)
    sound.current.start()
    bind.current.world?.press(true)
  }, [])
  const up = useCallback(() => { if (!filmRef.current) bind.current.world?.press(false) }, [])
  const move = (e) => {
    const w = bind.current.world
    if (!w || filmRef.current) return
    mouse.current = { x: e.clientX, y: e.clientY }
    if (!w.pointerOn) w.jump = true
    w.pointer.set((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2)
    w.pointerOn = true; w.idle = 0
  }
  const leave = () => { const w = bind.current.world; if (w && !filmRef.current) { w.pointerOn = false; w.press(false) } }

  const record = async () => {
    const w = bind.current.world
    if (!w || filmRef.current) return
    sound.current.start()
    setFilm(true)
    bind.current.filming = true
    await document.fonts.load('240 300px "Anybody Variable"')
    await new Promise((r) => setTimeout(r, 900)) // let the canvas resize to 9:16
    w.g = 0; w.mode = 'grow'; w.hold = false; w.t = 0
    bind.current.event('egg')
    const rec = createFilm(sound.current)
    filmRef.current = { t: 0, rec }
    const file = await rec.done
    bind.current.filming = false
    setFilm(null)
    const a = document.createElement('a')
    a.href = URL.createObjectURL(file); a.download = file.name; a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 6e4)
  }

  useEffect(() => {
    const kd = (e) => {
      if (e.repeat || e.target.tagName === 'BUTTON') return
      if (e.code === 'Space') { e.preventDefault(); sound.current.start(); bind.current.world?.press(true) }
      if (e.code === 'KeyR' && !framed && !e.ctrlKey && !e.metaKey) record()
    }
    const ku = (e) => { if (e.code === 'Space' && !filmRef.current) bind.current.world?.press(false) }
    addEventListener('keydown', kd); addEventListener('keyup', ku); addEventListener('blur', up)
    return () => { removeEventListener('keydown', kd); removeEventListener('keyup', ku); removeEventListener('blur', up) }
  }, [])

  const scale = film ? Math.min(innerWidth / FILM.w, innerHeight / FILM.h) : 1
  const frame = film ? { width: FILM.w, height: FILM.h, left: (innerWidth - FILM.w * scale) / 2, top: 0, transform: `scale(${scale})` } : undefined

  return (
    <>
      <div
        ref={stageEl} className={film ? 'stage film' : 'stage'} style={frame} tabIndex={0}
        role="application" aria-label="An egg cell. Press and hold, or hold the space bar, to grow it into a jellyfish."
        onPointerDown={down} onPointerUp={up} onPointerCancel={up} onPointerMove={move} onPointerLeave={leave}
        onContextMenu={(e) => e.preventDefault()}
      >
        <Canvas
          dpr={film ? 1 : manual ? 1 : [1, 1.75]} resize={{ offsetSize: true, scroll: false }}
          gl={async (props) => {
            try {
              const r = new THREE.WebGPURenderer({ ...props, antialias: true, powerPreference: 'high-performance', forceWebGL: params.has('webgl') })
              await r.init()
              r.toneMapping = THREE.ACESFilmicToneMapping
              return r
            } catch (e) {
              setError('This needs WebGPU or WebGL 2. Try it in a current version of Chrome, Edge or Safari.')
              throw e
            }
          }}
        >
          <Life bind={bind} />
        </Canvas>
      </div>

      {!film && (
        <>
          <h1 className="name">Medusa</h1>
          <a className="by" href="https://studio.sudeeptobose.com" target="_blank" rel="noopener">by Sudeepto Bose, Really Tired Studios</a>
          <div className="bar">
            {stage.k > 0 && <button id="again" onClick={() => bind.current.world?.rewind()}>Back to one cell</button>}
            {!framed && <button id="film" onClick={record}>Film it</button>}
            <button id="sound" aria-pressed={muted} onClick={() => { sound.current.mute(!muted); setMuted(!muted) }}>{muted ? 'Sound off' : 'Sound on'}</button>
          </div>
          <div className="read" aria-live="polite" style={{ opacity: ready ? 1 : 0, transition: 'opacity 1.5s' }}>
            <span className="num" ref={num}>1</span>
            <p className="what" ref={what}>Egg</p>
            <p className="hint">{hint}</p>
          </div>
          <svg className="ring" ref={ring} viewBox="0 0 64 64" aria-hidden="true">
            <circle cx="32" cy="32" r="24" strokeWidth="1" opacity=".45" />
            <circle ref={arc} cx="32" cy="32" r="24" strokeWidth="3" strokeLinecap="round" strokeDasharray="151" strokeDashoffset="151" transform="rotate(-90 32 32)" />
          </svg>
        </>
      )}
      <div className="wait" style={{ opacity: ready && !error ? 0 : 1 }}><p>{error || 'Growing the first cell'}</p></div>
    </>
  )
}
