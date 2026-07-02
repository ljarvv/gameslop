/**
 * GAMESLOP secure game sandbox.
 *
 * Games are arbitrary, untrusted HTML/CSS/JS pasted by users. They run inside
 * an <iframe sandbox="allow-scripts"> and NOTHING ELSE that would let them
 * reach gameslop.io's origin, cookies, or the user's session.
 *
 * THE ONE RULE (same-origin content): never put `allow-same-origin` in the same
 * sandbox as `allow-scripts` for content that runs on OUR origin — the pasted
 * `srcdoc` "code" games. Together they let such a frame script its way out and
 * read the parent page / auth tokens. assertSafeSandbox makes that mistake throw.
 * Cross-origin "url" games are a different case — see sandboxForUrl below.
 */

// allow-scripts: games need JS.
// (No allow-same-origin → the frame is an opaque "null" origin, walled off
//  from gameslop.io.)
// (No allow-top-navigation* → the game cannot navigate or replace the tab.)
// (No allow-forms / allow-popups / allow-modals → no phishing surface.)
// allow-pointer-lock: harmless, useful for mouse-look games.
export const GAME_SANDBOX = 'allow-scripts allow-pointer-lock'

// Feature-policy for the frame: enable common game hardware, deny the rest.
export const GAME_ALLOW = 'fullscreen; autoplay; gamepad; accelerometer; gyroscope; magnetometer'

const FORBIDDEN = 'allow-same-origin'

/** Defense-in-depth: refuse to hand back a sandbox string that defeats itself. */
export function assertSafeSandbox(sandbox: string): string {
  if (sandbox.split(/\s+/).includes(FORBIDDEN)) {
    throw new Error(
      'SECURITY: refusing to render a user game with allow-same-origin + allow-scripts.',
    )
  }
  return sandbox
}

// URL games load a DIFFERENT origin (the creator's own domain) via src=. There,
// allow-same-origin is SAFE and necessary: it lets the game be its OWN real
// origin so its cookies, storage, and server/WebSocket connections work. The
// browser's same-origin policy still walls it off from gameslop.io (different
// domain). The allow-scripts + allow-same-origin escape only bites when the
// framed content shares OUR origin (the srcdoc code games), which keep GAME_SANDBOX.
export const URL_GAME_SANDBOX = 'allow-scripts allow-same-origin allow-pointer-lock'

/**
 * Pick the sandbox for a URL game. A cross-origin http(s) URL gets
 * allow-same-origin (so the hosted game actually runs); anything that resolves
 * to our OWN origin — or isn't a real http(s) URL — falls back to the strict
 * sandbox, because a same-origin frame with allow-same-origin + allow-scripts
 * could script the parent. That one case we must never allow.
 */
export function sandboxForUrl(externalUrl: string, selfOrigin: string): string {
  try {
    const target = new URL(externalUrl, selfOrigin)
    if (target.protocol !== 'https:' && target.protocol !== 'http:') return GAME_SANDBOX
    if (target.origin === selfOrigin) return GAME_SANDBOX
    return URL_GAME_SANDBOX
  } catch {
    return GAME_SANDBOX
  }
}

/**
 * Content-Security-Policy applied inside the frame (defense-in-depth on top of
 * the sandbox). Inline code is allowed because that's the whole point of a
 * pasted self-contained game; https/data/blob assets are allowed so CDN-based
 * games work; navigation, forms, and framing are denied.
 */
const FRAME_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' https: blob:",
  "style-src 'unsafe-inline' https:",
  "img-src data: blob: https:",
  "media-src data: blob: https:",
  "font-src data: https:",
  "connect-src https:",
  "frame-src 'none'",
  "child-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')

/** Optional cabinet shims to omit from a hosted game's document. Each defaults to
 *  ON, so `buildGameDoc(code)` is unchanged (full machinery). A 'raw' game (or one
 *  with the matching frame_overrides) turns the relevant ones off so we leave the
 *  game alone. The universal pieces — size measurement, thumbnail capture, and the
 *  playtime activity beacon — are ALWAYS present (they aren't "intervention"). */
