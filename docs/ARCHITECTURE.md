# Architecture

- `src/apartment/schema.ts`: the apartment file format (zod). Read its header for the coordinate system.
- `src/catalog/types.ts`: assets and placed items. Read the comment on `ParametricAsset` for asset space.
- `src/materials/`: procedural PBR materials; UVs are in metres.
- `src/scene/`: everything three.js. `src/ui/`: React DOM panels. They talk only through `src/store.ts`.
- One WebGL renderer. Live mode uses shadow maps and per-room light probe grids; photo mode path traces the same scene.

## Light units
Physical units divided by 1000, applied to every light and to emissive surfaces, so half-float buffers do not clip:
sun ~100, lamp candela = lumens / 4π / 1000. Auto exposure does the rest. Never hand-tune a single light to look right.

## Rules for scene code
- Metres everywhere. No non-uniform scale on built geometry: build at the requested size.
- Only `MeshStandardMaterial`/`MeshPhysicalMaterial` in lit geometry; the path tracer supports nothing else.
- Glass panes set `mesh.userData.glass = true` and do not cast shadows.
- Editor-only helpers (outlines, gizmos, labels) set `userData.helper = true` on their root, so photo mode and probes skip them.

## Rendering notes
- `LightingController` re-bakes probe grids a few probes per frame into hidden copies, then swaps them. It pauses while the user drags or navigates.
- Walled rooms get their own grid, inset to the inner wall faces so light does not leak; open-plan rooms share one (`lightingZones`).
  WebGL offers 16 texture units per shader, which caps this at 3 grids, 2 point lamps and 3 spot lamps with shadows. The lamps
  nearest the viewer win; photo mode has no such limit.
- three adds environment-map diffuse light on top of probe light; `shaderPatches.ts` removes that double count.
- Exposure and white balance are metered from a cube capture of the current room. Photo mode reuses both, so the two modes match.
- Photo mode is the reference. If live and photo disagree, live is wrong.

## Steady and fast by design
- Light depends on the apartment and the time, never on the camera: which lamps get shadows is fixed, exposure and reflections are
  measured once per zone after a change. `lightingVersion` must not move while navigating.
- Shell geometry is merged per part and material (`mergeStatic.ts`). Anything that moves sets `userData.dynamic`.
- Lamps skip pixels they cannot reach (`shaderPatches.ts`). Rendering sleeps when idle; call `wake.now()` if something changes by itself.
- Budget at 2160 px wide: under 6 ms per frame while navigating.
