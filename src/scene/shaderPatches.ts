import * as THREE from 'three';

/**
 * three adds environment-map diffuse light on top of probe-grid light. Indoors that counts the sky twice,
 * so where a grid covers a fragment the environment map only provides reflections.
 */
const needle = 'iblIrradiance += getIBLIrradiance( geometryNormal );';
const chunk = THREE.ShaderChunk.lights_fragment_maps;
if (!chunk.includes('probeGrid')) {
  if (!chunk.includes(needle)) throw new Error('three.js changed lights_fragment_maps; update src/scene/shaderPatches.ts');
  THREE.ShaderChunk.lights_fragment_maps = chunk.replace(needle, `
    #if NUM_LIGHT_PROBE_GRIDS > 0
      if ( probeGrid < 0 )
    #endif
    ${needle}`);
}

/**
 * three picks the grid by stepping half a cell along the normal, so undersides, feet and skirting step out of every grid
 * and light up from the environment map instead. Our volumes end at the inner wall faces, so a tolerance smaller than half a partition is enough to tell
 * rooms apart, except for door leaves, which sit inside the wall: a 6 cm step puts each of their faces in the room it faces.
 */
const pars = THREE.ShaderChunk.lightprobes_pars_fragment;
const patches: Array<[string, string]> = [
  ['vec3 samplePos = worldPos + worldNormal * spacing * 0.5;', 'vec3 samplePos = worldPos + worldNormal * vec3( 0.06, 0.0, 0.06 );'],
  ['vec3 margin = spacing * 0.01;', 'vec3 margin = vec3( 0.04, 0.25, 0.04 );'],
];
if (!pars.includes('worldNormal * vec3( 0.06, 0.0, 0.06 );')) {
  THREE.ShaderChunk.lightprobes_pars_fragment = patches.reduce((source, [from, to]) => {
    if (!source.includes(from)) throw new Error('three.js changed lightprobes_pars_fragment; update src/scene/shaderPatches.ts');
    return source.replace(from, to);
  }, pars);
}

/**
 * Soft shadows are sampled at a few random spots per pixel, which leaves grain. Moving the pattern from frame to frame lets the
 * average over frames (see RefinePass.ts) come out clean.
 */
export const sampleShift = { x: 0, y: 0 };
const shadowPars = THREE.ShaderChunk.shadowmap_pars_fragment;
if (!shadowPars.includes('sampleShift')) {
  if (!shadowPars.includes('interleavedGradientNoise( gl_FragCoord.xy )')) throw new Error('three.js changed shadowmap_pars_fragment; update src/scene/shaderPatches.ts');
  THREE.ShaderChunk.shadowmap_pars_fragment = `uniform vec2 sampleShift;\n${shadowPars.replaceAll('interleavedGradientNoise( gl_FragCoord.xy )', 'interleavedGradientNoise( gl_FragCoord.xy + sampleShift )')}`;
}

/**
 * Bounced light is baked, so between bakes it is scaled to the light of the moment (see lightEstimate.ts), one gain per grid.
 * three copies vectors it finds in a uniform, so they are wrapped: every material then reads the same live values.
 */
export const probeGain = [new THREE.Vector3(1, 1, 1), new THREE.Vector3(1, 1, 1), new THREE.Vector3(1, 1, 1)];
for (const shader of Object.values(THREE.ShaderLib) as Array<{ uniforms: Record<string, THREE.IUniform> }>) {
  // Wrapped for the same reason.
  if ('probesSH' in shader.uniforms) shader.uniforms.sampleShift = { value: sampleShift };
  if ('probesSH' in shader.uniforms) shader.uniforms.probeGain = { value: probeGain.map((gain) => ({ toArray: (out: number[], at: number) => gain.toArray(out, at) })) };
}

/**
 * Two changes to three's lamp loops:
 * - Lamps beyond the shadow map budget must not shine through walls: they only light the probe volume they hang in.
 * - three evaluates the full surface response for every lamp on every pixel, even where no light arrives. With a dozen
 *   lamps that was most of the frame, so skip lamps that are out of range, outside their beam, or in shadow.
 */
const begin = THREE.ShaderChunk.lights_fragment_begin;
if (!begin.includes('lampZone')) {
  THREE.ShaderChunk.lightprobes_pars_fragment += `
#if NUM_LIGHT_PROBE_GRIDS > 0
uniform vec3 probeGain[ 3 ];
int lampZone( vec3 viewPos, vec3 worldNormal ) {
  vec3 p = ( ( vec4( viewPos, 1.0 ) - viewMatrix[ 3 ] ) * viewMatrix ).xyz;
  int zone = - 1;
  for ( int g = 0; g < NUM_LIGHT_PROBE_GRIDS; g ++ ) if ( isInsideLightProbeGrid( p, worldNormal, probesMin[ g ], probesMax[ g ], probesResolution[ g ] ) ) zone = g;
  return zone;
}
#endif
`;
  const confine = (light: string, shadows: string) => `
    #if NUM_LIGHT_PROBE_GRIDS > 0 && ( UNROLLED_LOOP_INDEX >= ${shadows} )
      if ( directLight.visible && dot( directLight.direction, geometryNormal ) > 0.0 ) directLight.visible = lampZone( ${light}.position, vec3( 0.0 ) ) == surfaceZone;
    #endif
    if ( directLight.visible && dot( directLight.direction, geometryNormal ) > 0.0 && directLight.color.g + directLight.color.r > 0.0 ) RE_Direct(`;
  let loop = 0;
  const patched = begin.replace(/RE_Direct\( directLight/g, () => {
    // Loops appear in the order: point lights, spot lights, sun lights, directional lights.
    loop++;
    if (loop === 1) return `${confine('pointLight', 'NUM_POINT_LIGHT_SHADOWS')} directLight`;
    if (loop === 2) return `${confine('spotLight', 'NUM_SPOT_LIGHT_SHADOWS')} directLight`;
    return 'if ( directLight.color.g > 0.0 ) RE_Direct( directLight';
  });
  if (loop !== 4) throw new Error('three.js changed lights_fragment_begin; update src/scene/shaderPatches.ts');
  const lookup = 'irradiance += getLightProbeGridIrradiance(';
  if (!patched.includes(lookup)) throw new Error('three.js changed lights_fragment_begin; update src/scene/shaderPatches.ts');
  THREE.ShaderChunk.lights_fragment_begin = patched.replace(lookup, 'irradiance += probeGain[ i ] * getLightProbeGridIrradiance(').replace('IncidentLight directLight;', `IncidentLight directLight;
#if NUM_LIGHT_PROBE_GRIDS > 0
  int surfaceZone = lampZone( geometryPosition, transformNormalByInverseViewMatrix( geometryNormal, viewMatrix ) );
#endif`);
}
