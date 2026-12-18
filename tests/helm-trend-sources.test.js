const test = require("node:test");
const assert = require("node:assert/strict");
const { fetchTrend } = require("../src/helm-trend-sources.js");

const response = (text) => ({ status: 200, text });
const project = (href) => '<article class="Box-row"><h2><a href="' + href + '">link</a></h2></article>';
const paper = (id) => ({ paper: { id, title: "Heading " + id, summary: "Abstract" } });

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

test("AI uses the official trending order, full abstracts and author lists, not the daily submission date", async () => {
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
  const rows = await fetchTrend("ai", async (options) => {
    assert.deepEqual(options, {
      url: "https://huggingface.co/api/daily_papers?sort=trending", method: "GET",
      headers: { Accept: "application/json", "Accept-Language": "en" }, throw: false
    });
    return response(JSON.stringify(items));
  });
  assert.deepEqual(rows.map((item) => item.id), ["2601.01234", "2306.0010v2"]);
  assert.equal(rows[0].url, "https://huggingface.co/papers/2601.01234");
  assert.equal(rows[0].title, "Example paper");
  assert.equal(rows[0].summary, summary);
  assert.equal(rows[0].meta, "#1 · 0 赞 · 2026-01-12 · " + authors.map((a) => a.name).join("、"));
  assert.equal(rows[1].summary, "Complete.");
  assert.equal(rows[1].meta, "#2 · 990 赞");
  assert(rows.every((item) => Object.values(item).every((value) => typeof value === "string")));
});

test("AI builds links only from valid paper identifiers and both sources cap results", async () => {
  const bad = ["/bad", "https://other.example/path", "2613.1234", "2602.1234/extra", "2602.1234?track",
    "2602.1234\n", "2602.1234v0", 123, ["2602.1234"]].map(paper);
  const good = Array.from({ length: 118 }, (_, i) => paper("2512." + String(i + 1).padStart(5, "0")));
  const papers = await fetchTrend("ai", async () => ({ status: 200, json: [...bad, null, {}, ...good] }));
  assert.equal(papers.length, 100);
  assert.equal(papers[0].id, "2512.00001");
  assert.equal(papers.at(-1).id, "2512.00100");
  const projects = await fetchTrend("github", async () => response(good.map((_, i) => project("/public/repo" + i)).join("")));
  assert.equal(projects.length, 100);
  assert.equal(projects.at(-1).id, "public/repo99");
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
