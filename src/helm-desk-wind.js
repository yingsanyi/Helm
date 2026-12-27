// Keep lighting, paper motion and observers local to a single workspace leaf.
const { setHtml } = require("./dom-utils.js");

function createDeskWind(shadow) {
  const document = shadow.ownerDocument;
  const win = document.defaultView;
  const root = shadow.getElementById("board");
  const requestAnimationFrame = win.requestAnimationFrame.bind(win);
  const cancelAnimationFrame = win.cancelAnimationFrame.bind(win);
  const getComputedStyle = win.getComputedStyle.bind(win);
  /* 窗纱和窗外枝影共用纸张的风场时钟。上端固定，每条经线越往下越自由。 */
  const atmosphere = (() => {
    const $ = (id) => shadow.getElementById(id);
    const { sin, cos } = Math;
    const rays = $("rays"),
      leaves = $("boughs"),
      silk = $("silk"),
      pollen = $("pollen");
    const ns = "http://www.w3.org/2000/svg";
    function textile(fill, stroke = "none", width = 0) {
      const p = document.createElementNS(ns, "path");
      p.setAttribute("fill", fill);
      p.setAttribute("stroke", stroke);
      p.setAttribute("stroke-width", width);
      silk.append(p);
      return p;
    }
    const base = textile("url(#weave)"),
      threads = textile("url(#gauze)");
    const pleats = [
      textile("#fffaf5b8"),
      textile("#bb824228"),
      textile("url(#foldShine)"),
      textile("#b8702b26"),
      textile("#fffefd9c"),
      textile("#c0804626"),
      textile("url(#foldShine)"),
      textile("#fff7e599")
    ];
    const hem = textile("none", "#fffcf4b3", 1.35),
      seam = textile("none", "#b5804b63", 0.5);
    const round = (n) => n.toFixed(2);
    function drape(time, amount, billow) {
      // 同一段边界用于相邻的亮面和暗面，形成连续、圆润的折痕。
      const paths = [],
        ends = [];
      for (let k = 0; k <= 8; k++) {
        const a = k / 8,
          theta = a * 5.3;
        const x = (z, anchor, span) => {
          const phase = 1.73 * time - 3.5 * z + 0.42 * theta;
          const wave =
            sin(phase) * 0.63 + 0.24 * cos(phase * 1.4 + 0.8 * z) + 0.13 * sin(time * 3.25 + theta - z * 5);
          const force = billow * (0.3 + z * 0.7) + amount * (0.22 + 0.55 * wave);
          return round(-6 + anchor * a + 2.5 * sin(theta + z * 4) + span * force * (0.24 + a * 0.76));
        };
        const pts = [
          [x(0, 84, 0), -5],
          [x(0.19, 82, 4), 145],
          [x(0.34, 78, 7), 270],
          [x(0.5, 76, 10), 420],
          [x(0.6, 75, 14), 510],
          [x(0.74, 61, 25), 662],
          [x(1, 75, 26), 920]
        ];
        const list = (ps) => ps[0] + "C" + ps.slice(1, 4).join(" ") + "C" + ps.slice(4).join(" ");
        paths.push(list(pts));
        ends.push(list(pts.reverse()));
      }
      const outer = "M" + paths[8] + "H-8V-5Z";
      base.setAttribute("d", outer);
      threads.setAttribute("d", outer);
      pleats.forEach((p, i) => p.setAttribute("d", "M" + paths[i] + "L" + ends[i + 1] + "Z"));
      hem.setAttribute("d", "M" + paths[8]);
      seam.setAttribute("d", "M" + paths[7]);
    }
    const motes = Array.from({ length: 21 }, (_, i) => {
      const dot = document.createElement("i");
      const diameter = i % 4 === 0 ? 2.6 : 1 + ((i * 0.71) % 1);
      dot.style.cssText =
        "top:" +
        ((i * 31.289) % 98) +
        "%;left:" +
        ((i * 68.451) % 89) +
        "%;width:" +
        diameter +
        "px;height:" +
        diameter +
        "px";
      pollen.append(dot);
      return dot;
    });
    let amount = 0,
      billow = 0,
      previous = -1;
    function paint(t, dt, level, front) {
      const u = t - front + 0.2;
      const arrival = u > 0 && u < 1.46 ? sin((u * Math.PI) / 1.46) ** 2 : 0;
      const gust = (0.5 + 0.5 * sin(1.18 * (t + 0.21) + 0.5 * sin((t + 0.21) * 0.41))) ** 3;
      amount += (level - amount) * (1 - Math.exp(-dt * 4.6));
      billow += (level * (0.68 * gust + 0.52 * arrival) - billow) * (1 - Math.exp(-dt * 3.5));
      const moving = !!level || amount > 0.005;
      if (!moving) {
        amount = billow = 0;
      }
      if (moving && t - previous < 1 / 36) return true;
      previous = t;
      const flow = (sin(t * 1.73 + 0.25) + 0.3 * sin(t * 3.25)) * amount;
      const ripple = cos(t * 1.45 - 0.3) * amount;
      const breeze = flow * 0.7 + billow;
      drape(t, amount, billow);
      leaves.style.transform =
        "translate(" +
        round(8 * breeze) +
        "px," +
        round(ripple * 6) +
        "px) rotate(" +
        round(flow * 1.35 + billow) +
        "deg) skewX(" +
        round(ripple * 1.45) +
        "deg)";
      rays.style.transform = "translateX(" + round(6 * breeze) + "px) rotate(" + round(ripple * 0.59) + "deg)";
      rays.style.opacity = round(0.38 + flow * 0.05 + billow * 0.09);
      // 窗纱上沿钉在同一位置，轻微斜向鼓起。
      silk.style.transform =
        "translate(" +
        round(0.32 * breeze) +
        "px," +
        round(0.18 * ripple) +
        "px) rotate(" +
        round(flow * 0.19) +
        "deg)";
      motes.forEach((m, i) => {
        const phase = t * (0.4 + (i % 5) * 0.09) + i * 2.13;
        m.style.opacity = round((0.2 + 0.45 * (0.5 + 0.5 * sin(phase))) * Math.min(1, amount));
        m.style.transform =
          "translate(" + round(17 * sin(phase) + breeze * 12) + "px," + round(26 * cos(phase * 0.82)) + "px)";
      });
      return moving;
    }
    drape(0, 0, 0);
    return { paint };
  })();
  const clamp = (x, lo = 0, hi = 1) => Math.max(lo, Math.min(x, hi));
  const { sin, cos } = Math;
  const rad = Math.PI / 180;
  let entries = [],
    raf = 0,
    before = 0,
    level = 0,
    clock = 2.1,
    front = -10,
    enabled = false;
  const visible = new win.IntersectionObserver(
    (changes) => {
      for (const change of changes) {
        const item = entries.find((x) => x.anchor === change.target || x.sheet === change.target);
        if (item) item.visible = change.isIntersecting;
      }
      start();
    },
    { rootMargin: "90px" }
  );
  const sizes = new win.ResizeObserver((changes) => {
    for (const change of changes) {
      const item = entries.find((x) => x.sheet === change.target);
      if (item) {
        const size = change.borderBoxSize?.[0];
        item.w = size?.inlineSize || item.sheet.offsetWidth;
        item.h = size?.blockSize || item.sheet.offsetHeight;
        item.footH = item.footer.offsetHeight;
        item.gap = parseFloat(getComputedStyle(item.anchor.parentElement).columnGap);
      }
    }
    start();
  });
  function part(kind, parent) {
    const el = document.createElement("span");
    el.className = kind;
    el.setAttribute("aria-hidden", "true");
    parent.append(el);
    return el;
  }
  function setupCard(p) {
    const { anchor, sheet, i } = p;
    p.footer = sheet.querySelector("footer");
    p.tilt = parseFloat(getComputedStyle(anchor).getPropertyValue("--tilt")) || 0;
    p.gap = parseFloat(getComputedStyle(anchor.parentElement).columnGap);
    p.flip = [false, true, false, true, false, true][i];
    p.shade = part("cast-paper", anchor);
    p.sheen = part("paper-light", sheet);
    const fold = (p.fold = part("roll-under", sheet));
    const id = "curlShading" + i;
    // 卷面端点与裁切曲线重合。暗部在折返一侧，受光的纸背朝向窗户。
    setHtml(
      fold,
      '<svg viewBox="0 0 100 100" preserveAspectRatio="none" focusable="false"><defs>' +
      '<linearGradient id="' +
      id +
      '" x1="0.83" y1="0.88" x2="0.43" y2="0.24">' +
      '<stop stop-color="var(--roll-low)"/><stop offset=".2" stop-color="var(--roll-half)"/>' +
      '<stop offset=".42" stop-color="var(--roll-bright)"/><stop offset=".62" stop-color="var(--roll-light)"/>' +
      '<stop offset="1" stop-color="var(--roll-half)"/></linearGradient></defs>' +
      '<path d="M0 100 C37 100 90 64 100 0 C79 28 62 4 42 32 C25 55 27 86 0 100Z" fill="url(#' +
      id +
      ')"/></svg>'
    );
    if (p.flip) fold.classList.add("flip");
    p.w = sheet.offsetWidth;
    p.h = sheet.offsetHeight;
    p.footH = p.footer.offsetHeight;
    sizes.observe(sheet);
  }
  function spring(obj, goal, freq, damping, dt) {
    // 拆分长帧，防止切换标签页或滚动引起数值发散。
    const n = Math.max(1, Math.ceil(dt * 100)),
      step = dt / n;
    for (let k = 0; k < n; k++) {
      obj.v += (freq * freq * (goal - obj.x) - 2 * damping * freq * obj.v) * step;
      obj.x += obj.v * step;
    }
    return obj.x;
  }
  function signal(p, t, dt) {
    const phase = p.phase;
    const time = t - p.x * 0.48 - p.y * 0.27;
    // 开启微风时，先从左到右吹过一次。翻页、编辑或勾选不重复触发。
    const u = t - front - p.x * 0.31 - p.y * 0.17;
    const arrival = u > 0 && u < 1.46 ? sin((u * Math.PI) / 1.46) ** 2 : 0;
    const wave = 1.73 * time + 0.19 * sin(0.7 * time + phase);
    const gust = Math.pow(0.5 + 0.5 * sin(1.18 * time + 0.5 * sin(time * 0.41)), 3);
    const pressure = clamp(
      0.35 +
        0.19 * sin(wave) +
        0.38 * gust +
        0.53 * arrival +
        0.13 * sin(2.9 * time + phase) +
        0.08 * sin(4.01 * time + phase * 0.63),
      0.035,
      1
    );
    const pull = level * p.strength;
    const tPitch = p.held ? 0 : pull * pressure;
    const tRoll = p.held
      ? 0
      : pull *
        (0.81 * sin(wave + 0.33) -
          0.56 * arrival +
          0.35 * sin(3.2 * time + phase) +
          0.21 * sin(0.97 * time - 0.7) +
          0.24 * gust);
    const a = p.pitch,
      b = p.roll,
      c = p.bend;

    p.lift = clamp(spring(a, tPitch, 6.3, 0.62, dt), 0, 1.6);
    p.lean = spring(b, tRoll, 5.1, 0.65, dt);
    const curl = p.held
      ? 0
      : pull *
        clamp(
          pressure * 0.39 +
            pressure * pressure * 0.85 +
            0.12 * sin(4.35 * time + phase) +
            0.085 * sin(6.2 * time + phase)
        );
    p.curl = clamp(spring(c, curl, 8.8, 0.48, dt), 0, 1.5);
    p.twist = (0.62 * sin(wave + phase + 0.6) + 0.38 * sin(2.8 * time + phase)) * p.lift;
  }
  // 按前缘的透视投影预留间距。两张纸往同一个缝隙摆动时分摊修正量，
  // 悬停的卡片始终保持不动。计算不写入弹簧状态，风过后自然恢复。
  function avoidOverlap(row) {
    for (const p of row) {
      const pitch = clamp(p.lift * 19.5, 0, 26) * rad;
      const project = 1 / (1 - sin(pitch) / 14);
      p.arm = p.h * cos(pitch) * project * rad;
      p.spread = (project - 1) * p.w * 0.5;
      p.dx = -p.arm * (p.tilt + p.swing);
    }
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 1; i < row.length; i++) {
        const left = row[i - 1],
          right = row[i];
        if (right.x === 0 || !left.arm || !right.arm) continue;
        const gap = right.gap + right.dx - left.dx - left.spread - right.spread;
        if (gap >= 8) continue;
        const fix = gap < 4 ? 6 - gap : (8 - gap) ** 2 / 8;
        const a = left.held ? 0 : right.held ? 1 : 0.5;
        left.dx -= fix * a;
        right.dx += fix * (1 - a);
        left.swing += (fix * a) / left.arm;
        right.swing -= (fix * (1 - a)) / right.arm;
      }
    }
  }
  function drawCard(p) {
    const { w, h, swing, lift, curl, sheet, shade, footer, flip } = p;
    if (!w || !h) return;
    // 上边中心被夹住。下缘绕支点离墙，偏航带来左右两角的高度差。
    const pitch = clamp(19.5 * lift, 0, 26);
    const yaw = p.twist * 3.9;
    const trans =
      "perspective(" +
      (h * 14).toFixed(0) +
      "px) rotateZ(calc(var(--tilt) + " +
      swing.toFixed(3) +
      "deg)) rotateX(" +
      pitch.toFixed(2) +
      "deg) rotateY(" +
      yaw.toFixed(2) +
      "deg)";
    sheet.style.transform = trans;
    shade.style.transform =
      "translate(" +
      (6 + lift * 17).toFixed(1) +
      "px," +
      (9 + lift * 10).toFixed(1) +
      "px) rotate(calc(var(--tilt) + " +
      (swing * 0.9).toFixed(2) +
      "deg)) skewX(" +
      (lift * 2.5).toFixed(2) +
      "deg) scaleY(" +
      (1 - lift * 0.041).toFixed(3) +
      ")";
    shade.style.opacity = (0.29 - lift * 0.083).toFixed(3);
    // 卷角以不对称三次曲线描出。高度受页脚限制，按钮区域保持可用。
    const length = Math.min(w * 0.47, 152) * Math.pow(clamp(curl / 1.19), 0.61);
    const height = Math.min(h * 0.14, p.footH * 0.72, 47) * Math.pow(clamp(curl / 1.17), 0.78);
    const bend = Math.min(10, curl * 8.1);
    const a = flip ? length : w - length;
    const b = flip ? 0.63 * length : w - 0.63 * length;
    const d = flip ? 0.1 * length : w - 0.1 * length;
    const y = h - height;
    const path = flip
      ? "M0 0H" +
        w +
        "V" +
        h +
        "Q" +
        w * 0.58 +
        " " +
        (h - bend) +
        " " +
        a +
        " " +
        h +
        " C" +
        b +
        " " +
        h +
        " " +
        d +
        " " +
        (h - height * 0.36) +
        " 0 " +
        y +
        "Z"
      : "M0 0H" +
        w +
        "V" +
        y +
        " C" +
        d +
        " " +
        (h - height * 0.36) +
        " " +
        b +
        " " +
        h +
        " " +
        a +
        " " +
        h +
        " Q" +
        w * 0.42 +
        " " +
        (h - bend) +
        " 0 " +
        h +
        "Z";
    sheet.style.clipPath = 'path("' + path + '")';
    p.fold.style.transform =
      "scale(" +
      (length / 100).toFixed(4) +
      "," +
      (height / 100).toFixed(4) +
      ")" +
      (flip ? " scaleX(-1) translateX(-100%)" : "");
    p.fold.style.opacity = clamp(curl * 4.3).toFixed(2);
    p.sheen.style.opacity = clamp(0.06 * lift + 0.63 * curl).toFixed(3);
    p.sheen.style.transform = "translateY(" + (-curl * 9).toFixed(1) + "%)" + (flip ? " scaleX(-1)" : "");
    footer.style.transform =
      "translateY(" +
      (-height * 0.312).toFixed(2) +
      "px) rotate(" +
      ((flip ? 1 : -1) * height * 0.057).toFixed(3) +
      "deg)";
  }
  function reset(p) {
    {
      p.sheet.style.removeProperty("clip-path");
      p.sheet.style.removeProperty("transform");
      p.footer.style.removeProperty("transform");
      p.anchor.classList.remove("in-air");
    }
    for (const v of [p.roll, p.pitch, p.bend]) {
      v.x = 0;
      v.v = 0;
    }
    p.lean = p.lift = p.curl = p.swing = 0;
    p.moving = false;
  }
  function loop(now) {
    raf = 0;
    if (!enabled || document.hidden || (!entries.length && !atmosphere)) return;
    const dt = before ? Math.min(0.085, (now - before) / 1000) : 0.016;
    if (dt < 0.014) {
      raf = requestAnimationFrame(loop);
      return;
    }
    before = now;
    clock += dt;
    let active = atmosphere?.paint(clock, dt, level, front) ?? false;
    const cols = Number(root.dataset.cols) || 1;
    for (const p of entries) {
      p.x = p.col;
      p.y = p.row;
      if (!p.visible) continue;
      if (!level || p.held) {
        if (!p.moving) continue;
        if (Math.abs(p.roll.x) + Math.abs(p.pitch.x) + Math.abs(p.bend.x) < 0.011) {
          reset(p);
          continue;
        }
      }
      if (!p.moving) p.anchor.classList.add("in-air");
      p.moving = true;
      signal(p, clock, dt);
      p.swing = clamp(p.lean * 1.62, -2.55, 2.55);

      active = true;
    }
    if (entries.length) {
      if (cols > 1) avoidOverlap(entries);
      for (const p of entries) if (p.visible && p.moving) drawCard(p);
    }
    if (active) raf = requestAnimationFrame(loop);
    else before = 0;
  }
  function start() {
    if (!raf && enabled && !document.hidden) raf = requestAnimationFrame(loop);
  }
  function attach() {
    visible.disconnect();
    sizes.disconnect();
    const slots = [...root.querySelectorAll(".clipSlot")];
    const existing = new Map(entries.map((p) => [p.anchor, p]));
    entries = slots.map((anchor, i) => {
      const sheet = anchor.querySelector(".paper");
      const previous = existing.get(anchor);
      if (previous && previous.sheet === sheet) {
        previous.i = i;
        previous.col = +anchor.dataset.col;
        previous.row = +anchor.dataset.row;
        sizes.observe(sheet);
        visible.observe(anchor);
        return previous;
      }
      const p = {
        anchor,
        sheet,
        i,
        col: +anchor.dataset.col,
        row: +anchor.dataset.row,
        lift: 0,
        swing: 0,
        phase: i * 2.41 + 0.25,
        strength: 0.97 + 0.09 * cos(i * 4.2),
        visible: true,
        held: false,
        moving: false,
        init: false,
        roll: { v: 0, x: 0 },
        pitch: { v: 0, x: 0 },
        bend: { v: 0, x: 0 }
      };
      setupCard(p);
      const target = anchor;
      let hover = false,
        focus = false;
      const hold = () => {
        p.held = hover || focus;
        start();
      };
      target.addEventListener("pointerenter", (e) => {
        hover = e.pointerType !== "touch";
        hold();
      });
      target.addEventListener("pointerleave", () => {
        hover = false;
        hold();
      });
      target.addEventListener("focusin", (e) => {
        focus = e.target.matches(":focus-visible");
        hold();
      });
      target.addEventListener("focusout", () => {
        focus = false;
        hold();
      });
      visible.observe(anchor);
      return p;
    });
    enabled = true;
    start();
  }
  function strength(value) {
    if (value > level) front = clock;
    level = value;
    if (!level) for (const p of entries) if (!p.visible && p.moving) reset(p);
    start();
  }

  function pause() {
    enabled = false;
    before = 0;
    cancelAnimationFrame(raf);
    raf = 0;
  }
  function visibility() {
    before = 0;
    start();
  }
  document.addEventListener("visibilitychange", visibility);
  function destroy() {
    pause();
    visible.disconnect();
    sizes.disconnect();
    document.removeEventListener("visibilitychange", visibility);
    entries = [];
  }
  return { attach, strength, pause, destroy };
}
module.exports = { createDeskWind };
