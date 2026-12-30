import * as THREE from 'three';

/** Soft lights at any number of places, drawn in one go. Sizes are millimetres. */
export class Glow {
  readonly points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private place: number[] = [];
  private tint: number[] = [];
  private size: number[] = [];
  private readonly color = new THREE.Color();

  constructor() {
    const material = new THREE.ShaderMaterial({
      uniforms: { scale: { value: 1000 }, paint: { value: 0 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: `
        uniform float scale;
        attribute float size;
        attribute vec4 tint;
        varying vec4 vTint;
        void main() {
          vTint = tint;
          vec4 seen = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = size * scale / -seen.z;
          // A little closer to the viewer, so that the surface it shines on does not cut it in half.
          seen.xyz *= 1.0 - 1.5 / -seen.z;
          gl_Position = projectionMatrix * seen;
        }`,
      fragmentShader: `
        uniform float paint;
        varying vec4 vTint;
        void main() {
          float r = length(gl_PointCoord - 0.5) * 2.0;
          if (r > 1.0) discard;
          float light = pow(1.0 - r, 2.2) + 0.8 * smoothstep(0.32, 0.0, r);
          float strength = vTint.a * min(1.0, light);
          gl_FragColor = vec4(mix(vTint.rgb, vec3(1.0), 0.45 * smoothstep(0.2, 0.0, r)), 1.0);
          #include <colorspace_fragment>
          // The middle hides what is below it, or the light of a white body would only look white. Around it light is added.
          gl_FragColor = vec4(gl_FragColor.rgb * strength, mix(0.85 * vTint.a * smoothstep(0.34, 0.2, r), strength, paint));
        }`,
    });
    this.points = new THREE.Points(new THREE.BufferGeometry(), material);
    this.points.frustumCulled = false;
    // Last, or the glass of a light would be painted over its own shine.
    this.points.renderOrder = 1;
    this.points.visible = false;
  }

  /** Pixels that one unit covers at a distance of one unit. */
  setScale(scale: number): void {
    this.points.material.uniforms.scale!.value = scale;
  }

  /** In a bright room light cannot be added any more; there it is painted. */
  setBright(bright: boolean): void {
    this.points.material.uniforms.paint!.value = bright ? 1 : 0;
  }

  begin(): void {
    this.place = [];
    this.tint = [];
    this.size = [];
  }

  add(x: number, y: number, z: number, size: number, color: string, alpha: number): void {
    this.color.set(color);
    this.place.push(x, y, z);
    this.tint.push(this.color.r, this.color.g, this.color.b, alpha);
    this.size.push(size);
  }

  end(): void {
    this.points.visible = this.size.length > 0;
    this.points.geometry.dispose();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.place, 3));
    g.setAttribute('tint', new THREE.Float32BufferAttribute(this.tint, 4));
    g.setAttribute('size', new THREE.Float32BufferAttribute(this.size, 1));
    this.points.geometry = g;
  }

  dispose(): void {
    this.points.geometry.dispose();
    this.points.material.dispose();
  }
}
