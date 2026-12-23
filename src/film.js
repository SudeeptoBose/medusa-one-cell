// Films a finished 1080x1920 clip in the browser: autopilot, sound and the counter baked in.
export const FILM = { w: 1080, h: 1920, seconds: 30 }

export function createFilm(sound, label) {
  const cv = document.createElement('canvas')
  cv.width = FILM.w; cv.height = FILM.h
  const x = cv.getContext('2d')
  const stream = cv.captureStream(60)
  let tap
  if (sound.ctx) {
    tap = sound.ctx.createMediaStreamDestination()
    sound.out.connect(tap)
    stream.addTrack(tap.stream.getAudioTracks()[0])
  }
  const type = ['video/mp4;codecs=avc1.640033,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m))
  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 16e6 })
  const parts = []
  rec.ondataavailable = (e) => e.data.size && parts.push(e.data)
  const done = new Promise((r) => (rec.onstop = () => {
    if (tap) sound.out.disconnect(tap)
    r(new File(parts, 'medusa-reel.' + (type.includes('mp4') ? 'mp4' : 'webm'), { type: type.split(';')[0] }))
  }))
  rec.start(500)
  return {
    done,
    stop: () => rec.stop(),
    frame(gl, big, small) {
      x.drawImage(gl, 0, 0, FILM.w, FILM.h)
      x.fillStyle = '#ffe9d2'
      if (big) { x.font = '240 300px "Anybody Variable"'; x.fillText(big, 60, 1400) }
      if (small) { x.font = '620 46px "Anybody Variable"'; x.fillText(small, 76, 1480) }
    },
  }
}

/** Autopilot: what the pointer and the press do at each second of the clip. */
export function script(t) {
  const hold = (t > 1.4 && t < 17.2) || (t > 23.2 && t < 24.6)
  let x = Math.sin(t * 0.7) * 0.25, y = Math.cos(t * 0.5) * 0.15
  if (t > 17) { const u = t - 17; x = Math.sin(u * 0.62) * 0.62; y = 0.12 + Math.sin(u * 0.9) * 0.34 }
  return { hold, tap: [20.4, 21.6].some((a) => Math.abs(t - a) < 0.03), rewind: t > 25.2, x, y }
}
