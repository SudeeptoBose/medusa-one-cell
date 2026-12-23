import * as THREE from 'three/webgpu'
import {
  Fn, pass, screenUV, vec2, vec3, vec4, float, mix, smoothstep, dot, pow, length, normalize, normalLocal, positionLocal,
  cameraPosition, positionWorld, normalWorld, uniform, fract, sin, abs, exp,
} from 'three/tsl'
import { bloom } from 'three/addons/tsl/display/BloomNode.js'
import { U, hex, backdrop, vol } from './shared.js'
import { Embryo } from './embryo.js'
import { Medusa } from './medusa.js'
import { Plankton } from './plankton.js'
import { GENS } from './layouts.js'

export const END = GENS + 1
const PACE = [2.1, 1.7, 1.4, 1.15, 0.95, 0.85, 0.95, 5.2] // seconds of holding per step
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x))
const ss = (a, b, x) => { x = clamp((x - a) / (b - a)); return x * x * (3 - 2 * x) }

export class World {
  constructor(renderer, scene, camera, emit) {
    this.renderer = renderer; this.scene = scene; this.camera = camera; this.emit = emit
    this.warm = 2; this.t = 0; this.g = 0; this.hold = false; this.effort = 0; this.mode = 'grow'; this.pulled = false
    this.pointer = new THREE.Vector2(0, 0); this.pointerOn = false; this.idle = 9
    this.cursor = new THREE.Vector3(0, 0, 0); this.cursorVel = new THREE.Vector3(); this.last = new THREE.Vector3()
    this.target = new THREE.Vector3(); this.look = new THREE.Vector3(); this.shake = 0
    this.ray = new THREE.Ray(); this.tmp = new THREE.Vector3()
    this.calm = matchMedia('(prefers-reduced-motion: reduce)').matches
    this.drift = this.calm ? 0.25 : 1

    scene.backgroundNode = vec4(backdrop(screenUV).mul(U.reveal), 1)
    this.embryo = new Embryo()
    this.medusa = new Medusa()
    const gpu = renderer.backend.isWebGPUBackend
    this.plankton = new Plankton(renderer, gpu ? 60000 : 14000)
    this.coat = this.makeCoat()
    scene.add(this.embryo.group, this.medusa.group, this.plankton.mesh, this.coat)

    camera.fov = 30; camera.near = 0.1; camera.far = 100; camera.position.set(0, 0, 8); camera.updateProjectionMatrix()

    const pipe = new THREE.RenderPipeline(renderer)
    const p = pass(scene, camera)
    const tex = p.getTextureNode()
    this.grain = uniform(0.035)
    this.kick = uniform(0)
    const uvc = screenUV
    const c = uvc.sub(0.5)
    const ab = c.mul(dot(c, c)).mul(this.kick.mul(0.05).add(0.012))
    const sharp = vec3(tex.sample(uvc.sub(ab)).r, tex.sample(uvc).g, tex.sample(uvc.add(ab)).b)
    this.bloom = bloom(tex, 0.42, 0.75, 0.62)
    const vig = smoothstep(1.05, 0.25, length(c.mul(vec2(1, 1.1))).mul(1.25))
    const g = fract(sin(dot(uvc.mul(vec2(1271, 911)).add(U.time.fract().mul(17)), vec2(12.9898, 78.233))).mul(43758.5453)).sub(0.5)
    pipe.outputNode = vec4(sharp.add(this.bloom.rgb).mul(mix(0.45, 1, vig)).mul(g.mul(this.grain).mul(2).add(1)).add(g.mul(0.004)), 1)
    this.pipe = pipe
  }

