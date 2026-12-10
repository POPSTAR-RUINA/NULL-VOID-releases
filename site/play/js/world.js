// The side view in the browser (Phase 9, docs/WEB.md): the twin of the Godot host's FacilityView and its *Visual
// classes. It draws what the .NET side describes (scene, overview, frame) with the same art, z order, parallax, camera
// and 2D lighting; it decides nothing about the game.

export const ART = [
  'background/cavern_far', 'background/cavern_mid', 'character/operator', 'character/operator_glow',
  'doors/door_breached', 'doors/door_frame', 'doors/door_leaf', 'doors/hatch_closed', 'doors/hatch_open',
  'doors/indicator', 'doors/ladder', 'foreground/cables', 'foreground/girder', 'foreground/pipes', 'lights/cone',
  'lights/soft', 'machines/fan_blades', 'machines/fan_grille', 'machines/fan_housing', 'machines/generator',
  'machines/generator_glow', 'machines/generator_wheel', 'machines/medical', 'machines/medical_glow', 'machines/security',
  'machines/security_glow', 'machines/substation', 'machines/substation_glow', 'props/crate', 'props/drone',
  'props/drone_glow', 'props/emergency', 'props/emergency_glow', 'props/lamp', 'props/lamp_glow', 'props/pump',
  'props/pump_glow', 'props/rubble', 'props/terminal', 'props/terminal_glow', 'rooms/archive', 'rooms/control',
  'rooms/corridor', 'rooms/maintenance', 'rooms/medical', 'rooms/power', 'rooms/storage', 'structure/bulkhead',
  'structure/rock', 'structure/slab', 'ui/glyphs', 'ui/vignette',
];

// FacilityView: CanvasModulate(0.33, 0.36, 0.41); lights add on top of it.
const AMBIENT = [0.33, 0.36, 0.41];
const GLYPHS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-/ .';
const WORK_LIGHT = [1, 0.88, 0.7];
const EMERGENCY = [1, 0.22, 0.16];
const DIM_LIGHT = [0.55, 0.7, 0.75];
const LAMP_COLOURS = {
  Open: [[0.45, 0.95, 0.55, 1], 0.5],
  Unverified: [[0.55, 0.65, 0.7, 1], 0.25],
  Locked: [[1, 0.68, 0.25, 1], 0.6],
  Unpowered: [[1, 0.3, 0.25, 0.35], 0],
  Jammed: [[1, 0.3, 0.25, 1], 0.6],
};
const FLICKER_SECONDS = 0.7;
const SPIN_UP = 0.7;
const SPIN_DOWN = 0.45;
const MARK_SECONDS = 6;
const MARK_FADE = 1.5;

export async function loadArt(base) {
  const images = {};
  await Promise.all(ART.map((name) => new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => { images[name] = image; resolve(); };
    image.onerror = () => reject(new Error(`art ${name}`));
    image.src = `${base}${name}.png`;
  })));
  return images;
}

const rgb = (c, k = 1) => `rgb(${Math.round(Math.min(1, c[0] * k) * 255)},${Math.round(Math.min(1, c[1] * k) * 255)},${Math.round(Math.min(1, c[2] * k) * 255)})`;
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

export class World {
  constructor(display, art) {
    this.display = display;
    this.ctx = display.getContext('2d');
    this.art = art;
    this.tints = new Map();
    this.width = 426;
    this.height = 240;
    this.scene = null;
    this.deckOpen = false;
    this.marks = [];
    this.clock = 0;
    this.resize(426, 240);
  }

  // The view's size in scene pixels (the Godot SubViewport: the window / 3 at 1280×720).
  resize(width, height) {
    this.width = width;
    this.height = height;
    this.display.width = width;
    this.display.height = height;
    this.lightmap = canvas(width, height);
    this.layer = canvas(width, height);
    for (const c of [this.display, this.lightmap, this.layer]) {
      c.getContext('2d').imageSmoothingEnabled = false;
    }
  }

