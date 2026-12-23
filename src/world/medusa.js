import * as THREE from 'three/webgpu'
import {
  Fn, If, uniform, uniformArray, textureLoad, instanceIndex, attribute, cameraPosition, screenUV, modelWorldMatrix,
  varyingProperty, vec2, vec3, vec4, float, int, ivec2, mix, smoothstep, exp, dot, normalize, length,
  pow, abs, sin, cos, max, min, cross, dFdx, dFdy, floor, fract, mod,
} from 'three/tsl'
import { U, vol, hex, backdrop, pulse, pulseJS } from './shared.js'

const NODES = 26, TENT = 32, ARMS = 6, ROWS = TENT + ARMS
const TAU = Math.PI * 2
export const RB = 1.24 // the hollow ball of cells this grows out of
const A = 1.35 // adult bell radius

/** The bell as a function of angle and distance from the crown. m: 0 = closed ball, 1 = open bell. */
const bellJS = (th, s, m, ph, out) => {
  const c = pulseJS(ph - s * 0.16)
  const p0 = Math.PI * s, p1 = s * 1.78
  const r0 = RB * Math.sin(p0), y0 = RB * Math.cos(p0)
  const r1 = A * Math.pow(Math.max(Math.sin(p1), 0), 0.86) * (1 - 0.36 * c * Math.pow(s, 1.6) + 0.07 * (1 - c) * Math.pow(s, 5))
  const y1 = A * 0.8 * Math.cos(p1) * (1 + 0.16 * c) + 0.1
  const r = r0 + (r1 - r0) * m
  return out.set(Math.cos(th) * r, y0 + (y1 - y0) * m, Math.sin(th) * r)
}

export class Medusa {
  constructor() {
    this.m = uniform(0) // shape
    this.alpha = uniform(0)
    this.phase = uniform(0)
    this.flash = uniformArray([-99, -99, -99, -99], 'float')
    this.flashI = 0
    this.group = new THREE.Group()
    this.body = new THREE.Group()
    this.group.add(this.body)
    this.pos = this.body.position
    this.quat = this.body.quaternion
    this.vel = new THREE.Vector3()
    this.ph = 0
    this.rope = new Float32Array(NODES * ROWS * 4)
    this.prev = new Float32Array(NODES * ROWS * 3)
    this.tex = new THREE.DataTexture(this.rope, NODES, ROWS, THREE.RGBAFormat, THREE.FloatType)
    this.tex.minFilter = this.tex.magFilter = THREE.NearestFilter
    this.tex.needsUpdate = true
    this.v1 = new THREE.Vector3(); this.v2 = new THREE.Vector3(); this.up = new THREE.Vector3(); this.q = new THREE.Quaternion()

    const geo = new THREE.PlaneGeometry(1, 1, 256, 72)
    const bell = (scale, side, order, inner) => {
      const mesh = new THREE.Mesh(geo, this.bellMaterial(scale, side, inner))
      mesh.renderOrder = order
      mesh.frustumCulled = false
      this.body.add(mesh)
    }
    bell(1, THREE.BackSide, 20, false)
    bell(0.8, THREE.DoubleSide, 22, true)
    bell(1, THREE.FrontSide, 26, false)
    this.ribbons()
    this.seeded = false
  }

  /** Light that runs outward from the crown each time the visitor clicks. d: distance along the animal. */
  wave(d) {
    let sum = float(0)
    for (let i = 0; i < 4; i++) {
      const age = U.time.sub(this.flash.element(i))
      const x = d.sub(age.mul(2.3))
      sum = sum.add(exp(x.mul(x).mul(mix(26, 5, smoothstep(0, 0.4, x.negate())))).reciprocal().mul(exp(age.mul(-0.55))).mul(smoothstep(-0.01, 0.05, age)))
    }
    return sum
  }

