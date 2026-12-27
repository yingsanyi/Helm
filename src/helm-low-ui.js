const { mini, icon, escape, time, empty } = require("./helm-desk-ui.js");
const { CHANNELS, lowUrl } = require("./helm-low-brief.js");
const { setHtml } = require("./dom-utils.js");

function itemMarkup(channel, row, day) {
  const label = escape(row.headline);
  const headline = lowUrl(channel, row.url)
    ? '<a target="_blank" rel="noopener noreferrer" href="' + escape(row.url) + '" title="' + escape(row.title) + '">' + label + ' ↗</a>'
    : label;
  const meta = [row.date, row.source, row.kind];
  if (row.checked && row.checked !== day) meta.push("沿用 " + row.checked + " 的采集记录");
  return '<article class="lowItem"><strong>' + headline + '</strong><div class="trendEvidence">' +
    escape(meta.join(" · ")) + '</div><p>' + escape(row.point) + '</p></article>';
}

function showLow(desk, channel) {
  const service = desk.plugin.trends;
  const low = service.low;
  const ready = service.bound("low");
  const data = ready ? low.snapshot : null;
  const current = desk.$("modalContent");
  const active = desk.dialog.open && current.querySelector(".lowHub");
  const chosen = channel === undefined && active ? active.dataset.channel : channel;
  const filter = Object.hasOwn(CHANNELS, chosen) ? chosen : "";
  const stamp = data ? "采集于 " + data.day + " " + time(data.at) : "无人机与低空经济";
  const notice = [service.configError, low.error, ...(data?.warnings || [])].filter(Boolean).map(escape).join("\n");
  const tabs = Object.entries({ "": "全部", ...CHANNELS }).map(([key, label]) =>
    mini("lowHub", label, key, key === filter ? "solid" : "mini")).join("");
  const title = '<div class="trendHead"><span>' + escape(stamp) + '</span>' +
    mini("trendSetup", ready ? "归档设置" : "绑定或新建文件夹", "low") +
    (!ready ? "" : low.busy ? '<small role="status">' + escape(low.stage) + '</small>' :
      mini("lowRefresh", "立即更新", "", "solid")) + '</div>';
  const body = '<div class="lowHub" data-channel="' + filter + '">' + title +
    (notice ? '<div class="trendWarning">' + notice + "</div>" : "") +
    '<p class="trendHint">政策来自国家发展改革委与中国民航局，技术来自 arXiv 预印本与 PX4 稳定版。日期按公文或公告标注。征求意见稿与预印本请以原文进展为准。</p>' +
    (data ? '<div class="trendHead">' + tabs + '<span></span>' +
      mini("lowHistory", "历史归档") + mini("lowOpen", "打开完整日报 ↗", "", "textGreen") + '</div>' : "") +
    (data ? Object.entries(CHANNELS).filter(([key]) => !filter || filter === key).map(([key, name]) => {
      const rows = data[key];
      return '<section class="trendSection"><h3>' + icon(key === "policy" ? "file" : "drone") + name +
        "<small>" + rows.length + " 条</small></h3>" +
        (rows.map((item) => itemMarkup(key, item, data.day)).join("") || empty("本期暂无该类资讯。")) + "</section>";
    }).join("") : empty(ready ? (low.busy ? "正在整理低空动态…" : "点「立即更新」获取第一份低空前沿。") :
      "选择本仓库的低空资讯目录后再获取资料。更新和中文摘要开关与趋势日报共用。")) + "</div>";
  if (active) {
    const top = current.scrollTop;
    setHtml(current, body);
    current.scrollTop = channel === undefined ? top : 0;
    if (channel !== undefined) current.querySelector(".lowHub [data-action=lowHub].solid")?.focus({ preventScroll: true });
  } else desk.modal("低空前沿", body, true);
}

function refreshLow(desk) {
  const low = desk.plugin.trends.low;
  if (low.busy) return;
  void desk.run(async () => {
    const result = await low.refresh(true);
    if (!desk.active) return;
    if (!result) return desk.toast(low.error || "低空资讯稍后再试");
    const summary = result.added || result.updated ? "新增 " + result.added + " 条 · 更新 " + result.updated + " 条" : "暂无新增";
    desk.toast("低空前沿 · " + summary + (low.snapshot?.warnings.length ? "，部分来源请查看详情" : ""));
  });
}

module.exports = { showLow, refreshLow };