  load(scene) {
    this.scene = scene;
    this.camera = null;
    this.marks = [];
    this.player = { x: 0, y: 0, sprite: 0, flip: false, dash: false };
    this.rooms = new Map(scene.rooms.map((room) => [room.id, {
      ...room,
      look: 'Unknown', lamps: 0, emergency: false, flicker: 0, previous: 'Unknown', previousLamps: 0, clock: 0,
      dust: Array.from({ length: 14 }, () => this.dustParticle(room, true)),
    }]));
    this.doors = scene.doors.map((door) => ({ ...door, look: 'Unknown', openness: 0, clock: 0, sparks: [] }));
    this.machines = scene.machines.map((machine) => ({ ...machine, look: 'Unknown', spin: 0, target: 0, glows: false, turn: 0, clock: 0 }));
    this.props = new Map();
    this.first = true;
    this.buildStatic();
  }

  setDeckOpen(open) { this.deckOpen = open; }

  overview(view) {
    for (const light of view.rooms) {
      const room = this.rooms.get(light.id);
      if (!room) continue;
      if (light.flicker && !this.first) {
        room.flicker = FLICKER_SECONDS;
        room.previous = light.previous;
        room.previousLamps = light.previous === 'On' ? 1 : room.lamps;
      } else if (light.look !== room.look) {
        room.flicker = 0;
      }
      room.look = light.look;
      room.lamps = light.lamps;
      room.emergency = light.emergency;
    }
    const lamps = new Map(view.doors.map((d) => [d.id, d.look]));
    for (const door of this.doors) door.look = lamps.get(door.id) ?? 'Unknown';
    view.machines.forEach((look, i) => {
      const machine = this.machines[i];
      if (!machine) return;
      machine.look = look.look;
      machine.target = look.spin;
      machine.glows = look.glows;
      if (this.first || look.stopsAtOnce) machine.spin = look.spin;
    });
    for (const prop of view.props) {
      if (!this.props.has(prop.id)) this.props.set(prop.id, { ...prop, baseY: prop.y, clock: 0 });
    }
    this.first = false;
  }

  frame(frame) {
    this.player = frame;
    frame.doors.forEach((openness, i) => { if (this.doors[i]) this.doors[i].openness = openness; });
  }

  mark(marks) {
    this.marks = marks.map((m) => ({ ...m, age: 0 }));
  }

