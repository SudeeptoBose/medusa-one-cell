import * as THREE from 'three/webgpu'

// One tileable 3D texture feeds every material, so shaders sample instead of computing noise.
// R: soft fbm · G: cell distance (Worley F1) · B: Worley F2-F1 (membranes) · A: fine fbm
const S = 48

function hashGrid(n, seed) {
  const out = new Float32Array(n * n * n * 3)
  let a = seed
  for (let i = 0; i < out.length; i++) {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    out[i] = ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return out
}

function valueNoise(grid, n, x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z)
  let fx = x - xi, fy = y - yi, fz = z - zi
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); fz = fz * fz * (3 - 2 * fz)
  const g = (i, j, k) => grid[(((k % n) * n + (j % n)) * n + (i % n)) * 3]
  const l = (a, b, t) => a + (b - a) * t
  return l(
    l(l(g(xi, yi, zi), g(xi + 1, yi, zi), fx), l(g(xi, yi + 1, zi), g(xi + 1, yi + 1, zi), fx), fy),
    l(l(g(xi, yi, zi + 1), g(xi + 1, yi, zi + 1), fx), l(g(xi, yi + 1, zi + 1), g(xi + 1, yi + 1, zi + 1), fx), fy),
    fz,
  )
}

export function createNoiseTexture() {
  const data = new Uint8Array(S * S * S * 4)
  const g3 = hashGrid(3, 11), g6 = hashGrid(6, 12), g12 = hashGrid(12, 13), g24 = hashGrid(24, 14)
  const W = 6, pts = hashGrid(W, 99)
  let o = 0
  for (let z = 0; z < S; z++) for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, w = z / S
    const a = valueNoise(g3, 3, u * 3, v * 3, w * 3)
    const b = valueNoise(g6, 6, u * 6, v * 6, w * 6)
    const c = valueNoise(g12, 12, u * 12, v * 12, w * 12)
    const d = valueNoise(g24, 24, u * 24, v * 24, w * 24)
    const cx = Math.floor(u * W), cy = Math.floor(v * W), cz = Math.floor(w * W)
    let f1 = 9, f2 = 9
    for (let k = -1; k < 2; k++) for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) {
      const p = ((((cz + k + W) % W) * W + ((cy + j + W) % W)) * W + ((cx + i + W) % W)) * 3
      const dx = cx + i + pts[p] - u * W, dy = cy + j + pts[p + 1] - v * W, dz = cz + k + pts[p + 2] - w * W
      const q = dx * dx + dy * dy + dz * dz
      if (q < f1) { f2 = f1; f1 = q } else if (q < f2) f2 = q
    }
    f1 = Math.sqrt(f1); f2 = Math.sqrt(f2)
    data[o++] = 255 * (a * 0.55 + b * 0.3 + c * 0.15)
    data[o++] = 255 * Math.min(1, f1)
    data[o++] = 255 * Math.min(1, f2 - f1)
    data[o++] = 255 * (c * 0.5 + d * 0.5)
  }
  const t = new THREE.Data3DTexture(data, S, S, S)
  t.format = THREE.RGBAFormat
  t.minFilter = t.magFilter = THREE.LinearFilter
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping
  t.unpackAlignment = 1
  t.needsUpdate = true
  return t
}
