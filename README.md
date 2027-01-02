# Apartment Visualizer

Furnish a real apartment in 3D, at true scale, before you move in. Model it from a floor plan, drop in furniture at its real size,
and see how it looks at noon, at sunset and with the lamps on. Everything runs in the browser.

![A studio opened from above, with the furniture catalogue](docs/images/editor.jpg)

## See it in any light

Drag the time of day and the sun moves as it would at the apartment's real location and orientation. Lamps use real brightness and
colour temperature, so an evening looks like an evening.

| Sunset | Night |
|---|---|
| ![The studio at sunset](docs/images/sunset.jpg) | ![The studio at night, lit by its lamps](docs/images/night-orbit.jpg) |

![The kitchen at 22:00, lit by downlights](docs/images/night-kitchen.jpg)

## Walk through it

Orbit around it, look straight down on the plan, or walk: doors open as you approach, and clicking the floor takes you there.
The view outside can be modelled too. This one is Lake Merritt, from a studio in Oakland.

![Looking out of the living room window](docs/images/window.jpg)

## Arrange it

- **Drag and drop** from 38 built-in pieces in common real sizes. Items snap flush to walls and to each other, and overlaps are flagged.
- **Bring your own models** as `.glb` files. The units are detected, and you see the real size before adding it.
- **Turn, tip or flip** anything, even upside down. Change its size and colour, or a lamp's brightness.
- **Lock the furniture** when you only want to look around.
- **Measure**: room sizes, areas, and distances to the nearest wall.

| Edit an item | Plan view with measurements |
|---|---|
| ![An armchair selected, with its size, position and tip controls](docs/images/select.jpg) | ![The plan with room names, areas and dimensions](docs/images/plan.jpg) |

## Take a photo

Photo mode traces real light paths and then removes the noise. A finished image takes about 40 seconds on an M4 Max.
It needs a browser with WebGPU, such as a current Chrome.

| Day | Night |
|---|---|
| ![Photo mode by day](docs/images/photo-studio-day.jpg) | ![Photo mode by night](docs/images/photo-living-night.jpg) |

## On a phone

<img src="docs/images/phone.jpg" width="260" alt="The studio on a phone"> <img src="docs/images/phone-walk.jpg" width="260" alt="Walking through the kitchen on a phone">

## Run it

Needs Node 22.12 or newer.

```bash
npm install
npm run dev      # http://localhost:5188
```

| Command | What it does |
|---|---|
| `npm test` | Runs the tests |
| `npm run build` | Writes a static site to `dist/` that any static host can serve |
| `npm run validate -- file.json` | Checks an apartment file, including its scale |
| `npm run plan -- file.json plan.png` | Draws an apartment file as a labelled floor plan |
| `npm run ikea -- folder link…` | Collects the measurements and photos of IKEA products |
| `npm run model -- piece.ts folder` | Builds a furniture model into a `.glb`, with pictures to check it by |

Two apartments are included, under **Samples** in the top-left menu: a studio at 1900 Broadway in Oakland, and an invented
one-bedroom. Your work is saved in the browser; use **Save project** to keep a copy as a file.

## Controls

| | Orbit | Walk | Plan |
|---|---|---|---|
| Drag | turn | look around | move |
| Right-drag, Shift-drag or two-finger scroll | move | move | move |
| Wheel or pinch | zoom | step forward or back | zoom |
| Other | double-click a floor to go there | WASD or arrows, or click the floor | |

On a touch screen, in Orbit: one finger moves, two fingers dragged together turn (or twist to spin), and a pinch zooms. Each gesture does
only one of these. Tap a piece to select it, then drag it to move it; drag its ring to turn it. Tipping is under **Edit**.

`1` `2` `3` switch views, `F` frames, `Home` resets, `L` locks furniture, `R` turns an item, and `T`, `Shift+T` and `U` tip it forward,
sideways and upside down.

## Add your own apartment

An apartment is a JSON file in metres: walls, doors, windows, rooms, finishes and built-in fixtures
([schema](docs/apartment.schema.json), [example](public/apartments/1900-broadway-studio.json)).

You don't have to write it by hand. Open this folder in Claude Code, attach a walkthrough video or photos and an image with real
measurements (a floor plan, a sketch or a room scan), and ask it to create the apartment. It follows
[these steps](.claude/skills/create-apartment/SKILL.md): it asks for anything missing, fixes the scale, and shows you a plan to confirm.

## IKEA and other shops

Open this folder in Claude Code and give it an IKEA link, several, or the copied text of a cart. It builds a 3D model of each piece at its
real size, checks it against the product photos, and hands you `.glb` files to drop onto the app
([steps](.claude/skills/create-furniture/SKILL.md)). Photos and measurements of any other piece work too.

Any other `.glb` model can be imported the same way. Paste the product link when importing, and it is saved with the item.

## How it works

React, three.js and TypeScript, with no server. While you edit, bounced light comes from light probes that are recomputed after each
change; photo mode uses [three-gpu-pathtracer](https://github.com/gkjohnson/three-gpu-pathtracer) with Open Image Denoise.
See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the details.

## Known limits

- Mirrors look blurry while editing. Photo mode shows proper reflections.
- While editing, up to five lamps cast shadows. The others light only the area they hang in.
- Not yet tested on a real phone or in Safari.
