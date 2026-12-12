# Stage 11f, part P: solid proxies

Every building's proxy refit with one shared pitch, its camera-facing cards
turned into fixed geometry, every part standing on something, and the Spirit
Circle sized against the Lodge. Tools: `tools/proxy6.mjs` (fit, derive, bake),
`src/client/proxy/bake6.ts` (bake, plus the 11f touch and top checks). Tests:
`tests/tools/proxy6.test.ts`, `tests/client/proxyMatch.test.ts`,
`tests/tools/touch11f.test.ts`. Turntables: `docs/screenshots/stage-11f/proxies/`
(`<id>-000/045/090/135/180.jpg`, `?debug=proxies&id=<id>&view=turn&yaw=<deg>`).

## Cameras (Part 5)

Rules now: one pitch per building, 50 to 60 degrees (`PITCH_RANGE`); the side
and back azimuths within `AZ_WINDOW` = 20 degrees of their nominal 45, 180
and -45 (90 and -90 for the round Lodge, Truth Lodge and Campfire); outline
miss at most 3% per view (`MAX_MISS`). The fit now also penalises shape
rising above the painted top (`topOvershoot`, see the touch section).

Azimuth / pitch per view (front, right, back, left):

| building | 11e (before) | 11f (after) |
|---|---|---|
| lodge | 0/45, 78.7/45, 191.31/45, -78/45.75 | 0, 70, 197.53, -70.5, all at 60 |
| truth_lodge | 0/45, 91.47/46.69, 183.14/45, -89.96/45 | 0, 94.76, 189.19, -91.61, all at 50 |
| ember_lodge | 0/60.1, 49.19/45, 179.8/46.28, -49.65/45 | 0, 59.95, 181.48, -57, all at 51.9 |
| spear_lodge | 0/47, 35.52/45, 178.1/59.8, -50.68/47.65 | 0, 33.3, 177.69, -47.1, all at 52.7 |
| shade_lodge | 0/47, 44.89/45, 180.57/46.3, -46.44/45 | 0, 41.38, 180.27, -41.71, all at 51.5 |
| tower | 0/58.01, 35.8/46.8, 188.03/49.7, -23/54.96 | 0, 28.68, 194.37, -25, all at 50.81 |
| dock | 0/62, 53.72/62, 180/56.8, -51.7/57.98 | 0, 52.92, 179.5, -65, all at 60 |
| balloon_lodge | 0/47.52, 38.66/45, 168/57.49, -33/45 | 0, 43.18, 191.47, -32.21, all at 56.46 |
| spirit_circle | 0/57.42, 41.86/52.93, 191.5/48.12, -45.21/52.47 | 0, 49.27, 189.45, -57.35, all at 55 (fixed, Part 3) |
| campfire | 0/62, 95.49/59.56, 175.33/62, -94.8/62 | 0, 108.23, 187.94, -89.63, all at 59.63 |

Outline miss (%, front / right / back / left; 11e counted its cards, 11f has
none):

| building | 11e | 11f |
|---|---|---|
| lodge | 1.16 / 1.71 / 1.30 / 1.72 | 1.21 / 1.20 / 1.57 / 1.10 |
| truth_lodge | 0.26 / 1.00 / 0.24 / 0.95 | 0.16 / 0.89 / 0.26 / 0.60 |
| ember_lodge | 0.46 / 1.41 / 0.77 / 1.72 | 2.36 / 1.58 / 0.84 / 2.10 |
| spear_lodge | 1.16 / 1.42 / 1.00 / 1.66 | 1.47 / 1.07 / 1.12 / 0.81 |
| shade_lodge | 0.82 / 1.42 / 1.69 / 1.25 | 2.27 / 1.86 / 2.20 / 1.58 |
| tower | 1.71 / 1.72 / 2.30 / 2.10 | 2.25 / 2.26 / 2.23 / 2.28 |
| dock | 1.55 / 1.79 / 0.75 / 1.80 | 1.78 / 2.22 / 1.23 / 2.21 |
| balloon_lodge | 1.62 / 1.50 / 1.77 / 0.40 | 1.12 / 0.88 / 2.17 / 0.59 |
| spirit_circle | 1.58 / 0.92 / 1.35 / 1.19 | 2.91 / 2.64 / 0.30 / 2.15 |
| campfire | 1.40 / 0.86 / 0.65 / 1.01 | 1.97 / 0.84 / 0.82 / 1.34 |

