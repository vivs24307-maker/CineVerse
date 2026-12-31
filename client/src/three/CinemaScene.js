import { seatMotion } from '../motion/motion.js';
import { prefersReducedMotion } from '../motion/prefs.js';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { buildInterior } from './auditoriumInterior.js';
import { eyePoint, tierOf } from './hallLayout.js';

/**
 * The 3D auditorium. Framework-agnostic: give it a DOM node and a hall (from buildHall)
 * and it handles rendering, camera flights, hover/click picking and "view from seat" snapshots.
 *
 * Modes:  overview (the whole hall from the back, under the ceiling) -> block (fly to a block, pick seats)
 *         -> pov (sit in the seat).  Plus 'free' (fly anywhere with mouse/keys/buttons) and 'tour'
 *         (an automatic fly-through of the auditorium).
 */

const COLORS = {
  sold: new THREE.Color('#3a3c4a'),
  selected: new THREE.Color('#2ee27d'),
  preview: new THREE.Color('#ffd166'),
  white: new THREE.Color('#ffffff'),
};

const PEOPLE = ['#2a2d3a', '#3b2f3a', '#243442', '#40372c', '#2f3a31', '#3a2a2a'].map((c) => new THREE.Color(c));
const MAX_MARKERS = 12;
const BASE_FOV = 55;
const FREE_FOV = 62;
const POV_FOV = 66;
const KEYS = { KeyW: 'f', ArrowUp: 'f', KeyS: 'b', ArrowDown: 'b', KeyA: 'l', ArrowLeft: 'l', KeyD: 'r', ArrowRight: 'r', KeyE: 'u', PageUp: 'u', Space: 'u', KeyQ: 'd', PageDown: 'd', ShiftLeft: 'd' };
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const hash = (s) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); };

/** One box-ish part of a seat: rounded, positioned, with a baked brightness so cushions and frames differ. */
function part(w, h, d, x, y, z, shade = 1, rotX = 0, radius = 0.05) {
  let g = new RoundedBoxGeometry(w, h, d, 1, Math.min(radius, w / 2.01, h / 2.01, d / 2.01));
  if (g.index) g = g.toNonIndexed();
  if (rotX) g.rotateX(rotX);
  g.translate(x, y, z);
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 3).fill(shade), 3));
  return g;
}

// Seats face -z (towards the screen); the origin is on the floor under the middle of the seat.
function seatGeometry(kind, w) {
  if (kind === 'recliner') {
    return mergeGeometries([
      part(w * 0.88, 0.3, 0.86, 0, 0.15, 0.06, 0.28),
      part(w * 0.7, 0.18, 0.62, 0, 0.42, -0.02, 1, 0, 0.08),
      part(w * 0.68, 0.1, 0.42, 0, 0.4, -0.56, 0.92, -0.2, 0.05),
      part(w * 0.7, 0.86, 0.17, 0, 0.84, 0.44, 0.95, 0.36, 0.08),
      part(w * 0.46, 0.2, 0.13, 0, 1.2, 0.56, 1, 0.36, 0.06),
      part(0.14, 0.36, 0.8, -w * 0.43, 0.5, 0.04, 0.45, 0, 0.06),
      part(0.14, 0.36, 0.8, w * 0.43, 0.5, 0.04, 0.45, 0, 0.06),
    ]);
  }
  if (kind === 'sofa') {
    return mergeGeometries([
      part(w * 0.96, 0.3, 0.95, 0, 0.15, 0.06, 0.28),
      part(w * 0.39, 0.2, 0.7, -w * 0.2, 0.43, -0.04, 1, 0, 0.09),
      part(w * 0.39, 0.2, 0.7, w * 0.2, 0.43, -0.04, 1, 0, 0.09),
      part(w * 0.8, 0.74, 0.2, 0, 0.8, 0.44, 0.95, 0.24, 0.09),
      part(w * 0.3, 0.26, 0.12, -w * 0.2, 0.74, 0.3, 0.8, 0.3, 0.06),
      part(w * 0.3, 0.26, 0.12, w * 0.2, 0.74, 0.3, 0.8, 0.3, 0.06),
      part(0.17, 0.44, 0.92, -w * 0.45, 0.5, 0.04, 0.6, 0, 0.08),
      part(0.17, 0.44, 0.92, w * 0.45, 0.5, 0.04, 0.6, 0, 0.08),
    ]);
  }
  return mergeGeometries([
    part(w * 0.5, 0.34, 0.3, 0, 0.17, 0.06, 0.22),
    part(w * 0.84, 0.13, 0.48, 0, 0.42, -0.05, 1),
    part(w * 0.84, 0.66, 0.11, 0, 0.78, 0.25, 0.9, 0.14),
    part(0.07, 0.22, 0.46, -w * 0.47, 0.52, -0.03, 0.3, 0, 0.03),
    part(0.07, 0.22, 0.46, w * 0.47, 0.52, -0.03, 0.3, 0, 0.03),
  ]);
}

function personGeometry() {
  let head = new THREE.SphereGeometry(0.125, 12, 9);
  head = head.toNonIndexed();
  head.translate(0, 1.2, 0.1);
  head.setAttribute('color', new THREE.BufferAttribute(new Float32Array(head.attributes.position.count * 3).fill(1.5), 3));
  return mergeGeometries([head, part(0.42, 0.52, 0.22, 0, 0.82, 0.13, 1, 0.1, 0.1)]);
}

