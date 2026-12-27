// Serialized as one fixed, dependency-free function. Only a structured
// projection of visible labels and numbers may leave the guest renderer.
function inspectVisible() {
  const blocked = { blocked: true, identity: "", cards: [], tables: [] };
  const site = new Map([
    ["https://creator.xiaohongshu.com", /^(?:小红书号)\s*:?\s*([\w.-]{1,48})?$/],
    ["https://creator.douyin.com", /^(?:抖音号)\s*:?\s*([\w.-]{1,48})?$/],
    ["https://member.bilibili.com", /^(?:B站\s*)?UID\s*:?\s*(\d{1,24})?$/i]
  ]);
  const identityLabel = site.get(location.origin);
  if (!identityLabel || window.top !== window || !document.body || document.hidden ||
      /(?:login|passport|signin|oauth|captcha|verify|wallet|income|message|setting|private|finance)/i.test(location.pathname)) return blocked;

  const nodesToSkip = "a,form,input,textarea,select,option,script,style,template,noscript,iframe,canvas,video,svg," +
    "[contenteditable],[role=link],[role=textbox],[role=feed],[role=log]," +
    "[class*=comment-list i],[class*=comment-content i],[class*=chat i],[class*=message i],[class*=income i]," +
    "[class*=wallet i],[class*=revenue i],[class*=finance i],[class*=private i],[class*=payment i]," +
    "[class*=video-item i],[class*=work-item i],[class*=note-item i],[class*=feedback i],[class*=comment-item i]";
  const tableSelector = "table,[role=table],[role=grid]";
  const challenge = "dialog[open],[aria-modal=true],[role=dialog],input[type=password],input[autocomplete=one-time-code]," +
    "[class*=captcha i],[class*=qrcode i],[class*=qr-code i],[class*=login-panel i],[class*=login-box i]," +
    "[class*=login-modal i],[class*=login-container i],[id*=captcha i],iframe[src*=passport i]";
  const hidden = "[hidden],[inert],[aria-hidden=true]";
  const viewport = rect => rect.width > 0 && rect.height > 0 &&
    rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight;
  const styles = new WeakMap();
  function shown(el) {
    if (!el) return true;
    if (styles.has(el)) return styles.get(el);
    const style = getComputedStyle(el);
    const ok = !el.matches(hidden) && style.visibility === "visible" && style.display !== "none" &&
      style.contentVisibility !== "hidden" && Number(style.opacity) > 0 && shown(el.parentElement);
    styles.set(el, ok);
    return ok;
  }
  // Refuse overlays before examining any statistics. No input values or
  // attributes from the authentication flow are read into the result.
  for (const el of document.querySelectorAll(challenge)) {
    const r = el.getBoundingClientRect();
    if (shown(el) && r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 &&
        r.left < innerWidth && r.top < innerHeight) return blocked;
  }

  const metric = /^(?:总计|累计|累积|当日|昨天|昨日|今日|今天|单日|日增|新增|当日新增|昨日新增|今日新增|总|近\d{1,3}[天日])?(?:粉丝(?:总|净增|新增|净增长)?|净增粉丝|净增粉|新增粉|新粉丝|净涨粉丝?|净增关注|涨粉|增粉|新增关注|互动|播放|视频播放|稿件播放|作品播放|阅读|图文阅读|浏览|观看|展现|曝光|笔记(?:曝光|阅读|浏览|观看)|点赞|喜欢|获赞|赞|收藏|分享|转发|评论|弹幕|投币)(?:总数|总量|量|数|人数|次数|条数|枚数)?(?:\([万亿]?[个次人位枚条]?\))?$/;
  const number = /^[+−-]?(?:\d{1,16}|\d{1,3}(?:,\d{3}){1,5})(?:\.\d{1,6})?\s*[万亿]?[次人位个条枚]?$/;
  const date = /^(?:\d{4}[-./年])?\d{1,2}[-./月]\d{1,2}日?(?:[ T]\d\d?:\d\d(?::\d\d)?)?$/;
  const period = /^(?:(?:截至|截止|数据时间:|统计周期:|统计日期:|数据概览|数据统计|数据总览|核心数据)\s*)?(?:累计|总计|今日|今天|昨天|昨日|近\d{1,3}[日天月]|最近\d{1,3}[日天月]|本周|上周|本月|上月|本年|今年|\d{4}[-./年]\d{1,2}[-./月]\d{1,2}日?)(?:数据|表现)?$/;
  const range = /^(?:\d{4}[-./年])?\d{1,2}[-./月]\d{1,2}日?\s*[-~至—–]\s*(?:\d{4}[-./年])?\d{1,2}[-./月]\d{1,2}日?$/;
  const normalize = s => s.normalize("NFKC").trim().replace(/\s+/g, " ");
  function visibleText(node, limit) {
    if (node.length > limit || !shown(node.parentElement)) return "";
    const style = getComputedStyle(node.parentElement);
    if (style.color === "rgba(0, 0, 0, 0)" || (style.webkitTextSecurity && style.webkitTextSecurity !== "none")) return "";
    const bounds = document.createRange();
    bounds.selectNodeContents(node);
    const rects = bounds.getClientRects();
    if (!rects.length || rects.length > 4) return "";
    for (const r of rects) {
      if (!viewport(r)) return "";
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (!hit || !node.parentElement.contains(hit)) return "";
    }
    return normalize(node.data);
  }

  // Keep table and card extraction separate. A table's metrics must stay
  // associated with the date or public work ID on their own row.
  function cellText(cell, limit = 48) {
    if (!cell || cell.matches(nodesToSkip) || !shown(cell)) return "";
    let budget = 28, value = "";
    function visit(el) {
      for (const node of el.childNodes) {
        if (--budget < 0) return false;
        if (node.nodeType === 3) {
          const part = visibleText(node, limit);
          if (part) value += (value ? " " : "") + part;
        } else if (node.nodeType === 1 && !node.matches(nodesToSkip) && !visit(node)) return false;
        if (value.length > limit) return false;
      }
      return true;
    }
    return visit(cell) ? value : "";
  }
  const tables = [];
  function readTable(table) {
    const all = table.querySelectorAll("tr,[role=row]");
    if (all.length < 2 || all.length > 500 || !shown(table)) return;
    const cells = row => {
      if (row.children.length > 24 || row.closest(tableSelector) !== table) return [];
      const list = Array.from(row.children);
      return list.every(c => c.matches("th,td,[role=cell],[role=columnheader],[role=gridcell]") &&
        !(c.colSpan > 1 || c.rowSpan > 1)) ? list : [];
    };
    const head = cells(all[0]).map(c => cellText(c).replace(/\s/g, ""));
    if (!head.length || new Set(head).size !== head.length || head.includes("粉丝")) return;
    const id = head.findIndex(h => /^(?:(?:作品|稿件|笔记|视频)(?:ID|编号)|BV号|BVID)$/i.test(h));
    const title = head.findIndex(h => /^(?:作品|笔记|视频|稿件)?标题$/.test(h));
    const published = head.findIndex(h => /^(?:发布|投稿)(?:时间|日期)$/.test(h));
    const day = head.findIndex(h => /^(?:统计日期|日期|统计日|数据日期|截止日期)$/.test(h));
    const mode = head.findIndex(h => /^(?:统计口径|口径)$/.test(h));
    const statuses = head.map((h, i) => /^(?:(?:发布|审核|稿件|笔记|视频|作品)?状态|可见范围|可见性|是否公开)$/.test(h) ? i : -1).filter(i => i >= 0);
    if (id < 0 && (day < 0 || published >= 0 || title >= 0 || statuses.length)) return;
    const labels = head.map((h, i) => metric.test(h) && !/^(?:近|昨日|昨天)/.test(h) ? i : -1).filter(i => i >= 0);
    if (!labels.length) return;
    const meta = [id, title, published, day, mode].filter(i => i >= 0);
    // A clipped/unknown column could be a second account, a traffic channel,
    // or a category. Reject the whole grid rather than dropping dimensions.
    if (head.length !== meta.length + labels.length + statuses.length || ![id, title, day].includes(0)) return;
    const headers = [...meta, ...labels].map(i => head[i]);
    const rows = [];
    for (let j = 1; j < all.length && rows.length < 30; j++) {
      const box = all[j].getBoundingClientRect();
      if (box.bottom < 0 || box.top >= innerHeight) continue;
      const parts = cells(all[j]);
      if (parts.length !== head.length || !shown(all[j])) continue;
      const states = statuses.map(i => cellText(parts[i]));
      if (states.some(s => !/^(?:已发布|已公开|公开|所有人可见|公开可见|审核通过|正常|发布成功)$/.test(s))) continue;
      const publicRow = states.some(s => /^(?:已公开|公开|所有人可见|公开可见)$/.test(s));
      const row = meta.map(i => (i === published || i === title) && !publicRow ? "" : cellText(parts[i], i === title ? 120 : 48));
      const at = i => row[meta.indexOf(i)];
      if (id >= 0 && !/^[\w-]{1,48}$/.test(at(id))) continue;
      if (day >= 0 && !/^\d{4}/.test(at(day))) continue;
      if ([day, published].some(i => i >= 0 && at(i) && !date.test(at(i)))) continue;
      if (mode >= 0 && !/^(?:累计|单日|单日增量|总量|增量)$/.test(at(mode))) continue;
      if (title >= 0 && /[<>\[\]@]|:\/\/|\d{11}|(?:密码|验证码|token|cookie)/i.test(at(title))) continue;
      const values = labels.map(i => cellText(parts[i]));
      if (!values.some(s => number.test(s)) || values.some(s => s && !number.test(s) && !/^[-—]+$/.test(s))) continue;
      rows.push([...row, ...values]);
    }
    if (rows.length) tables.push({ headers, rows });
  }

  // Only accept a single named metric next to a single numeric value.
  // Never combine unrelated labels and numbers from a dashboard grid.
  const groups = new Map(), hints = new Map(), ids = new Set(), labels = [];
  let rejected = false, budget = 6000;
  function token(el, raw) {
    if (!raw || raw.length > 60) return;
    if (/^(?:请先登录|请登录|账号登录|登录|重新登录|请扫码登录|扫码登录|短信登录|验证码登录|密码登录|安全验证|请完成验证|请先完成验证|验证身份|二维码已失效)/.test(raw)) {
      rejected = true;
      return;
    }
    const compact = raw.replace(/\s/g, "");
    if (period.test(compact) || range.test(raw)) {
      const set = hints.get(el) || new Set();
      set.add(raw);
      hints.set(el, set);
      return;
    }
    const own = raw.match(identityLabel);
    if (own) {
      if (own[1]) ids.add(own[1]);
      else {
        const next = cellText(el.nextElementSibling);
        if (next && (raw + " " + next).match(identityLabel)?.[1] === next) ids.add(next);
      }
      return;
    }
    const s = metric.test(compact.replace(/:$/, "")) ? compact.replace(/:$/, "") : raw.replace(/:$/, "");
    const pair = s.match(/^([^0-9+−-]{1,24}?)\s*:?\s*([+−-]?\d[\d.,]*\s*[万亿]?[人位次枚条个]?)$/) ||
      s.match(/^([+−-]?\d[\d.,]*\s*[万亿]?)\s*([^0-9]+)$/);
    const fields = pair && pair.slice(1).some(x => metric.test(x)) ? pair.slice(1) : [s];
    for (const field of fields) {
      const key = metric.test(field) ? "labels" : number.test(field) ? "values" : /^[万亿]$/.test(field) ? "units" : "";
      if (key === "labels") labels.push(el);
      if (!key && /^(?:(?:同比|环比|较昨日|较前日|较上周|较上期|对比昨日|较前一天|↑|↓)[+−,.%0-9 ↑↓—-]*|[+−-]\d+(?:\.\d+)?%)$/.test(field)) continue;
      let node = el;
      for (let i = 0; node && i < 4 && node !== document.body; i++, node = node.parentElement) {
        const group = groups.get(node) || { labels: [], values: [], units: [] };
        if (!key) group.unknown = true;
        else if (group[key].length < 2) group[key].push(field);
        groups.set(node, group);
      }
    }
  }
  function walk(el, depth) {
    if (depth > 36 || rejected || budget < 0 || el.matches(nodesToSkip) || !shown(el)) return;
    if (el.matches(tableSelector)) {
      if (tables.length < 3) readTable(el);
      return;
    }
    for (const node of el.childNodes) {
      if (--budget < 0 || rejected) return;
      if (node.nodeType === 1) walk(node, depth + 1);
      else if (node.nodeType === 3) token(el, visibleText(node, 64));
    }
  }
  walk(document.body, 0);
  if (rejected || ids.size > 1 || budget < 0) return blocked;
  const periods = new Map();
  for (const [el, values] of hints) {
    let node = el;
    for (let i = 0; node && i < 6 && node !== document.body; i++, node = node.parentElement) {
      const known = periods.get(node) || new Set();
      for (const hint of values) known.add(hint);
      periods.set(node, known);
      if (groups.get(node)?.labels.length) break;
    }
  }

  const cards = [], seen = new Set();
  for (const el of labels) {
    if (cards.length >= 48) break;
    let node = el, label = "", value = "", context = "", unit = "";
    for (let i = 0; node && i < 8 && node !== document.body; i++, node = node.parentElement) {
      const nearby = periods.get(node);
      if (!context && nearby) context = nearby.size === 1 ? [...nearby][0] : "多日";
      const group = groups.get(node);
      if (!group || group.unknown || group.labels.length !== 1 || group.values.length !== 1) continue;
      // Resolve each label once. An outer wrapper can supply a split unit,
      // but must never add a second candidate with a different period.
      if (!label) {
        label = group.labels[0];
        value = group.values[0].replace(/\s/g, "");
      }
      if (group.units.length > 1) { label = ""; break; }
      if (group.units.length) unit = group.units[0];
    }
    value += unit;
    if (!label || !number.test(value)) continue;
    const key = [label, value, context].join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    cards.push(context ? { label, value, context } : { label, value });
  }
  return { blocked: false, identity: [...ids][0] || "", cards, tables };
}

module.exports = { inspectVisible };
