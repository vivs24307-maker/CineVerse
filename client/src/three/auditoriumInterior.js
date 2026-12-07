import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * The room around the seats: a closed, realistic auditorium.
 *
 *   ceiling   dark coffered ceiling, timber-look beams, angled LED light lines and recessed downlights
 *   walls     fabric acoustic panels, warm vertical LED strips, line-array speakers, exits and doors
 *   front     framed screen with black masking, pleated red velvet curtains, a valance, stage speakers
 *             and a wall clock that shows this show's start time
 *   back      a projection platform with a reel-to-reel projector (reels turn), the light beam and a sign
 *   floor     patterned carpet on every step, lit handrails and LED step lights on the aisles
 *
 * Everything is built once from the hall's measurements (see hallLayout.js), mostly as instanced or
 * merged meshes so it stays cheap to draw. Returns hooks to dim the house lights and animate details.
 */
export function buildInterior(scene, hall, { showTime = '', textTexture }) {
  const W = hall.halfW;
  const H = hall.wallH;
  const Z = hall.zBack;
  const { screen } = hall;
  const rows = hall.rows;
  const last = rows[rows.length - 1];
  const group = new THREE.Group();
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const v = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);

  // Light sources that dim with the house lights: [material, base colour, level when the lights are down]
  const glowing = [];
  const glow = (color, strength = 1.6, dimTo = 0.2) => {
    const mat = new THREE.MeshBasicMaterial({ color, toneMapped: false });
    glowing.push({ mat, base: new THREE.Color(color).multiplyScalar(strength), dimTo });
    return mat;
  };

  /* ---------------------------------------------------------------- materials */
  const carpetMat = new THREE.MeshStandardMaterial({ map: carpetTexture(), roughness: 0.95 });
  const wallMat = new THREE.MeshStandardMaterial({ color: '#2a2527', roughness: 0.9 });
  const fabricMat = new THREE.MeshStandardMaterial({ map: fabricTexture(), color: '#4a3f42', roughness: 1 });
  const darkMat = new THREE.MeshStandardMaterial({ color: '#111014', roughness: 0.75 });
  const ceilingMat = new THREE.MeshStandardMaterial({ color: '#1c1a1d', roughness: 0.92 });
  const beamMat = new THREE.MeshStandardMaterial({ color: '#3a3133', roughness: 0.7, metalness: 0.05 });
  const brass = new THREE.MeshStandardMaterial({ color: '#c99a52', roughness: 0.32, metalness: 0.85 });
  const steel = new THREE.MeshStandardMaterial({ color: '#b9bec7', roughness: 0.28, metalness: 0.9 });
  const speakerMat = new THREE.MeshStandardMaterial({ map: grilleTexture(), color: '#202024', roughness: 0.85 });
  const velvet = new THREE.MeshPhysicalMaterial({
    color: '#7d0c18', roughness: 0.72, sheen: 1, sheenRoughness: 0.4, sheenColor: new THREE.Color('#ff6070'), side: THREE.DoubleSide,
  });

  const add = (geo, mat, x, y, z, { shadow = false, receive = true } = {}) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = shadow;
    mesh.receiveShadow = receive;
    group.add(mesh);
    return mesh;
  };

  /* ---------------------------------------------------------------- floor & stepped rows */
  add(new THREE.BoxGeometry(W * 2, 0.2, Z + 1.2), carpetMat, 0, -0.1, (Z - 1.2) / 2);
  for (const r of rows) add(new THREE.BoxGeometry(W * 2, r.y, r.depth), carpetMat, 0, r.y / 2, r.z);
  const backDepth = Z - (last.z + last.depth / 2);
  add(new THREE.BoxGeometry(W * 2, last.y, backDepth), carpetMat, 0, last.y / 2, Z - backDepth / 2);
  // a thin dark nosing on every step edge, like real cinema stairs
  const nosing = new THREE.InstancedMesh(new THREE.BoxGeometry(W * 2, 0.025, 0.06), darkMat, rows.length);
  rows.forEach((r, i) => { m4.makeTranslation(0, r.y + 0.01, r.z - r.depth / 2 + 0.03); nosing.setMatrixAt(i, m4); });
  group.add(nosing);

  /* ---------------------------------------------------------------- walls */
  for (const sx of [-1, 1]) add(new THREE.BoxGeometry(0.3, H, Z + 1.6), wallMat, sx * (W + 0.15), H / 2, (Z - 1.2) / 2);
  add(new THREE.BoxGeometry(W * 2 + 0.6, H, 0.3), wallMat, 0, H / 2, Z + 0.15);
  add(new THREE.BoxGeometry(W * 2 + 0.6, H, 0.3), darkMat, 0, H / 2, -1.05);

  // Side walls: fabric panels with warm LED strips between them, a dark wainscot below
  const bay = 2.6;
  const bays = Math.max(3, Math.floor((Z - 1) / bay));
  const panelH = H - 1.9;
  const panels = new THREE.InstancedMesh(new THREE.BoxGeometry(0.08, panelH, bay - 0.22), fabricMat, bays * 2);
  const strips = new THREE.InstancedMesh(new THREE.BoxGeometry(0.05, panelH, 0.05), glow('#ff7a26', 2.2, 0.45), (bays + 1) * 2);
  const wainscot = new THREE.InstancedMesh(new THREE.BoxGeometry(0.1, 1, bay), darkMat, bays * 2);
  let pi = 0; let si = 0; let wi = 0;
  for (const sx of [-1, 1]) {
    for (let b = 0; b < bays; b++) {
      const z = 0.4 + bay * (b + 0.5);
      const floor = Math.max(0, hallFloorAt(rows, z));
      m4.makeTranslation(sx * (W - 0.05), floor + 1.1 + panelH / 2 - 0.2, z);
      panels.setMatrixAt(pi++, m4);
      m4.makeTranslation(sx * (W - 0.06), floor + 0.5, z);
      wainscot.setMatrixAt(wi++, m4);
    }
    for (let b = 0; b <= bays; b++) {
      const z = 0.4 + bay * b;
      const floor = Math.max(0, hallFloorAt(rows, z));
      m4.makeTranslation(sx * (W - 0.03), floor + 0.9 + panelH / 2, z);
      strips.setMatrixAt(si++, m4);
    }
  }
  group.add(panels, strips, wainscot);

  // Line-array speakers hung on the side walls, angled down at the audience
  const cabinet = new THREE.BoxGeometry(0.62, 0.26, 0.5);
  const arrayCount = Math.max(2, Math.round(Z / 6.5));
  const speakers = new THREE.InstancedMesh(cabinet, speakerMat, arrayCount * 2 * 4);
  let ki = 0;
  for (const sx of [-1, 1]) {
    for (let a = 0; a < arrayCount; a++) {
      const z = 2.6 + ((Z - 4) * (a + 0.5)) / arrayCount;
      for (let c = 0; c < 4; c++) {
        q.setFromEuler(new THREE.Euler(0, -sx * Math.PI / 2, (sx * (0.05 + c * 0.07))));
        v.set(sx * (W - 0.42), H * 0.66 - c * 0.27, z);
        m4.compose(v, q, one);
        speakers.setMatrixAt(ki++, m4);
      }
    }
  }
  speakers.castShadow = true;
  group.add(speakers);

  // Back wall: the same fabric panels and warm strips, with a dark projection-booth window up high
  const backBays = Math.max(3, Math.round((W * 2) / bay));
  const backBay = (W * 2) / backBays;
  const backPanelH = H - last.y - 1.4;
  const backPanels = new THREE.InstancedMesh(new THREE.BoxGeometry(backBay - 0.22, backPanelH, 0.08), fabricMat, backBays);
  const backStrips = new THREE.InstancedMesh(new THREE.BoxGeometry(0.05, backPanelH, 0.05), glow('#ff7a26', 2.2, 0.45), backBays + 1);
  for (let b = 0; b < backBays; b++) {
    m4.makeTranslation(-W + backBay * (b + 0.5), last.y + 1.1 + backPanelH / 2, Z - 0.05);
    backPanels.setMatrixAt(b, m4);
  }
  for (let b = 0; b <= backBays; b++) {
    m4.makeTranslation(-W + backBay * b, last.y + 1.1 + backPanelH / 2, Z - 0.03);
    backStrips.setMatrixAt(b, m4);
  }
  group.add(backPanels, backStrips);
  const boothY = Math.min(H - 0.75, last.y + 3.4);
  add(new THREE.BoxGeometry(3.4, 0.9, 0.12), new THREE.MeshPhysicalMaterial({ color: '#0d1420', roughness: 0.08, metalness: 0.2, transmission: 0, clearcoat: 1 }), 0, boothY, Z - 0.1, { receive: false });
  add(new THREE.BoxGeometry(3.6, 1.1, 0.06), brass, 0, boothY, Z - 0.04, { receive: false });

  /* ---------------------------------------------------------------- ceiling */
  add(new THREE.BoxGeometry(W * 2 + 0.6, 0.2, Z + 1.6), ceilingMat, 0, H + 0.1, (Z - 1.2) / 2, { receive: false });
  const beamCount = Math.floor(Z / 3) + 1;
  const beams = new THREE.InstancedMesh(new THREE.BoxGeometry(W * 2, 0.36, 0.34), beamMat, beamCount);
  for (let i = 0; i < beamCount; i++) { m4.makeTranslation(0, H - 0.18, 0.6 + i * 3); beams.setMatrixAt(i, m4); }
  group.add(beams);
  // Angled light lines in each ceiling bay, and recessed downlights
  const lineGeo = new THREE.BoxGeometry(W * 0.62, 0.03, 0.05);
  const lines = new THREE.InstancedMesh(lineGeo, glow('#fff1dc', 2.4, 0.08), (beamCount - 1) * 3);
  const downs = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.09, 0.09, 0.03, 16), glow('#ffe1b0', 2.6, 0.05), (beamCount - 1) * 4);
  let li = 0; let di = 0;
  for (let i = 0; i < beamCount - 1; i++) {
    const zc = 2.1 + i * 3;
    for (const [x, ang] of [[-W * 0.55, 0.32], [0, -0.32], [W * 0.55, 0.32]]) {
      q.setFromEuler(new THREE.Euler(0, ang, 0));
      m4.compose(v.set(x, H - 0.02, zc), q, one);
      lines.setMatrixAt(li++, m4);
    }
    for (const x of [-W * 0.82, -W * 0.28, W * 0.28, W * 0.82]) {
      m4.makeTranslation(x, H - 0.015, zc + 0.9);
      downs.setMatrixAt(di++, m4);
    }
  }
  group.add(lines, downs);

  /* ---------------------------------------------------------------- front: screen, masking, curtains */
  const sw = screen.w; const sh = screen.h; const cy = screen.cy;
  add(new THREE.BoxGeometry(sw + 0.7, sh + 0.7, 0.16), darkMat, 0, cy, -0.75);
  const frameMat = glow('#ff6a2a', 1.4, 0.15); // a thin warm halo line around the screen frame
  for (const [w, h, x, y] of [[sw + 0.5, 0.03, 0, cy + sh / 2 + 0.25], [sw + 0.5, 0.03, 0, cy - sh / 2 - 0.25], [0.03, sh + 0.5, -sw / 2 - 0.25, cy], [0.03, sh + 0.5, sw / 2 + 0.25, cy]]) {
    add(new THREE.BoxGeometry(w, h, 0.02), frameMat, x, y, -0.66, { receive: false });
  }
  // stage with a lit lip
  add(new THREE.BoxGeometry(W * 2, 0.55, 1.7), darkMat, 0, 0.275, -0.05);
  add(new THREE.BoxGeometry(W * 2, 0.025, 0.04), glow('#ffb46b', 1.8, 0.5), 0, 0.5, 0.79);
  // pleated velvet curtains filling the wall either side of the screen, and a valance on top
  const curtainTop = Math.min(H - 0.2, cy + sh / 2 + 0.9);
  const curtainW = Math.max(0.6, W - sw / 2 - 0.45);
  for (const sx of [-1, 1]) {
    const c = add(pleatedCurtain(curtainW, curtainTop - 0.55, 0.09), velvet, sx * (sw / 2 + 0.4 + curtainW / 2), 0.55 + (curtainTop - 0.55) / 2, -0.5);
    c.castShadow = false;
  }
  add(pleatedCurtain(sw + 1.2, 0.7, 0.05, 40), velvet, 0, curtainTop - 0.15, -0.45);

  // screen speakers on the stage, either side
  for (const sx of [-1, 1]) {
    add(new THREE.BoxGeometry(0.8, 1.6, 0.6), speakerMat, sx * (sw / 2 - 0.2), 1.35, 0.25, { shadow: true });
  }

  // Wall clock beside the screen with this show's time
  const clockCanvas = document.createElement('canvas');
  clockCanvas.width = clockCanvas.height = 256;
  const clockTex = new THREE.CanvasTexture(clockCanvas);
  clockTex.colorSpace = THREE.SRGBColorSpace;
  const clockR = Math.min(0.55, Math.max(0.32, (W - sw / 2 - 0.5) * 0.45));
  const clockX = sw / 2 + 0.45 + clockR + 0.1;
  const clockY = Math.min(H - clockR - 0.3, cy + sh / 2 - clockR);
  const clockFace = new THREE.Mesh(new THREE.CircleGeometry(clockR, 48), new THREE.MeshBasicMaterial({ map: clockTex, toneMapped: false }));
  clockFace.position.set(clockX, clockY, -0.3);
  const clockRing = new THREE.Mesh(new THREE.TorusGeometry(clockR, 0.045, 12, 48), brass);
  clockRing.position.copy(clockFace.position);
  group.add(clockFace, clockRing);
  const drawClock = (blink) => drawClockFace(clockCanvas.getContext('2d'), showTime, blink);
  drawClock(true);
  clockTex.needsUpdate = true;

  /* ---------------------------------------------------------------- doors & exits */
  const exitTex = textTexture('EXIT', { w: 128, h: 48, bg: '#0c6b3a', color: '#d8ffe9', font: '700 30px Inter, system-ui, sans-serif' });
  const exitMat = new THREE.MeshBasicMaterial({ map: exitTex, toneMapped: false });
  for (const sx of [-1, 1]) {
    for (const z of [2.6, Z - 1.1]) {
      const floor = hallFloorAt(rows, z);
      add(new THREE.BoxGeometry(0.06, 2.3, 1.3), darkMat, sx * (W - 0.03), floor + 1.15, z);
      add(new THREE.BoxGeometry(0.05, 0.05, 0.9), steel, sx * (W - 0.09), floor + 1.05, z);
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.26), exitMat);
      sign.position.set(sx * (W - 0.06), floor + 2.6, z);
      sign.rotation.y = -sx * Math.PI / 2;
      group.add(sign);
    }
  }

  /* ---------------------------------------------------------------- aisles: handrails & step lights */
  const railX = W - 0.32;
  for (const sx of [-1, 1]) {
    const pts = rows.map((r) => new THREE.Vector3(sx * railX, r.y + 0.95, r.z));
    pts.unshift(new THREE.Vector3(sx * railX, 0.95, rows[0].z - rows[0].depth));
    const curve = new THREE.CatmullRomCurve3(pts);
    group.add(new THREE.Mesh(new THREE.TubeGeometry(curve, rows.length * 6, 0.035, 8), brass));
    const under = new THREE.CatmullRomCurve3(pts.map((p) => p.clone().add(new THREE.Vector3(0, -0.07, 0))));
    group.add(new THREE.Mesh(new THREE.TubeGeometry(under, rows.length * 6, 0.012, 6), glow('#ff8a2e', 2.4, 0.9)));
    const posts = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.025, 0.025, 0.95, 8), brass, Math.ceil(pts.length / 2));
    let n = 0;
    pts.forEach((p, i) => { if (i % 2 === 0) { m4.makeTranslation(p.x, p.y - 0.475, p.z); posts.setMatrixAt(n++, m4); } });
    posts.count = n;
    group.add(posts);
  }
  const spots = [];
  for (const r of rows) {
    for (const x of [...r.aisleXs, -(r.halfWidth + 0.6), r.halfWidth + 0.6]) spots.push([x, r.y + 0.02, r.z - r.depth / 2 + 0.05]);
  }
  const leds = new THREE.InstancedMesh(new THREE.BoxGeometry(0.5, 0.025, 0.04), glow('#ffc070', 2.2, 1), spots.length);
  spots.forEach(([x, y, z], k) => { m4.makeTranslation(x, y, z); leds.setMatrixAt(k, m4); });
  group.add(leds);

  /* ---------------------------------------------------------------- back: projection platform */
  const platTop = last.y + 0.95;
  const platZ = Z - 0.75;
  add(new THREE.BoxGeometry(2.6, platTop - last.y, 1.3), darkMat, 0, last.y + (platTop - last.y) / 2, platZ, { shadow: true });
  add(new THREE.BoxGeometry(2.6, 0.03, 0.04), glow('#ff8a2e', 2, 0.7), 0, platTop - 0.02, platZ - 0.66);
  const projector = buildProjector(steel, darkMat, brass);
  projector.group.position.set(0, platTop, platZ);
  projector.group.rotation.y = Math.PI; // lens faces the screen (-z)
  group.add(projector.group);
  const lens = new THREE.Vector3(0, platTop + 0.55, platZ - 0.62);
  // Sign on the back wall
  const signTex = textTexture('PROJECTION  ·  CINEVERSE', { w: 1024, h: 96, color: '#ffb36b', font: '700 54px Inter, system-ui, sans-serif' });
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 0.4), new THREE.MeshBasicMaterial({ map: signTex, transparent: true, toneMapped: false }));
  sign.position.set(0, Math.min(boothY - 0.85, platTop + 1.7), Z - 0.14);
  sign.rotation.y = Math.PI;
  group.add(sign);

  // The projector's light beam to the screen
  const screenCentre = new THREE.Vector3(0, cy, -0.6);
  const len = lens.distanceTo(screenCentre);
  const cone = new THREE.ConeGeometry(1, len, 40, 1, true);
  cone.translate(0, -len / 2, 0);
  const beamCanvas = document.createElement('canvas');
  beamCanvas.width = 4; beamCanvas.height = 128;
  const bctx = beamCanvas.getContext('2d');
  const bg = bctx.createLinearGradient(0, 0, 0, 128);
  bg.addColorStop(0, 'rgba(255,255,255,0)');
  bg.addColorStop(0.08, 'rgba(255,255,255,1)');
  bg.addColorStop(0.7, 'rgba(255,255,255,0.18)');
  bg.addColorStop(1, 'rgba(255,255,255,0)');
  bctx.fillStyle = bg;
  bctx.fillRect(0, 0, 4, 128);
  const beam = new THREE.Mesh(cone, new THREE.MeshBasicMaterial({
    color: '#cfe0ff', map: new THREE.CanvasTexture(beamCanvas), transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
  }));
  beam.position.copy(lens);
  beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), screenCentre.clone().sub(lens).normalize());
  beam.scale.set(sw / 2, 1, sh / 2);
  group.add(beam);
  // the lens itself glows
  add(new THREE.CircleGeometry(0.11, 24), glow('#e6f0ff', 2.6, 1), lens.x, lens.y, lens.z - 0.005, { receive: false }).rotation.y = Math.PI;

  scene.add(group);

  /* ---------------------------------------------------------------- hooks */
  let lastSecond = -1;
  return {
    beam,
    setHouseLevel(level) {
      for (const g of glowing) {
        const k = g.dimTo + (1 - g.dimTo) * level;
        g.mat.color.copy(g.base).multiplyScalar(k);
      }
    },
    update(t, dt) {
      projector.reels.forEach((r, i) => { r.rotation.x += dt * (i ? 1.3 : 1.1); });
      const sec = Math.floor(t);
      if (sec !== lastSecond) {
        lastSecond = sec;
        drawClock(sec % 2 === 0);
        clockTex.needsUpdate = true;
      }
    },
  };
}

