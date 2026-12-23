// Where every cell sits in every generation, solved once at load.
// Child 2i and 2i+1 always come from parent i, so growth can run forwards and backwards.
export const GENS = 7
export const radiusOf = (k) => Math.pow(2, -k / 3)
const SHELL = { 6: 0.93, 7: 1.04 }

let seed = 7
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }

export function buildLayouts() {
  const out = [new Float32Array(3)]
  for (let k = 1; k <= GENS; k++) {
    const prev = out[k - 1], n = 1 << k, r = radiusOf(k), P = new Float32Array(n * 3)
    for (let i = 0; i < n / 2; i++) {
      let ax
      if (k === 1) ax = [1, 0.22, 0]
      else if (k === 2) ax = i ? [0.1, 0.55, 1] : [-0.1, 1, -0.45]
      else {
        const p = prev.subarray(i * 3, i * 3 + 3), q = [rnd() - 0.5, rnd() - 0.5, rnd() - 0.5]
        ax = [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]]
      }
      const l = Math.hypot(...ax) || 1
      for (let c = 0; c < 3; c++) {
        P[i * 6 + c] = prev[i * 3 + c] - (ax[c] / l) * r * 0.6
        P[i * 6 + 3 + c] = prev[i * 3 + c] + (ax[c] / l) * r * 0.6
      }
    }
    const want = r * (k < 3 ? 1.5 : 1.62), shell = SHELL[k]
    for (let it = 0; it < 260; it++) {
      for (let i = 0; i < n; i++) {
        const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2]
        const s = shell ? 1 + (shell / (Math.hypot(x, y, z) || 1) - 1) * 0.5 : it < 200 ? 0.985 : 1
        P[i * 3] *= s; P[i * 3 + 1] *= s; P[i * 3 + 2] *= s
      }
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
        const dx = P[j * 3] - P[i * 3], dy = P[j * 3 + 1] - P[i * 3 + 1], dz = P[j * 3 + 2] - P[i * 3 + 2]
        const d = Math.hypot(dx, dy, dz) || 1e-4
        if (d < want) {
          const m = ((want - d) / d) * 0.4
          P[i * 3] -= dx * m; P[i * 3 + 1] -= dy * m; P[i * 3 + 2] -= dz * m
          P[j * 3] += dx * m; P[j * 3 + 1] += dy * m; P[j * 3 + 2] += dz * m
        }
      }
    }
    out.push(P)
  }
  return out
}