  bellMaterial(scale, side, inner) {
    const vN = varyingProperty('vec3', inner ? 'vBiN' : 'vBoN')
    const vW = varyingProperty('vec3', inner ? 'vBiW' : 'vBoW')
    const vS = varyingProperty('vec3', inner ? 'vBiS' : 'vBoS')
    const vO = varyingProperty('vec3', inner ? 'vBiO' : 'vBoO')
    const shape = Fn(([th, s]) => {
      const c = pulse(this.phase.sub(s.mul(0.16)))
      const p0 = s.mul(Math.PI), p1 = s.mul(1.78)
      const r0 = p0.sin().mul(RB), y0 = p0.cos().mul(RB)
      const r1 = pow(max(p1.sin(), 0), 0.86).mul(A)
        .mul(float(1).sub(c.mul(0.36).mul(pow(s, 1.6))).add(float(1).sub(c).mul(0.07).mul(pow(s, 5))))
      const y1 = p1.cos().mul(A * 0.8).mul(c.mul(0.16).add(1)).add(0.1)
      const lap = pow(abs(sin(th.mul(16))), 0.55).mul(smoothstep(0.84, 1, s))
      const ridge = cos(th.mul(32)).mul(0.012).mul(smoothstep(0.35, 0.95, s))
      const dir = vec3(cos(th), 0, sin(th))
      const wob = vol(vec3(dir.x.mul(0.3), s.mul(0.5).add(U.time.mul(0.03)), dir.z.mul(0.3))).r.sub(0.5)
      const r = mix(r0, r1.add(ridge).add(wob.mul(0.16).mul(s)).add(lap.mul(0.03)), this.m)
      const y = mix(y0, y1.sub(lap.mul(0.13)).add(wob.mul(0.12)), this.m)
      return vec3(dir.x.mul(r), y, dir.z.mul(r)).mul(scale)
    })
    const m = new THREE.NodeMaterial()
    m.transparent = true; m.depthWrite = false; m.depthTest = false; m.side = side
    m.blending = THREE.CustomBlending; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor
    m.positionNode = Fn(() => {
      const u = attribute('uv')
      const th = u.x.mul(TAU).toVar(), s = u.y.mul(inner ? 0.86 : 1).toVar()
      const sc = max(s, 0.004)
      const p = shape(th, sc).toVar()
      const e = 0.006
      const a = shape(th.add(e), sc).sub(p), b = shape(th, sc.add(e)).sub(p)
      const n = normalize(cross(a, b).negate().add(p.mul(1e-7))).toVar()
      n.assign(n.mul(dot(n, p.add(vec3(0, 0.35, 0))).sign()))
      vN.assign(modelWorldMatrix.mul(vec4(n, 0)).xyz)
      vW.assign(modelWorldMatrix.mul(vec4(p, 1)).xyz)
      vS.assign(vec3(cos(th), sin(th), s))
      vO.assign(vec3(cos(th).mul(sin(s.mul(Math.PI))), cos(s.mul(Math.PI)), sin(th).mul(sin(s.mul(Math.PI)))))
      return p
    })()
    m.fragmentNode = Fn(() => {
      const V = normalize(cameraPosition.sub(vW)).toVar()
      const N = normalize(vN).toVar()
      const NoV = abs(dot(N, V)).toVar()
      const s = vS.z.toVar()
      const th = vS.y.atan(vS.x).toVar()
      const F = pow(float(1).sub(NoV), 2.6).toVar()
      const top = N.y.mul(0.5).add(0.5)
      const adult = smoothstep(0.35, 1, this.m).toVar()
      const cellsA = vol(vO.mul(0.55).add(0.13)).toVar()
      const cellsB = vol(vO.mul(1.7).add(0.4)).toVar()
      const wave = this.wave(s.mul(1.7))
      const col = vec3(0).toVar(), a = float(0).toVar()

      if (!inner) {
        // sixteen V-shaped stripes, like a compass jelly
        const q = fract(th.div(TAU).mul(16).add(0.5)).sub(0.5).abs().mul(2)
        const vee = abs(q.sub(smoothstep(0.42, 0.98, s).mul(0.62)))
        const n = cellsB.r.sub(0.5)
        const stripe = smoothstep(0.2, 0.06, vee.add(n.mul(0.22))).mul(smoothstep(0.4, 0.5, s)).toVar()
        const crown = smoothstep(0.15, 0.08, abs(s.sub(0.24)).add(n.mul(0.1))).mul(0.4)
        const freckle = smoothstep(0.24, 0.12, cellsB.g).mul(0.5).mul(smoothstep(0.98, 0.3, s))
        const pig = max(max(stripe, crown), freckle).mul(adult).toVar()
        const membrane = mix(smoothstep(0.16, 0.02, cellsA.b), smoothstep(0.14, 0.02, cellsB.b), adult).toVar()
        const canal = pow(abs(cos(th.mul(16))), 60).mul(smoothstep(0.1, 0.5, s)).mul(adult)
        const lip = smoothstep(0.88, 1, s).mul(adult)

        const flesh = mix(hex('#ff5a34'), hex('#ffb884'), top.mul(0.75).add(F.mul(0.4)))
        col.assign(flesh.mul(top.mul(top).mul(0.26).add(0.06)))
        col.addAssign(flesh.mul(F).mul(top.mul(1.25).add(0.3)))
        col.addAssign(hex('#ffc890').mul(membrane).mul(mix(0.5, 0.1, adult)))
        col.addAssign(hex('#ffe3bd').mul(canal).mul(0.22))
        col.addAssign(hex('#ffd9b0').mul(lip).mul(0.35))
        col.assign(mix(col, hex('#6e0a10').mul(top.mul(0.9).add(0.22)).add(hex('#ff6a3a').mul(F).mul(0.4)), pig.mul(0.92)))
        a.assign(float(0.12).add(F.mul(0.55)).add(pig.mul(0.5)).add(membrane.mul(mix(0.35, 0.05, adult))).add(lip.mul(0.2)))
        col.mulAssign(mix(0.55, 1, adult))
        const H = normalize(V.add(normalize(vec3(-0.4, 1, 0.55))))
        const nh = abs(dot(N, H))
        if (side === THREE.FrontSide) {
          const sp = pow(nh, 160).mul(1.1).add(pow(nh, 24).mul(0.09))
          col.addAssign(vec3(0.85, 1, 0.94).mul(sp))
          a.addAssign(sp.mul(0.5))
        } else a.mulAssign(0.75)
        col.addAssign(hex('#7dffe0').mul(wave).mul(membrane.mul(2.2).add(canal.mul(2)).add(F).add(0.22)))
        a.addAssign(wave.mul(0.2))
      } else {
        // underside: muscle rings and four horseshoe gonads
        const quad = fract(th.div(TAU).mul(4)).sub(0.5).mul(TAU / 4)
        const p = vec2(quad.mul(s.mul(1.5)), s.sub(0.36))
        const rr = length(p.mul(vec2(1, 1.05)))
        const n = cellsB.a.sub(0.5).mul(0.05).add(sin(p.y.atan(p.x).mul(22)).mul(0.012))
        const open = smoothstep(-0.02, 0.05, p.y.add(0.1).add(abs(p.x).mul(0.2)))
        const gon = smoothstep(0.05, 0.012, abs(rr.sub(0.15)).add(n)).mul(open).mul(adult).toVar()
        const rings = pow(abs(sin(s.mul(90).add(cellsA.r.mul(5)))), 3).mul(smoothstep(0.4, 0.75, s)).mul(adult)
        const beat = pulse(this.phase).mul(0.6).add(0.6)
        col.assign(hex('#ff8a55').mul(top.mul(0.22).add(F.mul(0.5)).add(rings.mul(0.12))))
        col.addAssign(hex('#ffc08a').mul(gon).mul(beat).mul(1.5))
        col.addAssign(hex('#ff5a30').mul(exp(pow(s.mul(3.6), 2).negate())).mul(beat).mul(0.8).mul(adult))
        a.assign(float(0.07).add(F.mul(0.28)).add(gon.mul(0.75)).add(rings.mul(0.05)))
        col.addAssign(hex('#7dffe0').mul(wave).mul(gon.add(rings.mul(0.3)).add(0.05)))
        a.mulAssign(smoothstep(0.2, 0.7, this.m)); col.mulAssign(smoothstep(0.2, 0.7, this.m))
      }
      const lens = backdrop(screenUV.add(vec2(N.x, N.y.negate()).mul(F).mul(0.16)))
      col.addAssign(lens.mul(a).mul(0.35))
      return vec4(col.mul(this.alpha), a.clamp(0, 1).mul(this.alpha))
    })()
    return m
  }

