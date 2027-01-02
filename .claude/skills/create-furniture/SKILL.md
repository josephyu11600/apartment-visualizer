---
name: create-furniture
description: Turn an IKEA link, several links, a shared list or a cart (or photos of any piece of furniture with its measurements) into detailed 3D models at real size, as .glb files this app can import. Use when asked to model, make or add a real product or piece of furniture.
---

# Make furniture from a product page

**In:** IKEA links, article numbers, the copied text or a screenshot of a cart, or photos and measurements of any other piece.
**Out:** one `.glb` per piece, true to size, to drop onto the app or add with **Add → Import 3D model**.

Each piece is a short script that builds it from parts. The tools photograph it from the same spot as the product photo, so that
shape, size and colour are compared and corrected, not guessed. Work in a folder outside the repository. `npm ci` once.

## 1. Collect

```sh
npm run ikea -- <work> https://www.ikea.com/us/en/p/…-59305928/          # a link, or several
npm run ikea -- <work> 593.059.28 304.499.08                              # article numbers
npm run ikea -- <work> cart.txt                                           # anything copied from a cart, list or order
```

Each product gets a folder with `product.json` (measurements in centimetres, materials) and its photos; `shows` says which photo is
the measurement drawing.

- **A cart link shows nothing**: a cart lives in its owner's browser. Ask the user to copy the whole cart page as text, or to send a
  screenshot, and read the article numbers off it. A link to a *shared list* may work: the tool prints the products it finds there, some
  of them only advertised, so confirm which are wanted.
- **Skip** what isn't furniture (lamp bulbs, screws, food), and make one model for several of the same. For a long cart, say what you are
  about to make, then work through it, largest pieces first, sending each as it is done.
- Another shop, or the user's own piece: make the folder by hand from their photos and measurements.

**Ask, all at once, only for what you can't find:** which colour or size when the link covers several; a missing width, height or
depth; a side that no picture shows and that will be seen in the room; how an adjustable or modular piece is set up. If the user doesn't
know, choose the plainest answer and say so.

## 2. Look

View **every** photo and the drawing before writing anything. Note:

- what parts there are, how they join, what runs in front of what, and which edges are sharp, rounded or bevelled;
- what each number on the drawing spans. "56 cm" between the arms of a 68 cm chair also says that each arm is 6 cm wide;
- materials and finish from close-ups and `materials`: veneer or solid, grain direction, seams, piping, metal or plastic fittings.

Reference sizes: boards 15–25 mm, KALLAX-type frames 38–50 mm, bent wood 20–25 mm, metal tube 12–25 mm, seat height 42–47 cm, table 72–75 cm.

## 3. Write the piece

Start from the overall box and the largest parts. `scripts/furniture/kit.ts` documents everything in `kit`.

```ts
import type { FurnitureModel } from '<repo>/scripts/furniture/kit';   // types only; leave it out if the path is awkward

export default {
  name: 'LACK side table', dims: [0.55, 0.45, 0.55],                    // width, height, depth in metres
  mount: 'floor', category: 'Tables',
  photos: [{ photo: 'photo-1.jpg', points: [/* step 4 */], colours: [{ name: 'front', pixel: [190, 240] }] }],
  build({ parts, materials }) {
    const white = materials.surface('paint', '#f3f2ee');
    parts.box(white, 0.55, 0.05, 0.55, 0, 0.425, 0, 0.0015);            // size, centre, edge radius
    for (const x of [-1, 1]) for (const z of [-1, 1]) parts.box(white, 0.05, 0.4, 0.05, x * 0.249, 0.2, z * 0.249, 0.0015);
  },
} satisfies FurnitureModel;
```

Metres, +y up, **the front faces +z**, centred on x and z, standing on y = 0. Wall pieces: back at z = 0, centred on y = 0. Ceiling
pieces hang down from y = 0. Shop photos show a piece from the front, so +x is on the right of the picture.

| For | Use |
|---|---|
| Boards, doors, drawers, square legs | `parts.box(material, w, h, d, x, y, z, edge)` |
| Round tops, turned legs, knobs, vases, lampshades | `lathe([[radius, y], …])`, `disc(radius, height)` |
| Splayed or tapered legs of any outline | `post(from, to, outline, { taper, face })`, `leg(bottom, top, r, rTop)` for round ones |
| Bent wood, flat metal: cantilever and lounge chairs | `band([[z, y, cornerRadius], …], width, thickness, { x })` from its side view |
| Rails and slats from side to side | `rail(length, height, thickness, bow)`, then rotate and move it |
| Tubes, wire, handles, cables | `tube(points, radius)`, `taper(points, radii)` |
| Seat and back cushions with a seam along their edges, of any outline | `cushion(outline([[x, y, radius], …]), thickness, { crown, rise, puff, piping, wrinkle })` |
| Plain padded blocks, throw pillows | `soft(w, h, d, radius, crown, piping)` with `parts.soft`, `pillow(w, h, d)` |
| Rolled arms, upholstered frames, skirts, shells: one outline leading to the next | `loft([section, section, …])`, every section with equally many points |
| Loose cloth | `wrinkle(geometry, depth, scale, seed, where)` on top of any of these; `where` keeps the hem on the floor |
| A cushion that follows a seat and back, quilted, sagging | `pad(sideView, width, thickness, { seams, sag, piping })`. Trace its underside from the top of the back to the front of the seat |
| Anything else | `sheet(nu, nv, (i, j) => [x, y, z])`, or plain three.js through `kit.THREE` |

