// Plain-language help for every setting: what it does, which way to turn it, what goes wrong when
// it's off, and the usual value. Looked up by the label shown on screen, so the panels need no
// changes to get it. Where one label means two things, the card it sits in tells them apart
// ("Raft and lift/Cell size").

import { DEFAULT_SUPPORTS } from '../engine/resin/supports'
import { DEFAULT_RESIN } from '../engine/resin/printers'

/** Which part of the 3D view a setting changes, lit up while the pointer is on it. */
export type HelpShow = 'tips' | 'supports' | 'raft' | 'overhang'

export interface Help {
  /** One or two sentences: what it does. Shown under the setting in Guide me mode. */
  what: string
  /** What turning it up does, and when to. */
  up?: string
  /** What turning it down does, and when to. */
  down?: string
  /** What goes wrong when it's set badly. */
  wrong?: string
  /** The usual value, which "Use recommended" puts back. */
  rec?: number | boolean | string
  /** Shown with the recommended value, e.g. "for most resins". */
  recNote?: string
  show?: HelpShow
}

export type HelpScope = 'resin' | 'fdm' | 'any'

const S = DEFAULT_SUPPORTS
const R = DEFAULT_RESIN

const RESIN: Record<string, Help> = {
  // ---- Printer and resin
  'Layer height': {
    what: 'How thick each slice of resin is. Every layer is cured by one flash of light, then the plate lifts.',
    up: 'Thicker layers print faster, with steps you can see on curves. 0.05 mm suits most prints.',
    down: 'Thinner layers show finer detail on miniatures, but the print takes longer.',
    wrong: 'Changing it without changing the exposure: thicker layers need more light, or they come out soft and fail.',
    rec: R.layerHeight,
  },
  Exposure: {
    what: 'How long the light shines on each normal layer to cure it.',
    up: 'Raise it if fine details are missing, thin parts break off or layers peel apart.',
    down: 'Lower it if details look blurry or swollen, or holes and gaps close up.',
    wrong: 'It depends on the resin, so run an exposure test (the "New resin?" card) when you change resin.',
  },
  'Bottom exposure': {
    what: 'A much longer cure for the first few layers, so the print sticks hard to the build plate.',
    up: 'Raise it if prints come off the plate or land in the vat.',
    down: 'Lower it if the base is hard to scrape off or bulges out (elephant foot).',
    wrong: 'Too short: the print falls off. Usually 6–12× the normal exposure.',
    rec: R.bottomExposure,
  },
  'Bottom layers': {
    what: 'How many layers get the long bottom exposure.',
    up: 'More bottom layers stick better, for big or heavy prints.',
    down: 'Fewer keep the base thinner and easier to remove.',
    wrong: 'More than the raft is thick, and the long exposure reaches up into the supports or the model.',
    rec: R.bottomLayers,
  },
  'Transition layers': {
    what: 'Layers after the bottom ones whose exposure steps down evenly to the normal exposure, instead of jumping.',
    up: 'A gentler step helps big flat bases that crack where the exposure drops.',
    wrong: 'Usually fine at 0–4.',
    rec: R.transitionLayers,
  },
  Lift: {
    what: 'How far the plate rises after each layer so the cured layer peels off the vat film.',
    up: 'Raise it for big flat layers that need more room to peel.',
    down: 'Lower it to print faster.',
    wrong: 'Too low and the layer doesn\'t fully peel, which causes layer lines or failed prints.',
    rec: R.liftDistance,
  },
  'Lift speed': {
    what: 'How fast the plate rises after a normal layer.',
    up: 'Faster prints sooner, but pulls harder on the supports.',
    down: 'Slower is gentler, for big or delicate prints.',
    wrong: 'Too fast tears small supports and thin parts off.',
    rec: R.liftSpeed,
  },
  'Bottom lift': { what: 'How far the plate rises after each bottom layer.', rec: R.bottomLiftDistance },
  'Bottom lift speed': {
    what: 'How fast the plate rises after the bottom layers, which stick hardest to the film.',
    down: 'Slower peels the large first layers more gently, so they stay on the plate.',
    rec: R.bottomLiftSpeed,
  },
  'Retract speed': {
    what: 'How fast the plate comes back down into the resin.',
    down: 'Slower if you see bubbles or the film bowing.',
    rec: R.retractSpeed,
  },
  'Light-off wait': {
    what: 'A pause with the light off before each layer, so the resin settles flat.',
    up: 'Raise it for thick resins, or if layers look streaky.',
    rec: R.lightOff,
  },
  'Light power': { what: 'UV light power for normal layers. 255 is full power.', down: 'Some resins like less. Leave it at full unless the resin maker says otherwise.', rec: R.lightPwm },
  'Bottom light power': { what: 'UV light power for the bottom layers. 255 is full power.', rec: R.bottomLightPwm },
  'XY compensation': {
    what: 'Grows (+) or shrinks (−) every outline, to make up for resin curing slightly wider than the light.',
    down: 'Shrink it if holes close up or parts come out too big to fit.',
    up: 'Grow it if parts come out too small.',
    rec: R.xyComp,
  },
  'Z compensation': {
    what: 'Light goes on curing a little past each new layer, so overhangs and the roofs of sideways holes grow down into the gap and those holes come out squashed. This leaves out the first layers of every surface facing the plate to make up for it. 0 turns it off.',
    up: 'Raise it if sideways holes come out oval (shorter than wide); 0.1–0.3 mm is typical.',
    down: 'Lower it if overhangs come out too thin.',
  },
  'Bottom layers XY': { what: 'Extra shrink on the bottom layers only, whose long exposure makes them bulge (elephant foot).', down: 'Try −0.1 if the base bulges out.', rec: R.bottomXyComp },
  'Edge blur': { what: 'Softens every edge into grey over a few pixels, which hides the steps between pixels.', up: '1–2 px smooths curves on most resins.', rec: R.blur },
  'Second lift': { what: 'A second, faster lift after the first slow one: slow while peeling, fast once free. 0 turns it off.', rec: R.lift2Distance },
  'Second lift speed': { what: 'Speed of the second lift.', rec: R.lift2Speed },
  'Slow last retract': { what: 'The last part of the way back down done slowly, so the plate doesn\'t slam into the film. 0 turns it off.', rec: R.retract2Distance },
  'Slow retract speed': { what: 'Speed of the slow last part of the way down.', rec: R.retract2Speed },
  'Wait before lift': { what: 'A pause after curing, before the plate lifts.', up: 'Lets the layer finish curing before it is pulled. Helps some flexible resins.', rec: R.restBeforeLift },
  'Wait after lift': { what: 'A pause at the top of the lift, so resin flows back under the plate.', up: 'Raise it for thick resins.', rec: R.restAfterLift },
  'Wait after retract': { what: 'A pause once the plate is back down, so the resin settles before the light comes on.', up: 'Raise it if layers look streaky.', rec: R.restAfterRetract },
  'Lift slowly above': {
    what: 'Layers that would pull harder off the film than a solid round layer of this size lift slower, just enough to pull no harder. Wide solid layers slow down most; thin walls and outlines hardly at all. 0 turns it off.',
  },
  'Slow lift': { what: 'The slowest those layers lift.' },
  'Screen width': { what: 'Pixels across the printer\'s LCD screen. Comes from the printer\'s spec sheet.' },
  'Screen height': { what: 'Pixels down the printer\'s LCD screen.' },
  'Plate width': { what: 'Printable width of the screen, in mm.' },
  'Plate depth': { what: 'Printable depth of the screen, in mm.' },
  'Max height': { what: 'How tall a print can be, in mm.' },

  // ---- Hollowing
  Wall: {
    what: 'How thick the shell is when the model is hollowed.',
    up: 'Thicker walls are stronger and less likely to crack.',
    down: 'Thinner walls use less resin and pull less on each layer.',
    wrong: 'Under 1.5 mm can crack or leak uncured resin.',
  },
  'Wall at the bottom': { what: 'Shell thickness at the bottom, which carries the most weight. It changes evenly up to the top value.' },
  'Wall at the top': { what: 'Shell thickness at the top. 0 keeps it the same as the bottom.' },
  'Drain hole': {
    what: 'Size of the holes that let uncured resin out of a hollow model.',
    wrong: 'Without drain holes, resin trapped inside can crack the print weeks later. Use at least two holes so air can get in.',
  },
  'Lattice cell': { what: 'Size of the cells of the support lattice inside a hollow model.' },
  Precision: { what: 'How closely the hollow inside follows the outside.', up: 'Fine keeps the walls most even, for thin walls and small models.', down: 'Coarse is quicker on big plain models.' },
  'Solid base': { what: 'How much of the bottom of a hollowed model stays solid. 0 hollows all of it.' },
  Strut: { what: 'Thickness of the bars of the inner lattice.' },

  // ---- Supports
  Thickness: {
    what: 'How big each support is: the tip, the post and the cone between them. It never changes how many there are; Density does that.',
    up: 'Heavy and Extra heavy for big, heavy or tall parts that pull hard on every layer.',
    down: 'Miniature and Light for small, detailed models: thin supports leave tiny marks and snap off cleanly.',
    wrong: 'Too thin for a heavy part and it tears off the supports mid-print.',
    show: 'tips',
  },
  Density: {
    what: 'How many supports there are, from 1 (few, far apart) to 10 (packed close). It never changes their size; Thickness does that.',
    up: 'Higher for heavy parts, big flat overhangs, or thin supports that need more of them to hold.',
    down: 'Lower for sturdy parts, to leave fewer marks and less to clean up.',
    wrong: 'Too low and overhangs sag or droop between supports.',
    rec: 5,
    show: 'tips',
  },
  Spacing: {
    what: 'Distance between supports under flat areas. The Density slider sets it; type here for an exact value.',
    up: 'Wider apart: fewer marks and less clean-up.',
    down: 'Closer together holds big or heavy prints better.',
    wrong: 'Too far apart and overhangs sag or droop between supports.',
    rec: S.spacing,
    show: 'tips',
  },
  'Tip size': {
    what: 'How wide the support is where it touches the model.',
    up: 'Bigger tips hold harder, for heavy prints.',
    down: 'Smaller tips leave smaller marks, for miniatures and faces.',
    wrong: 'Too small and the print tears off its supports mid-print. Too big and removal leaves pits.',
    rec: S.tip,
    show: 'tips',
  },
  'Support below': {
    what: 'Surfaces that face down and are flatter than this angle get supports. The highlighted faces are the ones that will be held.',
    up: 'A higher angle supports steeper surfaces too: safer, more supports.',
    down: 'A lower angle supports only the flattest overhangs: fewer marks.',
    wrong: 'Too low and steep overhangs print in mid-air and fail.',
    rec: S.angle,
    show: 'overhang',
  },
  Post: {
    what: 'Thickness of the post from the raft up to the tip. 0 makes tall posts thicker by themselves.',
    up: 'Thicker posts sway less on tall prints.',
    rec: S.shaft,
    show: 'supports',
  },
  'Tip shape': { what: 'A cone is the usual tip. A ball tip snaps off more cleanly and leaves a rounder mark.', rec: S.tipShape, show: 'tips' },
  'Tip depth': {
    what: 'How far the tip reaches into the model.',
    up: 'Deeper holds harder.',
    down: 'Shallower leaves a lighter mark.',
    rec: S.depth,
    show: 'tips',
  },
  'Tip length': { what: 'Length of the thin cone between the post and the model. Longer is easier to cut.', rec: S.tipLength, show: 'tips' },
  Foot: { what: 'Width of the foot where a support meets the raft. 0 sizes it by itself.', rec: S.foot, show: 'supports' },
  'Tips square to the surface': { what: 'Tips meet sloped surfaces head on, for cleaner marks and a better hold.', rec: S.follow, show: 'tips' },
  'Lean around the model': { what: 'Posts lean out to reach the raft instead of standing on the model, so fewer marks land on it.', rec: S.avoid, show: 'supports' },
  'Allow standing on the model': {
    what: 'Where the raft can\'t be reached, a support may stand on a lower part of the model instead.',
    wrong: 'Off leaves those spots without a support, so they may print in mid-air.',
    rec: S.onModel,
    show: 'supports',
  },
  'Keep holes and gaps clear': { what: 'No supports inside narrow holes, slots and gaps (hinge pins, sockets), where they would cure in and couldn\'t be taken out.', rec: S.clearHoles },
  'Starter bump': { what: 'Where the model starts on an edge or a point, a small pip starts the first layers flat. Sand it off after printing.', rec: S.starter },
  'Support lower edges': { what: 'A row of supports along sharp edges that start in mid-air.', rec: S.edges, show: 'tips' },
  'Heavier at the bottom': { what: 'Thicker supports under the lowest 2 mm of the model, which take the hardest pulls.', rec: S.anchors, show: 'supports' },
  'Fewer contact points': { what: 'A quarter more room between contact points on organic supports. Lowest points, edges and islands still get supports.', wrong: 'Turn it off for heavy or flat parts.', rec: S.webFewer, show: 'tips' },
  'Cross-brace tall supports': { what: 'Zigzag bars between tall neighbouring supports stop them swaying as the plate moves.', rec: S.brace, show: 'supports' },
  'Clear islands automatically': {
    what: 'Finds spots that would start in mid-air (islands) and adds a support under each until none are left.',
    wrong: 'An island with no support prints onto nothing and ends up as a blob on the film.',
    rec: S.autoIslands,
    show: 'tips',
  },
  Style: { what: 'Pins stand alone and are the easiest to remove. Trees share trunks: fewer feet and less resin. Organic is a smooth web that spreads the load.', rec: S.style, show: 'supports' },
  Pattern: { what: 'The shape of the organic supports: an open foam of cells, the same foam made to look like slime, or posts woven together.', show: 'supports' },
  Web: { what: 'How much of the foam is kept: only what carries the print, more for stiffness, or the whole foam.', show: 'supports' },
  'Style/Cell size': { what: 'Width of the cells of the organic web. Smaller is stiffer and uses more resin.', rec: S.webCell, show: 'supports' },
  Strand: { what: 'Thickness of a web strand in its middle. Strands that carry more get thicker by themselves.', rec: S.webStrand, show: 'supports' },
  Rounding: { what: 'How softly strands melt together where they meet. 0 is crisp, 1 is very smooth.', rec: S.webBlend, show: 'supports' },
  Weave: { what: 'How closely neighbouring posts are woven together.', show: 'supports' },
  'Lift off plate': {
    what: 'How far the model is raised above the plate on supports. 0 prints it flat on the plate.',
    up: 'More lift keeps the squashed first layers off the model and lets resin drain.',
    down: '0 for flat-bottomed parts that can print straight on the plate.',
    rec: S.lift,
    show: 'supports',
  },
  Type: { what: 'The shape of the raft that the supports stand on: solid, or a lattice that uses less resin and lets the resin drain.', show: 'raft' },
  'Raft and lift/Thickness': {
    what: 'How thick the raft is. It sticks to the plate and holds all the supports together.',
    up: 'Thicker rafts are stiffer and easier to scrape off in one piece.',
    wrong: 'Thinner than the bottom layers and the long bottom exposure reaches the supports.',
    rec: S.raft,
    show: 'raft',
  },
  Margin: { what: 'How far the raft reaches past the outermost supports.', up: 'A wider raft sticks better.', rec: S.raftMargin, show: 'raft' },
  'Edge slope': { what: 'Slopes the rim of the raft so a scraper can get under it. 0 is straight.', rec: S.raftSlope, show: 'raft' },
  'Bar width': { what: 'Width of the bars of a lattice raft.', rec: S.raftBar, show: 'raft' },
  'Raft and lift/Cell size': { what: 'Distance between the bars (or holes) of a lattice raft.', rec: S.raftCell, show: 'raft' },
  'Size of new supports': { what: 'How thick the supports you place by hand are, compared with normal ones.' },
  'Brush radius': { what: 'Size of the brush when painting or rubbing out supports.' },
  'Keep clear around it': { what: 'How far around each marked spot automatic supports stay away.' },
}