/* =================================================================== helpers */

function hallFloorAt(rows, z) {
  if (z < rows[0].z - rows[0].depth / 2) return 0;
  for (const r of rows) if (z <= r.z + r.depth / 2) return r.y;
  return rows[rows.length - 1].y;
}

/** A curtain: a plane folded into soft pleats (bigger folds near the bottom, like heavy velvet). */
function pleatedCurtain(width, height, depth, folds = Math.max(8, Math.round(width * 5))) {
  const geo = new THREE.PlaneGeometry(width, height, folds * 6, 10);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const sag = 1 + 0.35 * (0.5 - y / height);
    pos.setZ(i, Math.sin((x / width) * folds * Math.PI * 2) * depth * sag);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Reel-to-reel film projector: body, lens barrel, two spoked reels on arms. */
function buildProjector(steel, dark, brass) {
  const g = new THREE.Group();
  const add = (geo, mat, x, y, z) => { const mesh = new THREE.Mesh(geo, mat); mesh.position.set(x, y, z); mesh.castShadow = true; g.add(mesh); return mesh; };
  add(new THREE.CylinderGeometry(0.12, 0.2, 0.25, 16), dark, 0, 0.12, 0);           // pedestal foot
  add(new THREE.BoxGeometry(0.62, 0.5, 0.95), dark, 0, 0.5, 0);                     // body
  add(new THREE.BoxGeometry(0.64, 0.12, 0.97), steel, 0, 0.78, 0);                  // top plate
  const louvres = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.32, 0.6), steel);    // vents on both sides
  for (const sx of [-1, 1]) { const l = louvres.clone(); l.position.set(sx * 0.32, 0.5, -0.05); g.add(l); }
  const barrel = add(new THREE.CylinderGeometry(0.13, 0.15, 0.42, 24), steel, 0, 0.55, 0.62);
  barrel.rotation.x = Math.PI / 2;
  add(new THREE.TorusGeometry(0.135, 0.02, 8, 24), brass, 0, 0.55, 0.83);
  const reels = [];
  for (const [z, r] of [[0.3, 0.42], [-0.36, 0.42]]) {
    add(new THREE.BoxGeometry(0.05, 0.42, 0.05), steel, 0.16, 0.98, z);              // arm
    const reel = new THREE.Group();
    reel.position.set(0.16, 1.2 + r * 0.55, z);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.025, 8, 40), steel);
    ring.rotation.y = Math.PI / 2;
    reel.add(ring);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.1, 16), brass);
    hub.rotation.z = Math.PI / 2;
    reel.add(hub);
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.96, r * 0.96, 0.02, 40), new THREE.MeshStandardMaterial({ color: '#1b1b1f', roughness: 0.4, metalness: 0.6, transparent: true, opacity: 0.55 }));
    disc.rotation.z = Math.PI / 2;
    reel.add(disc);
    const spokes = [];
    for (let s = 0; s < 6; s++) {
      const sp = new THREE.BoxGeometry(0.03, r * 0.9, 0.03);
      sp.translate(0, r * 0.45, 0);
      sp.rotateX((s / 6) * Math.PI * 2);
      spokes.push(sp);
    }
    reel.add(new THREE.Mesh(mergeGeometries(spokes), steel));
    reels.push(reel);
    g.add(reel);
  }
  return { group: g, reels };
}