export interface GameDocOptions {
  /** devicePixelRatio density shim (fullscreen sharpness). Inert until the parent
   *  posts a multiplier, but it does install a devicePixelRatio getter. */
  dprShim?: boolean
  /** Browser-zoom / pinch fairness block (ctrl+wheel, the zoom keys, iOS gestures).
   *  Always-on once injected — the one a raw / allow_pinch_zoom game most needs gone. */
  zoomBlock?: boolean
  /** Viewport lockview listener (pins the layout viewport on the real play frame).
   *  Inert until the parent posts __gameslop_lockview. */
  lockView?: boolean
  /** Saved key→value map to hydrate the game's localStorage shim with (read back
   *  from THIS browser by the player). Omit/null to start empty. */
  save?: Record<string, string> | null
  /** When true, the localStorage shim flushes writes to the parent so they persist
   *  across sessions (real play frame). When false, storage is in-memory only —
   *  the game still won't crash on localStorage, but nothing is saved (probes/previews). */
  persistSave?: boolean
  /** EDITOR-ONLY runtime/console beacon for GameSlop Studio. When on, hooks
   *  window.onerror / unhandledrejection / console.error|warn|log|info and posts them to
   *  the parent ({__gameslop_console:{level,message,stack}}) so the Studio console can show
   *  them + offer a one-click "fix it". error/warn are always forwarded; log/info are capped
   *  so a chatty rAF loop can't flood the parent. Default OFF — the public player never gets
   *  it, so its output stays byte-identical. */
  errorBeacon?: boolean
}

/** Escape a value for safe embedding as a JS expression inside an inline <script>
 *  (stops a `</script>` or U+2028/2029 in the data from breaking out of the tag). */
function bakeJson(value: unknown): string {
  // `<` would let data close the inline <script>; U+2028/U+2029 are valid in JSON
  // but are JS line terminators, so they'd break the script too. Escape all three.
  // The separators are built via fromCharCode so no literal one ever appears here.
  const LS = String.fromCharCode(0x2028)
  const PS = String.fromCharCode(0x2029)
  return JSON.stringify(value ?? {})
    .split('<').join('\\u003c')
    .split('>').join('\\u003e')
    .split(LS).join('\\u2028')
    .split(PS).join('\\u2029')
}

/**
 * localStorage / sessionStorage shim injected into every game document.
 *
 * A sandboxed game runs on an opaque "null" origin, where the REAL localStorage
 * throws on first access — so any game that saves a high score or progress would
 * break immediately. We give it a WORKING storage instead: reads are synchronous
 * (hydrated from `save`, which the player baked in from THIS browser), and — when
 * `persistSave` is on — writes flush (debounced) to the parent via postMessage,
 * which stores them locally keyed by game id. Local only, no account, works for
 * guests; window.innerWidth and friends are untouched so framing/fairness is
 * unaffected. sessionStorage is a plain in-memory shim (no persistence needed).
 */
function storageShimScript(save: Record<string, string> | null, persistSave: boolean): string {
  return `<script>
window.__gameslop_save=${bakeJson(save)};
window.__gameslop_persist=${persistSave ? 'true' : 'false'};
(function(){
  function make(initial,onWrite){
    var map={};
    if(initial&&typeof initial==='object'){for(var k in initial){if(Object.prototype.hasOwnProperty.call(initial,k))map[String(k)]=String(initial[k]);}}
    var t=0;
    function flush(){if(!onWrite||t)return;t=setTimeout(function(){t=0;try{onWrite(map);}catch(e){}},250);}
    function flushNow(){if(!onWrite)return;if(t){clearTimeout(t);t=0;}try{onWrite(map);}catch(e){}}
    if(onWrite){['pagehide','visibilitychange'].forEach(function(ev){try{window.addEventListener(ev,function(){if(ev==='pagehide'||document.visibilityState==='hidden')flushNow();},{passive:true});}catch(e){}});}
    var m={
      getItem:function(k){k=String(k);return Object.prototype.hasOwnProperty.call(map,k)?map[k]:null;},
      setItem:function(k,v){map[String(k)]=String(v);flush();},
      removeItem:function(k){delete map[String(k)];flush();},
      clear:function(){for(var k in map){if(Object.prototype.hasOwnProperty.call(map,k))delete map[k];}flush();},
      key:function(i){var ks=Object.keys(map);return (i>=0&&i<ks.length)?ks[i]:null;}
    };
    return new Proxy(m,{
      get:function(target,p){
        if(p==='length')return Object.keys(map).length;
        if(p in m)return m[p];
        if(typeof p==='string'&&Object.prototype.hasOwnProperty.call(map,p))return map[p];
        return undefined;
      },
      set:function(target,p,v){if(p in m)return true;map[String(p)]=String(v);flush();return true;},
      has:function(target,p){return p==='length'||p in m||Object.prototype.hasOwnProperty.call(map,p);},
      deleteProperty:function(target,p){if(Object.prototype.hasOwnProperty.call(map,String(p))){delete map[String(p)];flush();}return true;},
      ownKeys:function(){return Object.keys(map);},
      getOwnPropertyDescriptor:function(target,p){if(Object.prototype.hasOwnProperty.call(map,String(p)))return{enumerable:true,configurable:true,writable:true,value:map[String(p)]};return undefined;}
    });
  }
  var saved=(window.__gameslop_save&&typeof window.__gameslop_save==='object')?window.__gameslop_save:null;
  var persist=window.__gameslop_persist===true;
  var onLs=persist?function(mp){try{parent.postMessage({__gameslop_save_set:mp},'*');}catch(e){}}:null;
  var ls=make(saved,onLs),ss=make(null,null);
  try{Object.defineProperty(window,'localStorage',{configurable:true,get:function(){return ls;}});}catch(e){}
  try{Object.defineProperty(window,'sessionStorage',{configurable:true,get:function(){return ss;}});}catch(e){}
})();
</script>`
}

