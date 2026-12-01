// Talls a la carta, Sons del dia i cercador: proxy i normalització de les APIs oficials de 3Cat
const EMISSORES = new Set(["PUC_CR", "PUC_CI", "PUC_ICAT", "PUC_CM"]);
const DOMINI_TO_EMISSORA = {
  PUCR: "PUC_CR",
  PUCI: "PUC_CI",
  PUCM: "PUC_CM",
  PUICAT: "PUC_ICAT",
  ICAT: "PUC_ICAT"
};
const AUDIO_BASE = "https://audios.3catvideos.cat/multimedia/";
const FETCH_HEADERS = { "User-Agent": "Mozilla/5.0", "Referer": "https://www.3cat.cat/" };

function parseCcmaDate(str) {
  // "29/11/2026 13:30:00" (hora de Catalunya)
  const m = String(str || "").match(/^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  return `${m[3]}-${m[2]}-${m[1]}T${m[4]}:${m[5]}:${m[6] || "00"}`;
}

function durationToSeconds(str) {
  const parts = String(str || "").split(":").map((n) => parseInt(n, 10) || 0);
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return 0;
}

function decodeHtmlEntities(str) {
  return String(str || "")
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

function pickImage(images, mida) {
  const list = Array.isArray(images) ? images : [];
  const own = list.filter((i) => !i.tipologia || i.tipologia === "WCR_AUDIO");
  return (own.find((i) => i.mida === mida) || own[0] || list.find((i) => i.tipologia === "WCR_PROGRAMA" && i.mida === mida) || list[0] || {}).text || null;
}

function pickProgramSquare(images) {
  const list = Array.isArray(images) ? images : [];
  const sq = list.find((i) => i.tipologia === "WCR_PROGRAMA" && /^(\d+)x\1$/.test(i.mida || "") && !/logo/i.test(i.titol || ""));
  return sq ? sq.text : null;
}

async function resolveAudioById(id) {
  const r = await fetch(`https://dinamics.3cat.cat/pvideo/media.jsp?media=audio&idint=${encodeURIComponent(id)}`, {
    headers: FETCH_HEADERS
  });
  const j = await r.json();
  const info = j?.informacio || {};
  const mp3 = j?.media?.url || null;
  return {
    id: Number(id) || id,
    titol: info.titol || "",
    entradeta: info.descripcio || "",
    programa: info.programa || "Catalunya Ràdio",
    emissora: EMISSORES.has(info.emissora) ? info.emissora : "PUC_CR",
    data: info.data_emissio?.utc || null,
    durada: info.durada?.milisegons ? Math.round(info.durada.milisegons / 1000) : 0,
    imatge: j?.imatges?.url || j?.keyframes?.[0]?.url || null,
    miniatura: j?.imatges?.url || null,
    mp3
  };
}

async function handleSonsDelDia(res) {
  const htmlResp = await fetch("https://www.3cat.cat/catradio/", { headers: FETCH_HEADERS });
  const html = await htmlResp.text();
  const idx = html.toLowerCase().indexOf("sons del dia");
  if (idx === -1) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cache-Control", "s-maxage=120, stale-while-revalidate=300");
    return res.status(200).json({ items: [] });
  }

  const sectionStart = html.lastIndexOf("<section", idx);
  const sectionEnd = html.indexOf("</section>", idx);
  const section = html.slice(sectionStart, sectionEnd + 10);
  const slides = [...section.matchAll(/<div class="swiper-slide"[\s\S]*?<\/a><\/div>/g)];

  const rawSlides = slides.map((m) => {
    const s = m[0];
    const href = s.match(/href="([^"]+)"/)?.[1] || "";
    const id = href.match(/\/audio\/(\d+)/)?.[1] || s.match(/data-idint="(\d+)"/)?.[1];
    const titol = decodeHtmlEntities(s.match(/title="([^"]+)"/)?.[1] || "");
    const durStr = s.match(/class="duration"[^>]*>\s*([0-9:]+)/)?.[1] || "";
    const srcsetMatch = s.match(/srcset\s*=\s*"([\s\S]*?)"/)?.[1] || "";
    const verticalFromSet =
      srcsetMatch.match(/(https:\/\/img\.3cat\.cat\/[^\s,]+_327x479\.[a-z]+)/i)?.[1] ||
      srcsetMatch.match(/(https:\/\/img\.3cat\.cat\/[^\s,]+_300x440\.[a-z]+)/i)?.[1] ||
      srcsetMatch.match(/(https:\/\/img\.3cat\.cat\/[^\s,]+)/i)?.[1];
    const vertical = verticalFromSet || s.match(/src="(https:\/\/img\.3cat\.cat\/[^"]+)"/)?.[1] || null;
    return { id, titol, durada: durationToSeconds(durStr), vertical };
  }).filter((x) => x.id && x.vertical);

  const resolved = await Promise.allSettled(
    rawSlides.map(async (slide) => {
      const data = await resolveAudioById(slide.id);
      if (!data.mp3) return null;
      return {
        ...data,
        titol: data.titol || slide.titol,
        durada: data.durada || slide.durada,
        vertical: slide.vertical,
        imatge: data.imatge || slide.vertical,
        miniatura: data.miniatura || slide.vertical
      };
    })
  );

  const items = resolved
    .filter((r) => r.status === "fulfilled" && r.value)
    .map((r) => r.value);

  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Cache-Control", "s-maxage=180, stale-while-revalidate=600");
  return res.status(200).json({ items });
}

