// The room map (the twin of the Godot host's WorldMapView): rooms on the side view's grid, doors as coloured lines,
// door labels placed where they cover neither a room nor another label. Tooltips come from the .NET side.

const COLOURS = {
  unlocked: [0.45, 0.78, 0.55], locked: [0.9, 0.66, 0.3], blocked: [0.88, 0.38, 0.33], breached: [0.55, 0.58, 0.57],
  unknown: [0.4, 0.45, 0.44], player: [0.97, 0.8, 0.45], roomFill: [0.07, 0.09, 0.09], roomBorder: [0.36, 0.43, 0.41],
  darkFill: [0.045, 0.05, 0.05], darkBorder: [0.2, 0.23, 0.23], text: [0.8, 0.87, 0.84], dim: [0.45, 0.5, 0.49],
  label: [0.03, 0.037, 0.04],
};
const css = (c, a = 1) => `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${a})`;
const FONT = '"Cascadia Mono", Consolas, "DejaVu Sans Mono", "Courier New", monospace';

export class RoomMap {
  constructor(canvas) {
    this.canvas = canvas;
    this.map = null;
    this.labels = new Map();
    canvas.addEventListener('mousemove', (e) => {
      const r = canvas.getBoundingClientRect();
      const x = (e.clientX - r.left) * (canvas.width / r.width);
      const y = (e.clientY - r.top) * (canvas.height / r.height);
      canvas.title = this.tooltip(x, y);
    });
  }

  show(map) {
    this.map = map;
    this.draw();
  }

  get cell() {
    return { w: this.canvas.width / Math.max(1, this.map.columns), h: this.canvas.height / Math.max(1, this.map.rows) };
  }

  centre(id) {
    const room = this.map.rooms.find((r) => r.id === id);
    const cell = this.cell;
    return { x: (room.column + 0.5) * cell.w, y: (room.row + 0.5) * cell.h };
  }

  rect(id) {
    const cell = this.cell;
    const w = Math.min(150, Math.max(34, cell.w - 38));
    const h = Math.min(52, Math.max(24, cell.h - 24));
    const c = this.centre(id);
    return { x: c.x - w / 2, y: c.y - h / 2, w, h };
  }

  draw() {
    const ctx = this.canvas.getContext('2d');
    const map = this.map;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.font = `12px ${FONT}`;
    ctx.textBaseline = 'alphabetic';
    if (!map || map.empty || map.rooms.length === 0) {
      ctx.fillStyle = css(COLOURS.dim);
      ctx.fillText(map?.empty ?? '', 8, 20);
      return;
    }

    // Lines first, then rooms over them, then door labels on top so they stay readable.
    for (const door of map.doors) {
      const from = this.centre(door.a);
      const to = this.centre(door.b);
      ctx.strokeStyle = css(COLOURS[door.colour]);
      ctx.lineWidth = door.thick ? 3 : 2;
      ctx.setLineDash(door.dashed ? [6, 6] : []);
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    const charWidth = Math.max(1, ctx.measureText('M').width);
    for (const room of map.rooms) this.drawRoom(ctx, room, charWidth);
    this.labels.clear();
    ctx.font = `11px ${FONT}`;
    for (const door of map.doors) this.drawLabel(ctx, door);
  }

  drawRoom(ctx, room, charWidth) {
    const r = this.rect(room.id);
    ctx.fillStyle = css(room.dark ? COLOURS.darkFill : COLOURS.roomFill);
    ctx.fillRect(r.x, r.y, r.w, r.h);
    ctx.strokeStyle = css(room.player ? COLOURS.player : room.dark ? COLOURS.darkBorder : COLOURS.roomBorder);
    ctx.lineWidth = room.player ? 2 : 1;
    ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
    const maxChars = Math.max(3, Math.floor((r.w - 8) / charWidth));
    const fit = (text) => (text.length <= maxChars ? text : `${text.slice(0, Math.max(1, maxChars - 1))}…`);
    ctx.font = `12px ${FONT}`;
    ctx.fillStyle = css(room.player ? COLOURS.player : COLOURS.text);
    ctx.fillText(fit(room.id), r.x + 4, r.y + 14);
    if (r.h >= 12 * 2 + 8 && maxChars >= 5) {
      ctx.font = `11px ${FONT}`;
      ctx.fillStyle = css(room.dark ? COLOURS.dim : COLOURS.text);
      ctx.fillText(fit(room.name), r.x + 4, r.y + 29);
    }
    if (room.player) {
      ctx.fillStyle = css(this.map.interrupted ? COLOURS.blocked : COLOURS.player);
      ctx.beginPath();
      ctx.arc(r.x + r.w - 8, r.y + r.h - 8, 4.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Doors that cross share a midpoint: try the middle first, then further along the line, preferring a spot that
  // covers neither another label nor a room.
  labelPosition(door) {
    const from = this.centre(door.a);
    const to = this.centre(door.b);
    const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
    const len = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    const across = { x: -(to.y - from.y) / len, y: (to.x - from.x) / len };
    const candidates = [0.5, 0.4, 0.6, 0.3, 0.7].map((t) => ({ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t }))
      .concat([20, -20, 28, -28].map((d) => ({ x: middle.x + across.x * d, y: middle.y + across.y * d })));
    const overlap = (p) => {
      const label = { x: p.x - 17, y: p.y - 8, w: 34, h: 16 };
      let sum = 0;
      for (const room of this.map.rooms) {
        const r = this.rect(room.id);
        const x = Math.max(0, Math.min(r.x + r.w + 2, label.x + label.w) - Math.max(r.x - 2, label.x));
        const y = Math.max(0, Math.min(r.y + r.h + 2, label.y + label.h) - Math.max(r.y - 2, label.y));
        sum += x * y;
      }
      return sum;
    };
    let free = candidates.filter((p) => [...this.labels.values()].every((o) => Math.hypot(o.x - p.x, o.y - p.y) > 22));
    if (free.length === 0) free = [middle];
    let best = free[0];
    let bestScore = Math.floor(overlap(best) / 40);
    for (const p of free.slice(1)) {
      const score = Math.floor(overlap(p) / 40);
      if (score < bestScore) { best = p; bestScore = score; }
    }
    this.labels.set(door.id, best);
    return best;
  }

  drawLabel(ctx, door) {
    const p = this.labelPosition(door);
    const width = ctx.measureText(door.id).width;
    const x = p.x - width / 2;
    const y = p.y - 6;
    ctx.fillStyle = css(COLOURS.label);
    ctx.fillRect(x - 2, y - 1, width + 4, 14);
    ctx.strokeStyle = css(COLOURS[door.colour], 0.5);
    ctx.lineWidth = 1;
    ctx.strokeRect(x - 1.5, y - 0.5, width + 3, 13);
    ctx.fillStyle = css(COLOURS[door.colour]);
    ctx.fillText(door.id, x, y + 10);
  }

  tooltip(x, y) {
    if (!this.map || this.map.empty) return '';
    for (const door of this.map.doors) {
      const label = this.labels.get(door.id);
      if (label && Math.hypot(label.x - x, label.y - y) < 14) return door.tip;
    }
    for (const room of this.map.rooms) {
      const r = this.rect(room.id);
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return room.tip;
    }
    return '';
  }
}
