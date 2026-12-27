const test = require("node:test");
const assert = require("node:assert/strict");
const { fetchTrend, AI_FEEDS } = require("../src/helm-trend-sources.js");

const response = (text) => ({ status: 200, text });
const project = (href) => '<article class="Box-row"><h2><a href="' + href + '">link</a></h2></article>';
const paper = (id) => ({ paper: { id, title: "Heading " + id, summary: "Abstract" } });
const emptyFeed = (feed) => feed.format === "atom" ? "<feed></feed>" : "<rss><channel></channel></rss>";
const eventItem = (title, url, date = "2026-01-12T12:00:00Z", description = "AI event details") =>
  `<item><title>${title}</title><link>${url}</link><pubDate>${date}</pubDate><description>${description}</description></item>`;

test("GitHub uses an anonymous fixed request, decodes HTML, and retains source order and daily metrics", async () => {
  const html = [
    '<article class="Box-row callout"><a href="/login">Star</a>',
    '<h2 class="h3"><a data-hydro-click="{&quot;source&quot;:1}" data-href="/demo/fake" href="/One/Project">',
    '<svg><path d="..."></path></svg><span>One /</span> Project</a></h2>',
    '<p class="col-9">Notes&nbsp;&amp; <b>links</b> &#x1F331; &#8212; &quot;文字&quot; &lt;tag&gt;</p>',
    '<span itemprop="programmingLanguage">C#</span>',
    '<a href="/One/Project/stargazers"><svg></svg> 12,345 </a>',
    '<a href="/One/Project/forks">1,111</a>',
    '<span class="float-right"><svg></svg>1,052 stars today</span></article>',
    "<article class='Box-row'><h2><a href='https://github.com/Dept/Code-X'>Dept / Code-X</a></h2>",
    '<span>1 star today</span></article>',
    project("/ONE/project")
  ].join("\n");
  const requests = [];
  const rows = await fetchTrend("github", async (options) => {
    requests.push(options);
    return { ...response(html), headers: { date: "Mon, 03 Mar 2025 14:00:00 GMT" } };
  });
  assert.deepEqual(requests, [{
    url: "https://github.com/trending?since=daily", method: "GET",
    headers: { Accept: "text/html", "Accept-Language": "en" }, throw: false
  }]);
  assert.deepEqual(rows, [
    {
      id: "one/project", title: "One/Project", url: "https://github.com/One/Project",
      summary: 'Notes & links 🌱 — "文字" <tag>', meta: "#1 · 今日 +1,052 ★ · C# · 累计 12,345 ★ · 2025-03-03 UTC"
    },
    {
      id: "dept/code-x", title: "Dept/Code-X", url: "https://github.com/Dept/Code-X",
      summary: "", meta: "#2 · 今日 +1 ★ · 2025-03-03 UTC"
    }
  ]);
});

test("GitHub ignores embedded markup, deceptive links and control characters without following links", async () => {
  const html = [
    "<!--" + project("/Fake/Comment") + "-->",
    "<script>" + project("/Fake/Script") + "</script>",
    "<template>" + project("/Fake/Template") + "</template>",
    '<article><h2><a data-href="/Fake/Attribute">Fake</a></h2></article>',
    ...["/a/.", "/a/..", "//evil.example/owner/repo", "/a/b/<img>", "/owner%2Frepo/code", "/a/b?q",
      "https://github.com@evil.example/a/b", "https://evil.example/a/b", "http://github.com/a/b",
      "javascript:alert(1)", "/a/b/c", "/a/b#section", "/a/b\\c", "/-a/b", "/a-/b"].map(project),
    '<article><h2><a href="/safe/One.a-b_c">Fake</a></h2>',
    '<p>Read <img src="https://other.example/pixel"><a href="javascript:alert(2)">here</a>',
    '<script>alert(1)</script>&#x202e;done</p></article>'
  ].join("");
  let calls = 0;
  const rows = await fetchTrend("github", async () => { calls++; return response(html); });
  assert.equal(calls, 1);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].title, "safe/One.a-b_c");
  assert.equal(rows[0].url, "https://github.com/safe/One.a-b_c");
  assert.equal(rows[0].summary, "Read here done");
});