  ribbons() {
    const tex = this.tex
    const node = (x, row) => textureLoad(tex, ivec2(x.clamp(0, NODES - 1), row)).xyz
    // Catmull-Rom along the rope, plus its tangent
    const curve = (v, row) => {
      const x = v.mul(NODES - 1).clamp(0, NODES - 1.001).toVar()
      const i = int(floor(x)).toVar(), f = fract(x).toVar()
      const p0 = node(i.sub(1), row).toVar(), p1 = node(i, row).toVar(), p2 = node(i.add(1), row).toVar(), p3 = node(i.add(2), row).toVar()
      const c1 = p2.sub(p0).mul(0.5), c2 = p0.mul(2).sub(p1.mul(5)).add(p2.mul(4)).sub(p3).mul(0.5), c3 = p1.sub(p2).mul(3).add(p3).sub(p0).mul(0.5)
      const p = c3.mul(f).add(c2).mul(f).add(c1).mul(f).add(p1)
      const t = c3.mul(3).mul(f).add(c2.mul(2)).mul(f).add(c1).add(vec3(0, -1e-4, 0))
      return { p, t: normalize(t) }
    }
    const make = (geo, count, order, mat) => {
      const ig = new THREE.InstancedBufferGeometry()
      ig.index = geo.index; ig.setAttribute('position', geo.attributes.position); ig.setAttribute('uv', geo.attributes.uv)
      ig.instanceCount = count
      const mesh = new THREE.Mesh(ig, mat)
      mesh.frustumCulled = false; mesh.renderOrder = order
      this.group.add(mesh)
    }
    const base = () => {
      const m = new THREE.NodeMaterial()
      m.transparent = true; m.depthWrite = false; m.depthTest = false; m.side = THREE.DoubleSide
      m.blending = THREE.CustomBlending; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor
      return m
    }

    // tentacles: hair-thin, always facing the camera
    {
      const m = base()
      const vT = varyingProperty('vec4', 'vTent')
      m.positionNode = Fn(() => {
        const u = attribute('uv'), row = int(instanceIndex)
        const v = u.y
        const { p, t } = curve(v, row)
        const V = normalize(cameraPosition.sub(p))
        const w = mix(0.02, 0.0045, pow(v, 0.6)).mul(float(1).add(sin(v.mul(150)).mul(0.22)))
        vT.assign(vec4(u.x.sub(0.5).mul(2), v, float(row), 0))
        return p.add(normalize(cross(t, V)).mul(u.x.sub(0.5).mul(2)).mul(w))
      })()
      m.fragmentNode = Fn(() => {
        const x = vT.x, v = vT.y
        const round = float(1).sub(x.mul(x))
        const wave = this.wave(v.mul(4.2).add(1.6))
        const bead = pow(abs(sin(v.mul(150).add(vT.z))), 6)
        const col = mix(hex('#ff9a66'), hex('#8c1c1c'), smoothstep(0, 0.55, v)).mul(round.mul(0.7).add(0.15))
          .add(hex('#ffd9b0').mul(bead).mul(0.3))
          .add(hex('#7dffe0').mul(wave).mul(bead.mul(2.5).add(1)))
        const a = round.mul(0.75).mul(smoothstep(1, 0.7, v)).mul(this.alpha).mul(smoothstep(0.3, 0.7, this.m))
        return vec4(col.mul(a), a)
      })()
      make(new THREE.PlaneGeometry(1, 1, 2, 110), TENT, 18, m)
    }

    // oral arms: frilled curtains
    {
      const m = base()
      const vA = varyingProperty('vec4', 'vArm'), vW = varyingProperty('vec3', 'vArmW')
      m.positionNode = Fn(() => {
        const u = attribute('uv'), row = int(instanceIndex).add(TENT)
        const id = float(instanceIndex)
        const v = u.y, x = u.x.sub(0.5).mul(2)
        const { p, t } = curve(v, row)
        const tw = id.mul(TAU / ARMS).add(v.mul(3.4)).add(sin(U.time.mul(0.35).add(id)).mul(0.5))
        const ref = vec3(cos(tw), 0.05, sin(tw))
        const B = normalize(cross(t, ref)), C = cross(B, t)
        const env = smoothstep(0, 0.08, v).mul(pow(float(1).sub(v), 0.8))
        const w = env.mul(0.34).add(0.035)
        const ed = pow(abs(x), 1.6)
        const f1 = sin(v.mul(64).add(id.mul(2.1)).add(x.sign().mul(1.3)).sub(U.time.mul(1.1)))
        const f2 = sin(v.mul(151).add(id.mul(4.7)).sub(U.time.mul(1.7)))
        const n = vol(vec3(v.mul(1.6).sub(U.time.mul(0.04)), x.mul(0.2).add(id.mul(0.23)), 0.2)).r.sub(0.5)
        const fr = f1.mul(0.6).add(f2.mul(0.28)).add(n.mul(1.6)).mul(ed).mul(env.mul(0.7).add(0.3)).mul(smoothstep(0, 0.06, v)).mul(smoothstep(1, 0.75, v)).mul(smoothstep(0.4, 1, this.m)).mul(0.24)
        const q = p.add(B.mul(x).mul(w).mul(float(1).add(n.mul(0.9)))).add(C.mul(fr)).add(t.mul(f2.mul(ed).mul(0.03).mul(env)))
        vA.assign(vec4(x, v, id, f1))
        vW.assign(q)
        return q
      })()
      m.fragmentNode = Fn(() => {
        const N = normalize(cross(dFdx(vW), dFdy(vW)))
        const V = normalize(cameraPosition.sub(vW))
        const F = pow(float(1).sub(abs(dot(N, V))), 1.8)
        const x = abs(vA.x), v = vA.y
        const n = vol(vec3(v.mul(3), vA.x.mul(0.4), vA.z.mul(0.31))).toVar()
        const edge = smoothstep(0.8, 1, x)
        const vein = smoothstep(0.12, 0.02, n.b).mul(0.5)
        const spine = exp(x.mul(x).mul(-14))
        const wave = this.wave(v.mul(3.2).add(0.5))
        const col = mix(hex('#ff7d52'), hex('#ffe2c2'), F.mul(0.7).add(edge.mul(0.5)))
          .mul(F.mul(1.1).add(0.26).add(edge.mul(0.55)).add(vein.mul(0.4)))
          .add(hex('#ff4c2a').mul(spine).mul(0.28))
          .add(hex('#7dffe0').mul(wave).mul(edge.mul(1.8).add(vein.mul(2)).add(0.25)))
        const a = float(0.13).add(F.mul(0.42)).add(edge.mul(0.42)).add(spine.mul(0.3)).add(vein.mul(0.2)).clamp(0, 1)
          .mul(smoothstep(1, 0.8, v)).mul(this.alpha).mul(smoothstep(0.35, 0.8, this.m))
        return vec4(col.mul(a), a)
      })()
      make(new THREE.PlaneGeometry(1, 1, 18, 260), ARMS, 21, m)
    }
  }