function textTexture(text, { size = 64, color = '#ffffff', bg = null, font = '700 40px Inter, system-ui, sans-serif', w = size, h = size } = {}) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  if (bg) { ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h); }
  ctx.fillStyle = color;
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, h / 2 + 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class CinemaScene {
  constructor(container, { hall, movie = {}, showTime = '', onSeatClick, onBlockClick, onModeChange, formatPrice = (n) => `₹${n}` }) {
    this.container = container;
    this.hall = hall;
    this.showTime = showTime;
    this.movie = movie;
    this.cb = { onSeatClick, onBlockClick, onModeChange };
    this.formatPrice = formatPrice;

    this.mode = 'overview';
    this.activeBlock = null;
    this.hoverBlock = null;
    this.hoverSeat = null;
    this.unavailable = new Set();
    this.selected = [];
    this.preview = [];
    this.povSeats = [];
    this.az = 0;
    this.zoom = 1;
    this.lightLevel = 1;
    this.lightTarget = 1;
    this.lightOverride = null;
    this.pointer = { x: 0, y: 0, inside: false, dirty: false, down: null, dragged: false };
    this.flight = null;
    this.seatAnimations = new Map();
    this.seatMatrix = new THREE.Matrix4();
    this.motionPreference = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    this.disposed = false;
    // free flight: where the camera is and which way it looks; held = keys/buttons currently pressed
    this.free = { pos: new THREE.Vector3(), yaw: 0, pitch: 0 };
    this.held = { f: 0, b: 0, l: 0, r: 0, u: 0, d: 0 };
    this.tour = null;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.perf = { frames: 0, time: 0 };
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.95;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.canvas = this.renderer.domElement;
    this.canvas.className = 'stage-canvas';
    container.appendChild(this.canvas);

    this.tooltip = document.createElement('div');
    this.tooltip.className = 'stage-tooltip';
    container.appendChild(this.tooltip);
    this.tooltipAnchor = null;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#050406');
    // Soft studio reflections so metal, leather and velvet catch the light like the real thing
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    this.scene.environment = this.envTex;
    this.scene.environmentIntensity = 0.32;

    this.camera = new THREE.PerspectiveCamera(BASE_FOV, 1, 0.1, 400);
    this.snapCamera = new THREE.PerspectiveCamera(POV_FOV, 16 / 9, 0.1, 400);
    this.pose = { pos: new THREE.Vector3(), target: new THREE.Vector3() };
    this.raycaster = new THREE.Raycaster();
    this.clock = new THREE.Clock();

    this.buildLights();
    this.interior = buildInterior(this.scene, hall, { showTime, textTexture });
    this.beam = this.interior.beam;
    this.buildScreen();
    this.buildSeats();
    this.buildBlocks();
    this.buildMarkers();
    this.buildRowLabels();

    // Glow around the LED strips, screen and lamps (switched off automatically on slow devices)
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.42, 0.45, 0.93);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.useBloom = true;

    this.resize();
    const start = this.goalPose();
    // Establishing shot: start at the screen end of the hall and glide back to the seats
    this.pose.pos.set(hall.halfW * -0.35, hall.wallH - 1.1, 2.2);
    this.pose.target.copy(start.target);
    this.flight = { from: { pos: this.pose.pos.clone(), target: new THREE.Vector3(0, hall.screen.cy, 0) }, t: 0, dur: prefersReducedMotion() ? .001 : 2.8 };

    this.bind();
    this.paint();
    this.tick = this.tick.bind(this);
    this.raf = requestAnimationFrame(this.tick);
  }

  /* ------------------------------------------------------------------ build */

  buildLights() {
    const { hall } = this;
    const W = hall.halfW;
    // Warm bounce light from the carpet and walls
    this.hemi = new THREE.HemisphereLight('#ffe2c4', '#2a1a16', 1.1);
    // Key light: a wide ceiling wash over the seating that throws soft seat shadows
    this.sun = new THREE.SpotLight('#ffe9cf', 0, 0, 1.05, 0.65, 0);
    this.sun.position.set(0, hall.wallH - 0.2, hall.zBack * 0.55);
    this.sun.target.position.set(0, 0, hall.zBack * 0.55);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.03;
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = hall.wallH + 4;
    this.scene.add(this.sun, this.sun.target);
    // Warm wall-washers down both sides (they make the orange strips feel like real light)
    this.wallLights = [];
    const n = Math.max(2, Math.round(hall.zBack / 7));
    for (let i = 0; i < n; i++) {
      for (const sx of [-1, 1]) {
        const l = new THREE.PointLight('#ff9b52', 0, 9, 1.4);
        l.position.set(sx * (W - 0.6), hall.wallH * 0.55, 2 + ((hall.zBack - 3) * (i + 0.5)) / n);
        this.wallLights.push(l);
        this.scene.add(l);
      }
    }
    // Light spilling off the screen onto the audience
    this.screenLight = new THREE.SpotLight('#bcd0ff', 0, 0, 1.25, 1, 1.1);
    this.screenLight.position.set(0, hall.screen.cy, 0.6);
    this.screenLight.target.position.set(0, hall.topY * 0.5, hall.zBack * 0.6);
    this.scene.add(this.hemi, this.screenLight, this.screenLight.target);
  }

  buildScreen() {
    const { hall } = this;
    const { w, h, cy } = hall.screen;
    this.screenCanvas = document.createElement('canvas');
    this.screenCanvas.width = 1024;
    this.screenCanvas.height = Math.round(1024 / (w / h));
    this.screenCtx = this.screenCanvas.getContext('2d');
    this.screenTex = new THREE.CanvasTexture(this.screenCanvas);
    this.screenTex.colorSpace = THREE.SRGBColorSpace;
    this.screenTime = 0;

    // Slightly below full white so the picture glows without blowing out
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: this.screenTex, toneMapped: false, color: '#d8d8d8' }));
    screen.position.set(0, cy, -0.6);
    this.scene.add(screen);

    // ScreenX wraps the film onto the side walls; ICE lines them with LED panels that follow its colours
    const f = hall.features || {};
    this.sidePanels = [];
    if (f.screenX || f.ice) {
      const len = Math.min(hall.zBack * 0.66, w);
      for (const sx of [-1, 1]) {
        const geo = new THREE.PlaneGeometry(len, h * (f.ice ? 0.8 : 1), f.ice ? 12 : 1, 1);
        let mat;
        if (f.screenX) {
          const uv = geo.attributes.uv;
          for (let i = 0; i < uv.count; i++) {
            const u = uv.getX(i); // the end next to the screen continues the picture's edge, mirrored
            uv.setX(i, sx < 0 ? 0.3 * (1 - u) : 1 - 0.3 * u);
          }
          mat = new THREE.MeshBasicMaterial({ map: this.screenTex, toneMapped: false, transparent: true, opacity: 0.4 });
        } else {
          mat = new THREE.MeshBasicMaterial({ color: '#7fb0ff', transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false });
        }
        const panel = new THREE.Mesh(geo, mat);
        panel.position.set(sx * (hall.halfW - 0.2), cy, 0.9 + len / 2);
        panel.rotation.y = -sx * Math.PI / 2;
        this.sidePanels.push(panel);
        this.scene.add(panel);
      }
    }

    if (this.movie.posterUrl) {
      const img = new Image();
      img.crossOrigin = 'anonymous'; // without CORS the image simply fails to load and we keep the title card
      img.onload = () => { this.poster = img; };
      img.src = this.movie.posterUrl;
    }
    this.drawScreen(0);
  }

  /** The "film" on the screen: an animated title card with the poster. */
  drawScreen(t) {
    const ctx = this.screenCtx;
    const { width: W, height: H } = this.screenCanvas;
    const g = ctx.createLinearGradient(0, 0, W, H);
    const hue = (t * 8) % 360;
    g.addColorStop(0, `hsl(${(hue + 230) % 360} 70% 16%)`);
    g.addColorStop(0.5, `hsl(${(hue + 320) % 360} 65% 22%)`);
    g.addColorStop(1, `hsl(${(hue + 20) % 360} 75% 18%)`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    // drifting bokeh
    for (let i = 0; i < 9; i++) {
      const x = ((i * 137 + t * (12 + i * 3)) % (W + 200)) - 100;
      const y = H * (0.2 + 0.6 * ((i * 0.37) % 1)) + Math.sin(t * 0.6 + i) * 18;
      const r = 40 + (i % 4) * 26;
      const rg = ctx.createRadialGradient(x, y, 0, x, y, r);
      rg.addColorStop(0, 'rgba(255,255,255,0.16)');
      rg.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = rg;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }

    let textX = W / 2;
    ctx.textAlign = 'center';
    if (this.poster) {
      const ph = H * 0.78;
      const pw = ph * (this.poster.width / this.poster.height);
      const px = W * 0.08;
      const py = (H - ph) / 2;
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.6)'; ctx.shadowBlur = 30;
      ctx.drawImage(this.poster, px, py, pw, ph);
      ctx.restore();
      textX = px + pw + (W - px - pw) / 2;
    }
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.font = '600 24px Inter, system-ui, sans-serif';
    ctx.fillText('N O W   S H O W I N G', textX, H * 0.3);
    const title = this.movie.title || 'CineVerse';
    let size = 84;
    ctx.font = `800 ${size}px Inter, system-ui, sans-serif`;
    const maxW = this.poster ? W * 0.55 : W * 0.85;
    while (ctx.measureText(title).width > maxW && size > 30) { size -= 4; ctx.font = `800 ${size}px Inter, system-ui, sans-serif`; }
    const f = this.hall.features || {};
    if (f.threeD) { // red/cyan fringes: the picture you see without the glasses on
      ctx.fillStyle = 'rgba(255, 50, 50, 0.85)'; ctx.fillText(title, textX - 6, H * 0.52);
      ctx.fillStyle = 'rgba(40, 230, 255, 0.85)'; ctx.fillText(title, textX + 6, H * 0.52);
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillText(title, textX, H * 0.52);
    ctx.fillStyle = '#ff6b81';
    ctx.font = '700 26px Inter, system-ui, sans-serif';
    ctx.fillText(f.label ? `▶ CineVerse  ·  ${f.label}` : '▶ CineVerse', textX, H * 0.72);
    if (this.sidePanels?.length && f.ice) {
      for (const p of this.sidePanels) p.material.color.setHSL(((hue + 300) % 360) / 360, 0.8, 0.55);
    }

    // letterbox bars + light sweep
    const sweep = ((t * 0.12) % 1.6) * W - W * 0.3;
    const sg = ctx.createLinearGradient(sweep - 120, 0, sweep + 120, 0);
    sg.addColorStop(0, 'rgba(255,255,255,0)'); sg.addColorStop(0.5, 'rgba(255,255,255,0.08)'); sg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = sg; ctx.fillRect(0, 0, W, H);
    this.screenTex.needsUpdate = true;
  }

  buildSeats() {
    const { hall } = this;
    this.seatMeshes = [];
    const byGeo = new Map(); // one instanced mesh per seat shape/width
    for (const s of hall.seats) {
      const key = `${s.kind}:${s.w}`;
      if (!byGeo.has(key)) byGeo.set(key, []);
      byGeo.get(key).push(s);
    }
    const m = new THREE.Matrix4();
    for (const [key, list] of byGeo) {
      const [kind] = key.split(':');
      // Fabric seats get a velvet sheen, recliners and sofas read as leather
      const mat = kind === 'std'
        ? new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.78, sheen: 0.9, sheenRoughness: 0.45, sheenColor: new THREE.Color('#ff9aa2') })
        : new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.38, clearcoat: 0.35, clearcoatRoughness: 0.4 });
      const geometry = seatGeometry(kind, list[0].w);
      const reveal = new THREE.InstancedBufferAttribute(new Float32Array(list.length).fill(1), 1);
      geometry.setAttribute('seatReveal', reveal);
      mat.onBeforeCompile = (shader) => {
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nattribute float seatReveal;\nvarying float seatVisibility;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nseatVisibility = seatReveal;');
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nvarying float seatVisibility;')
          .replace('#include <alphatest_fragment>', `#include <alphatest_fragment>
            if (seatVisibility < 0.999) {
              float coverage = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
              if (coverage > seatVisibility) discard;
            }`);
      };
      const mesh = new THREE.InstancedMesh(geometry, mat, list.length);
      list.forEach((s, i) => {
        m.makeTranslation(s.x, s.y, s.z);
        mesh.setMatrixAt(i, m);
        mesh.setColorAt(i, COLORS.white);
        s.mesh = mesh;
        s.index = i;
        mesh.receiveShadow = true;
        mesh.castShadow = true;
        s.base = new THREE.Color(tierOf(s.category).color);
      });
      mesh.userData.seats = list;
      mesh.instanceMatrix.needsUpdate = true;
      this.seatMeshes.push(mesh);
      this.scene.add(mesh);
    }

    // The audience: a silhouette appears in every seat that is already taken
    this.people = new THREE.InstancedMesh(
      personGeometry(),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }),
      hall.seats.length,
    );
    this.people.count = 0;
    this.people.frustumCulled = false;
    this.scene.add(this.people);
  }

  buildBlocks() {
    this.blockMeshes = [];
    for (const b of this.hall.blocks.values()) {
      const geo = new THREE.BoxGeometry(b.width + 0.35, b.height + 0.25, b.depth + 0.2);
      const color = new THREE.Color(b.color);
      const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
        color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false,
      }));
      mesh.position.set(b.center.x, b.center.y + 0.1, b.center.z);
      mesh.userData.block = b;
      const outline = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: color.clone().lerp(COLORS.white, 0.5), transparent: true, opacity: 0 }));
      mesh.add(outline);
      mesh.userData.outline = outline;
      this.blockMeshes.push(mesh);
      this.scene.add(mesh);
    }
  }

  buildMarkers() {
    const pinGeo = new THREE.OctahedronGeometry(0.16);
    const haloGeo = new THREE.BoxGeometry(1, 1, 1);
    this.markers = [];
    for (let i = 0; i < MAX_MARKERS * 2; i++) {
      const isPreview = i >= MAX_MARKERS;
      const color = isPreview ? COLORS.preview : COLORS.selected;
      const pin = new THREE.Mesh(pinGeo, new THREE.MeshBasicMaterial({ color, toneMapped: false }));
      const halo = new THREE.Mesh(haloGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false }));
      const g = new THREE.Group();
      g.add(pin, halo);
      g.visible = false;
      g.userData = { pin, halo, isPreview };
      this.markers.push(g);
      this.scene.add(g);
    }
  }

  buildRowLabels() {
    this.rowLabels = new THREE.Group();
    const cache = new Map();
    for (const r of this.hall.rows) {
      if (!cache.has(r.row)) cache.set(r.row, textTexture(r.row));
      for (const sx of [-1, 1]) {
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: cache.get(r.row), transparent: true, opacity: 0, depthWrite: false }));
        sprite.scale.set(0.5, 0.5, 1);
        sprite.position.set(sx * (r.halfWidth + 0.45), r.y + 0.75, r.z);
        this.rowLabels.add(sprite);
      }
    }
    this.scene.add(this.rowLabels);
  }

  /* ------------------------------------------------------------------ state */

  setUnavailable(ids) {
    this.unavailable = new Set(ids);
    const m = new THREE.Matrix4();
    let n = 0;
    for (const s of this.hall.seats) {
      if (!this.unavailable.has(s.id)) continue;
      const lean = s.kind === 'std' ? 0 : 0.16;
      m.makeTranslation(s.x, s.y - 0.02, s.z + lean);
      this.people.setMatrixAt(n, m);
      this.people.setColorAt(n, PEOPLE[hash(s.id) % PEOPLE.length]);
      n++;
    }
    this.people.count = n;
    this.people.instanceMatrix.needsUpdate = true;
    if (this.people.instanceColor) this.people.instanceColor.needsUpdate = true;
    this.paint();
  }

  setSelected(ids) {
    if (!prefersReducedMotion()) {
      const before = new Set(this.selected);
      const after = new Set(ids);
      for (const id of new Set([...before, ...after])) {
        if (before.has(id) === after.has(id)) continue;
        const seat = this.hall.seatById.get(id);
        if (seat) this.seatAnimations.set(seat, { start: this.clock.elapsedTime, selected: after.has(id) });
      }
    }
    this.selected = [...ids];
    this.placeMarkers();
    this.paint();
  }

  animateBlock(blockId) {
    if (prefersReducedMotion()) return;
    const seats = this.hall.seats.filter((seat) => seat.blockId === blockId);
    const rows = [...new Set(seats.map((seat) => seat.z))].sort((a, b) => a - b);
    for (const seat of seats) {
      this.seatAnimations.set(seat, { start: this.clock.elapsedTime + rows.indexOf(seat.z) * seatMotion.rowDelay, wave: true });
    }
  }

  updateSeatMotion(time) {
    const matrix = this.seatMatrix;
    const reduced = this.motionPreference?.matches;
    const touched = new Set();
    for (const [seat, animation] of this.seatAnimations) {
      const p = reduced ? 1 : clamp((time - animation.start) / seatMotion.popDuration, 0, 1);
      const easeOut = 1 - (1 - p) ** 3;
      const pulse = Math.sin(p * Math.PI) * (1 - p);
      const scale = animation.wave ? .6 + .4 * easeOut : 1 + pulse * (animation.selected ? .22 : -.12);
      matrix.makeScale(scale, scale, scale);
      matrix.setPosition(seat.x, seat.y, seat.z);
      seat.mesh.setMatrixAt(seat.index, matrix);
      seat.mesh.geometry.attributes.seatReveal.setX(seat.index, animation.wave ? .18 + .82 * easeOut : 1);
      touched.add(seat.mesh);
      if (p >= 1) this.seatAnimations.delete(seat);
    }
    for (const mesh of touched) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.geometry.attributes.seatReveal.needsUpdate = true;
    }
  }

  /** Gold "what if" seats shown while the upgrade side of the ticket is open. */
  setPreview(ids) { this.preview = [...ids]; this.placeMarkers(); this.paint(); }

  placeMarkers() {
    const place = (ids, offset) => {
      for (let i = 0; i < MAX_MARKERS; i++) {
        const g = this.markers[offset + i];
        const s = this.hall.seatById.get(ids[i]);
        g.visible = Boolean(s);
        if (!s) continue;
        g.position.set(s.x, s.y, s.z);
        g.userData.seat = s;
        g.userData.halo.scale.set(s.w + 0.1, 1.25, s.depth * 0.85);
        g.userData.halo.position.set(0, 0.62, 0.05);
        g.userData.pinBase = s.kind === 'std' ? 1.7 : 1.95;
      }
    };
    place(this.selected, 0);
    place(this.preview, MAX_MARKERS);
  }

  /** Recolour every seat from the current state. ~300 seats, so just redo them all. */
  paint() {
    const c = new THREE.Color();
    const focus = this.mode === 'overview' ? this.hoverBlock : this.activeBlock;
    for (const s of this.hall.seats) {
      if (this.unavailable.has(s.id)) c.copy(COLORS.sold);
      else if (this.selected.includes(s.id)) c.copy(COLORS.selected);
      else if (this.preview.includes(s.id)) c.copy(COLORS.preview);
      else {
        c.copy(s.base);
        if (focus && s.blockId === focus) c.lerp(COLORS.white, this.mode === 'overview' ? 0.4 : 0.22);
        else if (this.mode === 'block' && focus) c.multiplyScalar(0.6);
        if (this.hoverSeat === s.id) c.lerp(COLORS.white, 0.65);
      }
      s.mesh.setColorAt(s.index, c);
    }
    for (const mesh of this.seatMeshes) mesh.instanceColor.needsUpdate = true;
  }

  setMode(mode) {
    if (this.mode === mode) return;
    if (this.mode === 'tour' && mode !== 'tour') this.tour = null;
    this.mode = mode;
    this.az = 0;
    this.zoom = 1;
    this.hoverSeat = null;
    this.hoverBlock = null;
    this.hideTooltip();
    this.lightTarget = mode === 'pov' ? 0 : 1;
    this.canvas.style.cursor = '';
    this.cb.onModeChange?.(mode, this.activeBlock);
  }

  startFlight(dur = 1.5) {
    this.flight = { from: { pos: this.pose.pos.clone(), target: this.pose.target.clone() }, t: 0, dur: prefersReducedMotion() ? .001 : dur };
  }

  flyToOverview() {
    this.activeBlock = null;
    this.setMode('overview');
    this.startFlight(seatMotion.cameraDuration);
    this.paint();
  }

  flyToBlock(blockId) {
    if (!this.hall.blocks.has(blockId)) return;
    const changed = this.activeBlock !== blockId;
    const previousMode = this.mode;
    this.activeBlock = blockId;
    if (this.mode !== 'block') this.setMode('block');
    else if (changed) { this.az = 0; this.zoom = 1; this.cb.onModeChange?.('block', blockId); }
    if (changed || previousMode === 'overview') this.animateBlock(blockId);
    this.startFlight(seatMotion.cameraDuration);
    this.paint();
  }

  /** Sit down: first-person view of the screen from these seats. */
  flyToSeats(ids) {
    const first = this.hall.seatById.get(ids[0]);
    if (!first) return;
    this.povSeats = [...ids];
    this.activeBlock = first.blockId;
    this.setMode('pov');
    this.startFlight(seatMotion.cameraDuration);
    this.paint();
  }

  /** Free flight starts from wherever the camera is now, looking the same way. */
  enterFree() {
    const dir = new THREE.Vector3().subVectors(this.pose.target, this.pose.pos).normalize();
    this.free.pos.copy(this.pose.pos);
    this.free.yaw = Math.atan2(dir.x, -dir.z);
    this.free.pitch = Math.asin(clamp(dir.y, -0.99, 0.99));
    this.flight = null;
    this.activeBlock = null;
    this.setMode('free');
    this.paint();
  }

  /** Press-and-hold controls from the on-screen buttons: dir is f/b/l/r/u/d, on is true while held. */
  setHeld(dir, on) {
    if (this.mode !== 'free') this.enterFree();
    this.held[dir] = on ? 1 : 0;
  }

  /** One step forward (+1) or back (-1), for the zoom buttons and mouse wheel in free flight. */
  freeStep(sign) {
    if (this.mode !== 'free') this.enterFree();
    const dir = this.freeDir();
    this.free.pos.addScaledVector(dir, sign * 1.4);
    this.clampToRoom(this.free.pos);
  }

  freeDir() {
    const { yaw, pitch } = this.free;
    return new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
  }

  /** Floor height at depth z (the rows step up towards the back). */
  floorAt(z) {
    const rows = this.hall.rows;
    if (z < rows[0].z - rows[0].depth / 2) return 0;
    for (const r of rows) if (z <= r.z + r.depth / 2) return r.y;
    return rows[rows.length - 1].y;
  }

  /** Keep the camera inside the auditorium: no flying through walls, the floor or the ceiling. */
  clampToRoom(v) {
    const { hall } = this;
    v.x = clamp(v.x, -hall.halfW + 0.4, hall.halfW - 0.4);
    v.z = clamp(v.z, -0.1, hall.zBack - 0.4);
    v.y = clamp(v.y, this.floorAt(v.z) + 0.85, hall.wallH - 0.45);
    return v;
  }

  /**
   * "Tour the auditorium": an automatic fly-through - in by the side stairs, down to the stage, a look back
   * at the whole seating, up past the projector, and back to the overview. Any click or key takes over.
   */
  startTour() {
    const { hall } = this;
    const W = hall.halfW;
    const H = hall.wallH;
    const Z = hall.zBack;
    const cy = hall.screen.cy;
    const last = hall.rows[hall.rows.length - 1];
    const stops = [
      [this.pose.pos.clone(), this.pose.target.clone()],
      [new THREE.Vector3(W - 0.9, H - 1.0, Z - 1.0), new THREE.Vector3(-W * 0.2, cy, 0)],
      [new THREE.Vector3(W - 0.8, this.floorAt(Z * 0.6) + 1.7, Z * 0.6), new THREE.Vector3(-W * 0.3, cy * 0.8, 0)],
      [new THREE.Vector3(W - 1.2, 1.7, 2.6), new THREE.Vector3(-W * 0.6, hall.topY * 0.5, Z * 0.55)],
      [new THREE.Vector3(0, 2.3, 1.2), new THREE.Vector3(0, hall.topY + 0.6, Z)],
      [new THREE.Vector3(-W * 0.35, H - 1.3, Z * 0.55), new THREE.Vector3(0, last.y + 1.4, Z - 0.6)],
      [new THREE.Vector3(-W + 1.1, H - 0.9, Z - 1.4), new THREE.Vector3(W * 0.2, cy, 0)],
    ];
    const end = this.overviewPose();
    stops.push([end.pos, end.target]);
    stops.forEach(([p]) => this.clampToRoom(p));
    this.tour = {
      pos: new THREE.CatmullRomCurve3(stops.map(([p]) => p), false, 'centripetal'),
      target: new THREE.CatmullRomCurve3(stops.map(([, t]) => t), false, 'centripetal'),
      t: 0,
      dur: 22,
    };
    this.flight = null;
    this.activeBlock = null;
    this.setMode('tour');
    this.paint();
  }

  stopTour() {
    if (this.mode === 'tour') this.enterFree();
  }

  /** Pixels of UI covering the right edge (the ticket); the picture slides left to stay centred. */
  setRightInset(px) { this.insetTarget = px; }

  /** null = automatic (bright while choosing, dark when seated); true/false = forced by the user. */
  setHouseLights(on) { this.lightOverride = on; }

  /* ------------------------------------------------------------------ camera */

  goalPose() {
    const { hall } = this;
    const pos = new THREE.Vector3();
    const target = new THREE.Vector3();
    const px = this.pointer.inside ? this.pointer.x : 0;
    const py = this.pointer.inside ? this.pointer.y : 0;
    // Fit maths always uses the base lens and only the part of the picture not covered by the ticket
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    const vfov = (BASE_FOV * Math.PI) / 180;
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * ((w - (this.insetTarget || 0)) / h));

    if (this.mode === 'pov') {
      const eye = eyePoint(hall, this.povSeats) || { x: 0, y: 2, z: hall.zBack / 2 };
      pos.set(eye.x, eye.y, eye.z);
      target.set(px * hall.screen.w * 0.55, hall.screen.cy + py * hall.screen.h * 0.5, 0);
      return { pos, target };
    }

    if (this.mode === 'free') {
      pos.copy(this.free.pos);
      target.copy(pos).add(this.freeDir());
      return { pos, target };
    }

    if (this.mode === 'tour' && this.tour) {
      const k = ease(clamp(this.tour.t / this.tour.dur, 0, 1));
      return { pos: this.tour.pos.getPoint(k), target: this.tour.target.getPoint(k) };
    }

    let base;
    if (this.mode === 'block' && this.activeBlock) {
      // Hover behind and above the block, close enough to read the seats, below the ceiling
      const b = hall.blocks.get(this.activeBlock);
      const centre = new THREE.Vector3(b.center.x, b.center.y - 0.1, b.center.z - 0.4);
      const fitW = (b.width / 2 + 0.8) / Math.tan(hfov / 2);
      const back = clamp(Math.max(fitW * 0.75, b.depth * 0.8 + 3), 3.5, 9);
      const p = new THREE.Vector3(b.center.x * 0.55, Math.min(hall.wallH - 0.7, b.max.y + back * 0.62), b.center.z + b.depth / 2 + back * 0.7);
      base = { pos: p, target: centre };
    } else {
      base = this.overviewPose();
    }
    // Drag swings the camera around what it looks at; the wheel moves it closer or further
    const offset = new THREE.Vector3().subVectors(base.pos, base.target).multiplyScalar(this.zoom);
    offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), this.az + px * 0.05);
    pos.copy(base.target).add(offset);
    pos.y += py * 0.25;
    this.clampToRoom(pos);
    target.copy(base.target);
    return { pos, target };
  }

  /** The "walk in at the back" view: high up near the projector booth, the whole hall in front of you. */
  overviewPose() {
    const { hall } = this;
    return {
      pos: new THREE.Vector3(hall.halfW * 0.42, hall.wallH - 1.05, hall.zBack - 0.6),
      target: new THREE.Vector3(-hall.halfW * 0.08, hall.screen.cy * 0.45, hall.zBack * 0.12),
    };
  }

  updateCamera(dt) {
    if (this.mode === 'free') this.moveFree(dt);
    if (this.mode === 'tour' && this.tour) {
      this.tour.t += dt;
      if (this.tour.t >= this.tour.dur) {
        this.tour = null;
        this.setMode('overview');
      }
    }
    const goal = this.goalPose();
    if (this.flight) {
      this.flight.t += dt;
      const k = ease(clamp(this.flight.t / this.flight.dur, 0, 1));
      this.pose.pos.lerpVectors(this.flight.from.pos, goal.pos, k);
      this.pose.target.lerpVectors(this.flight.from.target, goal.target, k);
      if (this.flight.t >= this.flight.dur) this.flight = null;
    } else if (this.mode === 'tour') {
      this.pose.pos.copy(goal.pos);
      this.pose.target.copy(goal.target);
    } else {
      const k = 1 - Math.exp(-dt * (this.mode === 'free' ? 9 : 5));
      this.pose.pos.lerp(goal.pos, k);
      this.pose.target.lerp(goal.target, k);
    }
    this.camera.position.copy(this.pose.pos);
    this.camera.lookAt(this.pose.target);

    // Wider lens once you sit down, like turning your head in a real seat
    const fov = this.mode === 'pov' ? POV_FOV : this.mode === 'free' || this.mode === 'tour' ? FREE_FOV : BASE_FOV;
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov += (fov - this.camera.fov) * (1 - Math.exp(-dt * 3));
      this.camera.updateProjectionMatrix();
    }

    // 4DX: the seat moves with the film
    if (this.mode === 'pov' && !this.flight && this.hall.features?.fourDX) {
      const t = this.clock.elapsedTime;
      this.camera.position.y += Math.sin(t * 2.1) * 0.035 + Math.sin(t * 5.3) * 0.008;
      this.camera.rotateZ(Math.sin(t * 1.3) * 0.016);
      this.camera.rotateX(Math.sin(t * 1.9) * 0.007);
    }

    const inset = this.mode === 'pov' ? 0 : (this.insetTarget || 0);
    this.inset = (this.inset || 0) + (inset - (this.inset || 0)) * (1 - Math.exp(-dt * 4));
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    if (this.inset > 0.5) this.camera.setViewOffset(w, h, this.inset / 2, 0, w, h);
    else if (this.camera.view) this.camera.clearViewOffset();
  }

  /** Moves the free-flight camera from the keys / buttons currently held. */
  moveFree(dt) {
    const h = this.held;
    const fwd = h.f - h.b;
    const side = h.r - h.l;
    const lift = h.u - h.d;
    if (!fwd && !side && !lift) return;
    const speed = 4.2 * dt;
    const flat = new THREE.Vector3(Math.sin(this.free.yaw), 0, -Math.cos(this.free.yaw));
    const right = new THREE.Vector3(-flat.z, 0, flat.x);
    this.free.pos.addScaledVector(this.freeDir(), fwd * speed).addScaledVector(right, side * speed);
    this.free.pos.y += lift * speed * 0.8;
    this.clampToRoom(this.free.pos);
  }

  applyLights(level) {
    const dim = 1 - level;
    this.hemi.intensity = 0.08 + 0.42 * level;
    this.sun.intensity = 0.6 + 4.2 * level;
    for (const l of this.wallLights) l.intensity = 0.8 + 5 * level;
    this.screenLight.intensity = 30 + 520 * dim;
    this.beam.material.opacity = 0.03 + 0.08 * dim;
    this.interior.setHouseLevel(level);
    for (const p of this.sidePanels || []) p.material.opacity = this.hall.features.screenX ? 0.2 + 0.75 * dim : 0.08 + 0.5 * dim;
    this.scene.environmentIntensity = 0.1 + 0.25 * level;
  }

  /* ------------------------------------------------------------------ input */

  bind() {
    const el = this.canvas;
    const touches = new Map();
    let gesture = null;
    const metrics = () => {
      const [a, b] = [...touches.values()];
      return { distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), center: (a.x + b.x) / 2 };
    };
    this.onMove = (e) => {
      if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (gesture) {
        if (touches.size === 2 && this.mode !== 'pov') {
          const current = metrics();
          this.zoom = clamp(gesture.zoom * gesture.distance / current.distance, .55, 1.3);
          this.az = clamp(gesture.az - (current.center - gesture.center) * .006, -1.1, 1.1);
        }
        return;
      }
      const r = el.getBoundingClientRect();
      const p = this.pointer;
      p.x = ((e.clientX - r.left) / r.width) * 2 - 1;
      p.y = -((e.clientY - r.top) / r.height) * 2 + 1;
      p.inside = e.pointerType !== 'touch' || Boolean(p.down);
      p.dirty = true;
      if (p.down) {
        const dx = e.clientX - p.down.x;
        const dy = e.clientY - p.down.y;
        if (Math.hypot(dx, dy) > 7) p.dragged = true;
        if (p.dragged && this.mode === 'free') {
          // drag = look around (like turning your head)
          this.free.yaw = p.down.yaw + dx * 0.0042;
          this.free.pitch = clamp(p.down.pitch - dy * 0.0036, -1.2, 1.1);
          el.style.cursor = 'grabbing';
        } else if (p.dragged && this.mode !== 'pov' && this.mode !== 'tour') {
          this.az = clamp(p.down.az - dx * 0.005, -0.75, 0.75);
          el.style.cursor = 'grabbing';
        }
      }
    };
    this.onDown = (e) => {
      if (this.mode === 'tour') this.stopTour(); // grabbing the view during the tour hands you the controls
      if (e.pointerType === 'touch') {
        touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (touches.size === 2) gesture = { ...metrics(), zoom: this.zoom, az: this.az };
        if (gesture) { el.setPointerCapture?.(e.pointerId); return; }
      }
      this.pointer.down = { x: e.clientX, y: e.clientY, az: this.az, yaw: this.free.yaw, pitch: this.free.pitch };
      this.pointer.dragged = false;
      el.setPointerCapture?.(e.pointerId);
    };
    this.onUp = (e) => {
      touches.delete(e.pointerId);
      if (gesture) {
        if (!touches.size) {
          gesture = null;
          this.pointer.down = null;
          this.pointer.dragged = false;
          this.pointer.inside = false;
        }
        return;
      }
      const wasDrag = this.pointer.dragged;
      this.pointer.down = null;
      this.pointer.dragged = false;
      el.style.cursor = '';
      if (wasDrag) return;
      this.onMove(e);
      this.pick();
      if (this.mode === 'overview' && this.hoverBlock) {
        const b = this.hall.blocks.get(this.hoverBlock);
        if (this.cb.onBlockClick) this.cb.onBlockClick(b); else this.flyToBlock(b.id);
      } else if ((this.mode === 'block' || this.mode === 'free') && this.hoverSeat) {
        this.cb.onSeatClick?.(this.hall.seatById.get(this.hoverSeat));
      }
      if (e.pointerType === 'touch') {
        // No hover on touch screens: show the tag briefly, then clear it
        this.pointer.inside = false;
        clearTimeout(this.touchTimer);
        this.touchTimer = setTimeout(() => {
          if (this.disposed) return;
          this.hoverSeat = null;
          this.hoverBlock = null;
          this.hideTooltip();
          this.paint();
        }, 1500);
      }
    };
    this.onCancel = (e) => {
      touches.delete(e.pointerId);
      if (!touches.size) gesture = null;
      this.pointer.down = null;
      this.pointer.dragged = false;
      this.pointer.inside = false;
    };
    this.onLeave = () => {
      this.pointer.inside = false;
      if (this.hoverBlock || this.hoverSeat) { this.hoverBlock = null; this.hoverSeat = null; this.paint(); }
      this.hideTooltip();
    };
    this.onWheel = (e) => {
      if (this.mode === 'pov') return;
      e.preventDefault();
      if (this.mode === 'free' || this.mode === 'tour') { this.freeStep(-Math.sign(e.deltaY) * 0.5); return; }
      this.zoom = clamp(this.zoom * (1 + Math.sign(e.deltaY) * 0.08), 0.45, 1.25);
    };
    // Keyboard flight: WASD / arrows to move, E/Space up, Q/Shift down. Any of them switches to free flight.
    this.onKey = (e) => {
      const dir = KEYS[e.code];
      if (!dir || e.metaKey || e.ctrlKey || e.altKey) return;
      if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) return;
      if (this.mode === 'pov') return;
      e.preventDefault();
      if (e.type === 'keydown') {
        if (this.mode !== 'free') this.enterFree();
        this.held[dir] = 1;
      } else {
        this.held[dir] = 0;
      }
    };
    this.onBlur = () => { Object.keys(this.held).forEach((k) => { this.held[k] = 0; }); };
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKey);
    window.addEventListener('blur', this.onBlur);
    el.addEventListener('pointermove', this.onMove);
    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('pointercancel', this.onCancel);
    el.addEventListener('pointerleave', this.onLeave);
    el.addEventListener('wheel', this.onWheel, { passive: false });
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(this.container);
  }

  pick() {
    const p = this.pointer;
    p.dirty = false;
    if (this.flight || this.mode === 'pov' || this.mode === 'tour') return;
    this.raycaster.setFromCamera(new THREE.Vector2(p.x, p.y), this.camera);

    if (this.mode === 'overview') {
      const hit = this.raycaster.intersectObjects(this.blockMeshes, false)[0];
      const id = hit ? hit.object.userData.block.id : null;
      if (id !== this.hoverBlock) {
        this.hoverBlock = id;
        this.paint();
        if (id) this.showBlockTooltip(this.hall.blocks.get(id)); else this.hideTooltip();
      }
      this.canvas.style.cursor = id ? 'pointer' : '';
      return;
    }

    const hit = this.raycaster.intersectObjects(this.seatMeshes, false)[0];
    const seat = hit ? hit.object.userData.seats[hit.instanceId] : null;
    const id = seat ? seat.id : null;
    if (id !== this.hoverSeat) {
      this.hoverSeat = id;
      this.paint();
      if (seat) this.showSeatTooltip(seat); else this.hideTooltip();
    }
    this.canvas.style.cursor = seat ? (this.unavailable.has(id) ? 'not-allowed' : 'pointer') : '';
  }

  /* ------------------------------------------------------------------ tooltip */

  setTooltip(parts, anchor, accent) {
    const t = this.tooltip;
    t.replaceChildren();
    const left = document.createElement('div');
    const small = document.createElement('small'); small.textContent = parts.kicker;
    const strong = document.createElement('strong'); strong.textContent = parts.title;
    const sub = document.createElement('span'); sub.textContent = parts.sub; sub.className = parts.subClass || '';
    left.append(small, strong, sub);
    t.append(left);
    if (parts.price) {
      const right = document.createElement('div'); right.className = 'stage-tooltip-price';
      const b = document.createElement('b'); b.textContent = parts.price;
      right.append(b);
      t.append(right);
    }
    t.style.setProperty('--tip-accent', accent || '#ff4d6d');
    this.tooltipAnchor = anchor;
    t.classList.add('show');
    this.positionTooltip();
  }

  showBlockTooltip(b) {
    const left = b.seats.filter((s) => !this.unavailable.has(s.id)).length;
    this.setTooltip({
      kicker: b.category.toUpperCase(),
      title: b.name ? `${b.name} block` : `${b.category} block`,
      sub: left ? `● ${left} left` : 'Sold out',
      subClass: left ? (left < b.seats.length * 0.3 ? 'few' : 'ok') : 'none',
      price: this.formatPrice(b.price),
    }, new THREE.Vector3(b.center.x, b.max.y + 0.6, b.center.z), b.color);
  }

  showSeatTooltip(s) {
    const taken = this.unavailable.has(s.id);
    this.setTooltip({
      kicker: `ROW ${s.row} · SEAT ${s.col}`,
      title: taken ? 'Taken' : s.category,
      sub: taken ? 'Someone got here first' : `View score ${s.score}/10`,
      subClass: taken ? 'none' : 'ok',
      price: taken ? '' : this.formatPrice(s.price),
    }, new THREE.Vector3(s.x, s.y + 1.75, s.z), tierOf(s.category).color);
  }

  hideTooltip() { this.tooltip.classList.remove('show'); this.tooltipAnchor = null; }

  positionTooltip() {
    if (!this.tooltipAnchor) return;
    const v = this.tooltipAnchor.clone().project(this.camera);
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    const x = clamp((v.x * 0.5 + 0.5) * w, 90, w - 90);
    const y = clamp((-v.y * 0.5 + 0.5) * h, 70, h - 10);
    this.tooltip.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
  }

  /* ------------------------------------------------------------------ frame */

  resize() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.composer?.setPixelRatio(this.pixelRatio);
    this.composer?.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  tick() {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.tick);
    const rawDt = this.clock.getDelta();
    const dt = Math.min(rawDt, 0.12);
    this.adaptQuality(rawDt);
    const t = this.clock.elapsedTime;

    if (this.pointer.dirty && !this.pointer.dragged) this.pick();
    this.updateCamera(dt);
    if (this.seatAnimations.size) this.updateSeatMotion(t);

    const wanted = this.lightOverride == null ? this.lightTarget : (this.lightOverride ? 1 : 0);
    this.lightLevel += (wanted - this.lightLevel) * (1 - Math.exp(-dt * 3));
    this.applyLights(this.lightLevel);

    // block glow
    for (const mesh of this.blockMeshes) {
      const on = this.mode === 'overview' && mesh.userData.block.id === this.hoverBlock;
      mesh.visible = this.mode === 'overview';
      const mat = mesh.material;
      mat.opacity += ((on ? 0.2 : 0) - mat.opacity) * 0.2;
      mesh.userData.outline.material.opacity = mat.opacity * 4.5;
    }
    // markers bob + spin
    for (const g of this.markers) {
      if (!g.visible) continue;
      const { pin, halo, pinBase } = g.userData;
      pin.position.y = pinBase + Math.sin(t * 3 + g.position.x) * 0.07;
      pin.rotation.y = t * 2;
      pin.visible = this.mode !== 'pov';
      halo.material.opacity = this.mode === 'pov' ? .025 : .11;
      const pulse = this.seatAnimations.get(g.userData.seat);
      if (this.mode !== 'pov' && pulse?.selected && !this.motionPreference?.matches) {
        const remaining = 1 - clamp((t - pulse.start) / seatMotion.popDuration, 0, 1);
        halo.material.opacity += .44 * remaining ** 2;
      }
    }
    // row letters only when you are close enough to read them
    const labelOpacity = this.mode === 'block' ? 0.9 : 0;
    for (const s of this.rowLabels.children) s.material.opacity += (labelOpacity - s.material.opacity) * 0.12;

    if (t - this.screenTime > 0.09) { this.screenTime = t; this.drawScreen(t); }
    this.interior.update(t, dt, this.lightLevel);
    this.positionTooltip();
    if (this.useBloom) this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
  }

  /** Slow device? Quietly drop the render resolution until the hall feels smooth again. */
  adaptQuality(dt) {
    const p = this.perf;
    p.frames++;
    p.time += dt;
    if (p.frames < 45) return;
    const fps = p.frames / p.time;
    p.frames = 0;
    p.time = 0;
    if (fps >= 26) return;
    if (this.useBloom) {
      this.useBloom = false; // the glow pass is the most expensive extra - drop it first
    } else if (this.pixelRatio > 0.6) {
      this.pixelRatio = Math.max(0.6, this.pixelRatio * 0.75);
      this.renderer.setPixelRatio(this.pixelRatio);
      this.resize();
    } else if (this.sun.castShadow && fps < 20) {
      this.sun.castShadow = false; // last resort on very slow devices: drop the sun shadows
    }
  }

  /** Screen position (CSS pixels) of a seat - handy for tests and guided tours. */
  seatScreenPoint(id) {
    const s = this.hall.seatById.get(id);
    if (!s) return null;
    const v = new THREE.Vector3(s.x, s.y + 0.6, s.z).project(this.camera);
    const r = this.canvas.getBoundingClientRect();
    return { x: r.left + (v.x * 0.5 + 0.5) * r.width, y: r.top + (-v.y * 0.5 + 0.5) * r.height };
  }

  /**
   * Render the view from the given seats (lights down, film playing) and return it as a JPEG data URL.
   * Used for the picture on the ticket, so nobody has to buy a seat blind.
   */
  snapshot(ids, width = 640, height = 360) {
    const eye = eyePoint(this.hall, ids);
    if (!eye) return null;
    const cam = this.snapCamera;
    cam.aspect = width / height;
    cam.updateProjectionMatrix();
    // Render into a 16:9 corner of the canvas so the picture is the same on a phone and a monitor
    const cw = this.container.clientWidth || 1;
    const ch = this.container.clientHeight || 1;
    const vw = Math.min(cw, (ch * width) / height);
    const vh = (vw * height) / width;
    cam.position.set(eye.x, eye.y, eye.z);
    cam.lookAt(0, this.hall.screen.cy, 0);

    const hidden = this.markers.filter((g) => g.visible);
    hidden.forEach((g) => { g.visible = false; });
    this.blockMeshes.forEach((m) => { m.visible = false; });
    const labels = this.rowLabels.visible;
    this.rowLabels.visible = false;
    this.applyLights(0.05);

    this.renderer.setViewport(0, 0, vw, vh);
    this.renderer.setScissor(0, 0, vw, vh);
    this.renderer.setScissorTest(true);
    this.renderer.render(this.scene, cam);
    const out = document.createElement('canvas');
    out.width = width; out.height = height;
    const ctx = out.getContext('2d');
    const src = this.canvas;
    const k = src.width / cw; // device pixels per CSS pixel
    ctx.drawImage(src, 0, src.height - vh * k, vw * k, vh * k, 0, 0, width, height); // GL origin is bottom-left
    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, cw, ch);

    hidden.forEach((g) => { g.visible = true; });
    this.rowLabels.visible = labels;
    this.applyLights(this.lightLevel);
    this.renderer.render(this.scene, this.camera); // put the real frame back before the browser paints
    try { return out.toDataURL('image/jpeg', 0.85); } catch { return null; }
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    clearTimeout(this.touchTimer);
    this.ro?.disconnect();
    const el = this.canvas;
    el.removeEventListener('pointermove', this.onMove);
    el.removeEventListener('pointerdown', this.onDown);
    el.removeEventListener('pointerup', this.onUp);
    el.removeEventListener('pointercancel', this.onCancel);
    el.removeEventListener('pointerleave', this.onLeave);
    el.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('keyup', this.onKey);
    window.removeEventListener('blur', this.onBlur);
    this.composer?.dispose();
    this.envTex?.dispose();
    this.scene.traverse((o) => {
      o.geometry?.dispose?.();
      const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      mats.forEach((mat) => { mat.map?.dispose?.(); mat.dispose?.(); });
    });
    this.renderer.dispose();
    el.remove();
    this.tooltip.remove();
  }
}

export function webglAvailable() {
  try {
    const c = document.createElement('canvas');
    return Boolean(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
  } catch {
    return false;
  }
}
