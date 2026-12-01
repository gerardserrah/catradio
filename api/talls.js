// Talls a la carta i Sons del dia: proxy i normalització de les APIs oficials de 3Cat
const EMISSORES = new Set(["PUC_CR", "PUC_CI", "PUC_ICAT", "PUC_CM"]);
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
  const own = list.filter((i) => i.tipologia === "WCR_AUDIO");
  return (own.find((i) => i.mida === mida) || own[0] || list.find((i) => i.tipologia === "WCR_PROGRAMA" && i.mida === mida) || {}).text || null;
}

function pickProgramSquare(images) {
  const list = Array.isArray(images) ? images : [];
  const sq = list.find((i) => i.tipologia === "WCR_PROGRAMA" && /^(\d+)x\1$/.test(i.mida || "") && !/logo/i.test(i.titol || ""));
  return sq ? sq.text : null;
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
      const r = await fetch(`https://dinamics.3cat.cat/pvideo/media.jsp?media=audio&idint=${encodeURIComponent(slide.id)}`, {
        headers: FETCH_HEADERS
      });
      const j = await r.json();
      const info = j?.informacio || {};
      const mp3 = j?.media?.url || null;
      if (!mp3) return null;
      return {
        id: Number(slide.id) || slide.id,
        titol: info.titol || slide.titol,
        entradeta: info.descripcio || "",
        programa: info.programa || "Catalunya Ràdio",
        emissora: EMISSORES.has(info.emissora) ? info.emissora : "PUC_CR",
        data: info.data_emissio?.utc || null,
        durada: info.durada?.milisegons ? Math.round(info.durada.milisegons / 1000) : slide.durada,
        vertical: slide.vertical,
        imatge: j?.imatges?.url || j?.keyframes?.[0]?.url || slide.vertical,
        miniatura: j?.imatges?.url || slide.vertical,
        mp3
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

export default async function handler(req, res) {
  try {
    if (req.query.mode === "sons") {
      return await handleSonsDelDia(res);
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