/**
 * Wrap pasted game code into a document string for the iframe `srcdoc`.
 * Prepends the CSP meta so it governs everything the game loads. `opts` gates the
 * optional cabinet shims; with no opts every shim is on and the document is the same
 * full-machinery output as before (byte-identical).
 */
export function buildGameDoc(code: string, opts: GameDocOptions = {}): string {
  const { dprShim = true, zoomBlock = true, lockView = true, save = null, persistSave = false, errorBeacon = false } = opts
  const meta = `<meta http-equiv="Content-Security-Policy" content="${FRAME_CSP}">`
  // Studio-only: forward runtime errors + console.error/warn/log/info to the parent editor.
  // Runs FIRST (before the storage/measure shims and the game) so it catches load-time
  // throws. Empty string when off → the public player's document is unchanged.
  const errorScript = errorBeacon
    ? `<script>(function(){
    var _n=0,_MAX=250;
    function send(level,message,stack){try{parent.postMessage({__gameslop_console:{level:level,message:String(message),stack:stack?String(stack):''}},'*');}catch(e){}}
    function fmt(a){return Array.prototype.map.call(a,function(x){try{return typeof x==='string'?x:JSON.stringify(x);}catch(e){return String(x);}}).join(' ');}
    window.addEventListener('error',function(e){send('error',(e&&e.message)||'Script error',(e&&e.error&&e.error.stack)||'');},true);
    window.addEventListener('unhandledrejection',function(e){var r=e&&e.reason;send('error',(r&&r.message)||r||'Unhandled promise rejection',(r&&r.stack)||'');});
    ['error','warn'].forEach(function(lvl){var orig=console[lvl];console[lvl]=function(){try{send(lvl,fmt(arguments),'');}catch(e){}return orig&&orig.apply(console,arguments);};});
    ['log','info'].forEach(function(lvl){var orig=console[lvl];console[lvl]=function(){try{if(_n++<_MAX)send(lvl,fmt(arguments),'');}catch(e){}return orig&&orig.apply(console,arguments);};});
  })();</script>\n`
    : ''
  // Report the game's true size so the parent can fit the stage to it. A canvas's
  // intrinsic resolution IS the game's real aspect ratio — independent of page
  // margins, UI panels, or `min-height:100%` bodies that otherwise inflate the
  // measurement and leave the framed game letter/pillar-boxed. DOM-only games
  // (no canvas) fall back to their full rendered content extent. Cosmetic only.
  const measure = `<script>(function(){${dprShim ? `
    // devicePixelRatio shim (fullscreen sharpness). In fullscreen the in-page frame
    // is magnified, so a canvas game's buffer — sized at innerWidth*devicePixelRatio
    // — is upscaled and looks soft (worse when the page is browser-zoomed OUT, which
    // lowers devicePixelRatio). The parent can post a multiplier so the game draws a
    // DENSER buffer that matches the on-screen pixels. window.innerWidth is NEVER
    // touched, so the world-extent / fairness lock is untouched (the game's logical
    // world is unchanged); only its backing-store density rises. Default 1 = inert,
    // so detection probes and in-page rendering are byte-identical. Graceful no-op
    // for games that cache dpr at startup or never re-read on resize. (Whether it
    // visibly sharpens depends on the browser compositing the canvas at its buffer
    // resolution inside a transform-scaled iframe — verified on a real zoomed browser;
    // the viewport-meta route can't do this: desktop ignores iframe viewport width.)
    var __gsDprMul=1;(function(){
      var o=Object.getOwnPropertyDescriptor(window,'devicePixelRatio'),p=Object.getPrototypeOf(window);
      while(!o&&p){o=Object.getOwnPropertyDescriptor(p,'devicePixelRatio');p=Object.getPrototypeOf(p);}
      var ng=o&&o.get?o.get.bind(window):function(){return o?o.value:1;};
      try{Object.defineProperty(window,'devicePixelRatio',{configurable:true,get:function(){return ng()*__gsDprMul;}});}catch(e){}
    })();
    // Parent signals the current magnification. PRIMARY path: the parent magnifies
    // the iframe with CSS 'zoom', which raises the REAL devicePixelRatio (so the
    // getter's native read already returns the boosted value) — here the multiplier
    // is 1 and this just nudges a resize so the canvas re-reads dpr and redraws at
    // the new density. FALLBACK path (a browser where zoom changes innerWidth): the
    // parent uses transform-scale instead and sends multiplier = box.scale, so the
    // shim still boosts the canvas buffer. Fire the resize on EVERY message (not
    // only on change) so a zoom change with an unchanged multiplier still redraws.
    window.addEventListener('message',function(e){
      if(!e.data||typeof e.data.__gameslop_dpr!=='number')return;
      var m=e.data.__gameslop_dpr; __gsDprMul=(m>0?(m>8?8:m):1);
      try{window.dispatchEvent(new Event('resize'));}catch(err){}
    });` : ''}
    // Thumbnail capture: the draft/preview workspace asks for a still of the current
    // frame. Snapshot the largest canvas (the render surface), downscale to ~960px,
    // and hand back a webp data URL — or null if there's no canvas, it's tainted
    // (cross-origin image draw), or the encode is blank. Triggered only from the
    // real play view; the feed never asks.
    window.addEventListener('message',function(e){
      if(!e.data||e.data.__gameslop_capture!==1)return;
      var out=null;
      try{
        var cs=document.getElementsByTagName('canvas'),c=null,ca=0;
        for(var i=0;i<cs.length;i++){var a=cs[i].width*cs[i].height;if(a>ca){ca=a;c=cs[i];}}
        if(c&&c.width>0&&c.height>0){
          var maxW=960,scl=Math.min(1,maxW/c.width);
          var ow=Math.max(1,Math.round(c.width*scl)),oh=Math.max(1,Math.round(c.height*scl));
          var oc=document.createElement('canvas');oc.width=ow;oc.height=oh;
          oc.getContext('2d').drawImage(c,0,0,ow,oh);
          out=oc.toDataURL('image/webp',0.85);
          if(!out||out.indexOf('data:image/')!==0||out.length<200)out=null;
        }
      }catch(err){out=null;}
      try{parent.postMessage({__gameslop_thumb:out},'*');}catch(e2){}
    });
    function s(){
      var de=document.documentElement,b=document.body;
      // Largest canvas (by buffer area) = the game's render surface, if any.
      var cs=document.getElementsByTagName('canvas'),c=null,ca=0;
      for(var i=0;i<cs.length;i++){var a=cs[i].width*cs[i].height;if(a>ca){ca=a;c=cs[i];}}
      // Content extent with min-height neutralized, so a 100vh body doesn't
      // inflate the measurement.
      var hm=de.style.minHeight, bm=b?b.style.minHeight:'';
      de.style.minHeight='0'; if(b){b.style.minHeight='0';}
      var cw=Math.max(de.scrollWidth,b?b.scrollWidth:0);
      var ch=Math.max(de.scrollHeight,b?b.scrollHeight:0);
      de.style.minHeight=hm; if(b){b.style.minHeight=bm;}
      // Canvas BUFFER (intrinsic resolution) and DISPLAY (on-screen CSS size).
      // Reported separately so the parent can: (a) tell fixed vs responsive by
      // whether the BUFFER changes with the container, and (b) tell a "page with
      // a canvas" (content taller than the canvas's display box → DOM) from a
      // "canvas that is the game". Display is in CSS px, so the content-vs-canvas
      // comparison is independent of devicePixelRatio.
      var cbw=0,cbh=0,cdw=0,cdh=0;
      if(c){cbw=c.width;cbh=c.height;var r=c.getBoundingClientRect();cdw=Math.round(r.width);cdh=Math.round(r.height);}
      var vp=document.querySelector('meta[name=viewport]');
      var portrait = !!(vp && /device-width/i.test(vp.getAttribute('content')||''));
      if(cw>0&&ch>0){try{parent.postMessage({__gameslop_size:{cw:cw,ch:ch,cbw:cbw,cbh:cbh,cdw:cdw,cdh:cdh,vw:window.innerWidth,vh:window.innerHeight,dpr:window.devicePixelRatio,portrait:portrait}},'*');}catch(e){}}
    }
    window.addEventListener('load',s);
    setTimeout(s,150);setTimeout(s,500);setTimeout(s,1200);setTimeout(s,2500);
    // Many games read window.innerWidth/innerHeight to choose a layout/orientation
    // ONCE — at startup and thereafter only on the 'resize' event. If their script
    // ran before the frame was laid out (innerWidth 0) they latch the wrong
    // orientation, and in a fixed-size frame no resize ever fires to correct it.
    // Fire synthetic resize events after layout settles so they re-evaluate at the
    // real size. (Dispatched from outside s() so it can't loop with the observer.)
    // Dispatch the resize, THEN re-measure synchronously: a game that changes its
    // canvas BUFFER on resize (but keeps the canvas display at width/height:100%)
    // won't move the DOM, so the ResizeObserver never fires and the buffer change
    // would otherwise only surface on the next timed tick — racing the parent's
    // decision. Measuring right after the nudge reports the new buffer immediately.
    function nudge(){try{window.dispatchEvent(new Event('resize'));}catch(e){}s();
      var rq2=window.requestAnimationFrame||function(f){return setTimeout(f,16);};rq2(s);}
    setTimeout(nudge,60);setTimeout(nudge,250);setTimeout(nudge,700);setTimeout(nudge,1300);
    // Re-report when the frame's width changes (so responsive games can be
    // re-measured at a new orientation) — coalesced to one measure per frame so
    // a smooth resize doesn't thrash layout.
    if(window.ResizeObserver){try{
      var raf=0, rq=window.requestAnimationFrame||function(f){return setTimeout(f,16);};
      new ResizeObserver(function(){if(raf)return;raf=rq(function(){raf=0;s();});}).observe(document.documentElement);
    }catch(e){}}
    // Activity beacon: only real in-game input counts toward playtime (anti-AFK).
    var lb=0;
    function beat(){var t=Date.now();if(t-lb>3000){lb=t;try{parent.postMessage({__gameslop_active:1},'*');}catch(e){}}}
    ['pointerdown','pointermove','keydown','touchstart','wheel'].forEach(function(ev){
      window.addEventListener(ev,beat,{passive:true});
    });${zoomBlock ? `
    // Fairness guardrail: block BROWSER zoom over the game — ctrl/⌘ + wheel
    // (and the +/-/0 zoom keys) — so a player can't zoom out to reveal more of
    // the map than someone on the in-page frame. Capture + non-passive so it
    // pre-empts the game's own handlers and can cancel the default zoom. PLAIN
    // wheel and keys are left untouched, so the game keeps its own controls.
    // (Keyboard zoom is best-effort: some browsers handle ⌘/ctrl +/- at a level
    // the page can't cancel; the wheel/pinch gesture is the reliable one.)
    window.addEventListener('wheel',function(e){if(e.ctrlKey)e.preventDefault();},{passive:false,capture:true});
    window.addEventListener('keydown',function(e){
      if((e.ctrlKey||e.metaKey)&&['+','-','=','_','0'].indexOf(e.key)>-1)e.preventDefault();
    },{capture:true});
    // Safari / iOS trackpad pinch fires gesture* events (not ctrl+wheel) — block those too.
    ['gesturestart','gesturechange','gestureend'].forEach(function(g){
      window.addEventListener(g,function(ev){ev.preventDefault();},{passive:false});
    });` : ''}${lockView ? `
    // Lock the layout viewport — but ONLY on the real play frame (the parent
    // signals it; the detection probes never get this, so shape detection is
    // untouched). A game that declares width=device-width ties its vw/vh layout
    // to the browser's live, zoomable viewport, which our outer framing can't
    // reach — so browser zoom reflows/reshapes it. We pin the viewport to the
    // width it already lays out at, freezing that framing so zoom can only
    // magnify it. The game's own code is untouched; only its viewport meta (part
    // of our wrapper's concern) is normalized.
    window.addEventListener('message',function(e){
      if(!e.data||e.data.__gameslop_lockview!==1)return;
      try{
        var vp=document.querySelector('meta[name=viewport]'),w=window.innerWidth||0;
        if(vp&&w>0&&/device-width/i.test(vp.getAttribute('content')||'')){
          vp.setAttribute('content','width='+w+', initial-scale=1');
        }
      }catch(err){}
    });` : ''}
  })();</script>`
  // Prepend the CSP; the parser hoists a leading <meta> into the head before
  // any of the game's own resources are fetched. The storage shim runs before the
  // game's code so its localStorage is ready on the game's first line.
  const storage = storageShimScript(save, persistSave)
  return `${meta}\n${errorScript}${storage}\n${measure}\n${code}`
}

