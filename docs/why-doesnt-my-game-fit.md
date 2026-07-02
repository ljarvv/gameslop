# Why doesn't my game fit? — framing on GameSlop

GameSlop is a **neutral host**: by default your game is shown **exactly as you built it**
(this is "Raw"). GameSlop only controls the **box** your game sits in — it never reaches
into your game's layout. So every display problem comes down to one question:

> **Box problem, or game problem?**

A *box* problem you can fix with a lever, right here in the editor. A *game* problem means
your game doesn't adapt to whatever box it's given — and only your **code** can fix that.

## The one-line test

**Open your game fullscreen.**

- **It fills the screen** → it's responsive. You're done. No levers needed.
- **It sits small / in a corner with a border** → it's not adapting to the space. Pull a
  lever for a quick patch, or fix the code for a permanent one.

## The levers (they resize/reshape the box — nothing more)

| Lever | What it does | When to use it |
|---|---|---|
| **Shape** (Auto / Widescreen / Portrait / Custom) | Hands the game a differently-shaped box | Your game is *responsive* and you want it to open in a particular orientation. For a fixed-size game this only changes the empty space around it. |
| **In fullscreen** (Fill the screen / Keep its shape) | Controls what happens **only in fullscreen / pop-out** — "Fill the screen" uses the whole window (scales a fixed game up, reflows a responsive one); "Keep its shape" preserves the exact shape you composed (a phone-shaped game gets space on the sides). In-page is always Raw either way. | Your game sits small in fullscreen (pick **Fill the screen**), or you want it to keep its composed shape on a big screen (pick **Keep its shape**). |

That's the whole toolbox — and note there is **no** in-page "scale it up" lever: in the feed and on the page your game always shows exactly as you built it (Raw). The only sizing control is the fullscreen one above. Notice what's also **not** there: nothing makes a game responsive,
fills its internal dead space, adds touch controls, or redraws a UI for portrait. Those all
live *inside the box* — so they're code.

## When to go fix the code

| Symptom | Lever band-aid | Real fix (in your game) |
|---|---|---|
| Sits small / dead space around it | "Fill the screen" rescues fullscreen only (and magnifies the dead space too); in the feed/page it stays Raw | Fill the viewport: `width:100vw; height:100vh`; size the canvas to its container × `devicePixelRatio`; redraw on `resize` |
| Fine in landscape, cramped in portrait | Shape boxes it, can't relayout it | Make the layout respond to orientation (CSS, or re-layout on `resize`) |
| Black bars in a shape you wanted it to fill | none — GameSlop never crops or stretches | Make the game actually draw that shape |
| Unplayable on a phone — hover- or keyboard-only | none | Add touch / pointer controls |
| Blurry or wrong size on retina / zoom | "Fill the screen" helps fullscreen size, not sharpness | Read `devicePixelRatio` + container size at runtime; don't hardcode |
| Needs the whole browser window / scrollbars / URL bar | none | Make it self-contained inside an iframe |

## The fix, as one prompt for your AI coder

Paste this into whatever built your game:

> *"Make this game work embedded in an iframe on another site: fill 100% of the available
> width and height; lay out correctly in both landscape and portrait and re-layout when the
> orientation changes; size the canvas to its container × devicePixelRatio and redraw on
> resize; never assume a fixed pixel size or the full browser window; support touch as well
> as mouse and keyboard."*

A game that follows that needs **zero** levers — it just works, Raw, on every screen. That's
the bar to aim for.
