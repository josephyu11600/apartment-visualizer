# Apartment Visualizer

Furnish a real apartment in 3D, at true scale, before moving in. Runs entirely in the browser.

![Photo mode](docs/images/photo-studio-day.jpg)

## Run it

```bash
npm install
npm run dev      # http://localhost:5188
```

`npm test` runs the tests. `npm run build` writes a static site to `dist/` that any static host can serve.

## What it does

- **Apartment import**: a JSON format in metres for walls, doors, windows, rooms, finishes and built-in fixtures
  ([schema](docs/apartment.schema.json)). Check a file with `npm run validate -- file.json`.
- **Furniture**: a built-in catalogue in common real sizes, plus any `.glb` model. Units are detected and the size is shown before you add it.
- **Placement**: drag from the catalogue; items snap to walls and to each other, and collisions are flagged.
- **Light**: the sun follows the apartment's location, orientation, date and time. Lamps use real lumens and colour temperature.
- **Two renderers**: *live* for editing (shadow maps plus light probes for bounced light), and *Photo*, a path tracer
  with noise removal. Photo needs a browser with WebGPU.

## Controls

| | Orbit | Walk | Plan |
|---|---|---|---|
| Drag | turn | look around | move |
| Right-drag, Shift-drag or two-finger scroll | move | move | move |
| Wheel or pinch | zoom | step forward/back | zoom |
| Other | double-click a floor to go there | WASD or arrows, click the floor to go there | |

`F` frame, `Home` reset, `1` `2` `3` modes, `L` lock furniture, `R` turn item, `T` / `Shift+T` / `U` tip forward, sideways, upside down.

## Model your apartment

With Claude Code open in this folder, provide the listing link, floor plan image and walkthrough video and ask it to
"create the apartment". It follows [.claude/skills/create-apartment](.claude/skills/create-apartment/SKILL.md).

## IKEA

IKEA has no public API for its catalogue or 3D models, and its terms restrict automated copying. So today you add a `.glb`
file and can paste the product link, which is stored with its name and article number. `src/catalog/provider.ts` is where
automatic lookup would plug in.

## Code map

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