Worst view 2.91% (Spirit Circle front, whose pitch is held at 55 and whose
stones are held at their Part 3 heights). The misses grew where 11e had
fitted each view's pitch on its own (Ember front 60 and sides 45, for
example): one shared pitch can't match a sheet painted at different angles.

The Lodge's side views sit at the edge of their window (70 against a nominal
90); the tower's left view at -25 (nominal -45: the painting's left view is
closer to the front, 11e had -23).

## Cards turned into parts (Part 2)

Every proxy has `cards: []`, and no baked vertex has isCard set. The new parts
carry a `role` (listed in `extra.partTypes`, with kind, `double` and
`swayEdge`). Stars are fitted as a whole (`extra.fit.stars`: centre, foot,
top, widths), so their quads stay crossed and rooted.

| building | 11e card | 11f geometry |
|---|---|---|
| lodge | crown | star: 3 upright quads crossed at 60 degrees, foot at y 316, inside the roof's peak dip |
| lodge | lantern | `lantern arm` beam out of the roof + `lantern` cylinder hanging from its end |
| ember_lodge | smoke | star on the roof top (foot 6 below the roof's top) |
| spear_lodge | crest | refit smaller as 2 quads crossed at 90 degrees, foot 15 into the back roof's ridge, top width 150 |
| spear_lodge | spears | `spear l` / `spear r` beams, lower ends buried at y 60 in the wing |
| spear_lodge | torches | `torch l` / `torch r` cylinders, r 15, from the ground to 195 |
| shade_lodge | crown | star, foot 10 below the roof's top |
| shade_lodge | smoke | dropped (nothing painted there at the new cameras) |
| tower | plume | star on the pole's top (foot 10 below it) |
| tower | pennant | one thin double quad fixed to the pole, `swayEdge [3, 0]` (the pole edge) |
| tower | lantern | `lantern arm` beam from the platform + `lantern` cylinder under its end |
| dock | crown | star at the front ridge |
| dock | lantern | `lantern post` rebuilt upright (role post) + `lantern arm` + `lantern` cylinder |
| balloon_lodge | crown | star on the mast top |
| balloon_lodge | lanterns | `post l` / `post r` beams + `lantern l` / `lantern r` cylinders with bottoms |
| spirit_circle | headdress | kite-shaped star (point foot inside the totem's top, widest at 0.55 height) |
| spirit_circle | lanterns | `lantern l` / `lantern r` cylinders with bottoms on `post l` / `post r` |
| spirit_circle | flame | star rooted in the altar's top |
| campfire | fire | star rooted in the fire pit |

**Normals of thin quads.** Every star, crest and pennant quad is `double:
true`. The bake (`partFaces`) emits each such quad twice: once as given, once
with reversed winding and the opposite normal, so each side shades and is
textured as its own face. No back-face trick and no shader flag: the test
checks that every double quad has as many vertices with the positive normal as
with the negative one in the low bin.

## Floating parts (touch rule)

`touchGaps` (bake6.ts, low mesh). A part touches when any of its points:

- is at or below the ground (y ≤ 2);
- has another part's surface within 2 units straight above or below it;
- is inside another part that has a surface above it (odd ray crossings);
- or the part crosses another (some points below its surface, some above).

Otherwise its gap is the smallest drop from its lowest band of points. A part
that touches only at a sliver also fails: if over a third of its lowest band
hangs 2 to 40 units over something, the gap is the largest of those drops.
Roofs, rails and lanterns may overhang (`OVERHANG_ROLES`). The test requires
every gap ≤ 2 (`TOUCH_MAX_GAP`), and checks that a lifted Lodge crown or walls
fail.

`topOvershoot`: in each view, no shape rises more than 3% (of the painted
height) above the highest painted pixel. Every building is at most 2.5%.

Floating before (11e, gap in proxy units), all fixed:

| building | floating parts |
|---|---|
| lodge | roof 72, threshold 4, crown card 28, lantern card 126 |
| truth_lodge | walls 10, door 5, threshold 4 |
| ember_lodge | post fr 9, smoke card 157 |
| spear_lodge | back wing 16, left roof 13, crown card 110, spears card 88, torch cards 145 / 92 |
| shade_lodge | walls 10, post fl 4, crown card 112, smoke card 125 |
| tower | railing 38, legs 31 / 18 / 7 / 37, pennant card 116 |
| dock | deck 31, stilt r1 39, canoe 40, crown card 227, lantern card 257 |
| balloon_lodge | deck 26, crown card 122 |
| spirit_circle | stones 4 to 11, steps 20, step low 8, totem 12, posts 2 / 11, headdress card 155, lantern card 94, flame card 101 |
| campfire | seat 13, bundles 9 |

The fixes: walls, decks, posts, legs and plinths pinned to y 0; roofs pinned
to their walls' tops (the Lodge's roof got an inner lip); the Dock's inverted
11e boxes (plinth, walls at y 78) rebuilt; the Spirit Circle rebuilt (below).
The turntables, checked every 15 degrees, show nothing floating. Texture
smears on the sides no view sees (Spirit Circle and Dock at 90 to 135
degrees) are projection, not geometry.

## Spirit Circle (Part 3)

Rebuilt by hand at pitch 55:

- a floor lathe, radius 262;
- 6 stones on a 200 ring at ±70, ±102 and ±140 degrees, base radius 42, 245 tall;
- the totem box (top 285) with the kite headdress;
- the altar with its flame star;
- 2 posts with lanterns and the steps.

The footprint is now the floor's radius, 262 (it was 330 to 338, from the steps
and lantern posts), so the contact shadow ends at the floor's edge.
`derive` uses a round shape's `floor` lathe when there is one.