  /** The jelly coat around an egg. It thins out and lets go before the animal forms. */
  makeCoat() {
    const m = new THREE.NodeMaterial()
    m.transparent = true; m.depthWrite = false; m.depthTest = false
    m.blending = THREE.CustomBlending; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor
    this.coatA = uniform(1)
    const wob = vol(positionLocal.mul(0.16).add(vec3(0, U.time.mul(0.02), 0))).r.sub(0.5)
    m.positionNode = positionLocal.mul(float(1).add(wob.mul(0.16)))
    m.fragmentNode = Fn(() => {
      const V = normalize(cameraPosition.sub(positionWorld)), N = normalize(normalWorld)
      const nv = abs(dot(N, V))
      const n = vol(positionWorld.mul(0.5)).a
      const wall = smoothstep(0.02, 0.16, nv).mul(smoothstep(0.52, 0.24, nv))
      const line = smoothstep(0.1, 0.2, nv).mul(smoothstep(0.3, 0.2, nv))
      const lit = pow(dot(N, U.light).mul(0.5).add(0.5), 1.5).mul(1.4).add(0.16)
      const sp = pow(dot(N, normalize(V.add(normalize(vec3(-0.5, 0.9, 0.65))))).clamp(0, 1), 300).mul(0.9)
      const a = wall.mul(0.16).add(line.mul(0.16)).add(sp).mul(n.mul(0.6).add(0.7)).mul(this.coatA)
      return vec4(hex('#ffb27c').mul(lit).add(vec3(sp)).mul(a), a.mul(0.6))
    })()
    const mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(1.6, 40), m)
    mesh.renderOrder = 14; mesh.frustumCulled = false
    return mesh
  }

  press(on) {
    if (this.mode === 'back') return
    if (on && this.g >= END) { this.medusa.light(this.t); this.kick.value = 0.7; this.emit('flash') }
    this.hold = on
  }

  /** Everything folds back into the egg. */
  rewind() { if (this.g > 0) { this.mode = 'back'; this.hold = false; this.emit('rewind') } }

  grow(dt) {
    const g0 = this.g
    if (this.mode === 'back') {
      // the bell closes slowly, then the cells merge faster and faster
      this.g = Math.max(0, this.g - dt * (this.g > GENS ? 0.55 : 3.2))
      if (this.g === 0) { this.mode = 'grow'; this.emit('egg') }
    } else if (this.g < END) {
      const k = Math.min(GENS, Math.floor(this.g)), f = this.g - k
      if (this.hold) { this.g = Math.min(END, this.g + dt / PACE[k]); this.pulled = false }
      else if (f > 0) {
        const past = f > 0.55
        this.g = past ? Math.min(k + 1, this.g + dt / PACE[k]) : Math.max(k, this.g - (dt / PACE[k]) * 1.5)
        if (!past && f > 0.12 && !this.pulled) { this.pulled = true; this.emit('early') }
      }
      const k1 = Math.floor(this.g + 1e-9)
      if (k1 > k) {
        if (k1 < END) { this.kick.value = 1; this.emit('divide', k1) }
        else { this.mode = 'free'; this.hold = false; this.medusa.light(this.t); this.kick.value = 1; this.emit('free') }
      }
      if (g0 < GENS + 0.02 && this.g >= GENS + 0.02 && g0 <= this.g) this.emit('unfold')
    }
  }

  update(dt) {
    dt = Math.min(dt, 1 / 20)
    this.t += dt
    const t = this.t
    this.grow(dt)
    const g = this.g, late = clamp(g - GENS)
    this.effort += ((this.hold ? 1 : 0) - this.effort) * (1 - Math.exp(-dt * (this.hold ? 4 : 6)))
    this.kick.value *= Math.exp(-dt * 2.6)
    U.time.value = t
    U.reveal.value = ss(0, 2.2, t)
    U.hold.value = this.effort
    U.sea.value = ss(0.02, 0.85, late)

    // camera: pull back as the animal opens, and sway with the pointer
    const cam = this.camera, narrow = Math.max(1, 0.92 / cam.aspect)
    const z = THREE.MathUtils.lerp((7.1 - Math.min(g, 1) * 0.25) - this.effort * 0.35 * (1 - late), 12.9, ss(0.1, 1, late)) * Math.pow(narrow, THREE.MathUtils.lerp(0.88, 0.5, late))
    const px = this.pointer.x * this.drift, py = this.pointer.y * this.drift
    const free = ss(0.6, 1, late)
    this.tmp.set(px * 0.5 + this.medusa.pos.x * 0.3 * free, py * 0.35 + (this.medusa.pos.y * 0.35 - 1.0) * free, z)
    cam.position.lerp(this.tmp, 1 - Math.exp(-dt * 2.2))
    this.look.lerp(this.tmp.set(this.medusa.pos.x * 0.3 * free, (this.medusa.pos.y * 0.35 - 1.1) * free, 0), 1 - Math.exp(-dt * 2.2))
    cam.lookAt(this.look)
    cam.updateMatrixWorld()
    U.aspect.value = cam.aspect

    // pointer in the world: on the near face of the embryo, or on the medusa's plane
    this.idle += dt
    this.ray.origin.copy(cam.position)
    this.ray.direction.set(this.pointer.x, this.pointer.y, 0.5).unproject(cam).sub(cam.position).normalize()
    const plane = THREE.MathUtils.lerp(0.75, 0, late)
    this.cursor.copy(this.ray.direction).multiplyScalar((plane - cam.position.z) / this.ray.direction.z).add(cam.position)
    const v = this.tmp.copy(this.cursor).sub(this.last).divideScalar(Math.max(dt, 1e-3))
    if (!this.pointerOn || this.jump) { v.set(0, 0, 0); this.jump = false }
    this.last.copy(this.cursor)
    this.cursorVel.lerp(v.clampLength(0, 9), 1 - Math.exp(-dt * 11))
    U.cursor.value.copy(this.pointerOn ? this.cursor : this.tmp.set(0, 0, 40))
    U.cursorVel.value.copy(this.cursorVel)
    U.poke.value += ((this.pointerOn && late === 0 ? 1 : 0) - U.poke.value) * (1 - Math.exp(-dt * 5))

    // the embryo dissolves into the bell's skin
    this.embryo.alpha.value = 1 - ss(0.14, 0.42, late)
    this.embryo.scale = 1 + ss(0, 0.3, late) * 0.05
    this.embryo.update(dt, t, Math.min(g, GENS), cam, this.cursor, this.pointerOn && late === 0, this.cursorVel)
    this.coatA.value = 1 - ss(5.2, 7, g)
    this.coat.visible = this.coatA.value > 0.01
    this.coat.scale.setScalar(1 + ss(5.2, 7, g) * 0.35 - this.effort * 0.02)

    // when nobody is steering, it wanders
    if (this.pointerOn && this.idle < 5) this.target.copy(this.cursor)
    else this.target.set(Math.sin(t * 0.21) * 2.1, 0.5 + Math.sin(t * 0.33) * 0.9, Math.sin(t * 0.17) * 0.6)
    const hw = Math.tan(THREE.MathUtils.degToRad(15)) * cam.position.z
    this.target.x = clamp(this.target.x, -hw * cam.aspect * 0.72, hw * cam.aspect * 0.72)
    this.target.y = clamp(this.target.y, -1.7, 2.1)
    this.medusa.update(dt, t, late, this.target, this.effort)

    const pl = this.plankton
    pl.center.value.copy(this.medusa.pos); pl.bodyVel.value.copy(this.medusa.vel)
    pl.bodyR.value = THREE.MathUtils.lerp(1.15, 1.35, late)
    pl.focus.value = cam.position.z
    pl.update(dt)
  }

  render() {
    // draw everything once behind the loading text, so no shader compiles mid-growth
    if (this.warm > 0) {
      this.warm--
      this.medusa.group.visible = true
      this.embryo.lods.forEach((m) => { m.visible = true })
    }
    this.pipe.render()
  }
}
