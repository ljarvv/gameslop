# Framing-engine test corpus

Seven self-contained HTML games, one per path through the framing engine. Each is a
single file (inline HTML/CSS/JS, vanilla, no storage/network) so it pastes straight into
GameSlop's **Paste code** tab.

## How to test each one
1. New draft → **Paste code** → paste a file's contents.
2. In **Display**: note the caption, whether **Fit to screen** is on, and the shape chips.
3. **Fullscreen-test it** (the one-line diagnostic): does it fill, or sit small?
4. Toggle **Fit to screen**, cycle **Shape** (Widescreen/Portrait), and on a phone **rotate**.

> Raw is the default only after migration `00033_intervention_default_raw.sql` is applied.
> Until then new drafts come up with Fit on (cabinet) — so to test the *Raw* column below,
> untick Fit.

Caption note: a game shows the "Responsive/Fixed/Best fit" caption only in **Fit/cabinet**
mode (Raw skips detection). The ⚠ below flags the known "DOM game mislabeled Responsive" bug.

| # | File | Path it verifies | Expected in GameSlop |
|---|------|------------------|----------------------|
| 1 | `01-responsive-canvas.html` | **fluid** — the gold standard | Caption **Responsive**; Auto = **Widescreen**; **Raw** fills perfectly and fullscreen fills/reveals; **Fit** magnifies congruently; fills Portrait too. No levers needed. |
| 2 | `02-fixed-canvas.html` | **fixed** canvas (720×540 = 4:3) | Caption **Fixed size**; Auto = **Best fit** (4:3); **Raw** sits at native size → small with a border in fullscreen; **Fit** scales it up to fill; letterboxed if forced Widescreen/Portrait. |
| 3 | `03-dom-square.html` | **dom** / page, ~square | Caption **Responsive ⚠** (the mislabel — it's really best-fit); Auto = **Best fit**; **Raw** shows as built; letterboxed if forced Widescreen/Portrait. This is the elden-mog-town2 case. |
| 4 | `04-orientation-adaptive.html` | **fluid** + device-flip + meaningful toggle | Caption **Responsive**; offers **Widescreen + Portrait**; cycling Shape (or rotating a phone) **rearranges the panel** (left↔bottom), not just bars. Has a "Flip layout" button to mimic the toggle on desktop. |
| 5 | `05-portrait-native.html` | **fluid** + **portrait default** | Caption **Responsive**; Auto = **Portrait** (the default it picks); offers Widescreen as the alt; fills a tall 9:16 box. |
| 6 | `06-dpr-coupled.html` | **dpr-shim limits / over-zoom** (Carz stress test) | **Raw** = fine. **Fit** (magnify) → **over-zooms as the window grows** (reproduces Carz). On-screen readout shows live dpr / canvas size / computed scale. This is the game to test a dpr-cap knob against. |
| 7 | `07-tall-page.html` | **dom** tall page | Caption **Responsive ⚠** (dom); Auto = **Best fit** (very tall); on a narrow/phone box it **fills the width and scrolls** vertically rather than collapsing to a sliver. |

## What each is
1. **Slop Breaker** — full-window breakout; paddle (mouse/touch/arrows), bounce to clear blocks.
2. **Fixed Pong** — Pong vs CPU on a hard 720×540 canvas that never resizes.
3. **SlopMatch** — 4×4 DOM memory match, all HTML elements, no canvas.
4. **Slop Snacker** — tap falling targets; UI panel moves side↔bottom by orientation.
5. **Slop Drop** — tall-column dodge/collect; canvas buffer tracks container height, stays 9:16.
6. **DPR-Coupled Pong** — Pong whose render scale double-counts devicePixelRatio (intentional bad pattern).
7. **Slop Scroll Quiz** — an 8-question scroll-down quiz; the document itself is the tall scroll surface.

_Notes: all seven are syntax-verified and statically checked (no localStorage/cookies/fetch,
touch+mouse+keyboard, single self-contained file). They were not run in a live browser here —
the real test is pasting them into GameSlop, which is the point of the corpus._
