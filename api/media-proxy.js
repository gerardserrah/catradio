import { Readable } from "node:stream";

const ALLOWED_HOST_SUFFIXES = [
  ".ccma.cat",
  ".3cat.cat",
  ".3catvideos.cat",
  ".catradio.cat",
  ".akamaized.net",
  ".edgesuite.net"
];

function isAllowedUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "https:" && u.protocol !== "http:") return false;
    const host = u.hostname.toLowerCase();
    return ALLOWED_HOST_SUFFIXES.some((s) => host === s.slice(1) || host.endsWith(s));
  } catch {
    return false;
  }
}

export default async function handler(req, res) {
  if (req.method === "OPTIONS") {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Range");
    return res.status(204).end();
  }

  const targetUrl = String(req.query.url || "");
  if (!targetUrl || !isAllowedUrl(targetUrl)) {
    return res.status(400).json({ error: "Invalid or disallowed media URL" });
  }

  try {
    const headers = {
      "Referer": "https://www.3cat.cat/",
      "Origin": "https://www.3cat.cat",
      "User-Agent": "Mozilla/5.0"
    };
    if (req.headers.range) {
      headers["Range"] = req.headers.range;
    }

    const upstream = await fetch(targetUrl, { headers });
    res.status(upstream.status);
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges, Content-Type");

    for (const h of ["content-type", "content-length", "content-range", "accept-ranges", "cache-control"]) {
      const val = upstream.headers.get(h);
      if (val) res.setHeader(h, val);
    }

    if (req.method === "HEAD" || !upstream.body) {
      return res.end();
    }

    const nodeStream = Readable.fromWeb(upstream.body);
    nodeStream.on("error", () => {
      if (!res.writableEnded) res.end();
    });
    nodeStream.pipe(res);
  } catch (err) {
    if (!res.headersSent) {
      return res.status(502).json({ error: err?.message || "Proxy error" });
    }
    res.end();
  }
}
