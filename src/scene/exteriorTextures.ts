import * as THREE from 'three';

export const FACADE_STYLES = ['grid', 'bands', 'fins', 'punched'] as const;
export type FacadeStyle = (typeof FACADE_STYLES)[number];
/** One facade tile is this many window bays by storeys. */
export const BAYS = 8, STOREYS = 16;
const CELL = 32;

export function random(seed: number) {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function texture(data: Uint8Array, width: number, height: number, srgb: boolean) {
  const t = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

/** Window opening within a cell: [left, right, bottom, top]. */
const OPENING: Record<FacadeStyle, [number, number, number, number]> = {
  grid: [0.17, 0.83, 0.2, 0.8], bands: [0, 1, 0.34, 0.88], fins: [0.2, 1, 0.24, 0.94], punched: [0.28, 0.72, 0.24, 0.78],
};

/**
 * Walls are near-white so that vertex colours give each building its own tint. Row 0 is the bottom (v = 0).
 * Lit windows are sparse in the left half of the tile and dense in the right half, so buildings differ by UV offset.
 */
export function facadeMaps(style: FacadeStyle) {
  const seed = FACADE_STYLES.indexOf(style) + 1, rnd = random(seed * 97);
  const width = BAYS * CELL, height = STOREYS * CELL;
  const albedo = new Uint8Array(width * height * 4), rough = new Uint8Array(width * height * 4);
  const normal = new Uint8Array(width * height * 4), glow = new Uint8Array(width * height * 4);
  const office = style === 'grid' || style === 'bands';
  const cells = Array.from({ length: BAYS * STOREYS }, (_, i) => {
    const dense = i % BAYS >= BAYS / 2;
    const lit = rnd() < (dense ? 0.34 : 0.11) ? 0.2 + 0.8 * rnd() * rnd() : 0;
    const warm = rnd() < (office ? 0.3 : 0.78);
    return { lit, color: warm ? [255, 188, 112] : [222, 232, 226], blind: rnd() < 0.3 ? 0.25 + 0.5 * rnd() : 0, tone: 0.82 + 0.3 * rnd() };
  });
  const [l, r, b, t] = OPENING[style];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const o = (y * width + x) * 4, u = ((x % CELL) + 0.5) / CELL, v = ((y % CELL) + 0.5) / CELL;
    const cell = cells[Math.floor(y / CELL) * BAYS + Math.floor(x / CELL)]!;
    const open = u > l && u < r && v > b && v < t;
    let c: number[] = [234, 233, 230], roughness = 0.86, nx = 0, ny = 0, light = 0;
    const grain = 0.96 + 0.04 * rnd();
    if (open) {
      const mullion = style === 'bands' ? u < 0.06 || Math.abs(u - 0.5) < 0.03 : style === 'grid' ? Math.abs(u - 0.5) < 0.025 : style === 'punched' ? Math.abs(v - 0.52) < 0.03 : Math.abs(v - 0.45) < 0.03;
      const blind = v > t - (t - b) * cell.blind;
      c = mullion ? [120, 122, 122] : blind ? [150, 152, 150] : [78 * cell.tone, 94 * cell.tone, 110 * cell.tone];
      roughness = mullion ? 0.55 : blind ? 0.3 : 0.09;
      // Deep square reveals: shaded concrete sides around recessed glass.
      const reveal = style === 'grid' && (u - l < 0.08 || r - u < 0.05 || t - v < 0.09 || v - b < 0.05);
      if (reveal) { c = t - v < 0.09 ? [118, 116, 110] : v - b < 0.05 ? [236, 234, 228] : [165, 162, 154]; roughness = 0.85; }
      // The head of the reveal shades the top of the pane.
      if (v > t - 0.09 && style !== 'bands' && !reveal) c = c.map((k) => k * 0.5);
      light = mullion || reveal ? 0 : cell.lit * (blind ? 0.55 : 1) * (v < b + (t - b) * 0.3 ? 0.7 : 1);
      // Reveal faces tilt the normal toward the middle of the opening.
      if (style !== 'bands') { if (u - l < 0.07) nx = 0.65; else if (r - u < 0.07 && r < 1) nx = -0.65; }
      if (v - b < 0.07) ny = 0.65; else if (t - v < 0.07) ny = -0.65;
    } else if (style === 'fins') {
      if (u <= l) { c = [246, 245, 241]; nx = u < 0.07 ? -0.7 : u > 0.13 ? 0.7 : 0; } else c = [172, 173, 172];
    } else if (style === 'bands') {
      if (v > t && v < t + 0.04) c = [170, 168, 164];
      else if (v < 0.04) c = [190, 188, 184];
    } else if (v < b && v > b - 0.06 && u > l - 0.04 && u < r + 0.04) c = [250, 249, 246];
    else if (v < 0.05) c = [205, 204, 200];
    albedo.set([c[0]! * grain, c[1]! * grain, c[2]! * grain, 255], o);
    rough.set([0, roughness * 255, 0, 255], o);
    const nz = Math.sqrt(1 - nx * nx - ny * ny > 0.05 ? 1 - nx * nx - ny * ny : 0.05), n = Math.hypot(nx, ny, nz);
    normal.set([(nx / n) * 127.5 + 127.5, (ny / n) * 127.5 + 127.5, (nz / n) * 127.5 + 127.5, 255], o);
    glow.set([cell.color[0]! * light, cell.color[1]! * light, cell.color[2]! * light, 255], o);
  }
  return {
    map: texture(albedo, width, height, true),
    roughnessMap: texture(rough, width, height, false),
    normalMap: texture(normal, width, height, false),
    emissiveMap: texture(glow, width, height, true),
  };
}

/** Wind ripples: whole-number wave vectors so the tile repeats without a seam. */
export function rippleMap(size = 256) {
  const rnd = random(5), data = new Uint8Array(size * size * 4);
  const waves = Array.from({ length: 9 }, () => ({ kx: Math.round((rnd() - 0.3) * 14) || 3, ky: Math.round((rnd() - 0.5) * 22) || 5, p: rnd() * 6.283, a: 0.4 + rnd() }));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let dx = 0, dy = 0;
    for (const w of waves) {
      const c = Math.cos((6.283 * (w.kx * x + w.ky * y)) / size + w.p) * w.a / Math.hypot(w.kx, w.ky);
      dx += c * w.kx * 0.045; dy += c * w.ky * 0.045;
    }
    const n = Math.hypot(dx, dy, 1);
    data.set([(dx / n) * 127.5 + 127.5, (dy / n) * 127.5 + 127.5, (1 / n) * 127.5 + 127.5, 255], (y * size + x) * 4);
  }
  return texture(data, size, size, false);
}

/** Neutral lettering on the building's own wall colour. Canvas rows are flipped so row 0 is the bottom. */
export function signMaps(text: string, color: string, wall: string) {
  const width = 1024, height = 128;
  const draw = (background: string, ink: string) => {
    let pixels = new Uint8Array(width * height * 4);
    if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      const c = canvas.getContext('2d', { willReadFrequently: true })!;
      c.fillStyle = background; c.fillRect(0, 0, width, height);
      c.fillStyle = ink; c.font = '700 92px "Helvetica Neue", Arial, sans-serif';
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(text, width / 2, height / 2 + 4, width - 40);
      const source = c.getImageData(0, 0, width, height).data;
      for (let y = 0; y < height; y++) pixels.set(source.subarray((height - 1 - y) * width * 4, (height - y) * width * 4), y * width * 4);
    }
    const t = texture(pixels, width, height, true);
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    return t;
  };
  return { map: draw(wall, color), emissiveMap: draw('#000000', '#cfe6ff') };
}