**Scale.** The two sheets are not painted at one pixel scale. In proxy units
the circle (stones 482 across) and the Lodge (486 across) are about the same
width. In game, part R's `spiritCircleScale` puts the stones' outer edge at
1.7 typical steps, while the Lodge is drawn 2.75 cells across its 320 px
picture (1.53 proxy units per px). One circle proxy unit is therefore 1.277
times as large in the world as one Lodge proxy unit (`ratios.unitScale`). That
makes the circle 1.27 times the Lodge's width (the prompt says about 1.3). The
tool computes this from those constants. The test checks them against
`rules6`, `LODGE_FAMILY`, the atlas and `spiritCircleScale` at n = 32, 64 and
128.

**Units of `extra`.**

- `stoneRadius`: 241.2, in the circle's own proxy units.
- `heightsProxy`: `{ stones 245, totem 418.1 }`, in the circle's own proxy units.
- `heights`: `{ stones 312.8, totem 533.7 }`, in Lodge proxy units as seen in
  game. That is `heightsProxy` × `unitScale`.
- `lodgeRef`: `{ wallRoof 350, width 486.2 }`, in Lodge proxy units (the roof's
  top, crown left out; the widest ring of walls and roof).

So `heights / lodgeRef.wallRoof` is the in-game ratio: stones 0.894 (target
0.9) and totem 1.525 (target 1.6, -4.7%). The totem is capped by the
top rule: the headdress fan rises past the painted top in the corner
views. The paintings also disagree between views (the front suggests shorter
stones, the back about 250 tall). In proxy units the targets were stones
0.9 / 1.277 × 350 ≈ 247 and totem 1.6 / 1.277 × 350 ≈ 439.

The heights relief (×1.5) is K's; the renderer is unchanged here.

## Edits outside part P's files

- `src/client/proxy/proxyFile.ts` (`// 11f(P):`): `role` and `swayEdge` on parts,
  with `swayEdge` validated (two neighbouring corners of a quad), and
  `MAX_PARTS` = 24 (the tower has 22 parts, the Spirit Circle 21).
- `tests/client/shapes.test.ts` (`// 11f(P):`): the part limit reads `MAX_PARTS`.