const FDM: Record<string, Help> = {
  'Layer height': {
    what: 'How thick each line of plastic is laid down.',
    up: 'Thicker layers print faster, with layer lines you can see.',
    down: 'Thinner layers look smoother on curves, but take longer.',
    wrong: 'Keep it under ¾ of the nozzle size: 0.3 mm at most for a 0.4 mm nozzle.',
    rec: 0.2,
    recNote: 'for a 0.4 mm nozzle',
  },
  Infill: {
    what: 'How full the inside of the part is, from 0% (hollow) to 100% (solid).',
    up: 'More infill is stronger and heavier, for parts that take a load.',
    down: 'Less infill is quicker and uses less plastic, for display pieces.',
    wrong: 'Under 10% and the top surface can sag into the gaps.',
    rec: 15,
  },
  Walls: {
    what: 'How many outlines are printed around each layer. Walls give a part most of its strength.',
    up: '3–4 walls for strong parts. Adding walls helps more than adding infill.',
    rec: 2,
  },
  Supports: { what: 'Whether overhangs get supports, and which kind. Tree supports are easier to remove and leave fewer marks.' },
  'Supports from': { what: 'Supports only from the plate, or also standing on the model.' },
  'Support below': {
    what: 'Overhangs flatter than this angle, measured from the horizontal, get supports. The highlighted faces are the ones that would be supported.',
    up: 'A higher angle supports steeper overhangs too.',
    down: 'Most printers print up to 45–55° without help.',
    rec: 45,
    show: 'overhang',
  },
  Nozzle: {
    what: 'Temperature of the hot end, which melts the filament.',
    up: 'Hotter if layers split apart or the extruder clicks.',
    down: 'Cooler if you see strings or blobs.',
    wrong: 'Stay inside the range printed on the spool. Around 200–215 °C for PLA.',
  },
  Bed: {
    what: 'Temperature of the build plate, which helps the first layer stick.',
    up: 'Hotter if corners lift or the print comes loose.',
    wrong: 'Around 55–60 °C for PLA, 70–85 °C for PETG, 90–110 °C for ABS.',
  },
  Brand: { what: 'Who made your printer. Picks the right profiles below.' },
  Printer: { what: 'Your printer model. Sets the bed size, nozzle and the start and end G-code.' },
  Process: { what: 'A ready-made set of print settings: layer height, speeds, walls and infill.' },
  Filament: { what: 'The plastic on your spool. Sets the temperatures and the cooling.' },
  'Print speed': { what: 'How fast the nozzle moves while printing.', down: 'Slower if quality suffers or overhangs curl.', up: 'Faster for draft prints, within what your printer can do.' },
  Acceleration: { what: 'How quickly the print head speeds up and slows down.', down: 'Lower it if you see ripples (ringing) next to sharp corners.' },
  'Pressure advance': { what: 'Pushes filament a little ahead of speed changes, for sharp corners and even lines. Calibrate it per filament.' },
  'Min layer time': { what: 'Each layer takes at least this long, so small layers have time to cool.', up: 'Raise it if small tops droop or melt.' },
  'Max flow': { what: 'The most plastic the hot end can melt per second. Speeds are capped to stay under it.' },
}

/** Help for a setting labelled `label` inside a card titled `card`, or null. */
export function helpFor(scope: HelpScope, card: string, label: string): Help | null {
  const tables = scope === 'resin' ? [RESIN] : scope === 'fdm' ? [FDM] : [FDM, RESIN]
  for (const t of tables) {
    const h = t[`${card}/${label}`] ?? t[label]
    if (h) return h
  }
  return null
}

/** The visible label of a setting, without its unit: "Tip size <i>mm</i>" → "Tip size". */
export function cleanLabel(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}