/** Clock face: brass ring is a mesh; the face shows the show's start time with a blinking colon. */
function drawClockFace(ctx, showTime, blink) {
  const S = 256;
  ctx.clearRect(0, 0, S, S);
  const g = ctx.createRadialGradient(S / 2, S / 2, 10, S / 2, S / 2, S / 2);
  g.addColorStop(0, '#1d1a17');
  g.addColorStop(1, '#0c0b0a');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(S / 2, S / 2, S / 2, 0, Math.PI * 2); ctx.fill();
  // minute ticks
  ctx.strokeStyle = '#c99a52';
  for (let i = 0; i < 60; i++) {
    const a = (i / 60) * Math.PI * 2;
    const r1 = i % 5 === 0 ? 102 : 110;
    ctx.lineWidth = i % 5 === 0 ? 4 : 1.5;
    ctx.beginPath();
    ctx.moveTo(S / 2 + Math.sin(a) * r1, S / 2 - Math.cos(a) * r1);
    ctx.lineTo(S / 2 + Math.sin(a) * 118, S / 2 - Math.cos(a) * 118);
    ctx.stroke();
  }
  const [hm = '--:--', ap = ''] = String(showTime || '').split(' ');
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd08a';
  ctx.font = '800 58px Inter, system-ui, sans-serif';
  ctx.fillText(blink ? hm : hm.replace(':', ' '), S / 2, S / 2 + 14);
  ctx.font = '700 22px Inter, system-ui, sans-serif';
  ctx.fillStyle = '#ff9a4a';
  ctx.fillText(ap, S / 2, S / 2 + 46);
  ctx.font = '700 15px Inter, system-ui, sans-serif';
  ctx.fillStyle = '#b89a78';
  ctx.fillText('SHOWTIME', S / 2, S / 2 - 46);
}