**Sofas.** Work in this order: arms, body or skirt between them, back frame, seat cushions, back cushions. Trace the front of one arm (`axis: 'z'`) and
make it with `loft`, then mirror it. Measure the seat's bottom edge, its seam, and the gaps between cushions along the front. Give every cushion its own
`seed`, lean back cushions 15–20°, and turn neighbours a degree apart: identical cushions look like plastic. Foam seats take a `crown` of 3–6 cm, loose back
cushions 5–8 cm. Seams and piping are what make it read as upholstery, so look for them in the close-ups. Keep wrinkles under 1 cm.

Materials: `surface('paint' \| 'metal' \| 'glass' \| 'ceramic' \| 'marble' …, colour)`, `woodSolid('oak' \| 'walnut' \| 'white' \| 'black', colour)` ('white' has
the faintest grain: good for birch and painted wood), `fabric(colour)`, `leather(colour)`, `rug(colour)`, `metalFinish('steel' \| 'chrome' \| 'brass' \| 'black')`.
Never leave the finish to the colour alone: pick the nearest material first. One material per finish, not per part.

`src/catalog/parametric.ts` has worked examples of sofas, beds, chairs, cabinets, lamps and plants to borrow from.

## 4. Measure from the photos

Read pixels off a numbered grid, zooming in for the exact corner:

```sh
npm run photo-grid -- photo-1.jpg grid.png                     # the whole photo
npm run photo-grid -- photo-1.jpg corner.png 400 200 300 200   # left, top, width, height
```

Give 6–12 points per photo, spread over the whole piece, near and far, high and low: `[[pixelX, pixelY], [x, y, z], 'label']`. Use the plain
product shot, the measurement drawing, and a view of the back or side if there is one.

Sizes the page doesn't state become **unknowns**, and are solved from all photos together:

```ts
unknowns: { armTop: [0.62, 0.05] },                                     // first guess, and how far off it may be
points: [[[335, 311], [0.34, 'armTop', 'armBack'], 'arm'], [[338, 279], ['-armX', 'armTop', 'armBack']] …]   // '-' mirrors
```

- Use the same name wherever the same size appears, left and right, and in every photo. Pin anything stated as a plain number.
- Round tops have no corners: name the leftmost and rightmost rim points `['-a', h, '-b']` and `['a', h, 'b']`, the farthest and nearest `['b', h, '-a']` and `['-b', h, 'a']`.
- For curves, `trace: [{ name, axis: 'x', at: 0.34, pixels: [[x, y], …] }]` returns the real outline of a flat face, such as the side of an
  arm. Know which edge you traced, and move in by half the thickness, since `band` wants the middle. Trace the same outline in two photos: they should
  agree within 1–2 cm.

```sh
npm run model -- <work>/<piece>/piece.ts <work>/out
```

**Points must miss by less than 1%**, better 0.5%. If not: one large miss means a wrong pixel or a wrong corner; all of them off together
usually means left and right, or near and far, are swapped; off everywhere by a little means a pinned size is wrong.

## 5. Compare, correct, repeat

Open `*-compare-N.png` (photo, model from the same spot, both on top of each other) and `*-views.png` (all sides, 10 cm grid) after every run. A run takes
a few seconds, so correct one kind of thing at a time, in this order:

1. **Outline.** In the overlay no edge should show twice by more than a few pixels.
2. **Parts.** Count them against the photo: rails, slats, feet, seams, handles, gaps between doors, visible screws.
3. **Edges and curves.** Sharp where it is sharp, rounded where it is rounded. Nothing real has a perfectly sharp edge: 1–2 mm on boards.
4. **Colour.** Each `colours` spot prints a correction. Multiply the material's colour by it *in linear light* (`new THREE.Color(hex)` holds linear values),
   until it is within 0.9–1.1. Ignore spots with glare or shadow.
5. **Sides the photo doesn't show.** Look at the back, side and low views for parts that float, stick out or run through each other.

Fix every `PROBLEM` line: wrong size, not standing on the floor, a part inside out, too heavy. The model is done when it passes all five, not when it
is recognisable; expect four to eight rounds for a chair or sofa, two or three for a table or shelf.

## 6. Hand over

- Send the user each `.glb` together with its comparison picture. Say which sizes were stated, which were measured from photos, and which guessed.
- To add it: drop the file onto the app, or **Add → Import 3D model** on a phone. The size is already right; set **Where it goes**, and paste the product link, which is
  kept with the piece. Imported models stay in that browser; **Save project file** takes them along.
- An imported lamp doesn't shine. Put a built-in lamp of the same kind in its place if the light matters.
- Keep the work folder while the user may want changes. Nothing from it belongs in the repository unless the user asks.
