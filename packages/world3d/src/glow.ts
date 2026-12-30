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
      uniforms: { scale: { value: 1000 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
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
        varying vec4 vTint;
        void main() {
          float r = length(gl_PointCoord - 0.5) * 2.0;
          if (r > 1.0) discard;
          float light = pow(1.0 - r, 2.2) + 0.8 * smoothstep(0.32, 0.0, r);
          gl_FragColor = vec4(mix(vTint.rgb, vec3(1.0), 0.6 * smoothstep(0.25, 0.0, r)), vTint.a * min(1.0, light));
          #include <colorspace_fragment>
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
