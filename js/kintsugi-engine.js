import { generateVoronoiShards, hashString, mulberry32 } from "./voronoi.js";

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

function easeInOutQuart(t) {
  return t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2;
}

export class KintsugiEngine {
  constructor(canvas, callbacks = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.callbacks = callbacks;

    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = 1440;
    this.height = 900;
    this.reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    this.cups = [];
    this.filter = "All";
    this.activeCup = null;
    this.hoveredCup = null;

    // Pointer state
    this.pointer = { x: -9999, y: -9999, nx: 0, ny: 0, active: false };
    this.smoothPointer = { nx: 0, ny: 0 };

    // Particles
    this.ambientMotes = [];
    this.sparks = [];
    this.goldDust = [];
    this.textTrails = [];

    this.time = 0;
    this.lastTs = 0;
    this.rafId = null;

    this.glowSprite = this._createGlowSprite();
    this.lastClickTs = 0;
    this._initAmbientMotes();
    this.resize();
    this._bindEvents();
  }

  _createGlowSprite() {
    const size = 64;
    const c = document.createElement("canvas");
    c.width = size;
    c.height = size;
    const g = c.getContext("2d");
    const half = size * 0.5;
    const grad = g.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0.0, "rgba(255, 250, 224, 1.0)");
    grad.addColorStop(0.18, "rgba(255, 226, 138, 0.95)");
    grad.addColorStop(0.45, "rgba(230, 184, 76, 0.42)");
    grad.addColorStop(0.75, "rgba(204, 142, 32, 0.12)");
    grad.addColorStop(1.0, "rgba(204, 142, 32, 0.0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
    return c;
  }

  _initAmbientMotes() {
    this.ambientMotes = [];
    for (let i = 0; i < 65; i++) {
      this.ambientMotes.push({
        x: Math.random(),
        y: Math.random(),
        r: 0.6 + Math.random() * 1.5,
        vx: (Math.random() - 0.5) * 0.008,
        vy: -0.004 - Math.random() * 0.012,
        phase: Math.random() * Math.PI * 2,
        alpha: 0.14 + Math.random() * 0.42
      });
    }
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    this.width = Math.max(320, rect.width || window.innerWidth);
    this.height = Math.max(480, rect.height || window.innerHeight);
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this._layoutConstellation(false);
    if (this.activeCup && this.callbacks.onLayoutUpdate) {
      this.callbacks.onLayoutUpdate(this.activeCup.data, this.getActiveCupScreenRect());
    }
  }

  _isMobile() {
    return this.width <= 720;
  }

  async loadCups(cupsData) {
    const loaded = await Promise.all(
      cupsData.map((data, idx) => this._buildCupEntity(data, idx))
    );
    this.cups = loaded;
    this._layoutConstellation(true);
    this.start();
  }

