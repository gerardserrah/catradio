import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PROD_HTML = path.join(ROOT, "index.html");
const DEV_DIR = path.join(ROOT, "dev");
const DEV_HTML = path.join(DEV_DIR, "index.html");
const PROD_SW = path.join(ROOT, "sw.js");
const DEV_SW = path.join(DEV_DIR, "sw.js");
const PROD_MANIFEST = path.join(ROOT, "manifest.json");
const DEV_MANIFEST = path.join(DEV_DIR, "manifest.json");
const API_DIR = path.join(ROOT, "api");
const DEV_API_DIR = path.join(API_DIR, "dev");

function detectEol(text) {
  return text.includes("\r\n") ? "\r\n" : "\n";
}

function replaceExactOnce(text, search, replacement, label) {
  const parts = text.split(search);
  if (parts.length !== 2) {
    throw new Error(`Expected exactly 1 match for "${label}" (${parts.length - 1} found)`);
  }
  return parts[0] + replacement + parts[1];
}

function replaceRegexOnce(text, regex, replacer, label) {
  const matches = text.match(regex);
  const count = matches ? matches.length : 0;
  if (count !== 1) {
    throw new Error(`Expected exactly 1 match for ${label} (${count} found)`);
  }
  return text.replace(regex, replacer);
}

function listTopLevelJsFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".js"))
    .map((entry) => entry.name)
    .sort();
}

