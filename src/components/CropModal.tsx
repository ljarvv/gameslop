import { useEffect, useRef, useState } from 'react'

// On-screen crop viewport (16:10, matching the thumbnail box) and the exported
// image size (2× for crispness). The creator drags / zooms the uploaded image to
// frame it; we draw the visible region to a 16:10 webp.
const BOX_W = 480
const BOX_H = 300
const OUT_W = 960
const OUT_H = 600

/**
 * Crop an uploaded image to the 16:10 thumbnail shape. The image is positioned in
 * a clipped box at a chosen zoom + pan (always covering the box — no gaps), and on
 * confirm the visible region is rendered to a webp Blob. Pure DOM/canvas, no deps.
 */
export function CropModal({
  src,
  onCancel,
  onConfirm,
}: {
  /** Any image source — an uploaded file's data URL OR a captured-frame data URL.
   *  Both the upload and "capture current frame" paths frame their image here. */
  src: string
  onCancel: () => void
  onConfirm: (blob: Blob) => void
}) {
  const [img, setImg] = useState<HTMLImageElement | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // z = box-pixels per natural-pixel; (ox,oy) = pan offset from centred, in box px.
  const [z, setZ] = useState(1)
  const [ox, setOx] = useState(0)
  const [oy, setOy] = useState(0)
  const coverZRef = useRef(1)
  const drag = useRef<{ x: number; y: number } | null>(null)

  // Load the image source; start at "cover" zoom, centred.
  useEffect(() => {
    const im = new Image()
    im.onload = () => {
      const coverZ = Math.max(BOX_W / im.naturalWidth, BOX_H / im.naturalHeight)
      coverZRef.current = coverZ
      setZ(coverZ)
      setOx(0)
      setOy(0)
      setImg(im)
    }
    im.onerror = () => setErr("Couldn't read that image. Try a PNG or JPG.")
    im.src = src
  }, [src])

  // Keep the box fully covered: clamp the pan to the slack at the current zoom.
  const clamp = (val: number, max: number) => Math.max(-max, Math.min(max, val))
  const apply = (nz: number, nox: number, noy: number) => {
    if (!img) return
    const slackX = Math.max(0, (img.naturalWidth * nz - BOX_W) / 2)
    const slackY = Math.max(0, (img.naturalHeight * nz - BOX_H) / 2)
    setZ(nz)
    setOx(clamp(nox, slackX))
    setOy(clamp(noy, slackY))
  }

  const onPointerDown = (e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { x: e.clientX, y: e.clientY }
  }
  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag.current) return
    const dx = e.clientX - drag.current.x
    const dy = e.clientY - drag.current.y
    drag.current = { x: e.clientX, y: e.clientY }
    apply(z, ox + dx, oy + dy)
  }
  const onPointerUp = () => {
    drag.current = null
  }

  const confirm = () => {
    if (!img) return
    setBusy(true)
    try {
      // Box→natural mapping: the box top-left sits at this point in the image.
      const dispLeft = BOX_W / 2 + ox - (img.naturalWidth * z) / 2
      const dispTop = BOX_H / 2 + oy - (img.naturalHeight * z) / 2
      const sx = -dispLeft / z
      const sy = -dispTop / z
      const sw = BOX_W / z
      const sh = BOX_H / z
      const c = document.createElement('canvas')
      c.width = OUT_W
      c.height = OUT_H
      const ctx = c.getContext('2d')
      if (!ctx) throw new Error('no ctx')
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, OUT_W, OUT_H)
      c.toBlob(
        (blob) => {
          setBusy(false)
          if (blob) onConfirm(blob)
          else setErr("Couldn't process that image. Try another.")
        },
        'image/webp',
        0.85,
      )
    } catch {
      setBusy(false)
      setErr("Couldn't process that image. Try another.")
    }
  }

  const dispLeft = img ? BOX_W / 2 + ox - (img.naturalWidth * z) / 2 : 0
  const dispTop = img ? BOX_H / 2 + oy - (img.naturalHeight * z) / 2 : 0
  const minM = 1
  const maxM = 4

  return (
    <div className="crop-overlay" role="dialog" aria-modal="true" aria-label="Crop thumbnail">
      <div className="crop-modal">
        <h3 className="crop-modal__title">Frame your thumbnail</h3>
        <p className="field-hint" style={{ marginTop: 0 }}>
          Drag to reposition, slide to zoom. The shaded area is what shows.
        </p>

        {err && <div className="auth-error">{err}</div>}

        <div
          className="crop-box"
          style={{ width: BOX_W, height: BOX_H }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          {img && (
            <img
              className="crop-box__img"
              src={img.src}
              alt=""
              draggable={false}
              style={{
                width: img.naturalWidth * z,
                height: img.naturalHeight * z,
                left: dispLeft,
                top: dispTop,
              }}
            />
          )}
        </div>

        <label className="crop-zoom">
          <span aria-hidden="true">－</span>
          <input
            type="range"
            min={minM}
            max={maxM}
            step={0.01}
            value={z / coverZRef.current}
            onChange={(e) => apply(coverZRef.current * parseFloat(e.target.value), ox, oy)}
            aria-label="Zoom"
          />
          <span aria-hidden="true">＋</span>
        </label>

        <div className="crop-modal__actions">
          <button type="button" className="btn btn--serve" onClick={confirm} disabled={!img || busy}>
            {busy ? 'Saving…' : 'Use this'}
          </button>
          <button type="button" className="btn btn--ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  )
}
