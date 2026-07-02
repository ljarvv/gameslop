# Slopling sprite art brief — prompt for an image-generating LLM

Hand this to ChatGPT (or any image-gen LLM) to produce the Slopling pose sprites.

**Before you paste it:**
1. **Upload `src/assets/slopling/slopling-idle@4.png`** to the chat as the
   reference image — this is what keeps every pose looking like the *same*
   character. Without it, the character will drift.
2. Ask for **one pose first** (`loading`) to validate dimensions, transparency,
   and character match before generating the rest.
3. Expect to verify/clean up: image models often miss exact transparency, exact
   pixel dimensions, or registration. If a sheet is close but off, a quick pass in
   Aseprite/Piskel fixes it. If the model can only give individual frames, that's
   fine — they can be assembled into a strip afterwards.

---

## THE PROMPT (copy everything below this line)

You are a pixel-art sprite artist producing game-style sprite sheets for a web
app's mascot. Follow this spec EXACTLY — correct dimensions, transparency, and
character consistency matter more than artistic flair. Do not add anything not
asked for.

### The character — "the Slopling"
The Slopling is the mascot of a playful, grimy retro-arcade website for tiny
browser games. **I have uploaded the canonical reference image,
`slopling-idle@4.png` — a 4-frame idle sprite strip. That image is the single
source of truth for what the Slopling looks like:** its colour, shape,
proportions, eyes, outline, and pixel chunkiness. In every pose you create, keep
him the EXACT same character and the exact same pixel density — change ONLY the
pose, expression, and props described below. Do not redesign, restyle, smooth,
re-colour, or "improve" him, and do not add finer detail or higher resolution
than the reference.

### Hard technical specs (apply to EVERY file)
- True pixel art: hard-edged pixels, NO anti-aliasing, NO gradients, NO blur, NO
  soft/drop shadows, NO glow.
- **Frame size: exactly 128 × 128 px, square.**
- **Sprite strip: a single horizontal row of frames, left → right. Total canvas =
  (number of frames × 128) wide × 128 tall.** Frames sit edge-to-edge with NO
  gaps, padding, borders, gridlines, frame numbers, captions, or any text
  anywhere in the image.
- **Transparent background (PNG alpha).** No baked background, no checkerboard. If
  your tool cannot output true transparency, instead place the art on a single
  flat solid magenta `#FF00FF` background and tell me you did so, so I can remove
  it.
- **Registration (critical): the Slopling sits on the SAME invisible floor line
  and the SAME horizontal centre in every frame of every pose, with the same
  headroom at the top.** He must not jump, grow, shrink, or drift between frames
  or between poses — only the described motion changes. These sprites are swapped
  at runtime, so any misalignment makes him visibly teleport.
- Palette: use ONLY the colours already present in the reference image. Keep
  lighting and palette consistent across all poses.

### Deliverables — produce these sprite sheets
For each: the exact filename, the frame count, and what he is doing. Animate each
as a clean seamless LOOP unless noted. All hard specs above always apply.

1. `slopling-loading@4.png` — 4 frames (512×128). Busy "working" loop: the
   Slopling stirring/bubbling a pot of slop — bubbles rise and pop with a slight
   body wobble. Reads as "loading."
2. `slopling-empty.png` — 1 frame (128×128). A shrug / glancing around an empty
   counter — "nobody's here yet"; a little forlorn but cute.
3. `slopling-404.png` — 1 frame (128×128). The Slopling melted into a puddle with
   one eye peeking up — "lost / broken."
4. `slopling-locked.png` — 1 frame (128×128). Peeking out from behind a barrier,
   or holding up a key — "members only / private."
5. `slopling-oops.png` — 1 frame (128×128). Flustered: a spilled food tray at his
   feet and a sweat-drop — "something went wrong."
6. `slopling-serve@6.png` — 6 frames (768×128). Triumphant celebration: he proudly
   presents a tray of food and does a little jump-cheer with arms up. The biggest,
   most joyful pose.
7. `slopling-wave@4.png` — 4 frames (512×128). A friendly welcoming wave — "come
   on in." (Optional — produce last.)

### Process
1. FIRST generate ONLY `slopling-loading@4.png` and show it to me so we confirm
   the character match, transparency, exact dimensions, and registration BEFORE
   doing the rest.
2. After I approve, generate the remaining files one at a time, each as its own
   downloadable PNG.

### Self-check before sending each file
- [ ] Same character as the reference (colour, shape, eyes, outline, pixel size)?
- [ ] Exact dimensions: (frames × 128) wide × 128 tall?
- [ ] Transparent background (or flagged magenta fallback)?
- [ ] Hard pixels — no blur, gradients, or anti-aliasing?
- [ ] Same floor baseline, horizontal centre, and headroom in every frame?
- [ ] No text, numbers, borders, gridlines, or padding in the image?
- [ ] Only the reference's colours?

If any check fails, fix it before sending. If a constraint is impossible in your
tool, tell me exactly which one and what you did instead.