/* ---------------------------------------------------------------- procedural textures */

function canvasTexture(size, draw, repeat = [1, 1]) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(...repeat);
  tex.anisotropy = 4;
  return tex;
}

/** Deep burgundy cinema carpet with a small repeating motif and fibre noise. */
function carpetTexture() {
  return canvasTexture(256, (ctx, S) => {
    ctx.fillStyle = '#2a1416';
    ctx.fillRect(0, 0, S, S);
    for (let i = 0; i < 9000; i++) {
      ctx.fillStyle = `rgba(${Math.random() > 0.5 ? '255,200,180' : '0,0,0'},${Math.random() * 0.06})`;
      ctx.fillRect(Math.random() * S, Math.random() * S, 1.5, 1.5);
    }
    ctx.strokeStyle = 'rgba(214,140,70,0.22)';
    ctx.lineWidth = 2;
    for (let y = 0; y < S; y += 64) {
      for (let x = 0; x < S; x += 64) {
        const ox = (y / 64) % 2 ? 32 : 0;
        ctx.beginPath();
        ctx.moveTo(x + ox + 32, y + 18); ctx.lineTo(x + ox + 46, y + 32); ctx.lineTo(x + ox + 32, y + 46); ctx.lineTo(x + ox + 18, y + 32); ctx.closePath();
        ctx.stroke();
      }
    }
  }, [6, 6]);
}

/** Woven acoustic fabric. */
function fabricTexture() {
  return canvasTexture(128, (ctx, S) => {
    ctx.fillStyle = '#8a8085';
    ctx.fillRect(0, 0, S, S);
    for (let y = 0; y < S; y += 2) {
      ctx.fillStyle = `rgba(0,0,0,${0.05 + Math.random() * 0.06})`;
      ctx.fillRect(0, y, S, 1);
    }
    for (let x = 0; x < S; x += 2) {
      ctx.fillStyle = `rgba(255,255,255,${Math.random() * 0.04})`;
      ctx.fillRect(x, 0, 1, S);
    }
  }, [2, 4]);
}

/** Speaker grille: tiny holes. */
function grilleTexture() {
  return canvasTexture(64, (ctx, S) => {
    ctx.fillStyle = '#6a6a70';
    ctx.fillRect(0, 0, S, S);
    ctx.fillStyle = '#141416';
    for (let y = 2; y < S; y += 4) for (let x = (y / 4) % 2 ? 4 : 2; x < S; x += 4) { ctx.beginPath(); ctx.arc(x, y, 1.2, 0, Math.PI * 2); ctx.fill(); }
  }, [3, 2]);
}
