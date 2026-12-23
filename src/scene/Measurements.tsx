/** Quiet dimension annotations: room sizes on the floor and clearances around the selected item. */
import { Html, Line } from '@react-three/drei';
import { useMemo } from 'react';
import { polygonArea } from '../apartment/geometry';
import type { Apartment, Room, Vec2 } from '../apartment/schema';
import { getAsset, orientedDims } from '../catalog';
import { useStore } from '../store';
import { axes, obstacleFootprint, rayDistance, solids, toObstacle, wallBox } from './placement';

const INK = '#4a5568';
const BLUE = '#ffb84d';

/** Usable extent and area of a room: its polygon minus half of any wall standing on an edge. */
function measure(a: Apartment, room: Room) {
  const xs = room.polygon.map((p) => p[0]);
  const zs = room.polygon.map((p) => p[1]);
  const box = { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
  const inner = { ...box };
  let area = polygonArea(room.polygon);
  room.polygon.forEach((p, i) => {
    const q = room.polygon[(i + 1) % room.polygon.length];
    const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (length < 0.01) return;
    const d: Vec2 = [(q[0] - p[0]) / length, (q[1] - p[1]) / length];
    let covered = 0;
    let inset = 0;
    for (const w of a.walls) {
      const off = (c: Vec2) => (c[0] - p[0]) * -d[1] + (c[1] - p[1]) * d[0];
      if (Math.abs(off(w.start)) > 0.05 || Math.abs(off(w.end)) > 0.05) continue;
      const along = (c: Vec2) => (c[0] - p[0]) * d[0] + (c[1] - p[1]) * d[1];
      const overlap = Math.min(length, Math.max(along(w.start), along(w.end))) - Math.max(0, Math.min(along(w.start), along(w.end)));
      if (overlap <= 0.05) continue;
      const t = (w.thickness ?? a.defaults.wallThickness) / 2;
      covered += overlap * t;
      inset = Math.max(inset, t);
    }
    area -= covered;
    if (Math.abs(d[1]) < 0.01) {
      if (Math.abs(p[1] - box.z0) < 0.05) inner.z0 = Math.max(inner.z0, box.z0 + inset);
      if (Math.abs(p[1] - box.z1) < 0.05) inner.z1 = Math.min(inner.z1, box.z1 - inset);
    } else if (Math.abs(d[0]) < 0.01) {
      if (Math.abs(p[0] - box.x0) < 0.05) inner.x0 = Math.max(inner.x0, box.x0 + inset);
      if (Math.abs(p[0] - box.x1) < 0.05) inner.x1 = Math.min(inner.x1, box.x1 - inset);
    }
  });
  const n = room.polygon.length;
  return { ...inner, area, cx: xs.reduce((s, v) => s + v, 0) / n, cz: zs.reduce((s, v) => s + v, 0) / n };
}

function Label({ at, children, color = INK }: { at: [number, number, number]; children: React.ReactNode; color?: string }) {
  return (
    <Html position={at} center zIndexRange={[10, 0]} style={{ pointerEvents: 'none' }}>
      <div style={{
        font: '500 11px/1.25 system-ui, sans-serif', fontVariantNumeric: 'tabular-nums', textAlign: 'center', whiteSpace: 'nowrap',
        color, background: 'rgba(255,255,255,0.86)', padding: '1px 5px', borderRadius: 3, userSelect: 'none',
      }}>
        {children}
      </div>
    </Html>
  );
}

/** A line between two plan points with end ticks. */
function Dimension({ from, to, y, color }: { from: Vec2; to: Vec2; y: number; color: string }) {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
  const nx = (-(to[1] - from[1]) / length) * 0.06;
  const nz = ((to[0] - from[0]) / length) * 0.06;
  const points: [number, number, number][] = [
    [from[0], y, from[1]], [to[0], y, to[1]],
    [from[0] - nx, y, from[1] - nz], [from[0] + nx, y, from[1] + nz],
    [to[0] - nx, y, to[1] - nz], [to[0] + nx, y, to[1] + nz],
  ];
  return <Line points={points} segments color={color} lineWidth={1} transparent opacity={0.75} toneMapped={false} />;
}

function Rooms({ apartment }: { apartment: Apartment }) {
  const rooms = useMemo(() => apartment.rooms.map((room) => ({ room, m: measure(apartment, room) })), [apartment]);
  return rooms.map(({ room, m }) => {
    const z = m.z0 + (m.z1 - m.z0) * 0.22;
    const x = m.x0 + (m.x1 - m.x0) * 0.2;
    return (
      <group key={room.id}>
        <Label at={[m.cx, 0.02, m.cz]}>
          <strong>{room.name}</strong>
          <br />
          {m.area.toFixed(1)} m²
        </Label>
        <Dimension from={[m.x0, z]} to={[m.x1, z]} y={0.008} color={INK} />
        <Label at={[(m.x0 + m.x1) / 2, 0.02, z]}>{(m.x1 - m.x0).toFixed(2)} m</Label>
        <Dimension from={[x, m.z0]} to={[x, m.z1]} y={0.008} color={INK} />
        <Label at={[x, 0.02, m.z0 + (m.z1 - m.z0) * 0.7]}>{(m.z1 - m.z0).toFixed(2)} m</Label>
      </group>
    );
  });
}

function Clearances({ apartment }: { apartment: Apartment }) {
  const items = useStore((s) => s.items);
  const imported = useStore((s) => s.imported);
  const selectedId = useStore((s) => s.selectedId);
  const item = items.find((i) => i.id === selectedId);
  const asset = item && getAsset(item.assetId, imported);
  if (!item || !asset) return null;

  const me = toObstacle(item, asset);
  const quad = obstacleFootprint(me);
  const [w, h, depth] = orientedDims(item.dims, item.tilt);
  const base = asset.mount === 'wall' ? item.position[1] - h / 2 : asset.mount === 'ceiling' ? item.position[1] - h : item.position[1];
  const others = items.flatMap((i) => {
    const a = i.id === item.id ? undefined : getAsset(i.assetId, imported);
    return a ? [toObstacle(i, a)] : [];
  });
  const targets = [
    ...apartment.walls.map((wall) => wallBox(apartment, wall)),
    ...solids(apartment, others).filter((s) => s.range[0] < base + h && s.range[1] > base).map((s) => s.quad),
  ];
  const { x, z } = axes(item.rotation);
  const centre: Vec2 = [(quad[0][0] + quad[2][0]) / 2, (quad[0][1] + quad[2][1]) / 2];
  let sides: [Vec2, number][] = [[x, w / 2], [[-x[0], -x[1]], w / 2], [z, depth / 2], [[-z[0], -z[1]], depth / 2]];
  // A wall item's front and back clearances say nothing useful.
  if (asset.mount === 'wall') sides = sides.slice(0, 2);
  const y = asset.mount === 'floor' ? 0.015 : base + 0.015;

  return sides.map(([dir, reach], i) => {
    const from: Vec2 = [centre[0] + dir[0] * reach, centre[1] + dir[1] * reach];
    const distance = rayDistance(from, dir, targets);
    if (distance === null || distance < 0.015) return null;
    const to: Vec2 = [from[0] + dir[0] * distance, from[1] + dir[1] * distance];
    return (
      <group key={i}>
        <Dimension from={from} to={to} y={y} color={BLUE} />
        <Label at={[(from[0] + to[0]) / 2, y, (from[1] + to[1]) / 2]} color={BLUE}>{Math.round(distance * 100)} cm</Label>
      </group>
    );
  });
}

export default function Measurements() {
  const apartment = useStore((s) => s.apartment);
  const show = useStore((s) => s.showMeasurements);
  if (!apartment || !show) return null;
  return (
    <group userData={{ helper: true }}>
      <Rooms apartment={apartment} />
      <Clearances apartment={apartment} />
    </group>
  );
}