  _loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = (e) => reject(new Error(`Failed to load image: ${src}`));
      img.src = src;
    });
  }

  async _buildCupEntity(data, index) {
    const img = await this._loadImage(data.image);
    const bakeSize = 512;

    // Draw upright cup onto an offscreen canvas to inspect alpha
    const srcCanvas = document.createElement("canvas");
    srcCanvas.width = bakeSize;
    srcCanvas.height = bakeSize;
    const sctx = srcCanvas.getContext("2d");
    sctx.drawImage(img, 0, 0, bakeSize, bakeSize);
    const imgData = sctx.getImageData(0, 0, bakeSize, bakeSize).data;

    const alphaAt = (nx, ny) => {
      const px = clamp(Math.floor(nx * (bakeSize - 1)), 0, bakeSize - 1);
      const py = clamp(Math.floor(ny * (bakeSize - 1)), 0, bakeSize - 1);
      return imgData[(py * bakeSize + px) * 4 + 3];
    };

    const shardCount = data.placeholder ? 14 : 16;
    const { cells, internalEdges } = generateVoronoiShards(data.id, shardCount, 1);
    const rand = mulberry32(hashString(data.id + "-motion"));

    const shards = [];
    for (const cell of cells) {
      if (cell.polygon.length < 3) continue;

      // Bounding box in pixel coords
      let minX = bakeSize, minY = bakeSize, maxX = 0, maxY = 0;
      for (const pt of cell.polygon) {
        const px = pt.x * bakeSize;
        const py = pt.y * bakeSize;
        if (px < minX) minX = px;
        if (py < minY) minY = py;
        if (px > maxX) maxX = px;
        if (py > maxY) maxY = py;
      }
      minX = Math.max(0, Math.floor(minX) - 2);
      minY = Math.max(0, Math.floor(minY) - 2);
      maxX = Math.min(bakeSize, Math.ceil(maxX) + 2);
      maxY = Math.min(bakeSize, Math.ceil(maxY) + 2);
      const sw = maxX - minX;
      const sh = maxY - minY;
      if (sw < 4 || sh < 4) continue;

      // Render masked shard
      const shardCanvas = document.createElement("canvas");
      shardCanvas.width = sw;
      shardCanvas.height = sh;
      const cctx = shardCanvas.getContext("2d");

      cctx.save();
      cctx.beginPath();
      cell.polygon.forEach((pt, idx) => {
        const x = pt.x * bakeSize - minX;
        const y = pt.y * bakeSize - minY;
        if (idx === 0) cctx.moveTo(x, y);
        else cctx.lineTo(x, y);
      });
      cctx.closePath();
      cctx.clip();
      cctx.drawImage(srcCanvas, -minX, -minY);

      // Subtle ceramic edge sheen strictly on opaque cup pixels (no empty polygon boxes)
      cctx.globalCompositeOperation = "source-atop";
      cctx.strokeStyle = "rgba(255, 226, 138, 0.34)";
      cctx.lineWidth = 2.0;
      cctx.stroke();
      cctx.restore();

      // Count opaque pixels to skip empty background cells
      const sData = cctx.getImageData(0, 0, sw, sh).data;
      let opaqueCount = 0;
      let sumX = 0;
      let sumY = 0;
      for (let py = 0; py < sh; py += 2) {
        for (let px = 0; px < sw; px += 2) {
          if (sData[(py * sw + px) * 4 + 3] > 35) {
            opaqueCount++;
            sumX += px;
            sumY += py;
          }
        }
      }
      if (opaqueCount < 22) continue;

      const localCx = sumX / opaqueCount;
      const localCy = sumY / opaqueCount;
      const normCx = (minX + localCx) / bakeSize;
      const normCy = (minY + localCy) / bakeSize;

      // Shatter vector radiates outward from cup center (0.5, 0.5)
      const dx = normCx - 0.5;
      const dy = normCy - 0.5;
      const dist = Math.hypot(dx, dy) || 0.05;
      const radialScale = 0.15 + rand() * 0.19;
      const tangent = (rand() - 0.5) * 0.10;

      shards.push({
        canvas: shardCanvas,
        // Position of shard top-left relative to cup center when whole (normalized [-0.5, 0.5])
        anchorX: (minX + localCx) / bakeSize - 0.5,
        anchorY: (minY + localCy) / bakeSize - 0.5,
        drawOffX: -localCx / bakeSize,
        drawOffY: -localCy / bakeSize,
        normW: sw / bakeSize,
        normH: sh / bakeSize,
        // Shattered offsets (normalized to cup display size)
        shatterX: (dx / dist) * radialScale + (-dy / dist) * tangent,
        shatterY: (dy / dist) * radialScale + (dx / dist) * tangent,
        shatterRot: (rand() - 0.5) * 0.92,
        shatterZ: (rand() - 0.5) * 0.34,
        // Organic idle motion
        driftPhase: rand() * Math.PI * 2,
        driftSpeed: 0.45 + rand() * 0.55,
        driftAmpX: 0.014 + rand() * 0.022,
        driftAmpY: 0.016 + rand() * 0.024,
        tiltPhase: rand() * Math.PI * 2,
        // Live animated cursor pull
        pullX: 0,
        pullY: 0
      });
    }

    // Extract alpha-clipped internal kintsugi seam segments
    const seams = [];
    for (const edge of internalEdges) {
      const steps = 28;
      let runStart = null;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const x = lerp(edge.ax, edge.bx, t);
        const y = lerp(edge.ay, edge.by, t);
        const solid = alphaAt(x, y) > 48;
        if (solid && runStart === null) {
          runStart = { x, y };
        } else if (!solid && runStart !== null) {
          const prevT = (i - 1) / steps;
          const ex = lerp(edge.ax, edge.bx, prevT);
          const ey = lerp(edge.ay, edge.by, prevT);
          if (Math.hypot(ex - runStart.x, ey - runStart.y) > 0.012) {
            seams.push({
              ax: runStart.x - 0.5,
              ay: runStart.y - 0.5,
              bx: ex - 0.5,
              by: ey - 0.5,
              phase: rand() * Math.PI * 2
            });
          }
          runStart = null;
        }
      }
      if (runStart !== null) {
        if (Math.hypot(edge.bx - runStart.x, edge.by - runStart.y) > 0.012) {
          seams.push({
            ax: runStart.x - 0.5,
            ay: runStart.y - 0.5,
            bx: edge.bx - 0.5,
            by: edge.by - 0.5,
            phase: rand() * Math.PI * 2
          });
        }
      }
    }

    return {
      data,
      index,
      wholeCanvas: srcCanvas,
      shards,
      seams,
      // Field constellation coordinates
      homeX: 0.5,
      homeY: 0.5,
      x: 0.5,
      y: 0.5,
      depth: 0.85 + (index % 3) * 0.14,
      baseSize: 165,
      shatterBoost: 1,
      size: 165,
      targetSize: 165,
      opacity: 1,
      targetOpacity: 1,
      visible: true,
      // Ritual state: 'shattered' | 'mending' | 'mended' | 'releasing' | 'whole' | 'shattering'
      state: "shattered",
      stateTime: 0,
      assemble: 0, // 0 = shattered, 1 = whole upright
      seamGlow: 0, // 0 = off, 1 = full molten gold, >1 = flare during release
      hoverAmount: 0,
      tiltX: 0,
      tiltY: 0
    };
  }

  _layoutConstellation(snap = false, shuffleSeed = null) {
    if (!this.cups.length) return;
    const isMobile = this._isMobile();
    const visibleCups = this.cups.filter((c) => this.filter === "All" || c.data.category === this.filter);
    const count = visibleCups.length;

    // Mark non-matching cups invisible
    this.cups.forEach((cup) => {
      const matches = this.filter === "All" || cup.data.category === this.filter;
      if (!matches) {
        cup.visible = false;
      }
    });

    if (count === 0) return;

    // Intentional centerpiece layout when only 1 vessel is visible
    if (count === 1) {
      const cup = visibleCups[0];
      cup.homeX = isMobile ? 0.5 : 0.52;
      cup.homeY = isMobile ? 0.50 : 0.50;
      cup.baseSize = isMobile
        ? clamp(this.width * 0.52, 175, 240)
        : clamp(Math.min(this.width * 0.25, this.height * 0.44), 240, 360);
      cup.shatterBoost = 1.38;
      cup.visible = true;
      if (snap) {
        cup.x = cup.homeX;
        cup.y = cup.homeY;
        cup.size = cup.baseSize;
        cup.opacity = 1;
      }
      return;
    }

    // Balanced pair layout when 2 vessels are visible
    if (count === 2) {
      const pairPositions = isMobile
        ? [{ x: 0.5, y: 0.36 }, { x: 0.5, y: 0.67 }]
        : [{ x: 0.37, y: 0.50 }, { x: 0.67, y: 0.50 }];
      const order = shuffleSeed !== null && (shuffleSeed & 1) ? [1, 0] : [0, 1];
      const pairSize = isMobile
        ? clamp(this.width * 0.38, 130, 170)
        : clamp(Math.min(this.width * 0.17, this.height * 0.30), 175, 240);

      visibleCups.forEach((cup, idx) => {
        const pos = pairPositions[order[idx]];
        cup.homeX = pos.x;
        cup.homeY = pos.y;
        cup.baseSize = pairSize;
        cup.shatterBoost = 1.16;
        cup.visible = true;
        if (snap) {
          cup.x = cup.homeX;
          cup.y = cup.homeY;
          cup.size = cup.baseSize;
          cup.opacity = 1;
        }
      });
      return;
    }

    // Full multi-cup constellation (3+ vessels)
    const leftPad = isMobile ? 0.16 : 0.17;
    const rightPad = isMobile ? 0.84 : 0.88;
    const topPad = isMobile ? 0.25 : 0.21;
    const bottomPad = isMobile ? 0.78 : 0.80;

    const cols = isMobile
      ? Math.min(3, Math.max(2, Math.ceil(Math.sqrt(count))))
      : Math.min(4, Math.max(2, Math.ceil(Math.sqrt(count * 1.35))));
    const rows = Math.ceil(count / cols);

    const order = visibleCups.map((_, i) => i);
    if (shuffleSeed !== null) {
      const rand = mulberry32(shuffleSeed);
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
    }

    const baseCupSize = isMobile
      ? clamp(this.width * 0.25, 86, 118)
      : clamp(Math.min(this.width * 0.115, this.height * 0.195), 120, 174);

    const randPos = mulberry32(shuffleSeed !== null ? shuffleSeed + 17 : 90421);

    visibleCups.forEach((cup, idx) => {
      const slot = order[idx];
      const r = Math.floor(slot / cols);
      const c = slot % cols;
      const itemsInRow = r === rows - 1 ? count - r * cols : cols;
      const rowOffset = itemsInRow < cols ? (cols - itemsInRow) * 0.5 : 0;

      const u = cols === 1 ? 0.5 : (c + rowOffset + 0.5) / cols;
      const v = rows === 1 ? 0.5 : (r + 0.5) / rows;

      const jx = (randPos() - 0.5) * (isMobile ? 0.05 : 0.065);
      const jy = (randPos() - 0.5) * (isMobile ? 0.045 : 0.065);

      if (shuffleSeed === null && cup.data.id === "platinum-flower-mug" && this.filter === "All") {
        cup.homeX = isMobile ? 0.5 : 0.49;
        cup.homeY = isMobile ? 0.48 : 0.49;
        cup.baseSize = baseCupSize * 1.18;
      } else {
        cup.homeX = clamp(lerp(leftPad, rightPad, u) + jx, leftPad - 0.03, rightPad + 0.03);
        cup.homeY = clamp(lerp(topPad, bottomPad, v) + jy, topPad - 0.03, bottomPad + 0.03);
        cup.baseSize = baseCupSize * (0.88 + (idx % 3) * 0.08);
      }

      cup.shatterBoost = 1;
      cup.visible = true;
      if (snap) {
        cup.x = cup.homeX;
        cup.y = cup.homeY;
        cup.size = cup.baseSize;
        cup.opacity = 1;
      }
    });
  }

  setFilter(category) {
    if (this.activeCup) {
      this.closeActiveCup();
    }
    this.filter = category;
    this._layoutConstellation(false, null);
  }

  shuffle() {
    if (this.activeCup) {
      this.closeActiveCup();
    }
    const visibleCups = this.cups.filter((c) => c.visible);
    if (!visibleCups.length) return;

    const seed = (Math.floor(performance.now() * 1000) ^ Math.floor(Math.random() * 1e9)) >>> 0;

    if (visibleCups.length === 1) {
      // Gently re-scatter the single vessel's shards into a fresh floating arrangement
      const cup = visibleCups[0];
      const rand = mulberry32(seed);
      for (const sh of cup.shards) {
        const dx = sh.anchorX;
        const dy = sh.anchorY;
        const dist = Math.hypot(dx, dy) || 0.05;
        const radialScale = 0.14 + rand() * 0.22;
        const tangent = (rand() - 0.5) * 0.16;
        sh.shatterX = (dx / dist) * radialScale + (-dy / dist) * tangent;
        sh.shatterY = (dy / dist) * radialScale + (dx / dist) * tangent;
        sh.shatterRot = (rand() - 0.5) * 1.05;
      }
      if (!this.reducedMotion) {
        this._emitSparks(cup.x * this.width, cup.y * this.height, 14, 2.2);
      }
      return;
    }

    this._layoutConstellation(false, seed);
    if (!this.reducedMotion) {
      for (const cup of visibleCups) {
        this._emitSparks(cup.x * this.width, cup.y * this.height, 4, 1.8);
      }
    }
  }

  _getHeroTarget() {
    if (this._isMobile()) {
      return {
        x: 0.5,
        y: 0.31,
        size: clamp(Math.min(this.width * 0.54, this.height * 0.3), 180, 250)
      };
    }
    return {
      x: 0.40,
      y: 0.50,
      size: clamp(Math.min(this.width * 0.31, this.height * 0.52), 290, 440)
    };
  }

  getActiveCupScreenRect() {
    if (!this.activeCup) return null;
    const hero = this._getHeroTarget();
    const cx = hero.x * this.width;
    const cy = hero.y * this.height;
    const size = hero.size;
    return {
      left: cx - size * 0.5,
      top: cy - size * 0.5,
      width: size,
      height: size,
      cx,
      cy
    };
  }

  getState() {
    return {
      filter: this.filter,
      activeCupId: this.activeCup ? this.activeCup.data.id : null,
      activeState: this.activeCup ? this.activeCup.state : "field",
      cupsCount: this.cups.length,
      visibleCount: this.cups.filter((c) => c.visible).length
    };
  }

  selectCupById(id) {
    const cup = this.cups.find((c) => c.data.id === id);
    if (!cup) return false;
    if (!cup.visible) {
      this.filter = "All";
      this._layoutConstellation(false, null);
      if (this.callbacks.onFilterReset) this.callbacks.onFilterReset("All");
    }
    if (this.activeCup && this.activeCup !== cup) {
      this._shatterCup(this.activeCup, false);
    }
    if (this.activeCup === cup) {
      this._advanceCupRitual(cup);
    } else {
      this._mendCup(cup);
    }
    return true;
  }

  closeActiveCup() {
    if (!this.activeCup) return;
    this._shatterCup(this.activeCup, true);
  }

  _mendCup(cup) {
    this.activeCup = cup;
    cup.state = "mending";
    cup.stateTime = 0;
    if (this.reducedMotion) {
      cup.assemble = 1;
      cup.seamGlow = 1;
      cup.state = "mended";
    }
    // Emit gold text trails peeling from cup toward write-up panel
    if (!this.reducedMotion && !this._isMobile()) {
      const hero = this._getHeroTarget();
      const startX = hero.x * this.width;
      const startY = hero.y * this.height;
      const endX = this.width - 390;
      for (let i = 0; i < 18; i++) {
        this.textTrails.push({
          sx: startX + (Math.random() - 0.5) * hero.size * 0.45,
          sy: startY + (Math.random() - 0.5) * hero.size * 0.45,
          ex: endX + Math.random() * 110,
          ey: this.height * (0.28 + Math.random() * 0.44),
          t: -Math.random() * 0.35,
          speed: 0.95 + Math.random() * 0.55,
          size: 1.4 + Math.random() * 2.2
        });
      }
    }
    if (this.callbacks.onStateChange) {
      this.callbacks.onStateChange(cup.data, "mended", this.getActiveCupScreenRect());
    }
  }

  _releaseGold(cup) {
    cup.state = "releasing";
    cup.stateTime = 0;

    if (this.reducedMotion) {
      cup.seamGlow = 0;
      cup.state = "whole";
      if (this.callbacks.onStateChange) {
        this.callbacks.onStateChange(cup.data, "whole", this.getActiveCupScreenRect());
      }
      return;
    }

    // Spawn magical swirling gold dust directly along every internal seam
    const cx = cup.x * this.width;
    const cy = cup.y * this.height;
    const size = cup.size;

    const maxDust = this.dpr > 1.5 ? 180 : 220;
    const totalLen = cup.seams.reduce((acc, s) => acc + Math.hypot(s.bx - s.ax, s.by - s.ay), 0) || 1;
    for (const seam of cup.seams) {
      const len = Math.hypot(seam.bx - seam.ax, seam.by - seam.ay);
      const count = Math.max(3, Math.round((len / totalLen) * maxDust));
      for (let i = 0; i < count; i++) {
        if (this.goldDust.length >= maxDust + 40) break;
        const t = Math.random();
        const px = cx + lerp(seam.ax, seam.bx, t) * size;
        const py = cy + lerp(seam.ay, seam.by, t) * size;
        const angle = Math.atan2(py - cy, px - cx) + (Math.random() - 0.5) * 1.1;
        const speed = 18 + Math.random() * 72;
        this.goldDust.push({
          x: px,
          y: py,
          vx: Math.cos(angle) * speed * 0.65 + (Math.random() - 0.5) * 28,
          vy: -24 - Math.random() * 68 + Math.sin(angle) * speed * 0.3,
          size: 1.4 + Math.random() * 2.8,
          life: 0,
          maxLife: 1.35 + Math.random() * 1.15,
          twinklePhase: Math.random() * Math.PI * 2,
          swirlFreq: 1.6 + Math.random() * 2.4,
          swirlAmp: 16 + Math.random() * 34
        });
      }
    }

    if (this.callbacks.onStateChange) {
      this.callbacks.onStateChange(cup.data, "releasing", this.getActiveCupScreenRect());
    }
  }

  _shatterCup(cup, notify = true) {
    if (!this.reducedMotion) {
      this._emitSparks(cup.x * this.width, cup.y * this.height, 26, 3.8);
    }
    cup.state = "shattering";
    cup.stateTime = 0;
    cup.seamGlow = 0;
    if (this.reducedMotion) {
      cup.assemble = 0;
      cup.state = "shattered";
    }
    if (this.activeCup === cup) {
      this.activeCup = null;
    }
    if (notify && this.callbacks.onStateChange) {
      this.callbacks.onStateChange(null, "field", null);
    }
  }

  _advanceCupRitual(cup) {
    const now = performance.now();
    if (now - this.lastClickTs < 200) return;
    this.lastClickTs = now;

    if (cup.state === "shattered") {
      this._mendCup(cup);
    } else if (cup.state === "mended" || (cup.state === "mending" && cup.assemble >= 0.9)) {
      this._releaseGold(cup);
    } else if (cup.state === "whole" || (cup.state === "releasing" && cup.stateTime >= 0.25)) {
      this._shatterCup(cup, true);
    }
  }

  _emitSparks(x, y, count = 16, power = 2.6) {
    for (let i = 0; i < count; i++) {
      if (this.sparks.length >= 80) break;
      const a = Math.random() * Math.PI * 2;
      const sp = (28 + Math.random() * 95) * (power / 2.6);
      this.sparks.push({
        x: x + (Math.random() - 0.5) * 26,
        y: y + (Math.random() - 0.5) * 26,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 16,
        r: 1 + Math.random() * 2.1,
        life: 0,
        maxLife: 0.45 + Math.random() * 0.55
      });
    }
  }

  _hitTest(px, py) {
    // Check active cup first
    if (this.activeCup) {
      const c = this.activeCup;
      const dx = px - c.x * this.width;
      const dy = py - c.y * this.height;
      const radius = c.size * 0.52;
      if (Math.hypot(dx, dy) <= radius) return c;
      return null;
    }

    // Check visible cups in reverse depth order
    let best = null;
    let bestDist = Infinity;
    for (const c of this.cups) {
      if (!c.visible || c.opacity < 0.25) continue;
      const cx = c.x * this.width;
      const cy = c.y * this.height;
      const dist = Math.hypot(px - cx, py - cy);
      const hitRadius = c.size * 0.62;
      if (dist <= hitRadius && dist < bestDist) {
        best = c;
        bestDist = dist;
      }
    }
    return best;
  }

  _bindEvents() {
    window.addEventListener("resize", () => this.resize());

    this.canvas.addEventListener("pointermove", (e) => {
      const rect = this.canvas.getBoundingClientRect();
      this.pointer.x = e.clientX - rect.left;
      this.pointer.y = e.clientY - rect.top;
      this.pointer.nx = (this.pointer.x / this.width - 0.5) * 2;
      this.pointer.ny = (this.pointer.y / this.height - 0.5) * 2;
      this.pointer.active = true;

      const hit = this._hitTest(this.pointer.x, this.pointer.y);
      if (hit !== this.hoveredCup) {
        this.hoveredCup = hit;
        if (this.callbacks.onHoverChange) {
          this.callbacks.onHoverChange(hit ? hit.data : null, e.clientX, e.clientY);
        }
      } else if (hit && this.callbacks.onHoverMove) {
        this.callbacks.onHoverMove(e.clientX, e.clientY);
      }
    });

    this.canvas.addEventListener("pointerleave", () => {
      this.pointer.active = false;
      this.pointer.x = -9999;
      this.pointer.y = -9999;
      if (this.hoveredCup) {
        this.hoveredCup = null;
        if (this.callbacks.onHoverChange) this.callbacks.onHoverChange(null, 0, 0);
      }
    });

    this.canvas.addEventListener("click", (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const hit = this._hitTest(px, py);

      if (hit) {
        this._advanceCupRitual(hit);
      } else if (this.activeCup) {
        this.closeActiveCup();
      }
    });
  }

  start() {
    if (this.rafId) return;
    this.lastTs = performance.now();
    const tick = (ts) => {
      const dt = Math.min(0.05, (ts - this.lastTs) / 1000);
      this.lastTs = ts;
      this.update(dt);
      this.render();
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  update(dt) {
    this.time += dt;
    const motion = this.reducedMotion ? 0 : 1;

    this.smoothPointer.nx = lerp(this.smoothPointer.nx, this.pointer.active ? this.pointer.nx : 0, Math.min(1, dt * 6));
    this.smoothPointer.ny = lerp(this.smoothPointer.ny, this.pointer.active ? this.pointer.ny : 0, Math.min(1, dt * 6));

    // Ambient motes
    for (const m of this.ambientMotes) {
      m.x += m.vx * dt * motion;
      m.y += m.vy * dt * motion;
      if (m.y < -0.02) { m.y = 1.02; m.x = Math.random(); }
      if (m.x < -0.02) m.x = 1.02;
      if (m.x > 1.02) m.x = -0.02;
    }

    const hero = this._getHeroTarget();

    // Update cups
    for (const cup of this.cups) {
      const isActive = cup === this.activeCup;
      const isHovered = cup === this.hoveredCup;

      // Hover spring
      cup.hoverAmount = lerp(cup.hoverAmount, isHovered ? 1 : 0, Math.min(1, dt * 8));

      // Position, size & opacity targets
      let tx = cup.homeX;
      let ty = cup.homeY;
      let tSize = cup.baseSize;
      let tOpacity = cup.visible ? 1 : 0;

      if (isActive) {
        tx = hero.x;
        ty = hero.y;
        tSize = hero.size;
        tOpacity = 1;
      } else if (this.activeCup) {
        // Recede & dim non-active cups
        const dx = cup.homeX - 0.5;
        const dy = cup.homeY - 0.5;
        tx = cup.homeX + dx * 0.14;
        ty = cup.homeY + dy * 0.14;
        tSize = cup.baseSize * 0.84;
        tOpacity = cup.visible ? 0.15 : 0;
      } else if (!cup.visible) {
        tSize = cup.baseSize * 0.55;
      }

      const posEase = Math.min(1, dt * (isActive ? 6.5 : 4.8));
      cup.x = lerp(cup.x, tx, posEase);
      cup.y = lerp(cup.y, ty, posEase);
      cup.size = lerp(cup.size, tSize, posEase);
      cup.opacity = lerp(cup.opacity, tOpacity, Math.min(1, dt * 6));

      // State transitions
      cup.stateTime += dt;
      if (cup.state === "mending") {
        const dur = 0.72;
        const p = clamp(cup.stateTime / dur, 0, 1);
        cup.assemble = easeInOutQuart(p);
        // Ignite molten gold seams as shards lock together
        cup.seamGlow = clamp((p - 0.35) / 0.65, 0, 1);
        if (p > 0.45 && p < 0.92 && Math.random() < 0.45 && !this.reducedMotion) {
          const seam = cup.seams[Math.floor(Math.random() * cup.seams.length)];
          if (seam) {
            const sx = cup.x * this.width + lerp(seam.ax, seam.bx, Math.random()) * cup.size;
            const sy = cup.y * this.height + lerp(seam.ay, seam.by, Math.random()) * cup.size;
            this._emitSparks(sx, sy, 2, 1.9);
          }
        }
        if (p >= 1) {
          cup.state = "mended";
          cup.assemble = 1;
          cup.seamGlow = 1;
        }
      } else if (cup.state === "mended") {
        cup.assemble = 1;
        cup.seamGlow = 1;
      } else if (cup.state === "releasing") {
        const dur = 0.68;
        const p = clamp(cup.stateTime / dur, 0, 1);
        cup.assemble = 1;
        // Brief flare then lift away cleanly as gold dust rises
        if (p < 0.18) {
          cup.seamGlow = lerp(1, 1.55, p / 0.18);
        } else {
          cup.seamGlow = lerp(1.55, 0, easeOutCubic((p - 0.18) / 0.82));
        }
        if (p >= 1) {
          cup.state = "whole";
          cup.seamGlow = 0;
          if (this.callbacks.onStateChange) {
            this.callbacks.onStateChange(cup.data, "whole", this.getActiveCupScreenRect());
          }
        }
      } else if (cup.state === "whole") {
        cup.assemble = 1;
        cup.seamGlow = 0;
      } else if (cup.state === "shattering") {
        const dur = 0.62;
        const p = clamp(cup.stateTime / dur, 0, 1);
        cup.assemble = 1 - easeOutCubic(p);
        cup.seamGlow = 0;
        if (p >= 1) {
          cup.state = "shattered";
          cup.assemble = 0;
        }
      } else {
        cup.assemble = 0;
        cup.seamGlow = 0;
      }

      // Hover 3D tilt when active & assembled
      if (isActive && cup.assemble > 0.8 && this.pointer.active && !this.reducedMotion) {
        const dx = clamp((this.pointer.x - cup.x * this.width) / (cup.size * 0.6), -1, 1);
        const dy = clamp((this.pointer.y - cup.y * this.height) / (cup.size * 0.6), -1, 1);
        cup.tiltX = lerp(cup.tiltX, dx * 0.06, Math.min(1, dt * 6));
        cup.tiltY = lerp(cup.tiltY, dy * 0.05, Math.min(1, dt * 6));
      } else {
        cup.tiltX = lerp(cup.tiltX, 0, Math.min(1, dt * 6));
        cup.tiltY = lerp(cup.tiltY, 0, Math.min(1, dt * 6));
      }

      // Cursor magnetic gravity on resting shards
      const cx = cup.x * this.width + this.smoothPointer.nx * 16 * cup.depth * motion;
      const cy = cup.y * this.height + this.smoothPointer.ny * 12 * cup.depth * motion;
      const shatterFactor = 1 - cup.assemble;

      for (const sh of cup.shards) {
        let targetPullX = 0;
        let targetPullY = 0;
        if (shatterFactor > 0.05 && this.pointer.active && !this.activeCup && !this.reducedMotion && cup.visible) {
          const sx = cx + (sh.anchorX + sh.shatterX * shatterFactor) * cup.size;
          const sy = cy + (sh.anchorY + sh.shatterY * shatterFactor) * cup.size;
          const dx = this.pointer.x - sx;
          const dy = this.pointer.y - sy;
          const d = Math.hypot(dx, dy);
          const radius = 195;
          if (d > 4 && d < radius) {
            const strength = Math.pow(1 - d / radius, 1.8) * 28;
            targetPullX = (dx / d) * strength;
            targetPullY = (dy / d) * strength;
          }
        }
        sh.pullX = lerp(sh.pullX, targetPullX, Math.min(1, dt * 7));
        sh.pullY = lerp(sh.pullY, targetPullY, Math.min(1, dt * 7));
      }
    }

    // Update sparks
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.life += dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vx *= 0.96;
      s.vy = s.vy * 0.96 + 22 * dt;
      if (s.life >= s.maxLife) this.sparks.splice(i, 1);
    }

    // Update swirling magical gold dust
    for (let i = this.goldDust.length - 1; i >= 0; i--) {
      const d = this.goldDust[i];
      d.life += dt;
      const swirl = Math.sin(this.time * d.swirlFreq + d.twinklePhase) * d.swirlAmp;
      d.x += (d.vx + swirl) * dt;
      d.y += d.vy * dt;
      d.vx *= 0.985;
      d.vy *= 0.99;
      if (d.life >= d.maxLife) this.goldDust.splice(i, 1);
    }

    // Update gold text peel trails
    for (let i = this.textTrails.length - 1; i >= 0; i--) {
      const tr = this.textTrails[i];
      tr.t += dt * tr.speed;
      if (tr.t >= 1.15) this.textTrails.splice(i, 1);
    }
  }

  render() {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);

    // 1. Ambient floating gold motes
    ctx.save();
    for (const m of this.ambientMotes) {
      const twinkle = 0.55 + 0.45 * Math.sin(this.time * 1.4 + m.phase);
      ctx.fillStyle = `rgba(246, 207, 110, ${(m.alpha * twinkle).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(m.x * this.width, m.y * this.height, m.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // 2. Render non-active cups first, then active cup on top
    for (const cup of this.cups) {
      if (cup === this.activeCup) continue;
      if (cup.opacity < 0.01) continue;
      this._renderCup(ctx, cup, false);
    }

    if (this.activeCup) {
      this._renderCup(ctx, this.activeCup, true);
    }

    // 3. Render gold text-peel trails (pre-baked glow sprite, zero shadowBlur)
    if (this.textTrails.length) {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      for (const tr of this.textTrails) {
        if (tr.t <= 0 || tr.t >= 1) continue;
        const p = easeOutCubic(tr.t);
        const mx = (tr.sx + tr.ex) * 0.5;
        const my = Math.min(tr.sy, tr.ey) - 36;
        const x = (1 - p) * (1 - p) * tr.sx + 2 * (1 - p) * p * mx + p * p * tr.ex;
        const y = (1 - p) * (1 - p) * tr.sy + 2 * (1 - p) * p * my + p * p * tr.ey;
        const alpha = Math.sin(p * Math.PI) * 0.85;
        if (alpha <= 0.01) continue;
        const r = tr.size * 3.8;
        ctx.globalAlpha = alpha;
        ctx.drawImage(this.glowSprite, x - r, y - r, r * 2, r * 2);
      }
      ctx.restore();
    }

    // 4. Render sparks (pre-baked glow sprite, zero shadowBlur)
    if (this.sparks.length) {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      for (const s of this.sparks) {
        const alpha = 1 - s.life / s.maxLife;
        if (alpha <= 0.01) continue;
        const r = s.r * (0.4 + 0.6 * alpha) * 4.0;
        ctx.globalAlpha = alpha;
        ctx.drawImage(this.glowSprite, s.x - r, s.y - r, r * 2, r * 2);
      }
      ctx.restore();
    }

    // 5. Render magical swirling gold dust (Click 2 Release — pre-baked glow sprite, zero shadowBlur!)
    if (this.goldDust.length) {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      for (const d of this.goldDust) {
        const p = d.life / d.maxLife;
        const fadeIn = clamp(p * 6, 0, 1);
        const fadeOut = 1 - easeOutCubic(clamp((p - 0.35) / 0.65, 0, 1));
        const twinkle = 0.6 + 0.4 * Math.sin(this.time * 9 + d.twinklePhase);
        const alpha = fadeIn * fadeOut * twinkle;
        if (alpha <= 0.01) continue;

        const r = d.size * (0.65 + 0.55 * fadeOut) * 4.2;
        ctx.globalAlpha = alpha;
        ctx.drawImage(this.glowSprite, d.x - r, d.y - r, r * 2, r * 2);
      }
      ctx.restore();
    }
  }

  _renderCup(ctx, cup, isActive) {
    const motion = this.reducedMotion ? 0 : 1;
    const parallaxX = isActive ? 0 : this.smoothPointer.nx * 18 * cup.depth * motion;
    const parallaxY = isActive ? 0 : this.smoothPointer.ny * 14 * cup.depth * motion;
    const cx = cup.x * this.width + parallaxX;
    const cy = cup.y * this.height + parallaxY;
    const size = cup.size;

    ctx.save();
    ctx.globalAlpha = cup.opacity;

    // Warm museum spotlight / hover aura behind cup
    const auraStrength = isActive
      ? 0.22 + cup.seamGlow * 0.12
      : 0.04 + cup.hoverAmount * 0.16;
    if (auraStrength > 0.03) {
      const grad = ctx.createRadialGradient(cx, cy, size * 0.06, cx, cy, size * 0.72);
      grad.addColorStop(0, `rgba(230, 184, 76, ${auraStrength.toFixed(3)})`);
      grad.addColorStop(0.55, `rgba(184, 132, 36, ${(auraStrength * 0.32).toFixed(3)})`);
      grad.addColorStop(1, "rgba(6, 6, 7, 0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, size * 0.72, 0, Math.PI * 2);
      ctx.fill();
    }

    // Subtle ground reflection shadow when cup is whole/mended
    if (isActive && cup.assemble > 0.7) {
      const shadowAlpha = (cup.assemble - 0.7) / 0.3 * 0.45;
      const sg = ctx.createRadialGradient(cx, cy + size * 0.44, 4, cx, cy + size * 0.44, size * 0.42);
      sg.addColorStop(0, `rgba(230, 184, 76, ${(shadowAlpha * 0.22).toFixed(3)})`);
      sg.addColorStop(0.5, `rgba(0, 0, 0, ${shadowAlpha.toFixed(3)})`);
      sg.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.ellipse(cx, cy + size * 0.44, size * 0.42, size * 0.08, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // If completely assembled, draw crisp whole image (zero sub-pixel seam gap) + optional gold seams
    if (cup.assemble > 0.995) {
      ctx.save();
      ctx.translate(cx, cy);
      // Subtle 3D hover tilt
      ctx.transform(1 - Math.abs(cup.tiltX) * 0.12, cup.tiltY * 0.08, cup.tiltX * 0.08, 1 - Math.abs(cup.tiltY) * 0.12, 0, 0);
      ctx.drawImage(cup.wholeCanvas, -size * 0.5, -size * 0.5, size, size);

      if (cup.seamGlow > 0.01) {
        this._renderGoldSeams(ctx, cup, size);
      }
      ctx.restore();
      ctx.restore();
      return;
    }

    // Draw individual Voronoi shards with pseudo-3D drift, hover contraction & cursor pull
    const shatterFactor = (1 - cup.assemble) * (1 - cup.hoverAmount * 0.24) * (cup.shatterBoost || 1);
    for (const sh of cup.shards) {
      const driftX = Math.sin(this.time * sh.driftSpeed + sh.driftPhase) * sh.driftAmpX * shatterFactor * motion;
      const driftY = Math.cos(this.time * sh.driftSpeed * 0.85 + sh.driftPhase) * sh.driftAmpY * shatterFactor * motion;
      const rot = (sh.shatterRot + Math.sin(this.time * 0.7 + sh.tiltPhase) * 0.08 * motion) * shatterFactor;

      // Pseudo-3D depth foreshortening
      const zScale = 1 + sh.shatterZ * shatterFactor * 0.28;
      const perspX = 1 - Math.abs(Math.sin(this.time * 0.6 + sh.tiltPhase) * 0.14 * shatterFactor * motion);

      const px = cx + (sh.anchorX + sh.shatterX * shatterFactor + driftX) * size + sh.pullX;
      const py = cy + (sh.anchorY + sh.shatterY * shatterFactor + driftY) * size + sh.pullY;

      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(rot);
      ctx.scale(zScale * perspX, zScale);
      ctx.drawImage(
        sh.canvas,
        sh.drawOffX * size,
        sh.drawOffY * size,
        sh.normW * size,
        sh.normH * size
      );
      ctx.restore();
    }

    // During late mending, fade in the molten gold seams smoothly
    if (cup.seamGlow > 0.02) {
      ctx.save();
      ctx.translate(cx, cy);
      this._renderGoldSeams(ctx, cup, size);
      ctx.restore();
    }

    ctx.restore();
  }

  _renderGoldSeams(ctx, cup, size) {
    const glow = cup.seamGlow;
    const pulse = 0.88 + 0.12 * Math.sin(this.time * 3.4);

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.globalCompositeOperation = "lighter";

    ctx.beginPath();
    for (const s of cup.seams) {
      ctx.moveTo(s.ax * size, s.ay * size);
      ctx.lineTo(s.bx * size, s.by * size);
    }

    // Pass 1: Wide soft outer glow (replaces expensive shadowBlur)
    ctx.strokeStyle = `rgba(218, 152, 32, ${clamp(glow * 0.16 * pulse, 0, 1).toFixed(3)})`;
    ctx.lineWidth = Math.max(9.0, size * 0.032) * Math.min(1.25, glow);
    ctx.stroke();

    // Pass 2: Warm amber kintsugi halo
    ctx.strokeStyle = `rgba(232, 168, 44, ${clamp(glow * 0.36 * pulse, 0, 1).toFixed(3)})`;
    ctx.lineWidth = Math.max(4.5, size * 0.015) * Math.min(1.25, glow);
    ctx.stroke();

    // Pass 3: Delicate molten gold lacquer core
    ctx.strokeStyle = `rgba(255, 216, 108, ${clamp(glow * 0.92, 0, 1).toFixed(3)})`;
    ctx.lineWidth = Math.max(1.6, size * 0.0052) * Math.min(1.2, glow);
    ctx.stroke();

    // Pass 4: Fine white-gold specular filament
    ctx.strokeStyle = `rgba(255, 248, 216, ${clamp(glow * 0.88 * pulse, 0, 1).toFixed(3)})`;
    ctx.lineWidth = Math.max(0.75, size * 0.0021);
    ctx.stroke();

    ctx.restore();
  }
}
