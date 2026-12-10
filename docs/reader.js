const article = document.querySelector("article");
const zh = document.documentElement.dataset.ui === "zh";
const chapters = document.querySelector(".chapters");
const narrow = matchMedia("(max-width: 740px)");
function fitChapters() { chapters.open = !narrow.matches; }
fitChapters();
narrow.addEventListener("change", fitChapters);

// Resolve author links against the Markdown file's location in the repository.
const repository = "https://github.com/catundercar/dudu-mod/blob/main/";
const sources = new Map([...chapters.querySelectorAll("a[data-source]")].map(
  link => [new URL(link.dataset.source, repository).pathname, link.href]
));
for (const link of article.querySelectorAll("a[href]")) {
  const href = link.getAttribute("href");
  if (/^(?:#|\/|[\w+.-]+:)/.test(href)) continue;
  const target = new URL(href, repository + article.dataset.source);
  link.href = sources.has(target.pathname)
    ? sources.get(target.pathname) + target.search + target.hash
    : target.href;
}

const headings = article.querySelectorAll("h1, h2, h3, h4, h5, h6");
const contents = document.createElement("ul");
const ids = new Set();
for (const heading of headings) {
  const title = heading.textContent;
  const base = title.toLowerCase().replace(/[^\p{L}\p{M}\p{N}_ -]/gu, "").replace(/ /g, "-");
  let id = base || "section";
  for (let i = 1; ids.has(id); i++) id = base + "-" + i;
  ids.add(id);
  heading.id = id;
  if (heading.tagName === "H1") continue;
  const link = document.createElement("a");
  link.href = "#" + id;
  if (heading.tagName === "H2") {
    link.textContent = title;
    contents.appendChild(document.createElement("li")).appendChild(link.cloneNode(true));
  }
  link.className = "permalink";
  link.textContent = "#";
  link.setAttribute("aria-label", title);
  heading.append(link);
}
const marker = [...article.children].find(el => el.textContent.trim() === "[TOC]");
if (marker) {
  const toc = document.createElement("details");
  toc.className = "toc";
  toc.appendChild(document.createElement("summary")).textContent = zh ? "本页目录" : "On this page";
  toc.append(contents);
  marker.replaceWith(toc);
}

for (const quote of article.querySelectorAll("blockquote > p:first-child")) {
  const first = quote.firstChild;
  if (first?.nodeType !== Node.TEXT_NODE) continue;
  const alert = first.data.match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:\s+|$)/);
  if (!alert) continue;
  first.data = first.data.slice(alert[0].length);
  const label = document.createElement("strong");
  label.textContent = alert[1][0] + alert[1].slice(1).toLowerCase();
  quote.prepend(label);
  quote.parentElement.classList.add("alert");
  quote.parentElement.dataset.alert = alert[1].toLowerCase();
}

// The Pages GFM renderer leaves task markers in list-item text.
for (const item of article.querySelectorAll("li")) {
  const first = (item.firstElementChild?.tagName === "P" ? item.firstElementChild : item).firstChild;
  if (first?.nodeType !== Node.TEXT_NODE) continue;
  const task = first.data.match(/^\[([ xX])\] /);
  if (!task) continue;
  const box = document.createElement("input");
  box.type = "checkbox";
  box.checked = task[1].toLowerCase() === "x";
  box.disabled = true;
  box.setAttribute("aria-label", box.checked ? "Completed" : "Open");
  first.data = first.data.slice(3);
  first.before(box);
  item.style.listStyle = "none";
}

for (const table of article.querySelectorAll("table")) {
  const scroll = document.createElement("div");
  scroll.className = "table-scroll";
  table.before(scroll);
  scroll.append(table);
}

const graphs = [...article.querySelectorAll("pre > code.language-mermaid")];
if (graphs.length) {
  const script = document.createElement("script");
  script.src = "https://cdn.jsdelivr.net/npm/mermaid@11.17.2/dist/mermaid.min.js";
  script.integrity = "sha384-EOXBFmc3gx5mb+vn0vPvvGqACToJD24hhacX5Yx+8NUUQrHIle/Qi5Bg9o3zKwW2";
  script.crossOrigin = "anonymous";
  script.onload = () => drawDiagrams(graphs);
  script.onerror = () => graphs.forEach(showDiagramSource);
  document.head.append(script);
}

function showDiagramSource(block) {
  if (block.parentElement.previousElementSibling?.classList.contains("diagram-error")) return;
  const message = document.createElement("p");
  message.className = "diagram-error";
  message.textContent = zh ? "图表未能加载，以下为 Mermaid 源码。" : "Diagram unavailable. Mermaid source follows.";
  block.parentElement.before(message);
  block.parentElement.hidden = false;
}

function drawDiagrams(blocks) {
  const figures = blocks.map(block => {
    const pre = block.parentElement;
    const figure = document.createElement("figure");
    figure.className = "diagram";
    figure.hidden = true;
    const viewport = document.createElement("div");
    viewport.className = "diagram-view";
    const zoom = document.createElement("button");
    zoom.type = "button";
    zoom.textContent = zh ? "实际大小" : "Actual size";
    zoom.setAttribute("aria-pressed", "false");
    zoom.onclick = () => {
      const expanded = viewport.toggleAttribute("data-zoom");
      zoom.setAttribute("aria-pressed", String(expanded));
    };
    figure.append(zoom, viewport);
    pre.after(figure);
    return { block, pre, figure, viewport };
  });
  const media = matchMedia("(prefers-color-scheme: dark)");
  const dark = () => (document.documentElement.dataset.theme || (media.matches ? "dark" : "light")) === "dark";
  let previous;
  let rendering = false;
  let version = 0;
  async function refresh() {
    if (rendering) return;
    rendering = true;
    try {
      while (previous !== dark()) {
        previous = dark();
        mermaid.initialize({
          startOnLoad: false, securityLevel: "strict", theme: previous ? "dark" : "neutral",
          fontFamily: "system-ui, sans-serif", suppressErrorRendering: true
        });
        for (const { block, pre, figure, viewport } of figures) {
          let result;
          try {
            result = await mermaid.render("diagram-" + (++version), block.textContent);
          } catch (error) {
            console.error("Mermaid render failed", error);
            figure.hidden = true;
            showDiagramSource(block);
            continue;
          }
          if (pre.previousElementSibling?.classList.contains("diagram-error")) pre.previousElementSibling.remove();
          viewport.innerHTML = result.svg;
          const svg = viewport.querySelector("svg");
          viewport.style.setProperty("--diagram-width", svg.viewBox.baseVal.width + "px");
          figure.dataset.theme = previous ? "dark" : "light";
          figure.hidden = false;
          pre.hidden = true;
        }
      }
    } finally {
      rendering = false;
    }
  }
  new MutationObserver(refresh).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  media.addEventListener("change", refresh);
  refresh();
}