  light(t) { this.flash.array[this.flashI] = t; this.flashI = (this.flashI + 1) % 4 }

  /** grow 0..1, target: where the pointer is, effort 0..1 */
  update(dt, t, grow, target, effort) {
    const ss = (a, b, x) => { x = Math.min(1, Math.max(0, (x - a) / (b - a))); return x * x * (3 - 2 * x) }
    this.group.visible = grow > 0.05
    this.alpha.value = ss(0.08, 0.34, grow)
    this.m.value = ss(0.22, 0.95, grow)
    if (!this.group.visible) {
      this.pos.set(0, 0, 0); this.quat.identity(); this.vel.set(0, 0, 0); this.ph = 0.95; this.seeded = false
      this.phase.value = this.ph
      return
    }
    const m = this.m.value, alive = ss(0.85, 1, grow)
    const before = pulseJS(this.ph)
    this.ph += dt * (0.42 + effort * 0.62) * (0.35 + 0.65 * m)
    this.phase.value = this.ph
    const squeeze = Math.max(0, pulseJS(this.ph) - before) / Math.max(dt, 1e-4)

    // steer, then push off on every squeeze
    const up = this.up.set(0, 1, 0).applyQuaternion(this.quat)
    const to = this.v1.copy(target).sub(this.pos)
    const far = to.length()
    const want = this.v2.copy(to).multiplyScalar(Math.min(1, far * 0.8) / (far || 1)).multiplyScalar(0.95)
    want.y += 0.62; want.z += 0.22; want.normalize().lerp(this.v1.set(0, 1, 0), 1 - alive).normalize()
    this.q.setFromUnitVectors(up, want)
    const id = this.idq || (this.idq = new THREE.Quaternion())
    this.quat.premultiply(id.identity().slerp(this.q, 1 - Math.exp(-dt * (0.9 + effort)))).normalize()
    this.quat.multiply(id.setFromAxisAngle(this.v1.set(0, 1, 0), dt * 0.05))
    up.set(0, 1, 0).applyQuaternion(this.quat)
    this.vel.addScaledVector(up, squeeze * dt * (0.75 + effort * 0.9) * alive * Math.min(1, 0.35 + far * 0.5))
    this.vel.y -= dt * 0.13 * alive
    to.copy(target).sub(this.pos)
    this.vel.addScaledVector(to, dt * 0.22 * alive)
    this.vel.multiplyScalar(Math.exp(-dt * 0.75))
    if (alive === 0) this.pos.multiplyScalar(Math.exp(-dt * 3))
    this.pos.addScaledVector(this.vel, dt)
    this.body.updateMatrixWorld(true)
    this.ropes(dt, t, m, squeeze)
  }

