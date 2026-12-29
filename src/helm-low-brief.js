const { isPolicyUrl } = require("./helm-low-policy.js");
const { isTechUrl } = require("./helm-low-tech.js");

const LOW_NAME = "低空前沿";
const CHANNELS = { policy: "政策动态", technology: "技术进展" };

function lowUrl(channel, url) {
  if (typeof url !== "string" || url.length > 500 || /[\s<>()"'\\[\]\p{C}]/u.test(url)) return false;
  return channel === "policy" ? isPolicyUrl(url) : channel === "technology" && isTechUrl(url);
}

function validLowRow(channel, item, day) {
  return lowUrl(channel, item?.url) && typeof item.date === "string" &&
    /^\d{4}-\d\d-\d\d$/.test(item.date) && item.date <= day &&
    Number.isFinite(Date.parse(item.date)) && new Date(item.date).toISOString().slice(0, 10) === item.date &&
    ["source", "kind", "title"].every((k) => typeof item[k] === "string" && item[k].trim() && item[k].length <= 500);
}

// These subject labels are deliberately conservative when AI is disabled.
// Classify the public title without inferring an outcome from keywords.
const topics = [
  [/collaborative perception/i, "低空多机协同感知"],
  [/search and rescue|man.overboard|rescue/i, "无人机搜索与救援"],
  [/delivery|logistics/i, "无人机物流配送"],
  [/air mobility|vertiport|air traffic/i, "城市空中交通与运行调度"],
  [/\b(?:isac|sensing and communication)/i, "低空通信与感知一体化"],
  [/communication|wireless|network/i, "低空无线通信"],
  [/wind|disturbance/i, "风场扰动与无人机飞控"],
  [/navigation|localization|slam/i, "无人机导航与定位"],
  [/trajectory|path planning/i, "无人机航迹规划"],
  [/control|dynamics/i, "飞行器建模与控制"],
  [/perception|vision|detection/i, "无人机视觉感知"]
];

function localReading(item) {
  const { title, summary, channel, kind } = item;
  if (channel === "policy") {
    const name = title.replace(/^关于(?:征求|印发实施|印发|发布)/, "")
      .replace(kind.includes("征求") ? /意见的(?:函|通知)$/ : /的通知$/, "");
    const headline = name.replace(/（征求意见稿）/g, "").replace(/[《》]/g, "");
    const extract = (summary ? summary.match(/[^。]+。?|。/g) : null)?.find((s) => s.length >= 12 && s.length <= 155 && !title.includes(s));
    const point = extract || (kind.includes("征求") ? "该文件正在或曾经公开征求意见，具体内容与反馈期限请查看原文。" :
      item.source + "公布了" + name + "。适用范围和实施时间请查阅原文及其附件。");
    return { headline, point };
  }
  if (/\p{Script=Han}/u.test(title)) return { headline: title,
    point: /\p{Script=Han}/u.test(summary || "") ? summary.slice(0, 170) : "可在发布说明中核对本次更新、适配范围及升级注意事项。" };
  const topic = topics.find(([re]) => re.test(title))?.[1] || "无人机与低空飞行技术";
  return { headline: topic, point: "根据标题归入「" + topic + "」。本条尚无中文解读，方法和实验结果请查看论文摘要。" };
}

module.exports = { LOW_NAME, CHANNELS, lowUrl, validLowRow, localReading };
