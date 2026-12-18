// These labels organize the reading guide, not the source ranking.
const paperTopics = [
  ["论文写作与文档识别", /\b(?:ocr|docling|document|paper writing|research via|mineru)|论文|文档|文字识别/i],
  ["智能体的记忆、成本与可靠性", /memory|attention misalignment|safety|tokeneconomizer|nanolize|pagedattention|记忆|压缩上下文|多轮对话/i],
  ["时序分析与预测", /trading|financial|forecast|time.series|金融|预测/i],
  ["机器人与人机协作", /robot|tactile|kitchen|机器人|触觉/i],
  ["语音与音乐", /speech|voice|duplex|music|语音|分轨/i],
  ["图像、视频与三维生成", /video|image|world model|auraworld|vidu|pixel|svg|3d|generative|vision|视觉|图像|视频|三维/i],
  ["编程助手与智能体协作", /agents?|harness|skill|opendevin|助手|智能体|编程/i]
];
const projectTopics = [
  ["编程助手与开发流程", /skills?|superpowers|claude-code|openai\/plugins|编程助手|开发流程/i],
  ["内容制作与知识管理", /cinetic|notepad|catalog|design|media|文档|会议|目录|演示/i],
  ["计算与科学研究", /physics|vllm|robot|model|learning|推理|仿真|驾驶/i]
];

function topicFor(source, title, headline) {
  const rules = source === "github" ? projectTopics : paperTopics;
  const matched = rules.find(([, re]) => re.test(title)) || rules.find(([, re]) => re.test(headline));
  return matched?.[0] || (source === "github" ? "开发工具与基础设施" : "模型与基础方法");
}

// When no provider is available, state only facts observable in the public
// data. Do not turn a title match into an invented research finding.
function localOverview(source, items) {
  const github = source === "github";
  const unit = github ? "个项目" : "篇论文";
  const labels = new Map();
  const metrics = [];
  for (const item of items) {
    const topic = topicFor(source, item.title, "");
    const fallback = github ? "开发工具与基础设施" : "模型与基础方法";
    if (topic !== fallback) {
      if (!labels.has(topic)) labels.set(topic, []);
      labels.get(topic).push(item.id);
    }
    const metric = (github ? /今日 \+([\d,]+) ★/ : /([\d,]+) 赞/).exec(item.meta || "");
    if (metric) metrics.push({ id: item.id, value: Number(metric[1].replace(/,/g, "")) });
  }
  const top = [...labels.entries()].sort((a, b) => b[1].length - a[1].length)[0];
  metrics.sort((a, b) => b.value - a.value);
  const insights = [];
  if (top) insights.push({
    text: `按标题归类，${items.length}${unit}中有${top[1].length}${unit}涉及${top[0]}。`,
    ids: top[1].slice(0, 3)
  });
  if (metrics.length > 1 && metrics[0].value > 0) {
    const topCount = Math.min(3, metrics.length);
    const total = metrics.slice(0, topCount).reduce((sum, item) => sum + item.value, 0);
    const noun = github ? "个项目当日合计新增" : "篇论文合计获得";
    insights.push({
      text: `按${github ? "今日新增星标" : "点赞数"}排序，前${topCount}${noun}${total.toLocaleString("zh-CN")}${github ? "颗星" : "个赞"}。`,
      ids: metrics.slice(0, topCount).map((item) => item.id)
    });
  }
  const lead = top ? `${top[0]}相关的${github ? "项目" : "论文"}有${top[1].length}${github ? "个" : "篇"}。` :
    insights[0]?.text || `今日收录${items.length}${unit}，可查看原文与统计。`;
  return { lead, insights };
}

function overview(source, items, digest) {
  if (digest?.lead && digest.insights?.length) return { lead: digest.lead, insights: digest.insights };
  const local = localOverview(source, items);
  return {
    lead: digest?.lead || digest?.items?.[0]?.headline || local.lead,
    insights: digest?.insights?.length ? digest.insights : local.insights
  };
}

module.exports = { topicFor, overview };
