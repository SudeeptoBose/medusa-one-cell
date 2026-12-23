import * as THREE from 'three/webgpu'
import {
  Fn, Loop, If, uniform, textureLoad, instanceIndex, positionLocal, normalLocal, cameraPosition, screenUV,
  varyingProperty, vec2, vec3, vec4, float, int, ivec2, mix, smoothstep, exp, log, dot, normalize, length, sqrt,
  pow, abs, sin, cos, max, min, refract, cross, atan, step,
} from 'three/tsl'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { U, vol, hex, backdrop } from './shared.js'
import { buildLayouts, GENS, radiusOf } from './layouts.js'

const MAX = 128, HEAD = 5, PLANES = 14, W = HEAD + PLANES
const smoother = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * x * (x * (x * 6 - 15) + 10) }

/**
 * Each cell is a sphere cut by the planes it shares with its neighbours. The CPU finds the planes,
 * the vertex shader presses the membrane against them, and the fragment shader marches the inside.
 */
export class Embryo {
  constructor() {
    this.layouts = buildLayouts()
    this.data = new Float32Array(W * MAX * 4)
    this.tex = new THREE.DataTexture(this.data, W, MAX, THREE.RGBAFormat, THREE.FloatType)
    this.tex.minFilter = this.tex.magFilter = THREE.NearestFilter
    this.pos = new Float32Array(MAX * 3) // world
    this.rad = new Float32Array(MAX)
    this.prog = new Float32Array(MAX)
    this.off = new Float32Array(MAX * 3)
    this.vel = new Float32Array(MAX * 3)
    this.seeds = Float32Array.from({ length: MAX }, (_, i) => ((i * 0.61803) % 1))
    this.quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.15, -0.3, 0.1))
    this.spin = new THREE.Vector3(0, 0.16, 0)
    this.alpha = uniform(1)
    this.scale = 1
    this.steps = uniform(12, 'int')
    this.edge = uniform(0.02) // half a mesh edge, in radians
    this.count = 1
    this.gen = 0
    this.group = new THREE.Group()
    const mat = this.material()
    this.lods = [48, 22, 11].map((d) => {
      let g = new THREE.IcosahedronGeometry(1, d)
      g.deleteAttribute('uv'); g.deleteAttribute('normal')
      g = mergeVertices(g, 1e-5)
      const ig = new THREE.InstancedBufferGeometry()
      ig.index = g.index
      ig.setAttribute('position', g.attributes.position)
      ig.setAttribute('normal', g.attributes.position)
      ig.instanceCount = 1
      const m = new THREE.Mesh(ig, mat)
      m.frustumCulled = false
      m.renderOrder = 10
      this.group.add(m)
      return m
    })
    this.tmp = new THREE.Vector3()
    this.order = Array.from({ length: MAX }, (_, i) => i)
    this.inv = new THREE.Quaternion()
    this.m4 = new THREE.Matrix4()
  }

  material() {
    const tex = this.tex
    const get = (x, row) => textureLoad(tex, ivec2(int(x), int(row)))
    const vP = varyingProperty('vec3', 'vCellP')
    const vN = varyingProperty('vec3', 'vCellN')
    const vRow = varyingProperty('float', 'vCellRow')

    const m = new THREE.NodeMaterial()
    m.transparent = true
    m.depthWrite = false
    m.depthTest = false
    m.side = THREE.FrontSide
    m.blending = THREE.CustomBlending
    m.blendSrc = THREE.OneFactor
    m.blendDst = THREE.OneMinusSrcAlphaFactor

    m.positionNode = Fn(() => {
      const row = int(instanceIndex)
      const a = get(0, row).toVar(), b = get(1, row).toVar(), c = get(2, row).toVar(), e = get(4, row).toVar()
      const r = a.w, o = c.xyz
      const d = normalize(positionLocal).toVar()
      const ed = U.rot.mul(d)
      const w1 = vol(ed.mul(0.21).add(c.w.mul(7.3)).add(vec3(0, U.time.mul(0.03), 0))).r.sub(0.5)
      const w2 = vol(ed.mul(0.55).add(c.w).add(vec3(U.time.mul(0.22), 0, 0))).r.sub(0.5).mul(U.hold)
      const R = r.mul(float(1).add(w1.mul(0.14)).add(w2.mul(0.07)))
      // while a cell splits, slide the nearest ring of vertices onto the crease so its edge is clean, not toothed
      If(b.w.lessThan(0.9995).and(e.z.lessThan(R.mul(0.97))), () => {
        const h = e.z.sub(dot(o, b.xyz))
        const crease = h.div(sqrt(h.mul(h).add(R.mul(R)).sub(e.z.mul(e.z))))
        const x = dot(d, b.xyz)
        If(abs(x.sub(crease)).lessThan(this.edge.mul(sqrt(float(1).sub(crease.mul(crease))))), () => {
          d.assign(b.xyz.mul(crease).add(normalize(d.sub(b.xyz.mul(x))).mul(sqrt(max(float(1).sub(crease.mul(crease)), 0)))))
        })
      })
      const od = dot(o, d)
      const s0 = od.negate().add(sqrt(max(od.mul(od).sub(dot(o, o)).add(R.mul(R)), 1e-5))).toVar()
      const k = mix(46, 11, smoothstep(0.15, 0.9, b.w)).div(r).toVar()
      const sum = float(1).toVar()
      const n = normalize(o.add(d.mul(s0))).toVar()
      Loop({ start: int(0), end: int(e.x), type: 'int', condition: '<' }, ({ i }) => {
        const pl = get(i.add(HEAD), row)
        const den = dot(pl.xyz, d)
        If(den.greaterThan(0.02), () => {
          const s = max(pl.w.sub(dot(pl.xyz, o)), 0).div(den)
          const w = exp(min(s0.sub(s).mul(k), 60))
          sum.addAssign(w)
          n.addAssign(pl.xyz.mul(w))
        })
      })
      const s = max(s0.sub(log(sum).div(k)), 0)
      const p = o.add(d.mul(s)).toVar()
      n.assign(normalize(n.div(sum)))
      const world = a.xyz.add(p)
      const q = world.sub(U.cursor)
      const dent = exp(dot(q, q).mul(-7)).mul(U.poke).mul(0.2)
      p.subAssign(n.mul(dent))
      vP.assign(p)
      vN.assign(n)
      vRow.assign(float(row).add(0.5))
      return a.xyz.add(p)
    })()

    m.fragmentNode = Fn(() => {
      const row = int(vRow)
      const a = get(0, row).toVar(), b = get(1, row).toVar(), c = get(2, row).toVar()
      const nu = get(3, row).toVar(), e = get(4, row).toVar()
      const r = a.w.toVar(), axis = b.xyz
      // while twins are still one sphere, shade them as one and keep the shared face invisible
      const open = e.z.div(r.mul(0.62)).clamp(0, 1).toVar()
      const twin = step(b.w, 0.9995)
      const seam = twin.mul(float(1).sub(smoothstep(0.1, 1, open))).toVar()
      const face = smoothstep(0.03, 0.005, abs(dot(vP, axis).sub(e.z)).div(r)).mul(seam)
      const N = normalize(mix(normalize(vN), normalize(vP.add(axis.mul(1e-4))), seam)).toVar()
      const V = normalize(cameraPosition.sub(a.xyz.add(vP))).toVar()
      const NoV = dot(N, V).clamp(0, 1).toVar()
      const rd = normalize(mix(refract(V.negate(), N, float(0.86)), V.negate(), face)).toVar()

      // where the ray leaves the cell again
      const pd = dot(vP, rd)
      const tEnd = max(pd.negate().add(sqrt(max(pd.mul(pd).sub(dot(vP, vP)).add(r.mul(r)), 0))), 0).toVar()
      const Ne = normalize(vP.add(rd.mul(tEnd))).toVar()
      Loop({ start: int(0), end: int(e.x), type: 'int', condition: '<' }, ({ i }) => {
        const pl = get(i.add(HEAD), row)
        const den = dot(pl.xyz, rd)
        If(den.greaterThan(0.01), () => {
          const s = max(pl.w.sub(dot(pl.xyz, vP)), 0).div(den)
          If(s.lessThan(tEnd), () => { tEnd.assign(s); Ne.assign(pl.xyz) })
        })
      })
      const T = tEnd.div(r).toVar()

      // march the cytoplasm
      const L = U.light
      const seed = c.w
      const mito = e.w.toVar()
      const sepH = e.z // distance to the shared face
      const steps = this.steps
      const ds = tEnd.div(float(steps)).toVar()
      const dn = ds.div(r)
      const jitter = vol(vec3(screenUV.mul(23.7), U.time.mul(0.7).fract())).a
      const glow = vec3(0).toVar()
      const through = float(1).toVar()
      const up = normalize(cross(axis, vec3(0.31, 0.2, 0.93))), side = cross(axis, up)
      Loop({ start: int(0), end: int(steps), type: 'int', condition: '<' }, ({ i }) => {
        const q = vP.add(rd.mul(ds.mul(float(i).add(jitter)))).toVar()
        const qe = U.rot.mul(q)
        const flow = vec3(0, U.time.mul(0.012), 0)
        const n = vol(qe.mul(0.62).add(seed.mul(3.1)).add(flow)).toVar()
        const fine = vol(qe.mul(1.7).add(seed).sub(flow))
        const ql = dot(q, L)
        const lit = exp(max(ql.negate().add(sqrt(max(ql.mul(ql).sub(dot(q, q)).add(r.mul(r)), 0))), 0).div(r).mul(-2.1)).toVar()
        const edge = length(q).div(r)

        // granules and vacuoles
        const gran = smoothstep(0.5, 0.78, fine.a).mul(1.5).add(smoothstep(0.42, 0.72, n.r))
        const vac = smoothstep(0.34, 0.2, n.g)
        const dens = float(0.38).add(gran.mul(0.95)).sub(vac.mul(0.55)).max(0.05).mul(smoothstep(1.02, 0.86, edge).mul(0.75).add(0.25)).toVar()
        const col = mix(hex('#c81a16'), hex('#ff9c58'), smoothstep(0.05, 0.75, lit)).mul(lit.mul(1.75).add(0.07)).mul(dens).toVar()
        col.addAssign(hex('#ffe2b0').mul(smoothstep(0.62, 0.8, fine.a)).mul(lit).mul(1.5))

        // nucleus
        const qn = q.sub(nu.xyz)
        const nd = length(qn).div(r)
        const nr = float(0.3)
        const inside = smoothstep(nr, nr.mul(0.86), nd).mul(nu.w).toVar()
        const wall = exp(pow(nd.sub(nr).mul(34), 2).negate()).mul(nu.w)
        const lolus = smoothstep(0.12, 0.07, length(qn.sub(vec3(0.07, 0.05, 0.02).mul(r))).div(r)).mul(nu.w)
        const chroma = vol(qe.mul(2.4).add(seed.mul(5))).r
        col.assign(mix(col, hex('#ffcf9a').mul(lit.mul(1.5).add(0.35)).mul(chroma.mul(1.1).add(0.25)), inside.mul(0.85)))
        col.addAssign(hex('#fff0d8').mul(wall).mul(lit.mul(1.5).add(0.35)))
        col.addAssign(hex('#ff5a3a').mul(lolus).mul(2.2))
        dens.addAssign(inside.mul(0.5).add(wall.mul(0.6)).add(lolus.mul(1.5)))

        // mitosis: spindle fibres and chromosomes pulling apart
        If(mito.greaterThan(0.01), () => {
          const x = dot(q, axis)
          const pole = float(0.5).mul(r)
          const u = sepH.sub(x).div(sepH.add(pole)).toVar()
          const rad = q.sub(axis.mul(x))
          const rr = length(rad).div(r).toVar()
          const ang = atan(dot(rad, up), dot(rad, side))
          const prof = sqrt(max(float(1).sub(u), 0)).mul(0.44)
          const fibre = pow(abs(cos(ang.mul(7).add(seed.mul(6)))), 5).mul(smoothstep(prof, prof.mul(0.55), rr)).mul(smoothstep(1.05, 0.85, u))
          const travel = smoothstep(0.25, 0.75, b.w).mul(0.74).add(0.03)
          const clump = vol(rad.div(r).mul(1.35).add(seed)).a
          const plate = exp(pow(u.sub(travel).mul(9), 2).negate()).mul(smoothstep(0.34, 0.2, rr)).mul(smoothstep(0.36, 0.6, clump)).mul(smoothstep(0.1, 0.34, b.w))
          const star = exp(pow(length(q.add(axis.mul(pole))).div(r).mul(8), 2).negate())
          col.addAssign(hex('#ffc98a').mul(fibre).mul(mito).mul(1.5))
          col.addAssign(hex('#fff3dc').mul(plate).mul(mito).mul(9))
          col.addAssign(hex('#ffe0b0').mul(star).mul(mito).mul(2.4))
          dens.addAssign(plate.mul(mito).mul(4))
        })

        glow.addAssign(col.mul(through).mul(dn).mul(1.3))
        through.mulAssign(exp(dens.mul(0.95).add(0.42).mul(dn).negate()))
      })

      // the backdrop, bent through the cell
      const bent = backdrop(screenUV.add(vec2(rd.x.add(V.x), rd.y.add(V.y).negate()).mul(T).mul(0.42)))
      const tint = exp(vec3(0.25, 1.15, 1.5).mul(T).mul(-0.55))
      // alpha is exactly what the march absorbed, so two halves composite to the same thing as one whole
      const body = float(1).sub(through).toVar()

      // membrane
      // slivers of the shared face that point away from the viewer must not light up as rim
      const away = seam.mul(smoothstep(0.02, -0.03, dot(N, V)))
      const F = pow(float(1).sub(NoV), 3.2).mul(float(1).sub(max(face, away))).toVar()
      const Fe = pow(float(1).sub(abs(dot(rd, Ne))), 3).mul(0.35).mul(float(1).sub(seam))
      const back = pow(dot(N, L).mul(0.5).add(0.5), 2)
      const rim = mix(hex('#ff6a3c').mul(0.5), hex('#ffe9cf').mul(1.9), back)
      const cool = hex('#8fd8d0').mul(smoothstep(0.2, 0.9, dot(N, normalize(vec3(0.75, -0.35, 0.4))))).mul(0.55)
      const H = normalize(V.add(normalize(vec3(-0.5, 0.9, 0.65))))
      const nh = dot(N, H).clamp(0, 1)
      const spec = pow(nh, 420).mul(5).add(pow(nh, 46).mul(0.1)).mul(float(1).sub(face))

      const alpha = body.add(F.mul(0.6)).add(spec).clamp(0, 1).mul(this.alpha).toVar()
      const col = bent.mul(tint).mul(through).mul(body).mul(1.3)
        .add(glow)
        .add(rim.add(cool).mul(F))
        .add(rim.mul(Fe))
        .add(vec3(1, 0.94, 0.86).mul(spec))
        .add(hex('#ffb27a').mul(e.y).mul(F.mul(2).add(0.3)))
      return vec4(col.mul(this.alpha), alpha)
    })()
    return m
  }

  /** g in [0, GENS]: whole part is the generation, the fraction is how far the next division has gone. */
  update(dt, t, g, cam, cursor, cursorOn, cursorVel) {
    const k = Math.min(GENS, Math.floor(g + 1e-6)), f = Math.min(1, Math.max(0, g - k))
    const splitting = f > 1e-4 && k < GENS
    const n = splitting ? 2 << k : 1 << k
    const P0 = this.layouts[splitting ? k : Math.max(0, k)], P1 = splitting ? this.layouts[k + 1] : P0

    // hand springs over when the cell count changes
    if (n !== this.count) {
      const o = this.off.slice(), v = this.vel.slice(), up = n > this.count
      for (let i = 0; i < n; i++) {
        const s = up ? i >> Math.round(Math.log2(n / this.count)) : i << Math.round(Math.log2(this.count / n))
        for (let c = 0; c < 3; c++) { this.off[i * 3 + c] = o[s * 3 + c]; this.vel[i * 3 + c] = v[s * 3 + c] }
      }
      this.count = n
    }

    // spin, nudged by the pointer
    const tx = 0.03 - (cursorOn ? cursorVel.y * 0.12 : 0), ty = 0.16 + (cursorOn ? cursorVel.x * 0.12 : 0)
    this.spin.x += (tx - this.spin.x) * Math.min(1, dt * 2)
    this.spin.y += (ty - this.spin.y) * Math.min(1, dt * 2)
    const w = this.spin.length()
    if (w > 1e-5) {
      this.quat.premultiply(this.inv.setFromAxisAngle(this.tmp.copy(this.spin).divideScalar(w), w * dt)).normalize()
    }
    this.inv.copy(this.quat).invert()
    U.rot.value.setFromMatrix4(this.m4.makeRotationFromQuaternion(this.inv))

    const S = this.scale, r0 = radiusOf(k), r1 = splitting ? radiusOf(k + 1) : r0
    const ray = this.tmp
    for (let i = 0; i < n; i++) {
      const lag = splitting ? this.seeds[i >> 1] * Math.min(0.42, k * 0.12) : 0
      const p = splitting ? Math.min(1, Math.max(0, (f - lag) / (1 - lag * 1))) : 1
      const e = splitting ? smoother((p - 0.16) / 0.84) : 1
      this.prog[i] = splitting ? p : 1
      const a = splitting ? i >> 1 : i
      ray.set(
        P0[a * 3] + (P1[i * 3] - P0[a * 3]) * e,
        P0[a * 3 + 1] + (P1[i * 3 + 1] - P0[a * 3 + 1]) * e,
        P0[a * 3 + 2] + (P1[i * 3 + 2] - P0[a * 3 + 2]) * e,
      ).applyQuaternion(this.quat).multiplyScalar(S)
      this.rad[i] = (r0 + (r1 - r0) * e) * S * (1 + 0.012 * Math.sin(t * 1.7 + (splitting ? a : i) * 1.3))

      // springs
      const j = i * 3
      let fx = -46 * this.off[j], fy = -46 * this.off[j + 1], fz = -46 * this.off[j + 2]
      if (cursorOn) {
        const dx = ray.x + this.off[j] - cursor.x, dy = ray.y + this.off[j + 1] - cursor.y, dz = (ray.z - cursor.z) * 0.5
        const d2 = dx * dx + dy * dy + dz * dz
        const push = Math.exp(-d2 * 3.2) * (5 + Math.min(18, Math.hypot(cursorVel.x, cursorVel.y) * 5)) * (k > 0 ? 1 : 0.4)
        const d = Math.sqrt(d2) + 0.15
        fx += (dx / d) * push; fy += (dy / d) * push; fz -= push * 0.5
      }
      const damp = Math.exp(-dt * 4.2)
      this.vel[j] = (this.vel[j] + fx * dt) * damp
      this.vel[j + 1] = (this.vel[j + 1] + fy * dt) * damp
      this.vel[j + 2] = (this.vel[j + 2] + fz * dt) * damp
      this.off[j] += this.vel[j] * dt; this.off[j + 1] += this.vel[j + 1] * dt; this.off[j + 2] += this.vel[j + 2] * dt
      this.pos[j] = ray.x + this.off[j]; this.pos[j + 1] = ray.y + this.off[j + 1]; this.pos[j + 2] = ray.z + this.off[j + 2]
    }
    // twins that have barely split share their springs, so the seam stays shut
    if (splitting) for (let i = 0; i < n; i += 2) {
      const h = 1 - smoother(this.prog[i] * 1.4)
      for (let c = 0; c < 3; c++) {
        const a = i * 3 + c, b = a + 3, m = (this.off[a] + this.off[b]) / 2
        this.off[a] += (m - this.off[a]) * h; this.off[b] += (m - this.off[b]) * h
      }
    }

    // draw order: far to near
    const cp = cam.position, dist = (i) => (this.pos[i * 3] - cp.x) ** 2 + (this.pos[i * 3 + 1] - cp.y) ** 2 + (this.pos[i * 3 + 2] - cp.z) ** 2
    const ord = this.order.slice(0, n).map((_, i) => i)
    const D = ord.map(dist)
    ord.sort((a, b) => D[b] - D[a])

    const ax = this.tmp, d = this.data
    for (let row = 0; row < n; row++) {
      const i = ord[row], j = i * 3, r = this.rad[i], p = this.prog[i]
      let o = row * W * 4
      const twin = splitting ? i ^ 1 : -1
      let half = r
      ax.set(1, 0, 0)
      if (splitting) {
        ax.set(P1[twin * 3] - P1[i * 3], P1[twin * 3 + 1] - P1[i * 3 + 1], P1[twin * 3 + 2] - P1[i * 3 + 2]).normalize().applyQuaternion(this.quat)
        half = Math.max(0, (this.pos[twin * 3] - this.pos[j]) * ax.x + (this.pos[twin * 3 + 1] - this.pos[j + 1]) * ax.y + (this.pos[twin * 3 + 2] - this.pos[j + 2]) * ax.z) / 2
      }
      const open = Math.min(1, half / (r * 0.75)) // 0 while the twins are still one sphere
      const back = splitting ? 0.42 * r * (1 - open) : 0
      const mito = splitting ? smoother(p / 0.2) * (1 - smoother((p - 0.72) / 0.28)) : 0
      const nuc = splitting ? 1 - smoother(p / 0.18) + smoother((p - 0.78) / 0.22) : 1
      const nb = splitting ? (p < 0.5 ? half : 0) : 0 // the parent nucleus sits on the shared face
      d[o] = this.pos[j]; d[o + 1] = this.pos[j + 1]; d[o + 2] = this.pos[j + 2]; d[o + 3] = r
      d[o + 4] = ax.x; d[o + 5] = ax.y; d[o + 6] = ax.z; d[o + 7] = splitting ? Math.max(p * 0.999, 0.0001) : 1
      d[o + 8] = -ax.x * back; d[o + 9] = -ax.y * back; d[o + 10] = -ax.z * back
      // twins start with the parent's noise and drift to their own
      d[o + 11] = splitting ? this.seeds[i >> 1] + (this.seeds[i] - this.seeds[i >> 1]) * smoother(p) : this.seeds[i]
      d[o + 12] = ax.x * nb; d[o + 13] = ax.y * nb; d[o + 14] = ax.z * nb; d[o + 15] = nuc
      let cnt = 0
      const pl = o + HEAD * 4
      if (twin >= 0) {
        d[pl] = ax.x; d[pl + 1] = ax.y; d[pl + 2] = ax.z; d[pl + 3] = half
        cnt = 1
      }
      const near = []
      for (let q = 0; q < n; q++) {
        if (q === i || q === twin) continue
        const dx = this.pos[q * 3] - this.pos[j], dy = this.pos[q * 3 + 1] - this.pos[j + 1], dz = this.pos[q * 3 + 2] - this.pos[j + 2]
        const l = Math.hypot(dx, dy, dz)
        if (l >= r + this.rad[q] || l < 1e-4) continue
        near.push([(l * l + r * r - this.rad[q] ** 2) / (2 * l), dx / l, dy / l, dz / l])
      }
      near.sort((a, b) => a[0] - b[0])
      for (const h of near) {
        if (cnt >= PLANES) break
        const z = pl + cnt * 4
        d[z] = h[1]; d[z + 1] = h[2]; d[z + 2] = h[3]; d[z + 3] = Math.max(h[0], r * 0.1)
        cnt++
      }
      d[o + 16] = cnt
      d[o + 17] = splitting ? Math.max(0, 1 - Math.abs(p - 0.92) / 0.12) * 0.35 : 0 // a flash as they part
      d[o + 18] = half
      d[o + 19] = mito
    }
    this.tex.needsUpdate = true

    const lod = n <= 4 ? 0 : n <= 16 ? 1 : 2
    this.edge.value = [0.02, 0.042, 0.08][lod]
    this.lods.forEach((m, i) => { m.visible = i === lod && this.alpha.value > 0.002; m.geometry.instanceCount = n })
    this.steps.value = n <= 2 ? 18 : n <= 8 ? 12 : n <= 32 ? 7 : 5
    this.live = splitting && f > 0.6 ? n : 1 << k
  }
}