function toDevHtml(prodHtml) {
  const eol = detectEol(prodHtml);
  let out = prodHtml.replace(/(["'`])\/api\//g, "$1/api/dev/");
  out = replaceExactOnce(out, 'href="/manifest.json"', 'href="/dev/manifest.json"', 'href="/manifest.json"');
  out = replaceExactOnce(out, 'register("/sw.js")', 'register("/dev/sw.js", { scope: "/dev/" })', 'register("/sw.js")');
  out = replaceExactOnce(out, "<title>CatRàdio Directe</title>", "<title>CatRàdio DEV</title>", "<title>CatRàdio Directe</title>");

  const headDevBlock = [
    "<!-- DEV-ONLY:START -->",
    '<script>if (location.pathname === "/dev") location.replace("/dev/" + location.search + location.hash);</script>',
    "<style>.dev-badge{position:fixed;top:calc(env(safe-area-inset-top,0px) + 2px);right:8px;z-index:99999;padding:1px 7px;border-radius:999px;background:#ff3b30;color:#fff;font:700 9.5px/1.5 -apple-system,system-ui,sans-serif;letter-spacing:.08em;pointer-events:none;opacity:.88}</style>",
    "<!-- DEV-ONLY:END -->"
  ].join(eol);

  out = replaceRegexOnce(out, /<head(?:\s+[^>]*)?>/g, (m) => m + eol + headDevBlock, "<head>");
  out = replaceRegexOnce(
    out,
    /<body(?:\s+[^>]*)?>/g,
    (m) => m + eol + '<!-- DEV-ONLY:START --><div class="dev-badge">DEV</div><!-- DEV-ONLY:END -->',
    "<body>"
  );
  return out;
}

function toProdHtml(devHtml) {
  let out = devHtml.replace(/<!-- DEV-ONLY:START -->[\s\S]*?<!-- DEV-ONLY:END -->(\r?\n)?/g, "");
  out = out.replace(/(["'`])\/api\/dev\//g, "$1/api/");
  out = replaceExactOnce(out, 'href="/dev/manifest.json"', 'href="/manifest.json"', 'href="/dev/manifest.json"');
  out = replaceExactOnce(out, 'register("/dev/sw.js", { scope: "/dev/" })', 'register("/sw.js")', 'register("/dev/sw.js", { scope: "/dev/" })');
  out = replaceExactOnce(out, "<title>CatRàdio DEV</title>", "<title>CatRàdio Directe</title>", "<title>CatRàdio DEV</title>");
  return out;
}

function assertCleanProdHtml(html) {
  const forbidden = ["/api/dev/", "DEV-ONLY", "/dev/sw.js", "/dev/manifest.json", "dev-badge"];
  for (const token of forbidden) {
    if (html.includes(token)) {
      throw new Error(`Safety check failed: promoted index.html still contains "${token}"`);
    }
  }
}

function runInit() {
  const prodHtml = fs.readFileSync(PROD_HTML, "utf8");
  const devHtml = toDevHtml(prodHtml);
  fs.mkdirSync(DEV_DIR, { recursive: true });
  fs.writeFileSync(DEV_HTML, devHtml, "utf8");

  fs.copyFileSync(PROD_SW, DEV_SW);

  const rootManifestText = fs.readFileSync(PROD_MANIFEST, "utf8");
  const rootManifest = JSON.parse(rootManifestText);
  const devManifest = {
    ...rootManifest,
    name: "CatRàdio DEV",
    short_name: "CatRàdio DEV",
    start_url: "/dev/",
    scope: "/dev/",
    id: "/dev/"
  };
  const manifestEol = detectEol(rootManifestText);
  fs.writeFileSync(DEV_MANIFEST, JSON.stringify(devManifest, null, 2).replace(/\n/g, manifestEol) + manifestEol, "utf8");

  const apiFiles = listTopLevelJsFiles(API_DIR);
  fs.mkdirSync(DEV_API_DIR, { recursive: true });
  for (const existing of listTopLevelJsFiles(DEV_API_DIR)) {
    if (!apiFiles.includes(existing)) {
      fs.unlinkSync(path.join(DEV_API_DIR, existing));
    }
  }
  for (const file of apiFiles) {
    fs.copyFileSync(path.join(API_DIR, file), path.join(DEV_API_DIR, file));
  }

  console.log(`Initialized /dev from prod:`);
  console.log(`- dev/index.html`);
  console.log(`- dev/sw.js`);
  console.log(`- dev/manifest.json`);
  console.log(`- api/dev/*.js (${apiFiles.join(", ")})`);
}

function runPromote() {
  const devHtml = fs.readFileSync(DEV_HTML, "utf8");
  const prodHtml = toProdHtml(devHtml);
  assertCleanProdHtml(prodHtml);

  fs.writeFileSync(PROD_HTML, prodHtml, "utf8");
  fs.copyFileSync(DEV_SW, PROD_SW);

  const devApiFiles = listTopLevelJsFiles(DEV_API_DIR);
  for (const file of devApiFiles) {
    fs.copyFileSync(path.join(DEV_API_DIR, file), path.join(API_DIR, file));
  }

  console.log(`Promoted /dev -> prod:`);
  console.log(`- index.html`);
  console.log(`- sw.js`);
  console.log(`- api/*.js (${devApiFiles.join(", ")})`);
}

function runCheck() {
  const diffs = [];
  if (!fs.existsSync(DEV_HTML)) {
    diffs.push("dev/index.html (missing)");
  } else {
    const devHtml = fs.readFileSync(DEV_HTML, "utf8");
    const expectedProdHtml = toProdHtml(devHtml);
    const actualProdHtml = fs.readFileSync(PROD_HTML, "utf8");
    if (expectedProdHtml !== actualProdHtml) {
      diffs.push("index.html");
    }
  }

  if (!fs.existsSync(DEV_SW) || fs.readFileSync(DEV_SW, "utf8") !== fs.readFileSync(PROD_SW, "utf8")) {
    diffs.push("sw.js");
  }

  const prodApis = listTopLevelJsFiles(API_DIR);
  const devApis = listTopLevelJsFiles(DEV_API_DIR);
  const allApis = Array.from(new Set([...prodApis, ...devApis])).sort();
  for (const file of allApis) {
    const p = path.join(API_DIR, file);
    const d = path.join(DEV_API_DIR, file);
    if (!fs.existsSync(p) || !fs.existsSync(d) || fs.readFileSync(p, "utf8") !== fs.readFileSync(d, "utf8")) {
      diffs.push(`api/${file}`);
    }
  }

  if (diffs.length === 0) {
    console.log("IDENTICAL");
  } else {
    console.log("DIFFERENT:");
    for (const f of diffs) console.log(`- ${f}`);
  }
}

const cmd = process.argv[2];
try {
  if (cmd === "init") {
    runInit();
  } else if (cmd === "promote") {
    runPromote();
  } else if (cmd === "check") {
    runCheck();
  } else {
    console.error("Usage: node scripts/devsync.mjs <init|promote|check>");
    process.exit(1);
  }
} catch (err) {
  console.error("Error:", err.message || err);
  process.exit(1);
}