test("AI ranks recent multi-source events before a small paper selection", async () => {
  const summary = "A full paragraph. ".repeat(150) + "结论。";
  const authors = Array.from({ length: 70 }, (_, i) => ({ name: "Author " + i }));
  const items = [
    { paper: {
      id: "2601.01234", title: "Example\npaper", upvotes: 0, authors, summary,
      ai_summary: "Shorter", publishedAt: "2026-01-12T00:00:00Z",
      projectPage: "https://example.org/tracker", url: "https://example.org/fake"
    }, publishedAt: "2026-01-11T19:00:00Z" },
    { paper: { id: "2306.0010v2", upvotes: 990 }, title: "Second", summary: "Complete." },
    paper("2601.01234")
  ];
  const now = Date.parse("2026-01-13T00:00:00Z");
  const requests = [];
  const rows = await fetchTrend("ai", async (options) => {
    requests.push(options);
    if (options.url.includes("huggingface.co/api/daily_papers")) return response(JSON.stringify(items));
    if (options.url === AI_FEEDS[0].url) return response('<feed><entry><title><![CDATA[OpenAI introduces GPT 5 model for coding]]></title>' +
      '<link rel="alternate" href="https://www.theverge.com/ai-artificial-intelligence/1/openai-gpt-5" />' +
      '<published>2026-01-12T12:00:00Z</published><summary><![CDATA[The Verge event summary.]]></summary></entry></feed>');
    if (options.url === AI_FEEDS[1].url) return response("<rss><channel>" +
      eventItem("OpenAI launches GPT-5 coding model", "https://techcrunch.com/2026/01/12/openai-gpt-5/") +
      "</channel></rss>");
    return response(emptyFeed(AI_FEEDS.find((feed) => feed.url === options.url)));
  }, now);
  assert.equal(requests.length, AI_FEEDS.length + 1);
  assert(requests.every((item) => item.method === "GET" && item.throw === false));
  assert.deepEqual(rows.map((item) => item.kind), ["event", "paper", "paper"]);
  assert.deepEqual(rows.map((item) => item.id), [
    "event:www.theverge.com/ai-artificial-intelligence/1/openai-gpt-5", "2601.01234", "2306.0010v2"
  ]);
  assert.deepEqual(rows[0].sources.map((item) => item.name), ["The Verge", "TechCrunch"]);
  assert.match(rows[0].meta, /^#1 · 行业事件 · 多源 2 · 2026-01-12$/);
  assert.equal(rows[1].url, "https://huggingface.co/papers/2601.01234");
  assert.equal(rows[1].title, "Example paper");
  assert.equal(rows[1].summary, summary);
  assert.match(rows[1].meta, /^#2 · 论文精选 · 0 赞 · 2026-01-12 · /);
  assert.equal(rows[2].summary, "Complete.");
  assert.match(rows[2].meta, /^#3 · 论文精选 · 990 赞$/);
});

test("AI merges cross-source titles with equivalent model numbers but keeps distinct announcements", async () => {
  const now = Date.parse("2026-01-13T00:00:00Z");
  const rows = await fetchTrend("ai", async ({ url }) => {
    if (url.includes("daily_papers")) return { status: 200, json: [] };
    if (url === AI_FEEDS[0].url) return response('<feed><entry><title>OpenAI introduces GPT 5 model for coding</title>' +
      '<link href="https://www.theverge.com/ai-artificial-intelligence/1/openai-gpt-5" />' +
      '<published>2026-01-12T12:00:00Z</published></entry></feed>');
    if (url === AI_FEEDS[1].url) return response("<rss><channel>" +
      eventItem("OpenAI launches GPT-5 coding model", "https://techcrunch.com/2026/01/12/openai-gpt-5/") +
      eventItem("OpenAI launches GPT-5 image model", "https://techcrunch.com/2026/01/12/openai-gpt-5-image/") +
      "</channel></rss>");
    return response(emptyFeed(AI_FEEDS.find((feed) => feed.url === url)));
  }, now);
  const events = rows.filter((item) => item.kind === "event");
  assert.equal(events.length, 2);
  assert.equal(events.find((item) => item.sources.length === 2)?.sources.length, 2);
  assert(events.some((item) => item.title === "OpenAI launches GPT-5 image model"));
});

test("AI prioritizes concrete industry developments over commentary headlines", async () => {
  const now = Date.parse("2026-01-13T00:00:00Z");
  const rows = await fetchTrend("ai", async ({ url }) => {
    if (url.includes("daily_papers")) return { status: 200, json: [] };
    if (url === AI_FEEDS[1].url) return response("<rss><channel>" +
      eventItem("Why the AI industry is changing", "https://techcrunch.com/2026/01/12/why-ai/") +
      eventItem("OpenAI announces a new model release", "https://techcrunch.com/2026/01/12/model-release/") +
      "</channel></rss>");
    return response(emptyFeed(AI_FEEDS.find((feed) => feed.url === url)));
  }, now);
  assert.equal(rows[0].title, "OpenAI announces a new model release");
  assert.equal(rows[1].title, "Why the AI industry is changing");
});

test("AI ranks official product and science developments above broad feed noise", async () => {
  const now = Date.parse("2026-01-13T00:00:00Z");
  const broadStories = Array.from({ length: 8 }, (_, i) => eventItem("A new AI workflow for teams " + i,
    "https://techcrunch.com/2026/01/12/ai-workflow-" + i + "/"));
  const official = [
    eventItem("Introducing OpenAI Voyager", "https://openai.com/index/voyager", "2026-01-12T14:00:00Z")
      .replace("</item>", "<category>Release</category></item>"),
    eventItem("GPT-Ada helps physicists make progress on decades-old problems",
      "https://openai.com/index/gpt-ada-physics", "2026-01-12T06:00:00Z")
      .replace("</item>", "<category>Science</category></item>")
  ].join("");
  const rows = await fetchTrend("ai", async ({ url }) => {
    if (url.includes("daily_papers")) return { status: 200, json: [] };
    if (url === AI_FEEDS[1].url) return response("<rss><channel>" + broadStories.join("") + "</channel></rss>");
    if (url === AI_FEEDS.find((feed) => feed.name === "OpenAI").url) {
      return response("<rss><channel>" + official + "</channel></rss>");
    }
    return response(emptyFeed(AI_FEEDS.find((feed) => feed.url === url)));
  }, now);
  const events = rows.filter((item) => item.kind === "event");
  assert.equal(events[0].title, "Introducing OpenAI Voyager");
  assert(events.some((item) => item.title.startsWith("GPT-Ada helps physicists")));
  assert.equal(events.length, 8);
  assert.equal(rows.at(-1).kind, "event");
});

test("AI validates paper identifiers and caps event and paper sections independently", async () => {
  const bad = ["/bad", "https://other.example/path", "2613.1234", "2602.1234/extra", "2602.1234?track",
    "2602.1234\n", "2602.1234v0", 123, ["2602.1234"]].map(paper);
  const good = Array.from({ length: 118 }, (_, i) => paper("2512." + String(i + 1).padStart(5, "0")));
  const now = Date.parse("2026-01-13T00:00:00Z");
  const papers = await fetchTrend("ai", async ({ url }) => url.includes("daily_papers")
    ? ({ status: 200, json: [...bad, null, {}, ...good] })
    : response(emptyFeed(AI_FEEDS.find((feed) => feed.url === url))), now);
  assert.equal(papers.length, 2);
  assert.equal(papers[0].id, "2512.00001");
  assert.equal(papers.at(-1).id, "2512.00002");
  const many = Array.from({ length: 12 }, (_, i) => eventItem("Breakthrough story " + i,
    "https://techcrunch.com/2026/01/12/story-" + i + "/"));
  const mixed = await fetchTrend("ai", async ({ url }) => url.includes("daily_papers")
    ? ({ status: 200, json: good })
    : response(url === AI_FEEDS[1].url ? "<rss><channel>" + many.join("") + "</channel></rss>" :
      emptyFeed(AI_FEEDS.find((feed) => feed.url === url))), now);
  assert.equal(mixed.filter((item) => item.kind === "event").length, 8);
  assert.equal(mixed.filter((item) => item.kind === "paper").length, 2);
  const projects = await fetchTrend("github", async () => response(good.map((_, i) => project("/public/repo" + i)).join("")));
  assert.equal(projects.length, 100);
  assert.equal(projects.at(-1).id, "public/repo99");
});

test("AI events reject stale, malformed and off-domain links while one broken feed leaves other sources usable", async () => {
  const now = Date.parse("2026-01-13T00:00:00Z");
  const rss = [
    eventItem("Valid OpenAI announcement", "https://techcrunch.com/2026/01/12/valid/"),
    eventItem("Wrong host", "https://techcrunch.com.evil.example/2026/01/12/fake/"),
    eventItem("Plain HTTP", "http://techcrunch.com/2026/01/12/insecure/"),
    eventItem("Tracking URL", "https://techcrunch.com/2026/01/12/track/?utm_source=feed"),
    eventItem("Old report", "https://techcrunch.com/2026/01/01/old/", "2026-01-01T12:00:00Z")
  ].join("");
  const rows = await fetchTrend("ai", async ({ url }) => {
    if (url.includes("daily_papers")) return { status: 200, json: [] };
    if (url === AI_FEEDS[0].url) return response("<feed><entry>");
    if (url === AI_FEEDS[1].url) return response("<rss><channel>" + rss + "</channel></rss>");
    return response(emptyFeed(AI_FEEDS.find((feed) => feed.url === url)));
  }, now);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].title, "Valid OpenAI announcement");
  assert.equal(rows[0].url, "https://techcrunch.com/2026/01/12/valid/");
});

test("AI does not replace event coverage with papers when every news feed is unavailable", async () => {
  const now = Date.parse("2026-01-13T00:00:00Z");
  const rows = [paper("2601.01234"), paper("2601.05678")];
  await assert.rejects(fetchTrend("ai", async ({ url }) => {
    if (url.includes("daily_papers")) return response(JSON.stringify(rows));
    return { status: 503, text: "upstream unavailable" };
  }, now), /The Verge 请求失败 \(HTTP 503\)/);
});

test("HTML and XML responses never trigger Obsidian's throwing response.json getter", async () => {
  const now = Date.parse("2026-01-13T00:00:00Z");
  const obsidianResponse = (text) => ({
    status: 200,
    text,
    headers: { date: "Tue, 13 Jan 2026 00:00:00 GMT" },
    get json() { return JSON.parse(text); }
  });
  const repos = await fetchTrend("github", async () => obsidianResponse(project("/Org/Repo")));
  assert.equal(repos.length, 1);
  assert.equal(repos[0].id, "org/repo");
  const rows = await fetchTrend("ai", async ({ url }) => {
    if (url.includes("daily_papers")) return obsidianResponse(JSON.stringify([paper("2601.01234")]));
    if (url === AI_FEEDS[1].url) {
      return obsidianResponse('<?xml version="1.0"?><rss><channel>' +
        eventItem("OpenAI announces Voyager", "https://techcrunch.com/2026/01/12/voyager/") +
        "</channel></rss>");
    }
    return obsidianResponse('<?xml version="1.0"?>' + emptyFeed(AI_FEEDS.find((feed) => feed.url === url)));
  }, now);
  assert.deepEqual(rows.map((item) => item.kind), ["event", "paper"]);
  await assert.rejects(fetchTrend("github", async () => ({ status: 200 })),
    (err) => /数据格式异常/.test(err.deskMessage));
});

test("errors reject instead of overwriting the last successful snapshot with an empty list", async () => {
  let calls = 0;
  await assert.rejects(fetchTrend("https://example.org", () => { calls++; }), /未知/);
  assert.equal(calls, 0);
  for (const source of ["github", "ai"]) {
    for (const invalid of ["", "[]", "not JSON", '{"error":"upstream"}', "<html>sign in</html>"]) {
      await assert.rejects(fetchTrend(source, async () => response(invalid)), /数据格式|没有可用/);
    }
    await assert.rejects(fetchTrend(source, async () => response("x".repeat(4 * 1024 * 1024 + 1))), /过大/);
    await assert.rejects(fetchTrend(source, async () => ({ status: 429, text: "private" })), /HTTP 429/);
    await assert.rejects(fetchTrend(source, async () => { throw Error("private"); }),
      (err) => /暂时无法连接/.test(err.deskMessage) && !err.deskMessage.includes("private"));
  }
});

test("timed-out requests reject and clear the timer", async () => {
  const originalSet = global.setTimeout, originalClear = global.clearTimeout;
  let delay, cleared;
  try {
    global.setTimeout = (fn, ms) => { delay = ms; queueMicrotask(fn); return 123; };
    global.clearTimeout = (id) => { cleared = id; };
    await assert.rejects(fetchTrend("ai", () => new Promise(() => {})), /超时/);
    assert.equal(delay, 12000);
    assert.equal(cleared, 123);
  } finally {
    global.setTimeout = originalSet;
    global.clearTimeout = originalClear;
  }
});
