import type * as THREE from 'three';
import type { MapReply, MapRequest } from './worker';

type Targets = Partial<Record<keyof MapReply['maps'], THREE.DataTexture | null>>;

/** Hands map drawing to background threads and swaps each finished map into the texture that was waiting for it. */
export class TextureQueue {
  /** Called whenever a texture on screen changed. */
  onArrive = () => {};
  private workers: Worker[] = [];
  private next = 0;
  private home = new Map<string, Worker>();
  private waiting = new Map<number, Targets>();
  private uploads: Array<() => void> = [];
  private idle: Array<() => void> = [];
  private id = 0;

  constructor() {
    const count = Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 4) - 2));
    for (let i = 0; i < count; i++) {
      const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (event: MessageEvent<MapReply>) => this.receive(event.data);
      // The flat stand-ins stay; a plain floor beats a page that never settles.
      worker.onerror = (event) => { console.error('Could not draw textures', event.message); this.waiting.clear(); this.settle(); };
      this.workers.push(worker);
    }
  }

  draw(request: MapRequest, targets: Targets) {
    const kind = 'facade' in request ? request.facade : request.kind;
    // Tints reuse the pattern's own colours, so a pattern always goes to the same worker.
    let worker = this.home.get(kind);
    if (!worker) this.home.set(kind, (worker = this.workers[this.next++ % this.workers.length]!));
    const id = ++this.id;
    this.waiting.set(id, targets);
    worker.postMessage({ id, ...request });
  }

  /** Resolves once every texture asked for so far is in place. */
  ready() {
    return this.busy ? new Promise<void>((done) => this.idle.push(done)) : Promise.resolve();
  }

  private get busy() { return this.waiting.size > 0 || this.uploads.length > 0; }

  private settle() { if (!this.busy) this.idle.splice(0).forEach((done) => done()); }

  private receive(reply: MapReply) {
    const targets = this.waiting.get(reply.id);
    if (!targets) return;
    this.waiting.delete(reply.id);
    for (const [name, data] of Object.entries(reply.maps)) {
      const texture = targets[name as keyof Targets];
      if (!texture) continue;
      this.uploads.push(() => {
        // The stand-in was a single texel, and GPU storage can't be resized.
        texture.dispose();
        texture.image = { data: data as Uint8Array<ArrayBuffer>, width: reply.width, height: reply.height };
        texture.needsUpdate = true;
      });
    }
    if (this.uploads.length) this.pump(); else this.settle();
  }

  private pumping = false;
  /** One upload per frame: each also builds mipmaps, and several at once would drop frames. */
  private pump() {
    if (this.pumping) return;
    this.pumping = true;
    const step = () => {
      this.uploads.shift()?.();
      this.onArrive();
      if (this.uploads.length) setTimeout(step, 30);
      else { this.pumping = false; this.settle(); }
    };
    step();
  }
}

/** Absent outside the browser, where maps are drawn on the spot. */
export const textureQueue = typeof Worker === 'undefined' || typeof window === 'undefined' ? null : new TextureQueue();
export const texturesReady = () => textureQueue?.ready() ?? Promise.resolve();