  // Advances the animations and the camera, then draws one frame. Every shaded layer is drawn in z order and lit once
  // (multiplied by the light map); the glows go to their own layer, where what stands in front of them (the operator
  // for the room glows, the foreground for everything) erases them, and are then added. The page doubles the result
  // (CSS brightness(2)), so the light map and the glows are drawn at half strength and lights up to 2x work.
  draw(dt) {
    if (!this.scene) return;
    this.clock += dt;
    this.advance(dt);
    this.follow(dt);
    const ctx = this.ctx;
    const vx = this.view.x;
    const vy = this.view.y;
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#020303';
    ctx.fillRect(0, 0, this.width, this.height);
    this.drawBackground(ctx, vx, vy);
    this.drawStructure(ctx, vx, vy);
    this.drawPlayer(ctx, vx, vy, false);
    this.drawForeground(ctx, vx, vy);
    this.lights(vx, vy);
    ctx.globalCompositeOperation = 'multiply';
    ctx.drawImage(this.lightmap, 0, 0);

    const glow = this.layer.getContext('2d');
    glow.globalCompositeOperation = 'source-over';
    glow.clearRect(0, 0, this.width, this.height);
    this.drawGlows(glow, vx, vy);
    glow.globalCompositeOperation = 'destination-out';
    this.drawPlayer(glow, vx, vy, false);
    this.drawPlayer(glow, vx, vy, true);
    this.drawMarks(glow, vx, vy);
    glow.globalCompositeOperation = 'destination-out';
    this.drawForeground(glow, vx, vy);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.5;
    ctx.drawImage(this.layer, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  visible(x, y, w, h) {
    const target = this.target ?? this;
    return x < target.width && y < target.height && x + w > 0 && y + h > 0;
  }

  // The parts that never move are drawn once per run into two canvases, then copied each frame: behind the operator
  // (rock, rooms, signs, lamp and machine bodies, rubble, slabs, bulkheads, shafts, door frames) and in front (girders,
  // pipes). Moving parts are drawn over the first in z order: machine wheels and fans, props, door leaves, hatches.
  buildStatic() {
    const s = this.scene;
    const rects = [s.rock, s.pipes, ...s.slabs, ...s.walls, ...s.girders,
      { x: s.bounds.x - 64, y: s.bounds.y - 64, w: s.bounds.w + 128, h: s.bounds.h + 128 }];
    const left = Math.floor(Math.min(...rects.map((r) => r.x)));
    const top = Math.floor(Math.min(...rects.map((r) => r.y)));
    const right = Math.ceil(Math.max(...rects.map((r) => r.x + r.w)));
    const bottom = Math.ceil(Math.max(...rects.map((r) => r.y + r.h)));
    this.origin = { x: left, y: top };
    this.back = canvas(right - left, bottom - top);
    this.front = canvas(right - left, bottom - top);
    this.target = this.back;
    const b = this.back.getContext('2d');
    b.imageSmoothingEnabled = false;
    this.tiled(b, 'structure/rock', s.rock, left, top);
    for (const room of this.rooms.values()) {
      this.sprite(b, `rooms/${room.type}`, room.x - left, room.y - top);
      this.stencil(b, room.label, room.x + 8 - left, room.y + 24 - top, [0.78, 0.7, 0.5], 0.55);
    }
    for (const room of this.rooms.values()) {
      for (const x of [room.w * 0.27, room.w * 0.73]) this.sprite(b, 'props/lamp', room.x + x - 9 - left, room.y - top);
      for (const x of [4, room.w - 10]) this.sprite(b, 'props/emergency', room.x + x - left, room.y + 34 - top);
    }
    for (const m of this.machines) {
      const body = { Generator: 'machines/generator', Substation: 'machines/substation', VentilationFan: 'machines/fan_housing', SecurityGrid: 'machines/security' }[m.kind] ?? 'machines/medical';
      this.sprite(b, body, m.x - left, m.y - top);
    }
    for (const room of this.rooms.values()) {
      if (room.rubble) {
        this.sprite(b, 'props/rubble', room.x + 100 - left, room.y + room.h - 36 - top);
        this.sprite(b, 'props/rubble', room.x + 176 - left, room.y + room.h - 30 - top);
      }
    }
    for (const slab of s.slabs) this.tiled(b, 'structure/slab', slab, left, top);
    for (const wall of s.walls) this.tiled(b, 'structure/bulkhead', wall, left, top);
    for (const door of this.doors) if (door.hatch) this.drawHatchShaft(b, door, left, top);
    for (const door of this.doors) {
      if (door.hatch) {
        b.fillStyle = 'rgb(51,59,66)';
        b.fillRect(Math.round(door.x + 19 - left), Math.round(door.y - 11 - top), 1, 11);
      } else {
        this.sprite(b, 'doors/door_frame', door.x - 16 - left, door.y - 64 - top);
      }
    }
    this.target = this.front;
    const f = this.front.getContext('2d');
    f.imageSmoothingEnabled = false;
    f.globalAlpha = 0.92;
    for (const girder of s.girders) this.tiled(f, 'foreground/girder', girder, left, top);
    f.globalAlpha = 1;
    this.tiled(f, 'foreground/pipes', s.pipes, left, top);
    this.target = null;
  }

  copy(ctx, cache, vx, vy) {
    const sx = vx - this.origin.x;
    const sy = vy - this.origin.y;
    const x = Math.max(0, -sx);
    const y = Math.max(0, -sy);
    const w = Math.min(this.width - x, cache.width - (sx + x));
    const h = Math.min(this.height - y, cache.height - (sy + y));
    if (w > 0 && h > 0) ctx.drawImage(cache, sx + x, sy + y, w, h, x, y, w, h);
  }

  // ---- camera (FacilityView: smoothing 4.5/s, limits, the Deck's 27 % shift, 44 px above the feet) ----

  follow(dt) {
    const shift = this.deckOpen ? this.width * 0.27 : 0;
    const target = { x: this.player.x + shift, y: this.player.y - 44 };
    if (!this.camera) {
      this.camera = { ...target };
    } else {
      const k = Math.min(1, 4.5 * dt);
      this.camera.x += (target.x - this.camera.x) * k;
      this.camera.y += (target.y - this.camera.y) * k;
    }
    const limits = this.scene.cameraLimits;
    let x = this.camera.x - this.width / 2;
    let y = this.camera.y - this.height / 2;
    if (x < limits.x) x = limits.x;
    if (x + this.width > limits.w) x = limits.w - this.width;
    if (y < limits.y) y = limits.y;
    if (y + this.height > limits.h) y = limits.h - this.height;
    this.view = { x: Math.round(x), y: Math.round(y) };
  }

  // ---- animation ----

  advance(dt) {
    for (const room of this.rooms.values()) {
      room.flicker = Math.max(0, room.flicker - dt);
      room.clock += dt;
      for (const p of room.dust) {
        p.age += dt;
        if (p.age >= 9) Object.assign(p, this.dustParticle(room, false));
        p.vy += 2 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      }
    }
    for (const door of this.doors) {
      door.clock += dt;
      if (door.look === 'Jammed' && !door.hatch) {
        if (door.sparks.length < 6 && Math.random() < dt * 14) {
          const angle = Math.PI / 2 + (Math.random() * 2 - 1) * (70 * Math.PI / 180);
          const speed = 20 + Math.random() * 30;
          door.sparks.push({ x: 0, y: -30, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, age: 0 });
        }
      }
      door.sparks = door.sparks.filter((s) => (s.age += dt) < 0.5);
      for (const s of door.sparks) { s.vy += 220 * dt; s.x += s.vx * dt; s.y += s.vy * dt; }
    }
    for (const m of this.machines) {
      m.clock += dt;
      m.spin = m.spin < m.target ? Math.min(m.target, m.spin + dt * SPIN_UP) : Math.max(m.target, m.spin - dt * SPIN_DOWN);
      if (m.spin > 0) m.turn += dt * m.spin * (m.kind === 'VentilationFan' ? 18 : 10);
    }
    for (const prop of this.props.values()) {
      prop.clock += dt;
      if (prop.type === 'drone') prop.y = prop.baseY + Math.round(Math.sin(prop.clock * 1.7) * 2);
    }
    for (const mark of this.marks) mark.age += dt;
    this.marks = this.marks.filter((m) => m.age < MARK_SECONDS);
  }

  dustParticle(room, preprocess) {
    const angle = Math.atan2(1, 0.3) + (Math.random() * 2 - 1) * (40 * Math.PI / 180);
    const speed = 1 + Math.random() * 3;
    return {
      x: room.x + Math.random() * room.w,
      y: room.y + Math.random() * room.h,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      age: preprocess ? Math.random() * 9 : 0,
    };
  }

  // What a room's lamps show now: the old and the new state alternate irregularly while the power change flickers.
  shownLook(room) {
    if (room.flicker > 0 && (Math.floor(room.flicker * 23) % 3) === 0) return [room.previous, room.previousLamps];
    return [room.look, room.lamps];
  }

  // ---- drawing helpers ----

  sprite(ctx, name, x, y, frames = 1, frame = 0, flip = false) {
    this.blit(ctx, this.art[name], x, y, frames, frame, flip);
  }

  blit(ctx, image, x, y, frames = 1, frame = 0, flip = false) {
    const w = image.width / frames;
    if (!this.visible(x, y, w, image.height)) return;
    if (flip) {
      ctx.save();
      ctx.translate(Math.round(x) + w, Math.round(y));
      ctx.scale(-1, 1);
      ctx.drawImage(image, frame * w, 0, w, image.height, 0, 0, w, image.height);
      ctx.restore();
    } else {
      ctx.drawImage(image, frame * w, 0, w, image.height, Math.round(x), Math.round(y), w, image.height);
    }
  }

  tiled(ctx, name, rect, vx, vy) {
    if (!this.visible(rect.x - vx, rect.y - vy, rect.w, rect.h)) return;
    let patterns = this.patterns?.get(ctx);
    if (!patterns) {
      this.patterns = this.patterns ?? new WeakMap();
      patterns = new Map();
      this.patterns.set(ctx, patterns);
    }
    let pattern = patterns.get(name);
    if (!pattern) {
      pattern = ctx.createPattern(this.art[name], 'repeat');
      patterns.set(name, pattern);
    }
    const x = Math.round(rect.x - vx);
    const y = Math.round(rect.y - vy);
    pattern.setTransform(new DOMMatrix([1, 0, 0, 1, x, y]));
    ctx.fillStyle = pattern;
    ctx.fillRect(x, y, rect.w, rect.h);
  }

  // A texture multiplied by a colour (Godot's modulate), cached.
  tint(name, colour) {
    const key = `${name}|${colour.join(',')}`;
    let tinted = this.tints.get(key);
    if (!tinted) {
      const image = this.art[name];
      tinted = canvas(image.width, image.height);
      const t = tinted.getContext('2d');
      t.drawImage(image, 0, 0);
      t.globalCompositeOperation = 'multiply';
      t.fillStyle = rgb(colour);
      t.fillRect(0, 0, image.width, image.height);
      t.globalCompositeOperation = 'destination-in';
      t.drawImage(image, 0, 0);
      this.tints.set(key, tinted);
    }
    return tinted;
  }

  stencil(ctx, text, x, y, colour, alpha = 1) {
    const atlas = this.tint('ui/glyphs', colour);
    ctx.globalAlpha = alpha;
    for (let i = 0; i < text.length; i++) {
      let index = GLYPHS.indexOf(text[i]);
      if (index < 0) index = GLYPHS.indexOf(' ');
      ctx.drawImage(atlas, index * 4, 0, 4, 6, Math.round(x) + i * 4, Math.round(y), 4, 6);
    }
    ctx.globalAlpha = 1;
  }

  // ---- shaded layers ----

  drawBackground(ctx, vx, vy) {
    // Parallax2D: the far cavern at 0.22, the near one at 0.5, both repeating every 640×420.
    for (const [name, scale] of [['background/cavern_far', 0.22], ['background/cavern_mid', 0.5]]) {
      const ox = -vx * scale;
      const oy = -vy * scale;
      const startX = Math.floor(-ox / 640) * 640 + ox;
      const startY = Math.floor(-oy / 420) * 420 + oy;
      for (let x = startX; x < this.width; x += 640) {
        for (let y = startY; y < this.height; y += 420) this.sprite(ctx, name, x, y);
      }
    }
  }

  drawStructure(ctx, vx, vy) {
    for (const room of this.rooms.values()) {
      room.onScreen = this.visible(room.x - vx - 16, room.y - vy - 16, room.w + 32, room.h + 32);
    }
    this.copy(ctx, this.back, vx, vy);
    for (const m of this.machines) this.drawMachine(ctx, m, vx, vy);
    for (const prop of this.props.values()) this.drawProp(ctx, prop, vx, vy);
    for (const door of this.doors) this.drawDoor(ctx, door, vx, vy);
    // Dust (z 5, inside the rooms).
    ctx.fillStyle = 'rgba(204,217,217,0.25)';
    for (const room of this.rooms.values()) {
      if (!room.onScreen) continue;
      for (const p of room.dust) ctx.fillRect(Math.round(p.x - vx), Math.round(p.y - vy), 1, 1);
    }
  }

  drawMachine(ctx, m, vx, vy) {
    const x = m.x - vx;
    const y = m.y - vy;
    if (m.kind === 'Generator') {
      this.sprite(ctx, 'machines/generator_wheel', x + 68, y + 26, 4, Math.floor(m.turn) % 4);
    } else if (m.kind === 'VentilationFan') {
      this.sprite(ctx, 'machines/fan_blades', x + 4, y + 4, 4, Math.floor(m.turn) % 4);
      this.sprite(ctx, 'machines/fan_grille', x + 4, y + 4);
    }
  }

  drawProp(ctx, prop, vx, vy) {
    const body = { terminal: 'props/terminal', machinery: 'props/pump', drone: 'props/drone', crate: 'props/crate' }[prop.type];
    const frame = prop.type === 'drone' ? Math.floor(prop.clock * 3) % 2 : 0;
    const image = prop.working ? this.art[body] : this.tint(body, [0.55, 0.55, 0.55]);
    this.blit(ctx, image, prop.x - vx, prop.y - vy, prop.type === 'drone' ? 2 : 1, frame);
  }

  drawHatchShaft(ctx, door, vx, vy) {
    ctx.fillStyle = 'rgb(8,9,10)';
    ctx.fillRect(Math.round(door.x - 10 - vx), Math.round(door.y - vy), 20, 32);
    this.tiled(ctx, 'doors/ladder', { x: door.x - 8, y: door.y, w: 16, h: door.depth }, vx, vy);
  }

  drawDoor(ctx, door, vx, vy) {
    const x = door.x - vx;
    const y = door.y - vy;
    if (door.hatch) {
      this.sprite(ctx, door.openness >= 1 ? 'doors/hatch_open' : 'doors/hatch_closed', x - 20, y - 3);
      return;
    }
    const hidden = Math.round(56 * door.openness);
    if (hidden < 56 && this.visible(x - 10, y - 56, 20, 56)) {
      const leaf = this.art[door.look === 'Breached' ? 'doors/door_breached' : 'doors/door_leaf'];
      ctx.drawImage(leaf, 0, hidden, 20, 56 - hidden, Math.round(x - 10), Math.round(y - 56), 20, 56 - hidden);
    }
  }

  drawPlayer(ctx, vx, vy, glow) {
    const p = this.player;
    const x = p.x - 12 - vx;
    const y = p.y - 32 - vy;
    if (!glow) {
      this.sprite(ctx, 'character/operator', x, y, 20, p.sprite, p.flip);
      return;
    }
    ctx.globalCompositeOperation = 'lighter';
    this.sprite(ctx, 'character/operator_glow', x, y, 20, p.sprite, p.flip);
    if (p.dash) {
      ctx.globalAlpha = 0.8;
      this.sprite(ctx, 'character/operator_glow', x, y, 20, p.sprite, p.flip);
      ctx.globalAlpha = 1;
    }
  }

  drawForeground(ctx, vx, vy) {
    // Cables in a Parallax2D at 1.3 × 1, repeating every 820 px.
    const ox = -vx * 1.3;
    for (const cable of this.scene.cables) {
      const start = Math.floor((-ox - cable.x - 320) / 820) * 820;
      for (let k = start; cable.x + k + ox < this.width; k += 820) this.sprite(ctx, 'foreground/cables', cable.x + k + ox, cable.y - vy);
    }
    this.copy(ctx, this.front, vx, vy);
  }

  // ---- glows (unshaded, added) ----

  drawGlows(ctx, vx, vy) {
    ctx.globalCompositeOperation = 'lighter';
    for (const room of this.rooms.values()) {
      if (!room.onScreen) continue;
      const [look] = this.shownLook(room);
      if (look === 'On') {
        for (const x of [room.w * 0.27, room.w * 0.73]) this.sprite(ctx, 'props/lamp_glow', room.x + x - 9 - vx, room.y - vy);
      }
      if (room.emergency) {
        const pulse = room.look === 'Off' ? 0.45 + 0.4 * Math.sin(room.clock * 2.2) : 0;
        ctx.globalAlpha = room.look === 'Off' ? Math.min(1, 0.5 + pulse * 0.6) : 1;
        for (const x of [4, room.w - 10]) this.sprite(ctx, 'props/emergency_glow', room.x + x - vx, room.y + 34 - vy);
        ctx.globalAlpha = 1;
      }
    }
    for (const m of this.machines) this.drawMachineGlow(ctx, m, vx, vy);
    for (const prop of this.props.values()) {
      const glow = { terminal: 'props/terminal_glow', machinery: 'props/pump_glow', drone: 'props/drone_glow' }[prop.type];
      if (!glow || !prop.working) continue;
      const frame = prop.type === 'drone' ? Math.floor(prop.clock * 3) % 2 : Math.floor(prop.clock * 2) % 2;
      this.sprite(ctx, glow, prop.x - vx, prop.y - vy, 2, frame);
    }
    for (const door of this.doors) {
      const lamp = LAMP_COLOURS[door.look];
      if (!lamp || (door.look === 'Jammed' && Math.floor(door.clock * 3) % 2 !== 0)) continue;
      const [colour] = lamp;
      const at = door.hatch ? [door.x + 18, door.y - 14] : [door.x - 3, door.y - 61];
      ctx.globalAlpha = colour[3];
      ctx.drawImage(this.tint('doors/indicator', colour), Math.round(at[0] - vx), Math.round(at[1] - vy));
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = 'rgb(255,191,89)';
    for (const door of this.doors) {
      for (const s of door.sparks) ctx.fillRect(Math.round(door.x + s.x - vx), Math.round(door.y + s.y - vy), 1, 1);
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  drawMachineGlow(ctx, m, vx, vy) {
    if (!m.glows) return;
    const glow = { Generator: ['machines/generator_glow', 4], Substation: ['machines/substation_glow', 2], SecurityGrid: ['machines/security_glow', 2], MedicalUnit: ['machines/medical_glow', 2] }[m.kind];
    if (!glow) return;
    const [name, frames] = glow;
    if (m.look === 'Damaged' && Math.floor(m.clock * 7) % 5 === 0) return;
    const frame = m.look === 'Running' ? Math.floor(m.clock * 4) % frames : 0;
    if (m.look === 'Damaged') {
      const image = this.tint(name, [1, 0.3, 0.25]);
      const w = image.width / frames;
      if (this.visible(m.x - vx, m.y - vy, w, image.height)) {
        ctx.drawImage(image, frame * w, 0, w, image.height, Math.round(m.x - vx), Math.round(m.y - vy), w, image.height);
      }
    } else {
      this.sprite(ctx, name, m.x - vx, m.y - vy, frames, frame);
    }
  }

  drawMarks(ctx, vx, vy) {
    ctx.globalCompositeOperation = 'lighter';
    for (const mark of this.marks) {
      const colour = mark.changed ? [1, 0.8, 0.4] : [0.45, 0.95, 1];
      const alpha = mark.age < MARK_SECONDS - MARK_FADE ? 1 : Math.max(0, (MARK_SECONDS - mark.age) / MARK_FADE);
      const area = { x: mark.x - 3, y: mark.y - 3, w: mark.w + 6, h: mark.h + 6 };
      const inset = Math.max(0, 1 - mark.age * 2) * -6;
      const r = { x: area.x - inset, y: area.y - inset, w: area.w + 2 * inset, h: area.h + 2 * inset };
      const arm = Math.min(7, Math.min(r.w, r.h) / 3);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = rgb(colour);
      const left = Math.round(r.x - vx);
      const top = Math.round(r.y - vy);
      const right = Math.round(r.x + r.w - vx);
      const bottom = Math.round(r.y + r.h - vy);
      const a = Math.round(arm);
      for (const [cx, cy, dx, dy] of [[left, top, 1, 1], [right, top, -1, 1], [left, bottom, 1, -1], [right, bottom, -1, -1]]) {
        ctx.fillRect(dx > 0 ? cx : cx - a, cy, a, 1);
        ctx.fillRect(cx, dy > 0 ? cy : cy - a, 1, a);
      }
      this.stencil(ctx, mark.id.toUpperCase(), area.x + 1 - vx, area.y - 9 - vy, colour, alpha);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  // ---- lighting: albedo × (ambient + Σ lights), in halves so lights up to 2× work ----

  lights(vx, vy) {
    const map = this.lightmap.getContext('2d');
    map.globalCompositeOperation = 'source-over';
    map.fillStyle = rgb(AMBIENT, 0.5);  // half strength: the page doubles the frame
    map.fillRect(0, 0, this.width, this.height);
    map.globalCompositeOperation = 'lighter';
    // A light adds colour × energy × texture; energy goes into the alpha of additive draws, so the tinted textures
    // stay a small fixed set (pulsing lights must not create a texture per frame).
    const add = (x, y, colour, energy, scale, cone) => {
      if (energy <= 0) return;
      const texture = this.tint(cone ? 'lights/cone' : 'lights/soft', colour.slice(0, 3).map((c) => c * 0.5));
      const size = 128 * scale;
      const cy = cone ? y + 64 : y;
      const left = Math.round(x - size / 2 - vx);
      const top = Math.round(cy - size / 2 - vy);
      if (left > this.width || top > this.height || left + size < 0 || top + size < 0) return;
      for (let rest = energy; rest > 0; rest -= 1) {
        map.globalAlpha = Math.min(1, rest);
        map.drawImage(texture, left, top, size, size);
      }
      map.globalAlpha = 1;
    };
    for (const room of this.rooms.values()) {
      const [look, lamps] = this.shownLook(room);
      for (const x of [room.w * 0.27, room.w * 0.73]) add(room.x + x, room.y + 5, look === 'On' ? WORK_LIGHT : DIM_LIGHT, 1.5 * lamps, 1.6, true);
      if (room.emergency) {
        const energy = room.look === 'Off' ? 0.45 + 0.4 * Math.sin(room.clock * 2.2) : 0.8;
        for (const x of [4, room.w - 10]) add(room.x + x + 3, room.y + 37, EMERGENCY, energy, 0.8, false);
      }
    }
    for (const m of this.machines) {
      if (!m.glows) continue;
      const damaged = m.look === 'Damaged';
      const light = {
        Generator: [28, 30, [1, 0.65, 0.3], 0.9, 1.4],
        Substation: [28, 50, [0.5, 1, 0.6], 0.25, 0.6],
        SecurityGrid: [16, 12, [0.5, 1, 0.6], 0.35, 0.6],
        MedicalUnit: [55, 10, [0.5, 1, 0.6], 0.35, 0.5],
      }[m.kind];
      if (light) add(m.x + light[0], m.y + light[1], damaged ? [1, 0.3, 0.25] : light[2], light[3], light[4], false);
    }
    for (const prop of this.props.values()) {
      if (!prop.working) continue;
      if (prop.type === 'terminal') add(prop.x + 14, prop.y + 12, [0.45, 0.85, 0.9], 0.7, 0.7, false);
      if (prop.type === 'drone') add(prop.x + 16, prop.y + 8, [1, 0.25, 0.2], 0.6, 0.5, false);
    }
    for (const door of this.doors) {
      const lamp = LAMP_COLOURS[door.look];
      if (!lamp || lamp[1] <= 0) continue;
      const at = door.hatch ? [door.x + 21, door.y - 12] : [door.x, door.y - 59];
      add(at[0], at[1], lamp[0], lamp[1], 0.35, false);
    }
    add(this.player.x, this.player.y - 16, [0.75, 0.9, 0.95], 0.6, 0.9, false);
  }
}
