// CSS labels and the painted peaks share one linear scale. The waterline
// means zero, even when the other modules dwarf a very small collection.
const WATER = 82;
function summitY(count, max) {
  return max ? WATER - 60 * count / max : WATER;
}

// Subdivide each shoulder without moving its endpoints.
function ridge(points, roughness, random) {
  const line = [points[0]];
  function ledge(a, b, amount) {
    if (b[0] - a[0] <= 1.1) {
      line.push(b);
      return;
    }
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + (random() - .5) * amount];
    ledge(a, mid, amount * .68);
    ledge(mid, b, amount * .68);
  }
  for (let i = 1; i < points.length; i++) ledge(points[i - 1], points[i], roughness);
  return line;
}

function paintRange(ctx, width, height, counts, palette) {
  let seed = 793;
  const random = () => (seed = Math.imul(seed, 16807) >>> 0) / 4294967296;
  const { ink, stone, jade, sun, paper } = palette;
  const water = height * WATER / 100;
  const step = width / (counts.length || 1);
  const brush = (x, y, w, h, color, alpha) => {
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(x, y, w, h, 0, 0, 2 * Math.PI);
    ctx.fill();
  };
  function wash(points, bottom, fill, opacity = 1) {
    ctx.fillStyle = fill;
    ctx.globalAlpha = opacity;
    ctx.beginPath();
    ctx.moveTo(points[0][0], bottom);
    for (const [x, y] of points) ctx.lineTo(x, y);
    ctx.lineTo(points.at(-1)[0], bottom);
    ctx.closePath();
    ctx.fill();
  }

  // Pale mineral pigment and the late afternoon sun in the gap between peaks.
  const sunX = counts.length > 1 ? width - step : width * .79;
  const sunY = height * .28;
  const radius = Math.min(13, height * .077, step * .21);
  const glow = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, radius * 3.4);
  glow.addColorStop(0, sun + "50");
  glow.addColorStop(1, sun + "00");
  brush(sunX, sunY, radius * 3.4, radius * 3.4, glow, 1);
  brush(sunX, sunY, radius, radius, sun, .83);
  for (let i = 0; i < 10; i++) {
    brush(sunX + (random() - .7) * 40, sunY + radius * (.2 + random()), 8 + 24 * random(), .25 + random(), paper, .5);
  }
  for (let i = 0; i < 3; i++) {
    const bank = Array.from({ length: 19 }, (_, k) => [
      width * k / 18, height * (.43 + .105 * i + .13 * random() + .05 * Math.sin(k + i))
    ]);
    wash(ridge(bank, height * .066, random), water, i === 0 ? stone : jade, .09 + .045 * i);
  }

  // Individual washes overlap towards the base. Alternating lit and shaded
  // faces keep neighbouring peaks readable even if their heights are equal.
  counts.forEach((count, i) => {
    if (!count) return;
    const x = (i + .5) * step;
    const y = height * summitY(count, counts[0]) / 100;
    const h = water - y;
    const spread = Math.min(step, height * 1.25, width * .62);
    const slope = i % 2 ? 1 : -1;
    const outline = [[x, y]];
    for (const sign of [-1, 1]) {
      // Mix tapering ridgelines, shelves and cliffs. Positions only change
      // sideways; all peaks reach exactly the height of their data mark.
      const edges = [
        [[.06,.08],[.14,.13],[.23,.32],[.35,.39],[.46,.62],[.6,.67],[.76,.83],[1,1]],
        [[.1,.06],[.15,.17],[.22,.14],[.27,.25],[.39,.48],[.57,.56],[.72,.8],[1,1]],
        [[.07,.13],[.14,.29],[.21,.32],[.25,.5],[.39,.62],[.54,.73],[.7,.78],[1,1]],
        [[.12,.05],[.18,.22],[.24,.23],[.34,.37],[.51,.42],[.63,.68],[.79,.72],[1,1]]
      ];
      const edge = edges[(i + (sign === slope ? 1 : 0)) % edges.length];
      for (const [t, rise] of edge) {
        const dx = t * (1 - (1 - t) * random() * .18);
        const dy = rise + (random() - .5) * Math.min(.08, rise, 1 - rise);
        const point = [x + sign * dx * spread, y + dy * h];
        if (sign < 0) outline.unshift(point);
        else outline.push(point);
      }
    }
    const profile = ridge(outline, Math.min(h * .085, 8), random)
      .map(([u, v]) => [u, Math.max(y, Math.min(water, v))]);
    const tone = [stone, jade, ink, jade, stone][i % 5];
    const gradient = ctx.createLinearGradient(0, y, 0, water);
    gradient.addColorStop(0, tone + "ed");
    gradient.addColorStop(.47, tone + "b8");
    gradient.addColorStop(1, tone + "20");
    wash(profile, water, gradient);
    ctx.save();
    ctx.clip();
    // Broken, tapering ink strokes along the rock folds.
    for (let j = 0; j < 74; j++) {
      const [u, v] = profile[Math.floor(random() * profile.length)];
      const length = (water - v) * (.14 + random() * .88);
      const drift = (random() - .5) * spread * .18 + (u - x) * .29;
      const weight = .25 + random() ** 3 * 5;
      ctx.globalAlpha = .03 + .14 * random();
      ctx.fillStyle = (u < x) === (slope === 1) ? ink : paper;
      ctx.beginPath();
      ctx.moveTo(u, v);
      ctx.quadraticCurveTo(u + drift - weight, v + length * .67, u + drift * 1.4, v + length);
      ctx.lineTo(u + weight, v + length * .18);
      ctx.fill();
    }
    for (let n = 0; n < 260; n++) {
      const u = (random() - .5) * 1.45;
      brush(x + u * spread, y + random() * h, .15 + random() * .7, random() * 1.3, random() > .45 ? ink : paper, .2);
    }
    ctx.restore();
  });

  // Mist breaks the foothills into receding planes; short brush marks give
  // the common baseline a reflection without extending a peak below zero.
  const fog = ctx.createLinearGradient(0, water * .7, 0, water);
  fog.addColorStop(0, paper + "00");
  fog.addColorStop(1, paper + "ba");
  ctx.globalAlpha = 1;
  ctx.fillStyle = fog;
  ctx.fillRect(0, water * .66, width, water * .34);
  for (let i = 0; i < 52; i++) {
    brush(random() * width, water - random() * height * .23, random() * width * .26, random() * 1.3, paper, .25);
  }
  // Leave a little negative space near the shore for small or empty modules.
  function shoreHeight(x) {
    const localPeak = counts[Math.min(counts.length - 1, Math.floor(x / step))] || 0;
    return counts.length ? .17 + .83 * Math.min(1, localPeak / ((counts[0] || 1) * .45)) : .7;
  }
  for (let i = 0; i < 4; i++) {
    const side = i % 2;
    const length = width * (.42 + random() * .25);
    const bank = Array.from({ length: 10 }, (_, k) => {
      const x = side ? width - length * k / 9 : length * k / 9;
      return [x, water - height * (.06 + .14 * random()) * (1 - k / 9) * (1 - i * .14) * shoreHeight(x)];
    });
    if (side) bank.reverse();
    const coast = ridge(bank, 3, random);
    wash(coast, water, i < 2 ? jade : ink, .38 + i * .12);
    // Fine stands of trees on the two nearest banks.
    if (i < 2) continue;
    for (const [x, y] of coast) {
      const h = random() ** 3 * Math.min(10, (water - y) * 1.3);
      if (h < 1) continue;
      brush(x, y - h * .38, .37, h * .67, ink, .86);
      for (let k = 1; k <= 4; k++) {
        const w = h * (.07 + .032 * k);
        brush(x + (random() - .5) * w, y - h * (1 - k / 5), w, h * .12, ink, .76);
      }
    }
  }
  for (let i = 0; i < 66; i++) {
    const t = random();
    brush(random() * width, water + t * height * .115, .5 + random() * 11, .22 + random() * .34, jade, .31 * (1 - t));
  }
  // A small sail on the lake, used only as a fixed scale cue.
  const hull = width * (counts.length % 2 === 0 ? .5 : .61);
  const sail = Math.min(12, height / 11);
  const base = water + height * .058;
  ctx.save();
  ctx.translate(hull, base);
  ctx.scale(sail / 10, sail / 10);
  ctx.globalAlpha = .96;
  ctx.fillStyle = ink;
  ctx.beginPath();
  ctx.moveTo(-11, -2.6);
  ctx.quadraticCurveTo(0, -1, 10, -3);
  ctx.quadraticCurveTo(5, 3, -8, 0);
  ctx.fill();
  ctx.fillRect(-.5, -15, .65, 14);
  ctx.beginPath();
  ctx.moveTo(-1, -12);
  ctx.quadraticCurveTo(-2, -7, -7, -3);
  ctx.lineTo(-1, -4);
  ctx.fill();
  ctx.fillStyle = sun;
  ctx.beginPath();
  ctx.moveTo(.5, -14);
  ctx.quadraticCurveTo(5, -12, 6, -4);
  ctx.lineTo(.5, -3);
  ctx.fill();
  brush(-2, 2, 11, .4, ink, .42);
  brush(1, 4, 6, .27, ink, .35);
  ctx.restore();
  ctx.globalAlpha = 1;
}

function renderLandscape(canvas) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return;
  const win = canvas.ownerDocument.defaultView;
  const dpr = Math.min(3, Math.max(2, win.devicePixelRatio || 1));
  const css = win.getComputedStyle(canvas);
  const palette = {};
  for (const key of ["ink", "stone", "jade", "sun", "paper"]) {
    palette[key] = css.getPropertyValue("--range-" + key).trim();
  }
  const stamp = [width, height, dpr, canvas.dataset.counts, ...Object.values(palette)].join("|");
  if (canvas.rangeStamp === stamp) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  ctx.scale(canvas.width / width, canvas.height / height);
  const counts = canvas.dataset.counts ? canvas.dataset.counts.split(",").map(Number) : [];
  paintRange(ctx, width, height, counts, palette);
  canvas.rangeStamp = stamp;
}

module.exports = { summitY, renderLandscape };
