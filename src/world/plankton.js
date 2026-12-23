import * as THREE from 'three/webgpu'
import {
  Fn, instancedArray, instanceIndex, hash, uniform, vec3, vec4, float, mix, smoothstep, exp, dot, normalize, length,
  sin, cos, max, min, abs, uv, cameraPosition, mod, pow, positionWorld,
} from 'three/tsl'
import { U, hex } from './shared.js'

const BOX = new THREE.Vector3(15, 11, 9)

/** Drifting motes, moved on the GPU. They part around the animal and light up when the pointer stirs them. */
export class Plankton {
  constructor(renderer, count) {
    this.renderer = renderer
    this.center = uniform(new THREE.Vector3())
    this.bodyVel = uniform(new THREE.Vector3())
    this.bodyR = uniform(1.2)
    this.focus = uniform(9)
    this.dt = uniform(0.016)
    const pos = instancedArray(count, 'vec4') // w: how excited it is
    const vel = instancedArray(count, 'vec4') // w: random

    this.init = Fn(() => {
      const i = instanceIndex
      pos.element(i).assign(vec4(vec3(hash(i), hash(i.add(77777)), hash(i.add(155555))).sub(0.5).mul(vec3(BOX.x, BOX.y, BOX.z)), 0))
      vel.element(i).assign(vec4(0, 0, 0, hash(i.add(999983))))
    })().compute(count)

    this.step = Fn(() => {
      const pn = pos.element(instanceIndex), vn = vel.element(instanceIndex)
      const p = pn.xyz.toVar(), v = vn.xyz.toVar(), ex = pn.w.toVar(), rnd = vn.w.toVar()
      const t = U.time.mul(0.23), dt = this.dt
      const q = p.mul(0.75).add(rnd.mul(0.6))
      const flow = vec3(
        sin(q.y.mul(1.3).add(t)).add(cos(q.z.mul(1.1).sub(t.mul(1.3)))),
        sin(q.z.mul(1.2).add(t.mul(0.8))).add(cos(q.x.mul(1.4).add(t))),
        sin(q.x.mul(1.1).sub(t)).add(cos(q.y.mul(1.2).add(t.mul(1.1)))),
      ).mul(0.085).add(vec3(0, mix(0.02, -0.07, U.sea), 0))
      // pointer: drags water along with it
      const c = p.sub(U.cursor).toVar()
      const near = exp(dot(c.mul(vec3(1, 1, 0.45)), c.mul(vec3(1, 1, 0.45))).mul(-2.4)).toVar()
      const speed = length(U.cursorVel).toVar()
      flow.addAssign(U.cursorVel.mul(near).mul(0.55))
      flow.addAssign(normalize(c.add(1e-3)).mul(near).mul(min(speed, 4)).mul(0.55))
      // body: water flows around it, and is drawn in while the visitor holds
      const b = p.sub(this.center).toVar()
      const bl = length(b).add(1e-3).toVar()
      const shell = exp(max(bl.sub(this.bodyR), 0).mul(-2.2))
      flow.addAssign(b.div(bl).mul(smoothstep(this.bodyR.mul(1.7), this.bodyR.mul(0.5), bl)).mul(0.5))
      flow.addAssign(this.bodyVel.mul(shell).mul(0.6))
      flow.subAssign(b.div(bl).mul(U.hold).mul(float(1).sub(U.sea)).mul(smoothstep(6, 1.8, bl)).mul(smoothstep(1.2, 1.9, bl)).mul(0.9))
      v.addAssign(flow.sub(v).mul(float(1).sub(exp(dt.mul(-3.2)))))
      p.addAssign(v.mul(dt))
      ex.assign(max(ex.mul(exp(dt.mul(-1.15))), near.mul(smoothstep(0.6, 3.5, speed))))
      const box = vec3(BOX.x, BOX.y, BOX.z)
      p.assign(mod(p.add(box.mul(0.5)), box).sub(box.mul(0.5)))
      pn.assign(vec4(p, ex)); vn.assign(vec4(v, rnd))
    })().compute(count)

    const m = new THREE.SpriteNodeMaterial()
    m.transparent = true; m.depthWrite = false; m.depthTest = false; m.blending = THREE.AdditiveBlending
    const P = pos.toAttribute(), Q = vel.toAttribute()
    m.positionNode = P.xyz
    const away = length(P.xyz.sub(cameraPosition)).sub(this.focus)
    const blur = smoothstep(0.6, 5, abs(away)).add(smoothstep(-2, -6, away).mul(2.4)).toVar()
    const size = mix(0.007, 0.019, pow(Q.w, 5)).mul(float(1).add(blur.mul(3.4))).mul(P.w.mul(0.9).add(1))
    m.scaleNode = size
    m.colorNode = Fn(() => {
      const d = length(uv().sub(0.5)).mul(2)
      const soft = mix(smoothstep(1, 0, d), smoothstep(1, 0.72, d).mul(0.55).add(smoothstep(1, 0.86, d).mul(smoothstep(0.7, 0.9, d)).mul(0.4)), smoothstep(0.3, 1.2, blur))
      const base = mix(hex('#ff9a5e'), hex('#9fd8c6'), U.sea).mul(mix(0.5, 0.62, U.sea))
      const twinkle = sin(U.time.mul(1.4).add(Q.w.mul(90))).mul(0.35).add(0.65)
      const hot = mix(hex('#ffd49a'), hex('#5dffd6'), U.sea)
      const c = base.mul(twinkle).div(blur.mul(blur).mul(7).add(1)).add(hot.mul(P.w).mul(3.2).div(blur.mul(3).add(1)))
      return vec4(c.mul(soft).mul(U.reveal), 1)
    })()
    this.mesh = new THREE.Sprite(m)
    this.mesh.count = count
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 30
    renderer.compute(this.init)
  }

  update(dt) { this.dt.value = dt; this.renderer.compute(this.step) }
}
