import * as THREE from 'three';
import type { FloorMaterial, SurfaceMaterial } from '../apartment/schema';
import type { MaterialLibrary } from './types';
import { AVERAGES } from './averages';
import { generateMaps, tileSize, tintAlbedo, type PatternKind } from './generate';
import { textureQueue, type TextureQueue } from './queue';

export type WoodKind = 'oak' | 'walnut' | 'white' | 'black';
export type MetalKind = 'brass' | 'chrome' | 'black' | 'steel';

export type FullMaterialLibrary = MaterialLibrary & {
  fabric(color?: string): THREE.MeshPhysicalMaterial;
  leather(color?: string): THREE.MeshPhysicalMaterial;
  woodSolid(kind: WoodKind, color?: string): THREE.MeshPhysicalMaterial;
  metalFinish(kind: MetalKind): THREE.MeshPhysicalMaterial;
  rug(color?: string): THREE.MeshPhysicalMaterial;
};

/** these get twice the base resolution */
const FLOOR_KINDS = new Set<PatternKind>(['oak', 'light-oak', 'walnut', 'herringbone-oak', 'concrete', 'tile-white', 'tile-grey', 'tile-hex', 'marble', 'carpet']);

interface Base {
  size: number;
  tile: [number, number];
  /** Present only when maps are drawn on the spot. */
  colours: Uint8Array | null;
  albedo: THREE.DataTexture | null;
  normal: THREE.DataTexture;
  orm: THREE.DataTexture;
}

