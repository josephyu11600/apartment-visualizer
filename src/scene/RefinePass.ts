import { Pass } from 'postprocessing';
import * as THREE from 'three';

const vertexShader = 'varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4( position.xy, 1.0, 1.0 ); }';

const quad = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>) => new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false });

/**
 * Last pass. While the view moves it just shows the frame. Once the view is still, it averages many slightly shifted frames:
 * edges become smooth, sampling noise disappears, and a picture drawn at reduced resolution regains its full detail.
 */
export class RefinePass extends Pass {
  /** Frames in the average so far. 0 shows the incoming frame as it is. */
  count = 0;
  /** False once the average is good enough: the finished picture is shown again without adding to it. */
  adding = true;
  /** Where this frame was shifted to, in pixels of the incoming frame. */
  readonly shift = new THREE.Vector2();
  private size = new THREE.Vector2();
  private history = [0, 1].map(() => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter })) as [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private blend = quad(`
    uniform sampler2D frame; uniform sampler2D history; uniform float weight; uniform vec2 shift; varying vec2 vUv;
    void main() {
      // The nearest true sample, not a blurred one: averaging many shifted samples is what smooths.
      ivec2 size = textureSize( frame, 0 );
      ivec2 at = clamp( ivec2( floor( vUv * vec2( size ) - shift ) ), ivec2( 0 ), size - 1 );
      vec3 now = texelFetch( frame, at, 0 ).rgb;
      gl_FragColor = vec4( weight >= 1.0 ? now : mix( texture2D( history, vUv ).rgb, now, weight ), 1.0 );
    }`, { frame: { value: null }, history: { value: null }, weight: { value: 1 }, shift: { value: this.shift } });
  private show = quad(`
    uniform sampler2D frame; varying vec2 vUv;
    #include <common>
    void main() {
      gl_FragColor = vec4( texture2D( frame, vUv ).rgb, 1.0 );
      #include <colorspace_fragment>
      // Less than one step of brightness, so smooth walls don't break into bands.
      gl_FragColor.rgb += ( rand( gl_FragCoord.xy ) - 0.5 ) / 255.0;
    }`, { frame: { value: null } });

  constructor() { super('RefinePass'); this.needsSwap = false; this.fullscreenMaterial = this.show; }

  override render(renderer: THREE.WebGLRenderer, inputBuffer: THREE.WebGLRenderTarget) {
    let source = inputBuffer.texture;
    if (this.count > 0) {
      if (this.adding) {
        renderer.getDrawingBufferSize(this.size);
        const [to, from] = this.history;
        // Changing size starts the average again.
        if (from.width !== this.size.x || from.height !== this.size.y) { from.setSize(this.size.x, this.size.y); this.count = 1; }
        if (to.width !== this.size.x || to.height !== this.size.y) to.setSize(this.size.x, this.size.y);
        this.blend.uniforms.frame!.value = inputBuffer.texture;
        this.blend.uniforms.history!.value = from.texture;
        this.blend.uniforms.weight!.value = 1 / this.count;
        this.fullscreenMaterial = this.blend;
        renderer.setRenderTarget(to);
        renderer.render(this.scene, this.camera);
        this.history = [from, to];
      }
      source = this.history[1].texture;
    }
    this.show.uniforms.frame!.value = source;
    this.fullscreenMaterial = this.show;
    renderer.setRenderTarget(null);
    renderer.render(this.scene, this.camera);
  }

  override dispose() { for (const t of this.history) t.dispose(); this.blend.dispose(); this.show.dispose(); super.dispose(); }
}
