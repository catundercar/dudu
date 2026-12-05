// Run against the built project site. The optional evidence directory receives 2x PNGs.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright-core");
const http = require("node:http");
const serve = require("serve-handler");

const preview = path.resolve(process.argv[2]);
const evidence = process.argv[3];
const documents = [
  ["shared-domain-and-ui-system", "flowchart", 1],
  ["pm-orchestration-architecture", "sequence", 3],
  ["repo-discussion-sessions", "sequence", 2],
];

async function capture(page, name) {
  if (!evidence) return;
  await page.screenshot({ path: path.join(evidence, name + ".png"), animations: "disabled" });
}

async function assertLayout(page) {
  assert.ok(await page.evaluate(() =>
    document.documentElement.scrollWidth <= innerWidth && document.documentElement.clientWidth > 0
  ), "Page overflows the viewport");
}

async function openChapter(page, mobile, source) {
  const chapters = page.locator(".chapters");
  if (mobile && !await chapters.evaluate(el => el.open)) await chapters.locator(":scope > summary").click();
  const link = chapters.locator('[data-source="' + source + '"]');
  const group = link.locator("..");
  if (!await group.evaluate(el => el.open)) await group.locator("summary").click();
  await link.click();
  if (source.endsWith(".md")) {
    assert.equal(await chapters.locator("[aria-current]").getAttribute("data-source"), source);
  }
}