  ropes(dt, t, m, squeeze) {
    const R = this.rope, P = this.prev, a = this.v1, down = this.v2.set(0, -1, 0).applyQuaternion(this.quat)
    const h = Math.min(dt, 1 / 30), keep = Math.exp(-h * 3.4)
    for (let row = 0; row < ROWS; row++) {
      const arm = row >= TENT
      const id = arm ? row - TENT : row
      const th = arm ? (id / ARMS) * TAU : ((id + 0.5) / TENT) * TAU
      if (arm) a.set(Math.cos(th) * 0.17, 0.42 - 0.1 * pulseJS(this.ph), Math.sin(th) * 0.17)
      else bellJS(th, 0.985, m, this.ph, a)
      a.applyMatrix4(this.body.matrixWorld)
      const len = (arm ? 3.3 + (id % 3) * 0.75 : 3.8 + ((id * 7) % 5) * 0.62) * m * m + 0.02
      const seg = len / (NODES - 1)
      for (let i = 0; i < NODES; i++) {
        const o = (row * NODES + i) * 4, q = (row * NODES + i) * 3
        if (!this.seeded) {
          R[o] = P[q] = a.x + down.x * seg * i; R[o + 1] = P[q + 1] = a.y + down.y * seg * i; R[o + 2] = P[q + 2] = a.z + down.z * seg * i
          R[o + 3] = 1
        }
        if (i === 0) { P[q] = R[o]; P[q + 1] = R[o + 1]; P[q + 2] = R[o + 2]; R[o] = a.x; R[o + 1] = a.y; R[o + 2] = a.z; continue }
        const x = R[o], y = R[o + 1], z = R[o + 2], v = i / NODES
        // slow current, different for every rope but smooth in space
        const cx = Math.sin(y * 1.1 + t * 0.6 + id * 0.35) + 0.5 * Math.sin(z * 2.3 - t * 0.9 + id)
        const cz = Math.cos(y * 0.9 - t * 0.5 + id * 0.5) + 0.5 * Math.sin(x * 2.1 + t * 0.8 + id * 1.7)
        const s = (arm ? 0.42 : 0.6) * (0.25 + v), wake = squeeze * Math.exp(-i * 0.22) * 0.5
        // stiff near the root, so it leaves the bell cleanly, then hands over to gravity
        const lead = 1.1 + 9 * Math.exp(-i * 0.55) + wake
        const ax = cx * s + down.x * lead, ay = -0.95 + down.y * lead, az = cz * s + down.z * lead
        let nx = x + (x - P[q]) * keep + ax * h * h, ny = y + (y - P[q + 1]) * keep + ay * h * h, nz = z + (z - P[q + 2]) * keep + az * h * h
        P[q] = x; P[q + 1] = y; P[q + 2] = z
        // keep the segment length, root to tip, so it never stretches
        const dx = nx - R[o - 4], dy = ny - R[o - 3], dz = nz - R[o - 2]
        const k = seg / (Math.hypot(dx, dy, dz) || 1)
        const px = nx, py = ny, pz = nz
        nx = R[o - 4] + dx * k; ny = R[o - 3] + dy * k; nz = R[o - 2] + dz * k
        // hand the correction back to the parent node, otherwise the rope whips
        if (i > 1) { P[q - 3] += (nx - px) * 0.88; P[q - 2] += (ny - py) * 0.88; P[q - 1] += (nz - pz) * 0.88 }
        R[o] = nx; R[o + 1] = ny; R[o + 2] = nz
      }
    }
    this.seeded = true
    this.tex.needsUpdate = true
  }
}
