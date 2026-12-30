// Pure deterministic Voronoi tessellation + shared edge extraction on [0, 1] x [0, 1]

export function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Clip polygon against half-plane: dot(p - mid, normal) <= 0
function clipPolygonHalfPlane(poly, mx, my, nx, ny) {
  if (!poly.length) return [];
  const out = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const da = (a.x - mx) * nx + (a.y - my) * ny;
    const db = (b.x - mx) * nx + (b.y - my) * ny;
    const aIn = da <= 1e-9;
    const bIn = db <= 1e-9;

    if (aIn && bIn) {
      out.push(b);
    } else if (aIn && !bIn) {
      const t = da / (da - db);
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    } else if (!aIn && bIn) {
      const t = da / (da - db);
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      out.push(b);
    }
  }
  return out;
}

function polygonCentroid(poly) {
  let area = 0;
  let cx = 0;
  let cy = 0;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % n];
    const cross = p.x * q.y - q.x * p.y;
    area += cross;
    cx += (p.x + q.x) * cross;
    cy += (p.y + q.y) * cross;
  }
  area *= 0.5;
  if (Math.abs(area) < 1e-7) {
    let sx = 0, sy = 0;
    for (const p of poly) { sx += p.x; sy += p.y; }
    return { x: sx / n, y: sy / n, area: 0 };
  }
  return { x: cx / (6 * area), y: cy / (6 * area), area: Math.abs(area) };
}

function buildCells(sites) {
  const box = [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 }
  ];
  return sites.map((s, i) => {
    let poly = box;
    for (let j = 0; j < sites.length; j++) {
      if (i === j) continue;
      const o = sites[j];
      const mx = (s.x + o.x) * 0.5;
      const my = (s.y + o.y) * 0.5;
      const nx = o.x - s.x;
      const ny = o.y - s.y;
      poly = clipPolygonHalfPlane(poly, mx, my, nx, ny);
      if (poly.length < 3) break;
    }
    const c = polygonCentroid(poly);
    return { index: i, site: s, polygon: poly, centroid: { x: c.x, y: c.y }, area: c.area };
  });
}

function edgeKey(ax, ay, bx, by) {
  const q = (v) => Math.round(v * 2000);
  const k1 = `${q(ax)},${q(ay)}`;
  const k2 = `${q(bx)},${q(by)}`;
  return k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`;
}

/**
 * Generates an organic Voronoi shard layout on [0, 1]^2.
 * Returns { cells, internalEdges }.
 */
export function generateVoronoiShards(seedStr, count = 16, relaxSteps = 2) {
  const rand = mulberry32(hashString(seedStr));
  let sites = [];

  // Distribute seeds mostly inside the central cup region [0.12, 0.88] with jitter
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + (rand() - 0.5) * 0.55;
    const radius = 0.14 + Math.sqrt(rand()) * 0.34;
    const x = Math.min(0.92, Math.max(0.08, 0.5 + Math.cos(angle) * radius));
    const y = Math.min(0.92, Math.max(0.08, 0.5 + Math.sin(angle) * radius));
    sites.push({ x, y });
  }

  let cells = buildCells(sites);
  for (let step = 0; step < relaxSteps; step++) {
    sites = cells.map((c) => ({
      x: c.centroid.x * 0.72 + c.site.x * 0.28,
      y: c.centroid.y * 0.72 + c.site.y * 0.28
    }));
    cells = buildCells(sites);
  }

  // Extract unique shared internal edges between adjacent cells
  const edgeMap = new Map();
  for (const cell of cells) {
    const p = cell.polygon;
    for (let i = 0; i < p.length; i++) {
      const a = p[i];
      const b = p[(i + 1) % p.length];
      // Ignore outer bounding box edges
      const onBorder =
        (Math.abs(a.x) < 1e-4 && Math.abs(b.x) < 1e-4) ||
        (Math.abs(a.x - 1) < 1e-4 && Math.abs(b.x - 1) < 1e-4) ||
        (Math.abs(a.y) < 1e-4 && Math.abs(b.y) < 1e-4) ||
        (Math.abs(a.y - 1) < 1e-4 && Math.abs(b.y - 1) < 1e-4);
      if (onBorder) continue;
      const key = edgeKey(a.x, a.y, b.x, b.y);
      if (!edgeMap.has(key)) {
        edgeMap.set(key, { ax: a.x, ay: a.y, bx: b.x, by: b.y, cells: [cell.index] });
      } else {
        edgeMap.get(key).cells.push(cell.index);
      }
    }
  }

  return {
    cells,
    internalEdges: Array.from(edgeMap.values())
  };
}