async function handleSearch(req, res) {
  const q = String(req.query.q || "").trim();
  const pagina = Math.max(1, Math.min(30, parseInt(req.query.pagina, 10) || 1));
  if (!q) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    return res.status(200).json({ q: "", pagina: 1, totalPagines: 1, items: [] });
  }

  const target = `https://api.3cat.cat/cercador/tot?_format=json&text=${encodeURIComponent(q)}&tipologia=WCR_AUDIO_MM&items_pagina=25&pagina=${pagina}&version=2.0`;
  const response = await fetch(target, { headers: FETCH_HEADERS });
  const data = await response.json();
  const raw = data?.resposta?.items?.item || [];

  const items = raw.map((x) => {
    const prog = x?.programes_radio?.[0] || x?.programes?.programa?.[0] || {};
    const domini = String(prog.domini || "").toUpperCase();
    const emissora = DOMINI_TO_EMISSORA[domini] || "PUC_CR";
    const images = Array.isArray(x.imatges) ? x.imatges : (x?.imatges?.imatge || prog.imatges || []);
    return {
      id: x.id,
      titol: x.titol || x.permatitle || "",
      entradeta: x.entradeta || "",
      programa: prog.desc || prog.titol || "Catalunya Ràdio",
      emissora,
      data: parseCcmaDate(x.data_publicacio),
      durada: durationToSeconds(x.durada),
      imatge: pickImage(images, "670x378"),
      miniatura: pickImage(images, "326x184") || pickImage(images, "670x378"),
      quadrada: pickProgramSquare(prog.imatges || images),
      mp3: null
    };
  }).filter((i) => i.id && i.titol);

  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=180");
  return res.status(200).json({
    q,
    pagina,
    totalPagines: data?.resposta?.paginacio?.total_pagines || 1,
    totalItems: data?.resposta?.paginacio?.total_items || items.length,
    items
  });
}

export default async function handler(req, res) {
  try {
    if (req.query.mode === "sons") {
      return await handleSonsDelDia(res);
    }

    if (req.query.mode === "search") {
      return await handleSearch(req, res);
    }

    if (req.query.mode === "resolve") {
      const id = String(req.query.id || "").trim();
      if (!id) return res.status(400).json({ error: "Missing id" });
      const resolved = await resolveAudioById(id);
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=600");
      return res.status(200).json(resolved);
    }

    const emissora = EMISSORES.has(req.query.emissora) ? req.query.emissora : "PUC_CR";
    const pagina = Math.max(1, Math.min(50, parseInt(req.query.pagina, 10) || 1));
    const target = `https://api.3cat.cat/audios?emissora=${emissora}&tipus_audio=CRTATALL,CRTASEC&items_pagina=30&pagina=${pagina}`;

    const response = await fetch(target, { headers: FETCH_HEADERS });
    const data = await response.json();
    const raw = data?.resposta?.items?.item || [];
    const items = raw.map((x) => {
      const audioPath = x?.audios?.audio?.[0]?.text;
      const images = x?.imatges?.imatge;
      return {
        id: x.id,
        titol: x.titol || x.permatitle || "",
        entradeta: x.entradeta || "",
        programa: x?.programes?.programa?.[0]?.desc || x?.programes?.programa?.[0]?.titol || "",
        emissora,
        data: parseCcmaDate(x.data_publicacio),
        durada: durationToSeconds(x.durada),
        imatge: pickImage(images, "670x378"),
        miniatura: pickImage(images, "326x184"),
        quadrada: pickProgramSquare(images),
        mp3: audioPath ? AUDIO_BASE + audioPath.replace(/^\/+/, "") : null
      };
    }).filter((i) => i.mp3);

    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cache-Control", "s-maxage=120, stale-while-revalidate=300");
    return res.status(200).json({
      emissora,
      pagina,
      totalPagines: data?.resposta?.paginacio?.total_pagines || 1,
      items
    });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
}