export function createMaterialLibrary(options: { size?: number; anisotropy?: number; queue?: TextureQueue } = {}): FullMaterialLibrary & { dispose(): void } {
  const size = options.size ?? 1024;
  const anisotropy = options.anisotropy ?? 8;
  const { queue } = options;
  const bases = new Map<PatternKind, Base>();
  const materials = new Map<string, THREE.MeshPhysicalMaterial>();
  const textures: THREE.Texture[] = [];

  function texture(data: Uint8Array, px: number, tile: [number, number], srgb: boolean): THREE.DataTexture {
    const t = new THREE.DataTexture(data as Uint8Array<ArrayBuffer>, px, px, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(1 / tile[0], 1 / tile[1]);
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = anisotropy;
    t.needsUpdate = true;
    textures.push(t);
    return t;
  }

  /** One texel of a linear colour, which the finished map replaces. */
  function flat(color: THREE.Color, tile: [number, number]) {
    const { r, g, b } = color.clone().convertLinearToSRGB();
    return texture(new Uint8Array([r * 255, g * 255, b * 255, 255]), 1, tile, true);
  }

  function base(kind: PatternKind): Base {
    let b = bases.get(kind);
    if (!b) {
      const px = FLOOR_KINDS.has(kind) ? size * 2 : size, tile = tileSize(kind);
      if (queue) {
        const { albedo, roughness } = AVERAGES[kind];
        b = {
          size: px, tile, colours: null,
          albedo: albedo && flat(new THREE.Color(...albedo), tile),
          normal: texture(new Uint8Array([128, 128, 255, 255]), 1, tile, false),
          orm: texture(new Uint8Array([255, roughness * 255, 255, 255]), 1, tile, false),
        };
        queue.draw({ kind, size: px }, b);
      } else {
        const maps = generateMaps(kind, px);
        b = { size: px, tile, colours: maps.albedo, albedo: null, normal: texture(maps.normal, px, tile, false), orm: texture(maps.orm, px, tile, false) };
      }
      bases.set(kind, b);
    }
    return b;
  }

  function cached(key: string, make: () => THREE.MeshPhysicalMaterial): THREE.MeshPhysicalMaterial {
    let m = materials.get(key);
    if (!m) {
      m = make();
      m.name = key;
      materials.set(key, m);
    }
    return m;
  }

  /** material with all three maps; `color` re-tints the albedo so it averages to that colour */
  function textured(kind: PatternKind, color: string | undefined, params: THREE.MeshPhysicalMaterialParameters = {}) {
    const b = base(kind);
    let map: THREE.DataTexture;
    if (color === undefined) {
      map = b.albedo ??= texture(b.colours!, b.size, b.tile, true);
    } else {
      const c = new THREE.Color(color); // linear working space
      const tint: [number, number, number] = [c.r, c.g, c.b];
      if (queue) {
        map = flat(c, b.tile);
        queue.draw({ kind, size: b.size, tint }, { albedo: map });
      } else map = texture(tintAlbedo(b.colours!, tint), b.size, b.tile, true);
    }
    return new THREE.MeshPhysicalMaterial({ map, normalMap: b.normal, roughnessMap: b.orm, roughness: 1, metalness: 0, ...params });
  }

  const key = (kind: string, color?: string) => `${kind}:${color?.toLowerCase() ?? ''}`;

  /** sheen must be in place before the first compile, so it goes in the params */
  const sheen = (color: string, amount: number) => ({
    sheen: amount,
    sheenRoughness: 0.65,
    sheenColor: new THREE.Color(color).lerp(new THREE.Color(1, 1, 1), 0.25),
  });

  const pattern = (kind: PatternKind, color?: string, params?: THREE.MeshPhysicalMaterialParameters) =>
    cached(key(kind, color), () => textured(kind, color, params));

  const carpet = (color?: string) => pattern('carpet', color, sheen(color ?? '#b2aa9e', 0.4));

  const woodSolid = (kind: WoodKind, color?: string) => pattern(`wood-${kind}`, color);

  function metalMaterial(kind: PatternKind, color: THREE.ColorRepresentation) {
    const b = base(kind);
    return new THREE.MeshPhysicalMaterial({ color, metalness: 1, roughness: 1, roughnessMap: b.orm, normalMap: b.normal });
  }

  function metalFinish(kind: MetalKind): THREE.MeshPhysicalMaterial {
    return cached(`metal-${kind}`, () => {
      if (kind === 'chrome') return new THREE.MeshPhysicalMaterial({ color: new THREE.Color(0.65, 0.66, 0.67), metalness: 1, roughness: 0.05 });
      if (kind === 'black') return new THREE.MeshPhysicalMaterial({ color: '#171717', metalness: 0, roughness: 0.5 });
      return metalMaterial(kind, kind === 'brass' ? '#e1c17f' : '#c4c4c2');
    });
  }

  return {
    floor(kind: FloorMaterial, color?: string) {
      return kind === 'carpet' ? carpet(color) : pattern(kind, color);
    },

    surface(kind: SurfaceMaterial, color?: string) {
      switch (kind) {
        case 'paint':
          return cached(key('paint', color), () => {
            const b = base('paint');
            const c = new THREE.Color(color ?? '#f3f0ea');
            const top = Math.max(c.r, c.g, c.b);
            if (top > 0.9) c.multiplyScalar(0.9 / top);
            return new THREE.MeshPhysicalMaterial({ color: c, roughness: 1, metalness: 0, roughnessMap: b.orm, normalMap: b.normal });
          });
        case 'wood':
          return woodSolid('oak', color);
        case 'metal':
          return color === undefined ? metalFinish('steel') : cached(key('metal', color), () => metalMaterial('steel', color));
        case 'glass':
          return cached(key('glass', color), () => {
            const m = new THREE.MeshPhysicalMaterial({
              // Clear glass scatters no light; any body colour would lie over the view like milk.
              color: '#000000',
              transparent: true,
              opacity: 0.12,
              roughness: 0.02,
              metalness: 0,
              ior: 1.5,
              envMapIntensity: 1,
              depthWrite: false,
            });
            m.userData.glass = true;
            return m;
          });
        case 'ceramic':
          return cached(key('ceramic', color), () =>
            new THREE.MeshPhysicalMaterial({ color: color ?? '#eeede9', roughness: 0.15, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.08 }),
          );
        default:
          return pattern(kind, color);
      }
    },

    fabric: (color = '#b9b2a6') => pattern('fabric', color, { ...sheen(color, 0.7), normalScale: new THREE.Vector2(0.7, 0.7) }),
    leather: (color = '#8a5a3b') => pattern('leather', color),
    woodSolid,
    metalFinish,
    rug: (color = '#cfc6b6') => pattern('rug', color, sheen(color, 0.6)),

    dispose() {
      for (const t of textures) t.dispose();
      for (const m of materials.values()) m.dispose();
      textures.length = 0;
      materials.clear();
      bases.clear();
    },
  };
}

let shared: (FullMaterialLibrary & { dispose(): void }) | null = null;

/** Phones have a fraction of the memory, and their screens can't show the difference. */
const textureSize = () => (matchMedia('(pointer: coarse)').matches ? 512 : 1024);

export function getLibrary(): FullMaterialLibrary {
  shared ??= createMaterialLibrary(textureQueue ? { queue: textureQueue, size: textureSize() } : {});
  return shared;
}
