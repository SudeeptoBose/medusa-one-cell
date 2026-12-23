import * as THREE from 'three/webgpu'
import { Fn, uniform, texture3D, vec2, vec3, float, mix, smoothstep, exp, dot, sin, abs, pow, atan } from 'three/tsl'
import { createNoiseTexture } from './noise.js'

export const noiseTex = createNoiseTexture()
/** Sample the shared noise volume. Explicit LOD so it also works in vertex and compute stages. */
export const vol = (p) => texture3D(noiseTex, p, 0)

export const U = {
  time: uniform(0),
  aspect: uniform(1),
  sea: uniform(0), // 0 = inside the body, 1 = open water
  hold: uniform(0), // how hard the visitor is pressing, smoothed
  cursor: uniform(new THREE.Vector3(0, 0, 9)),
  cursorVel: uniform(new THREE.Vector3()),
  poke: uniform(0),
  rot: uniform(new THREE.Matrix3()), // world -> embryo space
  light: uniform(new THREE.Vector3(-0.42, 0.62, -0.66).normalize()),
  reveal: uniform(0),
}

export const hex = (c) => { const k = new THREE.Color(c); return vec3(k.r, k.g, k.b) }

/** The light the whole piece sits in. Cells and bell sample it too, which is what makes them look like lenses. */
export const backdrop = Fn(([uvIn]) => {
  const p = vec2(uvIn.x.sub(0.5).mul(U.aspect), float(0.5).sub(uvIn.y)).toVar()
  const t = U.time

  // warm: light coming through tissue
  const n = vol(vec3(p.mul(0.32), t.mul(0.006))).toVar()
  const n2 = vol(vec3(p.mul(0.17).add(n.r.mul(0.22)), t.mul(0.004).add(0.4)))
  const d = p.sub(vec2(-0.3, 0.26)).add(n.r.sub(0.5).mul(0.35))
  const g = exp(dot(d, d).mul(-2.6))
  const core = exp(dot(d, d).mul(-11))
  const fold = smoothstep(0.35, 0.65, n2.r)
  const vein = pow(float(1).sub(abs(n2.a.mul(0.3).add(n2.r).sub(0.62)).mul(5).clamp(0, 1)), 3)
  const warm = mix(hex('#17030a'), hex('#a8261a'), g.mul(fold.mul(0.55).add(0.5)))
    .add(hex('#ff8f4d').mul(core).mul(0.75))
    .sub(hex('#7a1020').mul(vein).mul(g).mul(0.55)).max(0)

  // sea: light coming down through water
  const h = p.y.add(0.5)
  const a = atan(p.x.sub(-0.25), float(1.15).sub(p.y))
  const shafts = vol(vec3(a.mul(0.9), t.mul(0.008), 0.3)).r.mul(vol(vec3(a.mul(2.1), t.mul(0.013), 0.7)).r)
  const top = smoothstep(-0.1, 1.25, h)
  const sea = mix(hex('#020d12'), hex('#0c4a4c'), top.mul(top))
    .add(hex('#5fc9b0').mul(pow(top, 3)).mul(shafts).mul(1.1))
    .add(hex('#1b6a63').mul(exp(dot(p.sub(vec2(-0.2, 0.42)), p.sub(vec2(-0.2, 0.42))).mul(-3))).mul(0.5))

  return mix(warm, sea, smoothstep(0, 1, U.sea))
})

/** Jellyfish pulse: fast squeeze, slow release. Same curve on CPU and GPU. */
export const pulseJS = (ph) => {
  const f = ph - Math.floor(ph)
  const s = (a, b, x) => { x = Math.min(1, Math.max(0, (x - a) / (b - a))); return x * x * (3 - 2 * x) }
  return s(0, 0.3, f) * (1 - s(0.3, 0.95, f))
}
export const pulse = Fn(([ph]) => {
  const f = ph.fract()
  return smoothstep(0, 0.3, f).mul(float(1).sub(smoothstep(0.3, 0.95, f)))
})
