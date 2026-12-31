import { AUDITORIUM_REVEAL_MS, buildAuditorium } from './auditoriumReveal.js';
import * as THREE from 'three';
import { prefersReducedMotion } from '../motion/prefs.js';

function posterLabel(movie) {
  const canvas = document.createElement('canvas');
  canvas.width = 240;
  canvas.height = 360;
  const ctx = canvas.getContext('2d');
  const background = ctx.createLinearGradient(0, 0, 230, 360);
  background.addColorStop(0, '#773844');
  background.addColorStop(1, '#21121e');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, 240, 360);
  ctx.strokeStyle = '#d8a470';
  ctx.lineWidth = 2;
  ctx.strokeRect(12, 12, 216, 336);
  ctx.fillStyle = '#fff2d7';
  ctx.textAlign = 'center';
  ctx.font = 'bold 23px sans-serif';
  const lines = [];
  for (const word of movie.title.trim().split(/\s+/)) {
    const last = lines.at(-1);
    if (last && ctx.measureText(`${last} ${word}`).width <= 192) lines[lines.length - 1] += ` ${word}`;
    else lines.push(word);
  }
  const visibleLines = lines.slice(0, 6);
  visibleLines.forEach((line, i) => ctx.fillText(line, 120, 180 + (i - (visibleLines.length - 1) / 2) * 29, 192));
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function mountCinemaLobby(host, movies, { select, availability, highlight }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'low-power' });
  const { domElement: canvas } = renderer;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  host.append(canvas);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#140b13');
  scene.fog = new THREE.FogExp2('#190f19', .036);
  const camera = new THREE.PerspectiveCamera(54, 1, .1, 50);
  const materials = new Set();
  const geometries = new Set();
  const textures = new Set();
  const posters = [];
  const loader = new THREE.TextureLoader();
  let disposed = false;
  let contextLost = false;
  let visible = true;
  let frame = 0;
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let reduced = prefersReducedMotion();
  let position = reduced ? 5.4 : 8.8;
  let exploring = false;
  let auditorium;
  let revealTime = null;
  let onRevealComplete;
  let look = 0;
  let targetLook = 0;
  let verticalLook = 0;
  let targetVertical = 0;
  let narrow = false;
  let lastFrame = 0;
  let hover = null;
  let featuredPoster = null;
  let pointer = null;
  const parallax = new THREE.Vector2();
  const aim = new THREE.Vector2();
  let pointerStart = null;

  function material(color, emissive, intensity = .45) {
    const value = new THREE.MeshStandardMaterial({ color, emissive, emissiveIntensity: intensity, roughness: .73 });
    materials.add(value);
    return value;
  }
  const wall = material('#38202a', '#25141d');
  const darkWood = material('#21151d', '#170e15');
  const brass = material('#946944', '#5a3319');
  const goldGlow = material('#e8ab64', '#ffb86d', 1.6);
  const floor = material('#29202a', '#1e151d');
  const carpet = material('#5f273d', '#341626');
  const frameMaterial = material('#130f16', '#130c12');
  const paint = material('#693a47', '#3e222c');
  const terrazzo = material('#61414f', '#2b1626');
  const inlay = material('#996542', '#503019', .85);

  function box(w, h, d, x, y, z, surface, parent = scene) {
    const geometry = new THREE.BoxGeometry(w, h, d);
    geometries.add(geometry);
    const panel = new THREE.Mesh(geometry, surface);
    panel.position.set(x, y, z);
    parent.add(panel);
    return panel;
  }

  scene.add(new THREE.HemisphereLight('#ffdbc0', '#4e2a5b', 2.1));
  const light = new THREE.PointLight('#ffd0a0', 62, 17);
  light.position.set(0, 3.5, -2.5);
  scene.add(light);

  box(11.2, .16, 20, 0, -.08, -1.5, floor);
  box(3.9, .025, 18, 0, .015, -1.5, carpet);
  box(11.2, .25, 20, 0, 5.2, -1.5, darkWood);
  box(11.2, 5.2, .24, 0, 2.6, -10.7, wall);
  box(10.9, .16, .28, 0, 4.28, -10.52, goldGlow);
  box(10.9, .14, .23, 0, .32, -10.48, brass);
  box(9.65, 2.96, .20, 0, 2.38, -10.49, darkWood);
  for (const side of [-1, 1]) {
    box(.22, 5.2, 20, side * 5.5, 2.6, -1.5, wall);
    box(.055, .025, 18, side * 1.84, .035, -1.5, brass);
    box(.18, .10, 20, side * 5.33, 4.15, -1.5, brass);
    box(.07, .045, 19, side * 3.85, 5.02, -1.5, goldGlow);
    for (let z = -9; z <= 7; z += 2) {
      box(.18, 4.6, .11, side * 5.32, 2.5, z, darkWood);
      box(.21, 1.06, .045, side * 5.2, 3.1, z, goldGlow);
      box(.13, .5, .07, side * 5.32, .39, z + 1, paint);
    }
    box(.23, 5.1, .76, side * 4.8, 2.55, 6.5, darkWood);
    box(.26, 4.95, .42, side * 5.12, 2.48, 2.85, darkWood);
    box(.07, 4.65, .08, side * 4.98, 2.4, 3.07, inlay);
    box(.065, .025, 18, side * 2.8, .027, -1.5, terrazzo);
    box(.055, .025, 18, side * 3.95, .027, -1.5, terrazzo);
    for (let z = -9; z <= 7; z += 1.6) {
      box(3.47, .018, .026, side * 3.64, .018, z, terrazzo);
    }
    box(.07, 4.85, .06, side * 4.67, 2.55, 6.92, brass);
  }
  box(10.6, .34, .46, 0, 4.83, 2.85, darkWood);
  box(10.2, .038, .07, 0, 4.64, 3.09, inlay);
  for (let z = -8; z < 8; z += 3) {
    box(10.6, .18, .18, 0, 4.99, z, darkWood);
    box(2.1, .04, .035, 0, 4.87, z, goldGlow);
  }

  function finishPoster(mesh, movie) {
    if (!movie.poster_url) return;
    loader.load(movie.poster_url, (texture) => {
      if (disposed) {
        texture.dispose();
        return;
      }
      texture.colorSpace = THREE.SRGBColorSpace;
      textures.add(texture);
      mesh.material.map = texture;
      mesh.material.needsUpdate = true;
      requestFrame();
    }, undefined, () => {});
  }
  const spacing = 2.14;
  movies.forEach((movie, index) => {
    const x = (index - (movies.length - 1) / 2) * spacing;
    box(1.94, 2.85, .15, x, 2.38, -10.25, brass);
    box(1.79, 2.7, .16, x, 2.38, -10.13, frameMaterial);
    box(1.55, .04, .1, x, .99, -10.06, goldGlow);
    const texture = posterLabel(movie);
    textures.add(texture);
    const surface = new THREE.MeshBasicMaterial({ map: texture, color: '#e8ded9', toneMapped: false });
    materials.add(surface);
    const geometry = new THREE.PlaneGeometry(1.66, 2.49);
    geometries.add(geometry);
    const poster = new THREE.Mesh(geometry, surface);
    poster.position.set(x, 2.38, -10.035);
    poster.userData.movie = movie;
    posters.push(poster);
    scene.add(poster);
    finishPoster(poster, movie);
  });

  // Lit display cases on both side walls make the foreground move faster than
  // the main poster wall during the camera push and when visitors look around.
  [movies[0], movies.at(-1)].forEach((movie, index) => {
    const side = index === 0 ? -1 : 1;
    const display = new THREE.Group();
    display.position.set(side * 5.16, 2.36, -3.6);
    display.rotation.y = -side * Math.PI / 2;
    scene.add(display);
    box(1.77, 2.65, .13, 0, 0, 0, brass, display);
    box(1.64, 2.51, .13, 0, 0, .09, frameMaterial, display);
    box(1.5, .045, .11, 0, -1.34, .09, goldGlow, display);
    const original = posters.find((poster) => poster.userData.movie === movie);
    const poster = new THREE.Mesh(original.geometry, original.material);
    poster.scale.setScalar(.91);
    poster.position.z = .17;
    poster.userData.movie = movie;
    display.add(poster);
    posters.push(poster);
  });

  // One shared texture gives the lifted poster a gradient edge without another light or bloom pass.
  const borderCanvas = document.createElement('canvas');
  borderCanvas.width = 192;
  borderCanvas.height = 288;
  const borderContext = borderCanvas.getContext('2d');
  const gradient = borderContext.createLinearGradient(0, 0, 192, 288);
  gradient.addColorStop(0, '#ff80c8');
  gradient.addColorStop(1, '#a17cff');
  borderContext.shadowBlur = 11;
  borderContext.shadowColor = '#c75abb';
  borderContext.strokeStyle = gradient;
  borderContext.lineWidth = 4;
  borderContext.strokeRect(11, 11, 170, 266);
  const borderTexture = new THREE.CanvasTexture(borderCanvas);
  borderTexture.colorSpace = THREE.SRGBColorSpace;
  textures.add(borderTexture);
  const borderShape = new THREE.PlaneGeometry(1.99, 2.87);
  geometries.add(borderShape);
  for (const poster of posters) {
    const borderMaterial = new THREE.MeshBasicMaterial({ map: borderTexture, transparent: true, opacity: 0, depthWrite: false, toneMapped: false });
    materials.add(borderMaterial);
    const edge = new THREE.Mesh(borderShape, borderMaterial);
    edge.position.z = .008;
    edge.visible = false;
    poster.add(edge);
    Object.assign(poster.userData, { edge, restingDepth: poster.position.z, restingScale: poster.scale.x });
  }

  const ray = new THREE.Raycaster();
  const coords = new THREE.Vector2();
  function posterAt(event) {
    const bounds = canvas.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return null;
    coords.set(((event.clientX - bounds.left) / bounds.width) * 2 - 1, 1 - ((event.clientY - bounds.top) / bounds.height) * 2);
    ray.setFromCamera(coords, camera);
    return ray.intersectObjects(posters, false)[0]?.object ?? null;
  }

  function paintFrame(now) {
    frame = 0;
    if (!visible || disposed || contextLost) return;
    const dt = lastFrame ? Math.min((now - lastFrame) / 1_000, .05) : .016;
    lastFrame = now;
    if (revealTime !== null) {
      const previous = revealTime;
      revealTime = reduced ? AUDITORIUM_REVEAL_MS : Math.min(revealTime + dt * 1000, AUDITORIUM_REVEAL_MS);
      auditorium.draw(renderer, camera, revealTime / AUDITORIUM_REVEAL_MS);
      if (revealTime < AUDITORIUM_REVEAL_MS) requestFrame();
      else {
        lastFrame = 0;
        if (previous < AUDITORIUM_REVEAL_MS) onRevealComplete?.();
      }
      return;
    }
    const speed = reduced ? 1000 : 4.5;
    const destination = exploring ? -.5 : 5.4;
    position = reduced ? destination : THREE.MathUtils.damp(position, destination, speed * .55, dt);
    look = THREE.MathUtils.damp(look, targetLook, speed * 1.5, dt);
    verticalLook = THREE.MathUtils.damp(verticalLook, targetVertical, speed * 1.5, dt);
    parallax.x = THREE.MathUtils.damp(parallax.x, aim.x, speed, dt);
    parallax.y = THREE.MathUtils.damp(parallax.y, aim.y, speed, dt);
    camera.position.set((look + parallax.x) * .20, 2.16, position);
    const progress = THREE.MathUtils.clamp((5.4 - position) / 5.9, 0, 1);
    const aimX = narrow ? 0 : THREE.MathUtils.lerp(-2.4, 0, progress);
    const aimY = THREE.MathUtils.lerp(narrow ? -1.35 : 1.95, 1.55, progress);
    camera.lookAt(aimX + look + parallax.x, aimY + verticalLook + parallax.y, -9);
    camera.updateMatrixWorld();
    const next = pointer && !pointerStart ? posterAt(pointer) : null;
    if (next !== hover) {
      hover = next;
      canvas.style.cursor = hover ? 'pointer' : '';
      if (hover) focusPoster(hover);
    }
    let liftingPoster = false;
    for (const poster of posters) {
      const active = poster === featuredPoster;
      const { edge, restingDepth, restingScale, movie } = poster.userData;
      const opacity = active ? 1 : 0;
      const depth = restingDepth + (active && !reduced ? .22 : 0);
      const scale = restingScale * (active && !reduced ? 1.065 : 1);
      edge.material.opacity = THREE.MathUtils.damp(edge.material.opacity, opacity, 19, dt);
      edge.visible = edge.material.opacity > .01;
      poster.position.z = THREE.MathUtils.damp(poster.position.z, depth, reduced ? 1000 : 17, dt);
      poster.scale.setScalar(THREE.MathUtils.damp(poster.scale.x, scale, reduced ? 1000 : 17, dt));
      poster.material.color.set(movie === featuredPoster?.userData.movie ? '#ffffff' : '#d0c3bd');
      liftingPoster ||= Math.abs(edge.material.opacity - opacity) > .01 || Math.abs(poster.position.z - depth) > .002;
    }
    renderer.render(scene, camera);
    if (liftingPoster || Math.abs(position - destination) > .013 || Math.abs(look - targetLook) > .012 || Math.abs(verticalLook - targetVertical) > .012 || parallax.distanceTo(aim) > .002) requestFrame();
    else lastFrame = 0;
  }

  function requestFrame() {
    if (!frame && visible && !disposed && !contextLost) frame = requestAnimationFrame(paintFrame);
  }

  function resize() {
    const { clientWidth: width, clientHeight: height } = host;
    if (!width || !height) return;
    narrow = width <= 720;
    camera.aspect = width / height;
    camera.fov = narrow ? 61 : 54;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    requestFrame();
  }

  function down(event) {
    if (revealTime !== null || event.button !== 0 || !event.isPrimary) return;
    pointerStart = { id: event.pointerId, x: event.clientX, y: event.clientY, look: targetLook, vertical: targetVertical, dragged: false };
    canvas.setPointerCapture(event.pointerId);
  }

  function move(event) {
    if (revealTime !== null) return;
    if (pointerStart?.id === event.pointerId) {
      const x = event.clientX - pointerStart.x;
      const y = event.clientY - pointerStart.y;
      pointerStart.dragged ||= Math.hypot(x, y) > 7;
      if (pointerStart.dragged) {
        targetLook = THREE.MathUtils.clamp(pointerStart.look - x * .014, -4, 4);
        targetVertical = THREE.MathUtils.clamp(pointerStart.vertical + y * .011, -1.6, 1.6);
        requestFrame();
      }
      return;
    }
    if (event.pointerType !== 'mouse') return;
    pointer = { clientX: event.clientX, clientY: event.clientY };
    const rect = canvas.getBoundingClientRect();
    if (!reduced && rect.width && rect.height) {
      aim.set(((event.clientX - rect.left) / rect.width - .5) * .88,
        (.5 - (event.clientY - rect.top) / rect.height) * .4);
    }
    requestFrame();
  }

  function focusPoster(poster) {
    if (poster === featuredPoster) return;
    featuredPoster = poster;
    highlight(poster.userData.movie);
    requestFrame();
  }

  function up(event) {
    if (pointerStart?.id !== event.pointerId) return;
    const poster = !pointerStart.dragged && posterAt(event);
    pointerStart = null;
    if (!poster) return;
    if (event.pointerType === 'touch' && poster !== featuredPoster) focusPoster(poster);
    else select(poster.userData.movie);
  }

  function leave() {
    pointer = null;
    aim.set(0, 0);
    requestFrame();
  }
  function cancel() { pointerStart = null; }
  function motionChanged(event) {
    reduced = event.matches;
    if (reduced) {
      position = exploring ? -.5 : 5.4;
      aim.set(0, 0);
      parallax.set(0, 0);
    }
    requestFrame();
  }
  function lost(event) {
    event.preventDefault();
    contextLost = true;
    availability(false);
  }
  function restored() {
    contextLost = false;
    availability(true);
    requestFrame();
  }

  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(host);
  const visibility = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) requestFrame();
  });
  visibility.observe(host);
  resize();
  motion.addEventListener('change', motionChanged);
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', cancel);
  canvas.addEventListener('pointerleave', leave);
  canvas.addEventListener('webglcontextlost', lost);
  canvas.addEventListener('webglcontextrestored', restored);

  return {
    enterAuditorium(onComplete) {
      auditorium ??= buildAuditorium(geometries, materials);
      revealTime = 0;
      onRevealComplete = onComplete;
      pointerStart = null;
      pointer = null;
      hover = null;
      featuredPoster = null;
      canvas.style.cursor = 'default';
      requestFrame();
    },
    skipAuditorium() {
      if (revealTime === null || revealTime >= AUDITORIUM_REVEAL_MS) return;
      revealTime = AUDITORIUM_REVEAL_MS;
      requestFrame();
      onRevealComplete?.();
    },
    leaveAuditorium() {
      revealTime = null;
      onRevealComplete = null;
      canvas.style.cursor = '';
      requestFrame();
    },
    setExploring(value) {
      exploring = value;
      targetLook = 0;
      targetVertical = 0;
      requestFrame();
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(frame);
      visibility.disconnect();
      resizeObserver.disconnect();
      motion.removeEventListener('change', motionChanged);
      canvas.removeEventListener('webglcontextlost', lost);
      canvas.removeEventListener('webglcontextrestored', restored);
      canvas.remove();
      for (const geometry of geometries) geometry.dispose();
      for (const surface of materials) surface.dispose();
      for (const texture of textures) texture.dispose();
      renderer.dispose();
    },
  };
}
