/** Draws texture maps off the main thread, so the page stays responsive while they are made. */
import { facadePixels, type FacadeStyle } from '../scene/facadePixels';
import { generateMaps, tintAlbedo, type PatternKind, type PbrMaps } from './generate';

export type MapRequest = { kind: PatternKind; size: number; /** Linear RGB; asks for a tinted colour map only. */ tint?: [number, number, number] } | { facade: FacadeStyle };
export interface MapReply { id: number; width: number; height: number; maps: Partial<Record<'albedo' | 'normal' | 'orm' | 'glow', Uint8Array>> }

const made = new Map<string, PbrMaps>();
const scope = self as unknown as { onmessage: (event: MessageEvent<MapRequest & { id: number }>) => void; postMessage(reply: MapReply, transfer: Transferable[]): void };

function draw(request: MapRequest): Omit<MapReply, 'id'> {
  if ('facade' in request) {
    const { width, height, rough, ...rest } = facadePixels(request.facade);
    return { width, height, maps: { ...rest, orm: rough } };
  }
  const { kind, size, tint } = request, key = `${kind}:${size}`;
  if (tint) {
    let maps = made.get(key);
    if (!maps) made.set(key, (maps = generateMaps(kind, size)));
    return { width: size, height: size, maps: { albedo: tintAlbedo(maps.albedo!, tint) } };
  }
  const maps = generateMaps(kind, size);
  // Only the colour is needed again, for tints; the other maps are handed over.
  made.set(key, { ...maps, normal: new Uint8Array(), orm: new Uint8Array() });
  return { width: size, height: size, maps: { normal: maps.normal, orm: maps.orm, ...(maps.albedo && { albedo: maps.albedo.slice() }) } };
}

scope.onmessage = ({ data }) => {
  const reply = { id: data.id, ...draw(data) };
  scope.postMessage(reply, Object.values(reply.maps).map((map) => map.buffer));
};
