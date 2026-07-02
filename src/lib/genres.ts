/** GAMESLOP genre vocabulary — the controlled list creators pick from (1–3 per
 *  game, primary first). Derived from the genre taxonomies of the top browser-game
 *  portals (itch.io, CrazyGames, Newgrounds, Poki, Kongregate, Armor Games, Y8,
 *  Game Jolt, casual portals, and the vibecoded directories) then vetted hard for
 *  real search demand + vibecoded fit.
 *
 *  This is the CLIENT-SIDE source of truth for genre display names, slugs, and
 *  landing-page blurbs — read directly, no fetch. It is the TypeScript twin of the
 *  seed in `supabase/migrations/00050_game_genres.sql`; keep the two in sync (the
 *  same discipline as REVISION_DENY_LIST in games.ts). The DB `genres` table backs
 *  the integrity trigger + future SSR/admin editing; per-game assignment lives in
 *  the `games.genres text[]` column (which rides the revision-clone machinery). */
export interface Genre {
  slug: string
  name: string
  /** One sentence — doubles as the /tag/<slug> landing page's meta description. */
  blurb: string
}

/** Max genres a creator can tag on one game (the first selected = primary). */
export const MAX_GENRES = 3

/** Ordered by a blend of cross-portal ubiquity (proven demand) and vibecoded fit. */
export const GENRES: Genre[] = [
  {
    slug: 'puzzle',
    name: 'Puzzle',
    blurb:
      'Logic, match, and word puzzles cooked up by code — Sudoku, 2048, Wordle clones and stranger brain-benders, all free to play right in your browser, no download, no login.',
  },
  {
    slug: 'arcade',
    name: 'Arcade',
    blurb:
      "Snake, Pong, Breakout and Pac-Man's weird cousins — the bite-sized, high-score arcade classics that vibecoders crank out by the dozen, free and no download.",
  },
  {
    slug: 'shooter',
    name: 'Shooter',
    blurb:
      'Point, click, and unload — vibecoded browser shooters from twin-stick space blasters to bullet-hell dodge-fests, all free, all in your tab, no install required.',
  },
  {
    slug: 'action',
    name: 'Action',
    blurb:
      'Twitchy, reflex-frying vibecoded action games — dodge, blast, and brawl your way through browser-made chaos, all free and no download.',
  },
  {
    slug: 'platformer',
    name: 'Platformer',
    blurb:
      'Jump, dash, and bop your way through vibecoded browser platformers — free, no download, no login, just you versus the gaps.',
  },
  {
    slug: 'clicker-idle',
    name: 'Clicker / Idle',
    blurb:
      'Number-go-up, baby — clicker and idle games you can leave running in a tab while a vibecoded economy quietly grows out of control, no download, no login, just play.',
  },
  {
    slug: 'card-board',
    name: 'Card & Board',
    blurb:
      'Solitaire, blackjack, chess, checkers, mahjong and scrappy little deckbuilders — the tabletop classics, vibecoded and served free in your browser, no login, no download.',
  },
  {
    slug: 'strategy',
    name: 'Strategy',
    blurb:
      'Outwit the machine: vibecoded strategy browser games — turn-based tactics, grid skirmishes, build-and-defend and RTS-lite, all free, no download, no login.',
  },
  {
    slug: 'tower-defense',
    name: 'Tower Defense',
    blurb:
      'Plant your towers, hold the line, and watch wave after wave of doomed little baddies trickle into the grinder — free vibecoded tower defense games you can play right in the browser, no download, no login.',
  },
  {
    slug: 'adventure',
    name: 'Adventure',
    blurb:
      'Point-and-click escapes, room-by-room exploration, and click-a-thing-figure-it-out stories — free vibecoded adventure games you play in the browser, no login, no download.',
  },
  {
    slug: 'rpg',
    name: 'RPG',
    blurb:
      'Vibecoded RPGs and dungeon crawlers — level up, loot the dungeon, and chase one more floor in browser games you can play free, no login, no download.',
  },
  {
    slug: 'roguelike',
    name: 'Roguelike',
    blurb:
      'Procedurally-generated dungeon crawls, deckbuilders, and survivor runs where death is permanent and every retry is a fresh seed — free, no download, just one more run.',
  },
  {
    slug: 'survival',
    name: 'Survival',
    blurb:
      'Outlast the swarm: survivors-like auto-shooters and scrappy stay-alive games where you dodge, level up, and see how long you last — all vibecoded, all free, no download.',
  },
  {
    slug: 'simulation',
    name: 'Simulation',
    blurb:
      'Run the joint, work the grill, or build an empire one click at a time — vibecoded tycoon, management, and life sims you can play free in your browser, no download, no login.',
  },
  {
    slug: 'racing',
    name: 'Racing / Driving',
    blurb:
      'Floor it through vibecoded browser racers — drift karts, endless highway dodgers, top-down lane burners and jank little driving sims, all free and zero download.',
  },
  {
    slug: 'sports',
    name: 'Sports',
    blurb:
      'Vibecoded sports games you can play free in your browser — janky basketball tosses, penalty shootouts, golf physics, and pool that obeys its own laws, no download, no login, no shin pads.',
  },
  {
    slug: 'physics',
    name: 'Physics',
    blurb:
      'Gravity, ragdolls, and teetering towers — vibecoded physics games and sandbox toys where one wrong nudge sends the whole thing crashing, free, no download, play in your browser.',
  },
  {
    slug: 'word',
    name: 'Word',
    blurb:
      'Vibecoded word games to play free in your browser, no login — guess-the-word, anagrams, hangman, and Wordle-flavored slop where the only weapon is your vocabulary.',
  },
  {
    slug: 'trivia',
    name: 'Trivia / Quiz',
    blurb:
      'Bite-sized vibecoded trivia and quiz games — answer-or-bust questions on everything from pop culture to total nonsense, free in your browser, no login, no download.',
  },
  {
    slug: 'educational',
    name: 'Educational',
    blurb:
      'Vibecoded browser games that secretly teach you something — typing drills, math blasters, spelling spinners and geography quizzes, all free, no login, no download, learning optional.',
  },
  {
    slug: 'rhythm',
    name: 'Rhythm / Music',
    blurb:
      'Tap, strum, and hammer to the beat — vibecoded rhythm and music games you play free in your browser, no download, no quarters, just you and the groove.',
  },
  {
    slug: 'funny',
    name: 'Funny',
    blurb:
      'Dumb little browser games made to make you laugh — joke toys, meme machines, ragdoll nonsense, and gloriously cursed experiments, all free and instant, no download.',
  },
]

export const GENRE_BY_SLUG: Record<string, Genre> = Object.fromEntries(
  GENRES.map((g) => [g.slug, g]),
)

/** Display name for a slug, falling back to the slug itself for any unknown/legacy value. */
export function genreName(slug: string): string {
  return GENRE_BY_SLUG[slug]?.name ?? slug
}
