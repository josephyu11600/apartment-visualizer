---
name: create-apartment
description: Turn a listing page, floor plan and walkthrough video into an apartment JSON file this app can open, at correct real-world scale. Use when asked to model, generate or correct an apartment.
---

# Create an apartment file

Output: `public/apartments/<slug>.json` in the format defined by `src/apartment/schema.ts`
(JSON Schema: `docs/apartment.schema.json`, worked example: `public/apartments/demo.json`).

Coordinates are metres, `[x, z]`, with +x right and **+z down**, exactly like pixels on the plan.

## 1. Gather
- Floor plan: view it at full resolution. Note every printed dimension, the compass arrow and the scale bar.
- Listing: total area, ceiling height, floor number, address (for latitude/longitude and UTC offset), finishes.
- Video: extract stills with `ffmpeg -i in.mp4 -vf fps=1 frames/%03d.png` and look at them.
  The plan decides geometry. The video decides finishes, window sills, door swings, fixtures and anything the plan omits.

## 2. Fix the scale before drawing
1. Pick the two longest printed dimensions on each axis. Measure their pixel spans.
2. Compute metres per pixel for x and z separately. If they differ by more than 2%, the plan image is stretched: use both factors.
3. Check against at least two other printed dimensions. If one disagrees by more than 5%, distrust it, not the average, and note it.
4. With no printed dimensions, scale from known objects, in this order: stated total area, interior door leaf (0.76–0.82 m in the US,
   0.8–0.9 m in Europe), bathtub (1.52 m US, 1.7 m Europe), kitchen counter depth (0.61–0.64 m). Say in `source.notes` that the scale is estimated.

Printed room dimensions are usually between inner wall faces, while walls here are stored as **centrelines**: add half a wall thickness on each side.

## 3. Draw
- Outer walls first, as a closed loop with shared corner points, `exterior: true`, about 0.25–0.35 thick. Then partitions (0.1–0.12).
- Partitions end exactly on the centreline of the wall they meet.
- Opening `offset` is measured from the wall's `start` to the opening's near edge. Work in metres along the wall.
- Rooms: polygons on wall centrelines. Open-plan areas share an edge that has no wall.
- `northOffset`: the compass bearing of the top of the plan. This decides where the sun comes in, so never leave it unstated.
- `site.floorElevation`: roughly 3.2 m per storey above the street.
- Fixtures: what stays with the apartment (kitchen, bathroom, built-in closets, radiators). Movable furniture belongs in the catalogue.
- Add one `viewpoint` per room, ideally matching a listing photo so the two can be compared.
- Add a `scaleCheck` for **every** printed dimension, not only the ones used for scaling.

## 4. Verify
1. `npm run validate -- public/apartments/<slug>.json`. Fix all errors; explain or fix each warning.
2. Open it in the app, switch to Plan view and compare it with the floor plan side by side.
3. Visit each viewpoint and compare it with the listing photo or video still: window count, sill height, door side, finishes.
4. Record every guess in `source.notes`, and tell the user which measurements to check on site.
