# Medusa, from one cell

Press and hold to divide one egg cell into 128, then into a jellyfish that follows your pointer.

    npm install
    npm run dev      # http://localhost:5173
    npm run build    # one self-contained file: dist/index.html

**Controls:** hold (mouse, touch or space bar) to grow, click to light the medusa up, `R` or "Film it" to record a finished 1080x1920 clip.
Add `?webgl` to the address to force the WebGL 2 fallback.

| File | What it does |
| --- | --- |
| `src/world/embryo.js` | Cells: neighbour planes on the CPU, membrane in the vertex shader, ray-marched insides |
| `src/world/layouts.js` | Where every cell sits in every generation |
| `src/world/medusa.js` | Bell, tentacles, frilled arms, swimming and rope physics |
| `src/world/plankton.js` | 60,000 motes moved by a compute shader |
| `src/world/shared.js` | Backdrop light and shared uniforms |
| `src/world/World.js` | Timeline, camera, post-processing |
| `src/audio.js` | All sound, synthesised |
| `src/film.js` | The reel recorder and its autopilot script |