async function check(browser, home, mobile, errors) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 960 },
    deviceScaleFactor: 2, locale: mobile ? "zh-CN" : "en-US", colorScheme: mobile ? "dark" : "light"
  });
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(page.url() + " " + error.message));
  page.on("console", msg => { if (msg.type() === "error") { errors.push(msg.location().url + " " + msg.text()); console.error(errors.at(-1)); } });
  page.on("response", res => { if (res.status() >= 400) errors.push(res.status() + " " + res.url()); });
  try {
    await page.goto(home);
    await assertLayout(page);
    await capture(page, mobile ? "home-mobile" : "home-desktop");
    await page.getByRole("navigation").getByRole("link", { name: mobile ? "文档" : "Docs", exact: true }).click();
    const article = page.locator("article");
    assert.equal(await article.locator("h1").innerText(), "dudu guide");
    assert.ok(await article.locator(".alert").isVisible());
    assert.ok(await article.locator("table").count());
    assert.ok(await article.locator("pre code").count());
    await article.getByRole("link", { name: "Configuration", exact: true }).first().click();
    assert.ok(page.url().endsWith("#configuration"));
    if (mobile) {
      await page.evaluate(() => scrollTo(0, 0));
      await page.locator(".chapters > summary").click();
      await capture(page, "contents-mobile");
    }

    for (const [slug, type, count] of documents) {
      await openChapter(page, mobile, "docs/design/" + slug + ".md");
      const svgs = article.locator(".diagram svg");
      await svgs.nth(count - 1).waitFor({state: "visible"});
      assert.equal(await svgs.count(), count);
      assert.equal(await article.locator("pre:visible code.language-mermaid").count(), 0);
      const drawings = await svgs.evaluateAll(nodes => nodes.map(svg => ({
        kind: svg.getAttribute("aria-roledescription"),
        width: svg.getBoundingClientRect().width, height: svg.getBoundingClientRect().height,
        shapes: svg.querySelectorAll("path, rect, line").length,
        errors: svg.querySelectorAll(".error-icon, .error-text").length
      })));
      for (const graph of drawings) {
        assert.ok(graph.kind.toLowerCase().includes(type));
        assert.ok(graph.width > 100 && graph.height > 70 && graph.shapes > 3);
        assert.equal(graph.errors, 0);
      }
      await assertLayout(page);
      const themeReady = theme => page.waitForFunction(({theme, count}) =>
        document.querySelectorAll('.diagram[data-theme="' + theme + '"] svg').length === count,
        { theme, count });
      const graphColor = () => svgs.first().locator("rect").first().evaluate(rect => getComputedStyle(rect).fill);
      await themeReady(mobile ? "dark" : "light");
      const initialColor = await graphColor();
      await page.emulateMedia({ colorScheme: mobile ? "light" : "dark" });
      await themeReady(mobile ? "light" : "dark");
      assert.notEqual(await graphColor(), initialColor);
      await page.locator("button.theme").click();
      await themeReady("light");
      await page.locator("button.theme").click();
      await themeReady("dark");
      await page.locator("button.theme").click();
      await page.emulateMedia({ colorScheme: mobile ? "dark" : "light" });
      await themeReady(mobile ? "dark" : "light");
      if (slug === "shared-domain-and-ui-system") {
        assert.ok(await article.locator('input[type="checkbox"]:checked').count());
        assert.equal(await article.locator(".toc li").count(), await article.locator("h2").count());
      }
      if (slug === (mobile ? "pm-orchestration-architecture" : "shared-domain-and-ui-system")) {
        const figure = mobile ? page.locator(".diagram").nth(1) : page.locator(".diagram").first();
        await figure.evaluate(el => el.scrollIntoView({block: "center"}));
        await page.waitForFunction(el => {
          const rect = el.getBoundingClientRect();
          return rect.top >= 60 && rect.bottom <= innerHeight;
        }, await figure.elementHandle());
        await capture(page, mobile ? "sequence-mobile-dark" : "flowchart-desktop-light");
        await figure.getByRole("button").click();
        assert.equal(await figure.getByRole("button").getAttribute("aria-pressed"), "true");
        await assertLayout(page);
      }
      console.log((mobile ? "Mobile" : "Desktop") + " · " + slug + " · " + count + " SVG");
    }
    const entries = await page.locator(".chapters-list a").evaluateAll(links =>
      links.map(a => ({href: a.href, source: a.dataset.source})));
    let diagrams = 0;
    const idsByPage = new Map();
    const fragments = [];
    for (const {href, source} of entries) {
      await openChapter(page, mobile, source);
      assert.equal(page.url(), href);
      if (source.endsWith(".html")) {
        assert.ok(await page.title(), source);
        await page.goBack();
        continue;
      }
      assert.equal(await article.getAttribute("data-source"), source);
      const links = await article.evaluate(el => ({
        ids: [...el.querySelectorAll("[id]")].map(node => node.id),
        hrefs: [...el.querySelectorAll("a[href]")].map(node => node.href)
      }));
      idsByPage.set(href, new Set(links.ids));
      for (const target of links.hrefs) {
        const url = new URL(target);
        if (!url.hash || url.origin !== new URL(home).origin) continue;
        fragments.push([source, url.origin + url.pathname, decodeURIComponent(url.hash.slice(1))]);
      }
      assert.ok(await article.locator("h1").count(), source);
      assert.ok((await article.innerText()).trim().length > 60, source);
      const count = await article.locator("pre code.language-mermaid").count();
      if (count) {
        await page.waitForFunction(n => document.querySelectorAll(".diagram svg").length === n, count);
        assert.equal(await article.locator("svg .error-icon, svg .error-text").count(), 0, source);
        diagrams += count;
      }
      await assertLayout(page);
      if (source.endsWith("/cross-model-advisor.md")) {
        const figure = article.locator(".diagram").first();
        await figure.evaluate(el => el.scrollIntoView({block: "center"}));
        await capture(page, mobile ? "advisor-mobile-dark" : "advisor-desktop-light");
      }
    }
    for (const [source, target, id] of fragments) {
      assert.ok(idsByPage.get(target)?.has(id), source + " links to missing heading " + id);
    }
    console.log(entries.length + " catalog entries, " + diagrams + " diagrams");
    // Follow a relative Markdown link in the original design to another hosted chapter.
    await openChapter(page, mobile, "docs/design/pm-orchestration-architecture.md");
    await article.getByRole("link", { name: "讨论与立项设计" }).click();
    assert.ok(page.url().endsWith("/design/repo-discussion-sessions.html"));
    await article.locator(".toc summary").click();
    await article.locator(".toc a").first().click();
    const id = decodeURIComponent(new URL(page.url()).hash.slice(1));
    assert.ok(id.includes("现有能力"));
    await page.reload();
    await page.waitForFunction(id => Math.abs(document.getElementById(id).getBoundingClientRect().top) < 150, id);
  } finally {
    await context.close();
  }
}

(async () => {
  if (evidence) await fs.mkdir(evidence, { recursive: true });
  // Match Pages video delivery (including byte ranges) on an isolated loopback port.
  const server = http.createServer((req, res) => {
    if (req.url.endsWith("/")) req.url += "index.html";
    return serve(req, res, { public: preview, cleanUrls: false, directoryListing: false });
  });
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "localhost", resolve));
  const address = server.address();
  const host = address.family === "IPv6" ? "[" + address.address + "]" : address.address;
  const home = "http://" + host + ":" + address.port + "/dudu/";
  let browser;
  const errors = [];
  try {
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE });
    console.log(await browser.version());
    await check(browser, home, false, errors);
    await check(browser, home, true, errors);
    assert.deepEqual(errors, []);
    console.log("No console errors, page errors or HTTP errors.");
  } finally {
    await browser?.close();
    server.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
