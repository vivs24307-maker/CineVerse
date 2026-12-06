import * as THREE from 'three';

export const AUDITORIUM_REVEAL_MS = 3900;

export function buildAuditorium(releaseGeometry, releaseMaterial) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#07060b');
  scene.fog = new THREE.FogExp2('#100a14', .033);

  function material(color, emissive = '#000000', emissiveIntensity = 0, roughness = .74) {
    const surface = new THREE.MeshStandardMaterial({ color, emissive, emissiveIntensity, roughness });
    releaseMaterial.add(surface);
    return surface;
  }

  function box(size, position, surface, parent = scene) {
    const shape = new THREE.BoxGeometry(...size);
    releaseGeometry.add(shape);
    const mesh = new THREE.Mesh(shape, surface);
    mesh.position.set(...position);
    parent.add(mesh);
    return mesh;
  }

  const velvet = material('#601c31', '#320b16', .65);
  const armrest = material('#2a1824');
  const wall = material('#261823', '#1c111d', .32);
  const panel = material('#321926', '#230f1d', .45);
  const floor = material('#201822', '#231722', .32, .3);
  const trim = material('#a56b45', '#5a3020', .45);
  const aisle = material('#ffb45c', '#ff9a57', 2.1);
  const canvas = material('#89899d', '#aabfff', 0);
  const lens = material('#5197d8', '#9dd5ff', 0);

  scene.add(new THREE.HemisphereLight('#dbb4c4', '#39202f', .92));
  const screenLight = new THREE.PointLight('#a2c6ff', 0, 17, 1.5);
  screenLight.position.set(0, 3.65, -10.35);
  scene.add(screenLight);
  box([15, .18, 26], [0, -.09, -2.5], floor);
  box([15, .22, 26], [0, 6.25, -2.5], wall);
  box([15, 6.2, .28], [0, 3.1, -13], wall);
  box([10.3, 4.43, .21], [0, 3.47, -12.84], armrest);
  box([9.9, 4, .1], [0, 3.47, -12.67], canvas);
  box([3.52, .2, .3], [0, 5.7, 8.15], trim);

  const doors = [-1, 1].map((side) => {
    const leaf = new THREE.Group();
    leaf.position.set(side * 1.62, .02, 8.2);
    box([1.62, 5.6, .17], [-side * .81, 2.79, 0], wall, leaf);
    box([1.49, 5.31, .08], [-side * .81, 2.79, .11], panel, leaf);
    box([.05, .45, .11], [-side * 1.36, 2.18, .19], trim, leaf);
    scene.add(leaf);
    box([.18, 5.85, .32], [side * 1.7, 2.9, 8.16], trim);
    box([.29, 6.2, 26], [side * 7.35, 3.1, -2.5], wall);
    box([.045, .024, 19], [side * 1.24, .018, -2.55], aisle);
    box([.087, .08, 19], [side * 1.36, .037, -2.55], trim);
    for (let z = -11; z <= 7; z += 2.25) {
      box([.13, 4.2, 1.62], [side * 7.14, 2.75, z], panel);
      box([.11, .075, .44], [side * 6.99, 3.77, z], aisle);
    }
    return leaf;
  });

  const seatBack = new THREE.BoxGeometry(.91, .97, .23);
  const seatBase = new THREE.BoxGeometry(.88, .27, .78);
  const arm = new THREE.BoxGeometry(.115, .55, .88);
  [seatBack, seatBase, arm].forEach((shape) => releaseGeometry.add(shape));
  const rows = 10;
  const columns = 5;
  const count = rows * columns * 2;
  const backs = new THREE.InstancedMesh(seatBack, velvet, count);
  const bases = new THREE.InstancedMesh(seatBase, velvet, count);
  const arms = new THREE.InstancedMesh(arm, armrest, count * 2);
  const cursor = new THREE.Object3D();
  function place(mesh, index, x, y, z, tilt = 0) {
    cursor.position.set(x, y, z);
    cursor.rotation.x = tilt;
    cursor.updateMatrix();
    mesh.setMatrixAt(index, cursor.matrix);
  }
  let index = 0;
  for (let row = 0; row < rows; row++) {
    for (const side of [-1, 1]) {
      for (let column = 0; column < columns; column++) {
        const x = side * (1.85 + column * 1.05);
        const z = 6.6 - row * 1.67;
        place(backs, index, x, .94, z + .26, .13);
        place(bases, index, x, .46, z - .07);
        place(arms, index * 2, x - .45, .45, z);
        place(arms, index * 2 + 1, x + .45, .45, z);
        index++;
      }
    }
  }
  scene.add(backs, bases, arms);

  box([.55, .28, .33], [0, 5.46, 5.85], armrest);
  box([.24, .12, .055], [0, 5.43, 5.66], lens);
  const beamLength = 18.3;
  const beam = new THREE.CylinderGeometry(.045, 3.8, beamLength, 36, 1, true);
  releaseGeometry.add(beam);
  const glow = new THREE.ShaderMaterial({
    uniforms: { intensity: { value: 0 } },
    vertexShader: `
      varying vec2 beamUV;
      void main() {
        beamUV = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float intensity;
      varying vec2 beamUV;
      void main() {
        float fade = smoothstep(0.02, 0.86, beamUV.y);
        gl_FragColor = vec4(0.37, 0.62, 1.0, fade * intensity * 0.14);
      }
    `,
    blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide,
  });
  releaseMaterial.add(glow);
  const rays = new THREE.Mesh(beam, glow);
  const projector = new THREE.Vector3(0, 5.43, 5.62);
  const target = new THREE.Vector3(0, 3.53, -12.58);
  rays.position.lerpVectors(target, projector, .5);
  rays.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), projector.clone().sub(target).normalize());
  scene.add(rays);

  return {
    draw(renderer, camera, progress) {
      const open = THREE.MathUtils.smoothstep(progress, 0, .29);
      doors.forEach((door, index) => { door.rotation.y = (index === 0 ? 1 : -1) * open * 1.47; });
      const travel = THREE.MathUtils.smoothstep(progress, .11, 1);
      const light = THREE.MathUtils.smoothstep(progress, .62, .93);
      rays.visible = light > 0;
      glow.uniforms.intensity.value = light;
      lens.emissiveIntensity = 2.85 * light;
      screenLight.intensity = 95 * light;
      canvas.emissiveIntensity = .05 + .38 * light;
      camera.position.set(0, 1.5, THREE.MathUtils.lerp(10.35, 2.15, travel));
      camera.lookAt(0, THREE.MathUtils.lerp(2.35, 3.1, travel), -12);
      renderer.render(scene, camera);
    },
  };
}