/**
 * Capture variant: runs a game once in a HIDDEN, off-feed iframe so we can grab a
 * still of its first painted frame for the static thumbnail (the feed itself
 * mounts no game iframes). It (a) forces WebGL `preserveDrawingBuffer` so a WebGL
 * canvas can actually be read back — without it the buffer is cleared after
 * compositing and `toDataURL`/`drawImage` read solid black (the bug that made the
 * old auto-snapshot save black covers); and (b) on a `{__gameslop_capture:1}`
 * message, snapshots the largest canvas, REJECTS a blank/uniform/black frame
 * (so we retry until the game has actually drawn something), and posts back the
 * webp data URL (or null + `blank` so the driver knows to wait and retry). No
 * freeze shim — the driver captures then destroys the iframe. Drive it with
 * `captureGameCover` in src/lib/capture.ts.
 */
export function buildCaptureDoc(code: string): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${FRAME_CSP}">`
  // Force preserveDrawingBuffer on every WebGL context. Runs BEFORE the game so
  // its context creation is intercepted.
  const glShim = `<script>(function(){
    var gc=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function(type,attrs){
      if(typeof type==='string'&&/webgl/i.test(type)){attrs=attrs||{};attrs.preserveDrawingBuffer=true;}
      return gc.call(this,type,attrs);
    };
  })();</script>`
  const storage = storageShimScript(null, false)
  const capture = `<script>(function(){
    // A frame is "blank" if nothing opaque & non-black was drawn, OR every sampled
    // pixel is the same colour (a solid fill the game hasn't drawn over yet).
    function blank(ctx,w,h){
      try{
        var d=ctx.getImageData(0,0,w,h).data, step=Math.max(4,(Math.floor((w*h)/1500))*4);
        var r0=-1,g0=-1,b0=-1,varied=false,lit=false;
        for(var i=0;i<d.length;i+=step){
          var r=d[i],g=d[i+1],b=d[i+2],a=d[i+3];
          if(a>10&&(r>12||g>12||b>12))lit=true;
          if(r0<0){r0=r;g0=g;b0=b;}
          else if(Math.abs(r-r0)>8||Math.abs(g-g0)>8||Math.abs(b-b0)>8)varied=true;
        }
        return !lit||!varied;
      }catch(e){return false;} /* tainted → can't tell; toDataURL fails → null */
    }
    window.addEventListener('message',function(e){
      if(!e.data||e.data.__gameslop_capture!==1)return;
      var out=null,isBlank=true;
      try{
        var cs=document.getElementsByTagName('canvas'),c=null,ca=0;
        for(var i=0;i<cs.length;i++){var a=cs[i].width*cs[i].height;if(a>ca){ca=a;c=cs[i];}}
        if(c&&c.width>0&&c.height>0){
          var maxW=960,scl=Math.min(1,maxW/c.width);
          var ow=Math.max(1,Math.round(c.width*scl)),oh=Math.max(1,Math.round(c.height*scl));
          var oc=document.createElement('canvas');oc.width=ow;oc.height=oh;
          var ctx=oc.getContext('2d');ctx.drawImage(c,0,0,ow,oh);
          isBlank=blank(ctx,ow,oh);
          if(!isBlank){out=oc.toDataURL('image/webp',0.85);if(!out||out.indexOf('data:image/')!==0||out.length<200)out=null;}
        }
      }catch(err){out=null;}
      try{parent.postMessage({__gameslop_thumb:out,blank:isBlank},'*');}catch(e2){}
    });
  })();</script>`
  return `${meta}\n${glShim}\n${storage}\n${capture}\n${code}`
}
