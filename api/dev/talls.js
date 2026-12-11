// Talls a la carta, Sons del dia, rànquing de programes (mes-top) i cercador complet (programes sencers + talls)
const EMISSORES = new Set(["PUC_CR", "PUC_CI", "PUC_ICAT", "PUC_CM"]);
const DOMINI_TO_EMISSORA = {
  PUCR: "PUC_CR",
  PUCI: "PUC_CI",
  PUCM: "PUC_CM",
  PUIC: "PUC_ICAT",
  PUICAT: "PUC_ICAT",
  ICAT: "PUC_ICAT"
};
// Programes de ràdio els vídeos dels quals es publiquen sota un programatv_id diferent a 3Cat
const RADIO_TO_TV_VIDEO_PROGRAM = {
  "1734": "63616" // Tot costa (ràdio 1734 -> TV/3Cat 63616)
};
const TV_VIDEO_TO_RADIO_PROGRAM = Object.fromEntries(
  Object.entries(RADIO_TO_TV_VIDEO_PROGRAM).map(([radioId, tvId]) => [tvId, radioId])
);
function buildVideosProgramParam(programaId) {
  const tvId = RADIO_TO_TV_VIDEO_PROGRAM[String(programaId)];
  return tvId
    ? `programatv_id=${encodeURIComponent(tvId)}`
    : `programaradio_id=${encodeURIComponent(programaId)}`;
}
const AUDIO_BASE = "https://audios.3catvideos.cat/multimedia/";
const FETCH_HEADERS = { "User-Agent": "Mozilla/5.0", "Referer": "https://www.3cat.cat/" };

function parseCcmaDate(str) {
  const m = String(str || "").match(/^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  return `${m[3]}-${m[2]}-${m[1]}T${m[4]}:${m[5]}:${m[6] || "00"}`;
}

function durationToSeconds(str) {
  const parts = String(str || "").split(":").map((n) => parseInt(n, 10) || 0);
  if (parts.length >= 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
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

function isLandscapeImg(img) {
  if (!img) return false;
  const rel = String(img.rel_name || "").toUpperCase();
  if (rel === "IMATGE_169") return true;
  const m = String(img.mida || "").match(/^(\d+)x(\d+)$/);
  if (m) return Number(m[1]) > Number(m[2]);
  return false;
}

function pickFromBucket(arr, mida) {
  if (!arr.length) return null;
  const exact = arr.find((i) => i.mida === mida && i.text);
  if (exact) return exact.text;
  const master169 = arr.find((i) => String(i.rel_name || "").toUpperCase() === "IMATGE_169" && i.text);
  if (master169) return resizeCcmaImg(master169.text, mida);
  const anyLandscape = arr.find((i) => isLandscapeImg(i) && i.text);
  if (anyLandscape) return resizeCcmaImg(anyLandscape.text, mida);
  const poster = arr.find((i) => String(i.rel_name || "").toUpperCase() === "IMG_POSTER" && i.text);
  if (poster) return resizeCcmaImg(poster.text, mida);
  return null;
}

function pickImage(images, mida) {
  const list = Array.isArray(images) ? images : [];
  const own = list.filter((i) => !i.tipologia || i.tipologia === "WCR_AUDIO");
  const seccio = list.filter((i) => i.tipologia === "WCR_SECCIO");
  const prog = list.filter((i) => i.tipologia === "WCR_PROGRAMA");
  return (
    pickFromBucket(own, mida) ||
    pickFromBucket(seccio, mida) ||
    pickFromBucket(prog, mida) ||
    (own[0] && own[0].text) ||
    (list[0] && list[0].text) ||
    null
  );
}

function resizeCcmaImg(url, dims) {
  if (!url || !/^https:\/\/img\.3cat\.cat\/multimedia\//.test(url)) return url;
  if (/_\d+x\d+\.[a-z]+$/i.test(url)) return url;
  return url.replace(/(\.[a-z]+)$/i, `_${dims}$1`);
}

function pickCleanIcatSquare(images) {
  const list = Array.isArray(images) ? images : [];
  const progList = list.filter((i) => !i.tipologia || i.tipologia === "WCR_PROGRAMA");
  const clean314 = progList.find((i) => i.mida === "314x314") || list.find((i) => i.mida === "314x314");
  if (clean314?.text) return clean314.text;
  return pickSquareCover(images);
}

function squareMidaScore(mida) {
  const m = String(mida || "").trim().toUpperCase();
  if (m === "MASTER") return 10000;
  const dm = m.match(/^(\d+)\s*X\s*(\d+)$/);
  if (dm) {
    const w = Number(dm[1]);
    const h = Number(dm[2]);
    if (w > 0 && Math.abs(w - h) <= 4) return w;
  }
  return 500;
}

function imgUrlTimestamp(url) {
  const m = String(url || "").match(/\/(\d{10,13})(?:_\d+(?:x\d+)?)?\.(?:jpg|jpeg|png|webp)/i);
  return m ? Number(m[1]) : 0;
}

function pickSquareCover(images, highRes = false) {
  const list = Array.isArray(images) ? images : [];
  // IMG_PODCAST és la portada 1:1 neta (sense el logo de CatRàdio a la cantonada)
  const podcastImgs = list.filter((i) => i?.text && String(i.rel_name || "").toLowerCase() === "img_podcast");
  if (podcastImgs.length > 0) {
    podcastImgs.sort((a, b) => {
      const ds = squareMidaScore(b.mida) - squareMidaScore(a.mida);
      if (ds !== 0) return ds;
      return imgUrlTimestamp(b.text) - imgUrlTimestamp(a.text);
    });
    const podcastImg = podcastImgs[0];
    return highRes ? podcastImg.text : resizeCcmaImg(podcastImg.text, "600x600");
  }
  const noLogo = (i) => !/logo/i.test(i.titol || "") && !/logo/i.test(i.alt || "") && String(i.rel_name || "").toLowerCase() !== "img_logo";
  const isSq = (i) => /^(\d+)x\1$/.test(i.mida || "");
  const progList = list.filter((i) => !i.tipologia || i.tipologia === "WCR_PROGRAMA");
  const pick = (arr) =>
    arr.find((i) => i.mida === "1400x1400" && noLogo(i)) ||
    arr.find((i) => i.mida === "300x300" && noLogo(i)) ||
    arr.find((i) => isSq(i) && noLogo(i)) ||
    arr.find((i) => i.mida === "300x300") ||
    arr.find((i) => isSq(i));
  const chosen = pick(progList) || pick(list);
  if (!chosen?.text) return null;
  return (!highRes && chosen.mida === "1400x1400") ? resizeCcmaImg(chosen.text, "600x600") : chosen.text;
}

function detectItemEmissora(x, fallbackEmissora = "PUC_CR") {
  if (!x || typeof x !== "object") return fallbackEmissora;
  if (Array.isArray(x.emissora)) {
    const mainEm = x.emissora.find((e) => e?.main && EMISSORES.has(e.id)) || x.emissora.find((e) => EMISSORES.has(e?.id));
    if (mainEm?.id) return mainEm.id;
  } else if (typeof x.emissora === "string" && EMISSORES.has(x.emissora)) {
    return x.emissora;
  }
  const canals = Array.isArray(x?.canals?.canal) ? x.canals.canal : (Array.isArray(x?.canals) ? x.canals : []);
  for (const c of canals) {
    const cid = String(c?.id || "").toUpperCase();
    const cdesc = String(c?.desc || "").toLowerCase();
    if (EMISSORES.has(cid)) return cid;
    if (cdesc.includes("icat")) return "PUC_ICAT";
    if (cdesc.includes("catalunya música") || cdesc.includes("catalunya musica")) return "PUC_CM";
    if (cdesc.includes("3catinfo") || cdesc.includes("catalunya informació") || cdesc.includes("catalunya informacio")) return "PUC_CI";
  }
  const prog = x?.programes?.programa?.[0] || x?.programes_radio?.[0] || {};
  const domini = String(prog.domini || x.domini || "").toUpperCase();
  return DOMINI_TO_EMISSORA[domini] || fallbackEmissora;
}

function mapAudioItem(x, fallbackEmissora = "PUC_CR", forceEmissora = false) {
  const audioPath = x?.audios?.audio?.[0]?.text;
  const images = Array.isArray(x.imatges) ? x.imatges : (x?.imatges?.imatge || []);
  const prog = x?.programes?.programa?.[0] || x?.programes_radio?.[0] || {};
  const emissora = forceEmissora ? fallbackEmissora : detectItemEmissora(x, fallbackEmissora);
  return {
    id: x.id,
    titol: x.titol || x.permatitle || "",
    entradeta: x.entradeta || "",
    programa: prog.desc || prog.titol || "Catalunya Ràdio",
    programaId: prog.id ? String(prog.id) : null,
    tipus: x.tipus_audio || "",
    emissora,
    data: parseCcmaDate(x.data_publicacio),
    durada: durationToSeconds(x.durada),
    imatge: pickImage(images, "670x378"),
    miniatura: pickImage(images, "326x184") || pickImage(images, "670x378"),
    quadrada: pickSquareCover(prog.imatges || images, true),
    mp3: audioPath ? AUDIO_BASE + audioPath.replace(/^\/+/, "") : null
  };
}

async function resolveAudioById(id) {
  const r = await fetch(`https://dinamics.3cat.cat/pvideo/media.jsp?media=audio&idint=${encodeURIComponent(id)}`, {
    headers: FETCH_HEADERS
  });
  const j = await r.json();
  const info = j?.informacio || {};
  const mp3 = j?.media?.url || null;
  const keyframes = Array.isArray(j?.keyframes) ? j.keyframes : [];
  const kf169 = keyframes.find((k) => String(k?.realname || "").toUpperCase() === "IMATGE_169" && k?.url)?.url
    || keyframes.find((k) => k?.url)?.url
    || null;
  const best169 = kf169 || j?.imatges?.url || null;
  return {
    id: Number(id) || id,
    titol: info.titol || "",
    entradeta: info.descripcio || "",
    programa: info.programa || "Catalunya Ràdio",
    programaId: info.programa_id ? String(info.programa_id) : null,
    emissora: EMISSORES.has(info.emissora) ? info.emissora : "PUC_CR",
    data: info.data_emissio?.utc || null,
    durada: info.durada?.milisegons ? Math.round(info.durada.milisegons / 1000) : 0,
    imatge: best169 ? resizeCcmaImg(best169, "670x378") : null,
    miniatura: best169 ? resizeCcmaImg(best169, "326x184") : null,
    mp3
  };
}

let SONS_CACHE = { ts: 0, items: null };
const SONS_TTL_MS = 5 * 60 * 1000;

async function handleSonsDelDia(res) {
  if (SONS_CACHE.items && (Date.now() - SONS_CACHE.ts) < SONS_TTL_MS) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=86400");
    return res.status(200).json({ items: SONS_CACHE.items });
  }
  const htmlResp = await fetch("https://www.3cat.cat/catradio/", {
    headers: FETCH_HEADERS,
    signal: AbortSignal.timeout(4000)
  });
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
      srcsetMatch.match(/(https:\/\/img\.3cat\.cat\/[^\s,]+_300x440\.[a-z]+)/i)?.[1] ||
      srcsetMatch.match(/(https:\/\/img\.3cat\.cat\/[^\s,]+_294x430\.[a-z]+)/i)?.[1] ||
      srcsetMatch.match(/(https:\/\/img\.3cat\.cat\/[^\s,]+_327x479\.[a-z]+)/i)?.[1] ||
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

  if (items.length) {
    SONS_CACHE = { ts: Date.now(), items };
  }

  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=86400");
  return res.status(200).json({ items });
}

let PROGRAMS_RANKING_CACHE = { ts: 0, programs: null };
const PROGRAMS_RANKING_TTL_MS = 10 * 60 * 1000;

async function handleProgramsRanking(res) {
  if (PROGRAMS_RANKING_CACHE.programs && (Date.now() - PROGRAMS_RANKING_CACHE.ts) < PROGRAMS_RANKING_TTL_MS) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=900");
    return res.status(200).json({ programs: PROGRAMS_RANKING_CACHE.programs });
  }
  // 1. Ordre oficial dels més escoltats (https://www.3cat.cat/3cat/mes-top/)
  const topUrl = "https://api.3cat.cat/programesradio?_format=json&feed=programes-podcasts-3play-app&origen=rankings&items_pagina=50&pagina=1&sdom=img&version=2.0&https=true&master=yes";
  const extraFeeds = [
    { em: "PUC_CR", n: 60 },
    { em: "PUC_CI", n: 40 },
    { em: "PUC_ICAT", n: 30 },
    { em: "PUC_CM", n: 25 }
  ];

  const [topRes, ...extraRes] = await Promise.allSettled([
    fetch(topUrl, { headers: FETCH_HEADERS, signal: AbortSignal.timeout(4500) }).then((r) => r.json()),
    ...extraFeeds.map((f) =>
      fetch(`https://api.3cat.cat/audios?emissora=${f.em}&items_pagina=${f.n}`, {
        headers: FETCH_HEADERS,
        signal: AbortSignal.timeout(4500)
      }).then((r) => r.json()).then((j) => ({ em: f.em, items: j?.resposta?.items?.item || [] }))
    )
  ]);

  const seen = new Map();

  if (topRes.status === "fulfilled") {
    const topItems = topRes.value?.resposta?.items?.item || [];
    for (const p of topItems) {
      if (!p?.id || seen.has(String(p.id))) continue;
      const imgs = Array.isArray(p.imatges) ? p.imatges : (p?.imatges?.imatge || []);
      const domini = String(p.domini || "").toUpperCase();
      const emissora = DOMINI_TO_EMISSORA[domini] || "PUC_CR";
      const isCleanIcat = emissora === "PUC_ICAT" && String(p.id) !== "1997";
      const sq = isCleanIcat ? pickCleanIcatSquare(imgs) : pickSquareCover(imgs);
      if (!sq || !p.titol) continue;
      seen.set(String(p.id), {
        id: String(p.id),
        titol: p.titol,
        nombonic: p.nombonic || null,
        emissora,
        imatge: sq,
        ...(isCleanIcat ? { titleOverlay: true } : {})
      });
    }
  }

  // Afegim la resta de programes actius d'emissores a continuació del rànquing
  for (const r of extraRes) {
    if (r.status !== "fulfilled") continue;
    for (const x of r.value.items) {
      const p = x?.programes?.programa?.[0];
      if (!p?.id || seen.has(String(p.id))) continue;
      const titol = p.desc || p.titol || "";
      if (!titol || /transmissi[oó]|eleccions/i.test(titol)) continue;
      const isCleanIcat = r.value.em === "PUC_ICAT" && String(p.id) !== "1997";
      const sq = isCleanIcat ? pickCleanIcatSquare(x?.imatges?.imatge || []) : pickSquareCover(x?.imatges?.imatge || []);
      if (!sq) continue;
      seen.set(String(p.id), {
        id: String(p.id),
        titol,
        emissora: r.value.em,
        imatge: sq,
        ...(isCleanIcat ? { titleOverlay: true } : {})
      });
    }
  }

  const EXTRA_CATINFO_PROGRAMS = [
    { id: "2165", titol: "El radar", nombonic: "el-radar", emissora: "PUC_CI", imatge: "https://img.3cat.cat/multimedia/jpg/1/6/1758060240661.jpg" },
    { id: "1739", titol: "Catalunya migdia", nombonic: "catalunya-migdia", emissora: "PUC_CR", imatge: "https://img.3cat.cat/multimedia/jpg/3/7/1787950421873.jpg" },
    { id: "1742", titol: "Catalunya migdia (cap de setmana)", nombonic: "catalunya-migdia-cap-de-setmana", emissora: "PUC_CR", imatge: "https://img.3cat.cat/multimedia/png/7/7/1788363493377.png" },
    { id: "892", titol: "Eth maitin d'Aran", nombonic: "eth-maitin-daran", emissora: "PUC_CI", imatge: "https://img.3cat.cat/multimedia/jpg/1/6/1698397741361.jpg" },
    { id: "1117", titol: "Solidaris", nombonic: "solidaris", emissora: "PUC_CI", imatge: "https://img.3cat.cat/multimedia/jpg/1/5/1721938408951.jpg" },
    { id: "836", titol: "Mapamundi", nombonic: "mapamundi", emissora: "PUC_CI", imatge: "https://img.3cat.cat/multimedia/jpg/4/2/1685373417624.jpg" },
    { id: "1944", titol: "Ràdio Volta", nombonic: "radio-volta", emissora: "PUC_CI", imatge: "https://img.3cat.cat/multimedia/jpg/3/5/1687869401353.jpg" }
  ];
  for (const cp of EXTRA_CATINFO_PROGRAMS) {
    if (!seen.has(cp.id)) seen.set(cp.id, cp);
  }

  // Ordre editorial per pes a la graella, freqüència diària i pes mediàtic; després la resta
  const PROGRAM_EDITORIAL_PRIORITY = [
    "1566", // El matí de Catalunya Ràdio (tòtem diari)
    "1960", // La tarda de Catalunya Ràdio (tòtem diari)
    "1358", // El suplement (tòtem cap de setmana)
    "2037", // Que no surti d'aquí (diari, alt pes mediàtic)
    "1734", // Tot costa (esportiu diari)
    "1739", // Catalunya migdia (informatiu diari)
    "1682", // Catalunya nit (informatiu diari)
    "2184", // La Renaixença (diari)
    "1442", // La nit dels ignorants (diari històric)
    "1859", // Crims (gran pes mediàtic/digital)
    "1909", // El búnquer (gran pes mediàtic/digital)
    "1997", // LOFT (diari insígnia iCat)
    "1040", // Tot gira (esportiu cap de setmana)
    "1448", // Els experts (matinal diari iCat)
    "1746", // Tots els matins del món (matinal diari CatMúsica)
    "2181", // La solució (diari)
    "1748", // Catalunya al dia (diari)
    "2179", // Els matiners (diari)
    "1747", // Assaig general (diari CatMúsica)
    "1045", // Independents (diari iCat)
    "2199", // iCat al dia (diari iCat)
    "944",  // En guàrdia! (referent setmanal)
    "543",  // La finestra indiscreta (referent setmanal)
    "1038"  // L'ofici de viure (referent digital)
  ];
  const priorityMap = new Map(PROGRAM_EDITORIAL_PRIORITY.map((id, idx) => [id, idx]));
  const ordered = [...seen.values()].sort((a, b) => {
    const pa = priorityMap.has(String(a.id)) ? priorityMap.get(String(a.id)) : 9999;
    const pb = priorityMap.has(String(b.id)) ? priorityMap.get(String(b.id)) : 9999;
    return pa - pb;
  });

  if (ordered.length > 0) {
    PROGRAMS_RANKING_CACHE = { ts: Date.now(), programs: ordered };
  }

  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=900");
  return res.status(200).json({ programs: ordered });
}

function mapVideoItem(x, fallbackEmissora = "PUC_CR") {
  const images = Array.isArray(x.imatges) ? x.imatges : (x?.imatges?.imatge || []);
  const prog = x?.programes_radio?.[0] || x?.programes?.programa?.[0] || {};
  const rawProgId = prog.id ? String(prog.id) : null;
  const normalizedProgId = rawProgId ? (TV_VIDEO_TO_RADIO_PROGRAM[rawProgId] || rawProgId) : null;
  const emissora = detectItemEmissora(x, fallbackEmissora);
  const imgLarge =
    (images.find((i) => i.mida === "1014x570") ||
      images.find((i) => i.mida === "670x378") ||
      images.find((i) => i.mida === "326x184") ||
      images[0] || {}).text || null;
  const imgSmall =
    (images.find((i) => i.mida === "326x184") ||
      images.find((i) => i.mida === "670x378") ||
      images.find((i) => i.mida === "1014x570") ||
      images[0] || {}).text || null;
  return {
    id: x.id,
    titol: x.titol || x.permatitle || "",
    entradeta: x.entradeta || "",
    programa: prog.desc || prog.titol || x.programa || "Catalunya Ràdio",
    programaId: normalizedProgId,
    tipus: "VIDEO",
    isVideo: true,
    emissora,
    data: parseCcmaDate(x.data_publicacio),
    durada: durationToSeconds(x.durada),
    imatge: imgLarge,
    miniatura: imgSmall,
    quadrada: pickSquareCover(prog.imatges || images, true),
    mp3: null,
    mp4: null
  };
}

async function resolveVideoById(id) {
  const r = await fetch(`https://dinamics.3cat.cat/pvideo/media.jsp?media=video&version=0s&idint=${encodeURIComponent(id)}`, {
    headers: FETCH_HEADERS
  });
  const j = await r.json();
  const info = j?.informacio || {};
  const mediaUrls = Array.isArray(j?.media?.url) ? j.media.url : (j?.media?.url ? [{ file: j.media.url }] : []);
  const mp4Candidates = mediaUrls.filter((u) => u?.file && /\.mp4/i.test(u.file));
  const chosen =
    mp4Candidates.find((u) => u.active) ||
    mp4Candidates[0] ||
    mediaUrls[0];

  // Consultem la mida real (Content-Length) de cada qualitat MP4 en paral·lel
  const qualities = await Promise.all(
    mp4Candidates.map(async (u) => {
      let bytes = null;
      try {
        const hr = await fetch(u.file, { method: "HEAD", headers: FETCH_HEADERS, signal: AbortSignal.timeout(2500) });
        const cl = Number(hr.headers.get("content-length"));
        if (Number.isFinite(cl) && cl > 0) bytes = cl;
      } catch (e) {}
      return {
        label: u.label || "MP4",
        url: u.file,
        bytes
      };
    })
  );

  return {
    id: Number(id) || id,
    titol: info.titol || "",
    entradeta: info.descripcio || "",
    programa: info.programa || "Catalunya Ràdio",
    programaId: info.programa_id ? String(info.programa_id) : null,
    emissora: EMISSORES.has(info.emissora) ? info.emissora : "PUC_CR",
    data: info.data_emissio?.utc || null,
    durada: info.durada?.milisegons ? Math.round(info.durada.milisegons / 1000) : 0,
    imatge: j?.imatges?.url || j?.keyframes?.[0]?.url || null,
    mp4: chosen?.file || null,
    qualities
  };
}

const PROGRAM_HERO_CACHE = new Map();
const PROGRAM_HERO_TTL_MS = 30 * 60 * 1000;

async function fetchProgramHero(id, slugHint = null) {
  const key = String(id || "").trim();
  if (!key) return null;
  const cached = PROGRAM_HERO_CACHE.get(key);
  if (cached && (Date.now() - cached.ts) < PROGRAM_HERO_TTL_MS) {
    return cached.data;
  }
  try {
    let slug = slugHint ? String(slugHint).trim() : null;
    let progTitol = "";
    let fallback169 = null;
    let fallbackPodcast = null;

    if (!slug) {
      const r = await fetch(`https://api.3cat.cat/programesradio?id=${encodeURIComponent(key)}&master=yes`, {
        headers: FETCH_HEADERS,
        signal: AbortSignal.timeout(2000)
      });
      const j = await r.json();
      const prog = j?.resposta?.items?.lletra?.[0]?.item?.[0];
      if (!prog) return null;
      const imgs = prog?.imatges?.imatge || [];
      fallback169 = pickImage(imgs, "670x378");
      fallbackPodcast = pickSquareCover(imgs, true);
      slug = prog.nombonic || null;
      progTitol = prog.titol || "";
    }

    let logo = null;
    let bannerCt = null;
    let banner = null;
    let poster = null;
    let podcast = null;
    let podcastScore = -1;
    if (slug) {
      try {
        const html = await fetch(`https://www.3cat.cat/3cat/${encodeURIComponent(slug)}/`, {
          headers: FETCH_HEADERS,
          signal: AbortSignal.timeout(2500)
        }).then((res) => (res.ok ? res.text() : ""));
        if (html) {
          const nextMatch = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
          const scan = nextMatch ? nextMatch[1] : html;
          const imgRegex = /"text":"(https:\/\/img\.3cat\.cat\/[^"]+)"[^}]{0,350}"rel_name":"(img_logo|img_169_ct|imatge_169|img_poster|img_podcast)"/g;
          let m;
          while ((m = imgRegex.exec(scan)) !== null) {
            const url = m[1];
            const rel = m[2];
            if (rel === "img_logo" && !logo) logo = url;
            else if (rel === "img_169_ct" && !bannerCt) bannerCt = url;
            else if (rel === "imatge_169" && !banner) banner = url;
            else if (rel === "img_poster" && !poster) poster = url;
            else if (rel === "img_podcast") {
              const mida = m[0].match(/"mida":"([^"]+)"/)?.[1] || "";
              const sc = squareMidaScore(mida);
              if (!podcast || sc > podcastScore) {
                podcast = url;
                podcastScore = sc;
              }
            }
            if (logo && bannerCt && banner && poster && podcast && podcastScore >= 10000) break;
          }
        }
      } catch (e) {}
    }
    const data = {
      id: key,
      titol: progTitol,
      nombonic: slug,
      logo: logo || null,
      banner: bannerCt || banner || fallback169 || poster || null,
      poster: poster || null,
      podcast: podcast || fallbackPodcast || null
    };
    if (data.logo || data.banner || data.poster || data.podcast) {
      PROGRAM_HERO_CACHE.set(key, { ts: Date.now(), data });
    }
    return data;
  } catch (e) {
    return null;
  }
}

async function handleProgramHero(req, res) {
  const id = String(req.query.id || "").trim();
  const slugHint = String(req.query.slug || "").trim() || null;
  if (!id) return res.status(400).json({ error: "Missing program id" });
  const hero = await fetchProgramHero(id, slugHint);
  res.setHeader("Access-Control-Allow-Origin", "*");
  const hasAny = !!(hero && (hero.logo || hero.banner || hero.poster || hero.podcast));
  res.setHeader("Cache-Control", hasAny ? "s-maxage=86400, stale-while-revalidate=604800" : "no-store");
  return res.status(200).json({ id, hero });
}

const PROGRAM_AUDIOS_CACHE = new Map();
const PROGRAM_AUDIOS_TTL_MS = 3 * 60 * 1000;

async function handleProgramAudios(req, res) {
  const id = String(req.query.id || "").trim();
  const pagina = Math.max(1, Math.min(30, parseInt(req.query.pagina, 10) || 1));
  const requestedFilter = String(req.query.filter || "sencers").toLowerCase();
  const skipMeta = String(req.query.skipMeta || "0") === "1";
  if (!id) return res.status(400).json({ error: "Missing program id" });

  const memKey = pagina === 1 ? `${id}:${requestedFilter}:${skipMeta ? 1 : 0}` : null;
  if (memKey) {
    const cached = PROGRAM_AUDIOS_CACHE.get(memKey);
    if (cached && (Date.now() - cached.ts) < PROGRAM_AUDIOS_TTL_MS) {
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=1800");
      return res.status(200).json(cached.data);
    }
  }

  const probe = (url, timeoutMs = 3500) =>
    fetch(url, { headers: FETCH_HEADERS, signal: AbortSignal.timeout(timeoutMs) })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
  const toTs = (rawItem) => {
    const iso = parseCcmaDate(rawItem?.data_publicacio);
    if (!iso) return 0;
    const ms = Date.parse(iso);
    return Number.isFinite(ms) ? ms : 0;
  };
  const toDay = (rawItem) => {
    const iso = parseCcmaDate(rawItem?.data_publicacio);
    return iso ? iso.slice(0, 10) : "";
  };
  const isVideoAtLeastAsRecent = (videoItem, otherItem) => {
    if (!videoItem) return false;
    if (!otherItem) return true;
    const vTs = toTs(videoItem);
    const oTs = toTs(otherItem);
    if (vTs >= oTs) return true;
    // Els capítols complets en vídeo (PPD) sovint porten data_publicacio a l'hora d'inici del programa (p. ex. 19:00)
    // mentre la 2a hora d'àudio o els talls surten amb hora posterior del mateix dia -> comparem per dia natural
    if (String(videoItem.tipus_contingut || "").toUpperCase() === "PPD") {
      const vDay = toDay(videoItem);
      const oDay = toDay(otherItem);
      if (vDay && oDay && vDay >= oDay) return true;
    }
    return false;
  };

  let filter = requestedFilter;
  let mainData = null;
  let sencersData = null;
  let momentsData = null;
  let videosData = null;
  // Mai bloquegem els episodis esperant l'HTML de 3Cat: només retornem l'hero si ja és a memòria (0 ms)
  const cachedHeroEntry = pagina === 1 ? PROGRAM_HERO_CACHE.get(id) : null;
  const cachedHero = (cachedHeroEntry && (Date.now() - cachedHeroEntry.ts) < PROGRAM_HERO_TTL_MS)
    ? cachedHeroEntry.data
    : null;

  const PROGRAM_PAGE_SIZE = 25;

  if (requestedFilter === "auto" && pagina === 1) {
    const sencersUrl = `https://api.3cat.cat/audios?programaradio_id=${encodeURIComponent(id)}&tipus_audio=CRTAPROG&items_pagina=${PROGRAM_PAGE_SIZE}&pagina=1&master=yes`;
    const momentsProbeUrl = `https://api.3cat.cat/audios?programaradio_id=${encodeURIComponent(id)}&tipus_audio=CRTATALL,CRTASEC&items_pagina=${PROGRAM_PAGE_SIZE}&pagina=1&master=yes`;
    const videosUrl = `https://api.3cat.cat/videos?${buildVideosProgramParam(id)}&ordre=-data_publicacio&items_pagina=${PROGRAM_PAGE_SIZE}&pagina=1`;

    [sencersData, momentsData, videosData] = await Promise.all([
      probe(sencersUrl, 4500),
      probe(momentsProbeUrl, 3000),
      probe(videosUrl, 3000)
    ]);
    if (!sencersData) {
      sencersData = await probe(sencersUrl, 4500);
    }

    const hasSencers = ((sencersData?.resposta?.paginacio?.total_items || 0) > 0)
      || (Array.isArray(sencersData?.resposta?.items?.item) && sencersData.resposta.items.item.length > 0);
    const hasMoments = ((momentsData?.resposta?.paginacio?.total_items || 0) > 0)
      || (Array.isArray(momentsData?.resposta?.items?.item) && momentsData.resposta.items.item.length > 0);
    const hasVideos = ((videosData?.resposta?.paginacio?.total_items || 0) > 0)
      || (Array.isArray(videosData?.resposta?.items?.item) && videosData.resposta.items.item.length > 0);

    const latestSencer = sencersData?.resposta?.items?.item?.[0] || null;
    const latestMoment = momentsData?.resposta?.items?.item?.[0] || null;
    const latestVideo = videosData?.resposta?.items?.item?.[0] || null;

    // Si hi ha vídeos i el vídeo més recent és igual o més recent que l'àudio més recent, prioritzem vídeo
    if (hasVideos && isVideoAtLeastAsRecent(latestVideo, latestSencer) && isVideoAtLeastAsRecent(latestVideo, latestMoment)) {
      filter = "videos";
      mainData = videosData;
    } else if (hasSencers) {
      filter = "sencers";
      mainData = sencersData;
    } else if (hasMoments) {
      filter = "moments";
      mainData = momentsData;
    } else if (hasVideos) {
      filter = "videos";
      mainData = videosData;
    } else {
      filter = "sencers";
      mainData = sencersData;
    }
  } else {
    let mainUrl;
    if (filter === "videos") {
      mainUrl = `https://api.3cat.cat/videos?${buildVideosProgramParam(id)}&ordre=-data_publicacio&items_pagina=${PROGRAM_PAGE_SIZE}&pagina=${pagina}`;
    } else {
      let tipusParam = "";
      if (filter === "sencers") tipusParam = "&tipus_audio=CRTAPROG";
      else if (filter === "moments") tipusParam = "&tipus_audio=CRTATALL,CRTASEC";
      mainUrl = `https://api.3cat.cat/audios?programaradio_id=${encodeURIComponent(id)}${tipusParam}&items_pagina=${PROGRAM_PAGE_SIZE}&pagina=${pagina}&master=yes`;
    }

    const needProbes = pagina === 1 && !skipMeta;
    const sencersProbeUrl = (needProbes && filter !== "sencers")
      ? `https://api.3cat.cat/audios?programaradio_id=${encodeURIComponent(id)}&tipus_audio=CRTAPROG&items_pagina=1&pagina=1&master=yes`
      : null;
    const momentsProbeUrl = (needProbes && filter !== "moments")
      ? `https://api.3cat.cat/audios?programaradio_id=${encodeURIComponent(id)}&tipus_audio=CRTATALL,CRTASEC&items_pagina=1&pagina=1&master=yes`
      : null;
    const videosProbeUrl = (needProbes && filter !== "videos")
      ? `https://api.3cat.cat/videos?${buildVideosProgramParam(id)}&ordre=-data_publicacio&items_pagina=1&pagina=1`
      : null;

    [mainData, sencersData, momentsData, videosData] = await Promise.all([
      probe(mainUrl),
      sencersProbeUrl ? probe(sencersProbeUrl) : Promise.resolve(null),
      momentsProbeUrl ? probe(momentsProbeUrl) : Promise.resolve(null),
      videosProbeUrl ? probe(videosProbeUrl) : Promise.resolve(null)
    ]);
  }

  // Detectem l'emissora real del programa a partir dels seus àudios (molt més fiable que domini)
  const audioSample =
    sencersData?.resposta?.items?.item?.[0] ||
    momentsData?.resposta?.items?.item?.[0] ||
    (filter !== "videos" ? mainData?.resposta?.items?.item?.[0] : null);
  const hintEmissora = EMISSORES.has(req.query.emissora) ? req.query.emissora : null;
  const detectedEmissora = audioSample ? detectItemEmissora(audioSample, hintEmissora || "PUC_CR") : null;
  const programEmissora = detectedEmissora || hintEmissora || "PUC_CR";

  if (!mainData && !sencersData && !momentsData && !videosData) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cache-Control", "no-store");
    return res.status(502).json({ error: "No s'han pogut obtenir dades de 3Cat" });
  }

  const raw = mainData?.resposta?.items?.item || [];
  const items = filter === "videos"
    ? raw.map((x) => mapVideoItem(x, programEmissora)).filter((i) => i.id && i.titol)
    : raw.map((x) => mapAudioItem(x, programEmissora)).filter((i) => i.mp3);

  const mainTotal = mainData?.resposta?.paginacio?.total_items || items.length;
  let categories = null;
  let incompleteCategories = false;
  let videoFirst = null;
  let videoBeforeMoments = null;
  if (pagina === 1 && !skipMeta) {
    const sData = filter === "sencers" ? mainData : sencersData;
    const mData = filter === "moments" ? mainData : momentsData;
    const vData = filter === "videos" ? mainData : videosData;
    incompleteCategories = !sData || !mData || !vData;
    const hasList = (d) => ((d?.resposta?.paginacio?.total_items || 0) > 0)
      || (Array.isArray(d?.resposta?.items?.item) && d.resposta.items.item.length > 0);
    categories = {
      sencers: filter === "sencers" ? mainTotal > 0 : hasList(sData),
      moments: filter === "moments" ? mainTotal > 0 : hasList(mData),
      videos: filter === "videos" ? mainTotal > 0 : hasList(vData)
    };
    const latestSencer = sData?.resposta?.items?.item?.[0] || null;
    const latestMoment = mData?.resposta?.items?.item?.[0] || null;
    const latestVideo = vData?.resposta?.items?.item?.[0] || null;
    videoFirst = categories.videos && isVideoAtLeastAsRecent(latestVideo, latestSencer) && isVideoAtLeastAsRecent(latestVideo, latestMoment);
    videoBeforeMoments = categories.videos && isVideoAtLeastAsRecent(latestVideo, latestMoment);
  }

  const payload = {
    id,
    emissora: detectedEmissora || hintEmissora || null,
    filter,
    pagina,
    totalPagines: mainData?.resposta?.paginacio?.total_pagines || 1,
    categories,
    ...(incompleteCategories ? { incompleteCategories: true } : {}),
    videoFirst,
    videoBeforeMoments,
    hero: cachedHero,
    items
  };

  if (memKey && items.length > 0 && !incompleteCategories) {
    if (PROGRAM_AUDIOS_CACHE.size > 60) {
      const oldest = PROGRAM_AUDIOS_CACHE.keys().next().value;
      if (oldest) PROGRAM_AUDIOS_CACHE.delete(oldest);
    }
    PROGRAM_AUDIOS_CACHE.set(memKey, { ts: Date.now(), data: payload });
  }

  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Cache-Control", (items.length > 0 && !incompleteCategories) ? "s-maxage=600, stale-while-revalidate=86400" : "no-store");
  return res.status(200).json(payload);
}

function parseSearchDateQuery(rawQuery) {
  const s = String(rawQuery || "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  if (!s) return null;

  const pad2 = (n) => String(n).padStart(2, "0");
  const formatDate = (d) => `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`;
  const isValidYmd = (y, m, d) => {
    if (y < 2005 || y > 2035 || m < 1 || m > 12 || d < 1 || d > 31) return false;
    const dt = new Date(y, m - 1, d);
    return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
  };

  // Relatius: avui / ahir / abans-d'ahir
  const now = new Date();
  if (s === "avui") return formatDate(now);
  if (s === "ahir") {
    const d = new Date(now.getTime() - 86400000);
    return formatDate(d);
  }
  if (/^abans[\s-]?d'?ahir$/.test(s)) {
    const d = new Date(now.getTime() - 2 * 86400000);
    return formatDate(d);
  }

  // ISO YYYY-MM-DD o YYYY/MM/DD
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (m) {
    const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    if (isValidYmd(y, mo, d)) return `${pad2(d)}/${pad2(mo)}/${y}`;
  }

  // DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY, DD/MM/YY o DD/MM
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{2,4}))?$/);
  if (m) {
    const d = Number(m[1]), mo = Number(m[2]);
    let y = m[3] ? Number(m[3]) : now.getFullYear();
    if (m[3] && m[3].length === 2) y += 2000;
    if (!m[3]) {
      const candidate = new Date(y, mo - 1, d);
      if (candidate.getTime() > now.getTime() + 86400000) y -= 1;
    }
    if (isValidYmd(y, mo, d)) return `${pad2(d)}/${pad2(mo)}/${y}`;
  }

  // Text català: "30 nov", "30 de novembre", "1 desembre 2025", "15 gen."
  const months = {
    gen: 1, gener: 1,
    feb: 2, febr: 2, febrer: 2,
    mar: 3, marc: 3,
    abr: 4, abril: 4,
    mai: 5, maig: 5,
    jun: 6, juny: 6,
    jul: 7, juliol: 7,
    ago: 8, ag: 8, agost: 8,
    set: 9, sept: 9, setembre: 9,
    oct: 10, octubre: 10,
    nov: 11, novembre: 11,
    des: 12, dic: 12, desembre: 12
  };
  m = s.match(/^(\d{1,2})\s*(?:de\s+|d')?([a-z]+)\.?(?:\s+(?:de\s+|del\s+)?(\d{2,4}))?$/);
  if (m && months[m[2]]) {
    const d = Number(m[1]), mo = months[m[2]];
    let y = m[3] ? Number(m[3]) : now.getFullYear();
    if (m[3] && m[3].length === 2) y += 2000;
    if (!m[3]) {
      const candidate = new Date(y, mo - 1, d);
      if (candidate.getTime() > now.getTime() + 86400000) y -= 1;
    }
    if (isValidYmd(y, mo, d)) return `${pad2(d)}/${pad2(mo)}/${y}`;
  }
  return null;
}

function parseIsoYmd(str) {
  const m = String(str || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return dt;
}

function formatDdMmYyyyUtc(dt) {
  const pad2 = (n) => String(n).padStart(2, "0");
  return `${pad2(dt.getUTCDate())}/${pad2(dt.getUTCMonth() + 1)}/${dt.getUTCFullYear()}`;
}

let ALL_PROGRAMS_CATALOG_CACHE = { ts: 0, programs: null };
const ALL_PROGRAMS_CATALOG_TTL_MS = 60 * 60 * 1000;

function normalizeSearchText(str) {
  return String(str || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
}

async function getAllProgramsCatalog() {
  if (ALL_PROGRAMS_CATALOG_CACHE.programs && (Date.now() - ALL_PROGRAMS_CATALOG_CACHE.ts) < ALL_PROGRAMS_CATALOG_TTL_MS) {
    return ALL_PROGRAMS_CATALOG_CACHE.programs;
  }
  try {
    const r = await fetch("https://api.3cat.cat/programesradio?_format=json&items_pagina=2000&pagina=1&master=yes", {
      headers: FETCH_HEADERS,
      signal: AbortSignal.timeout(4500)
    });
    if (!r.ok) return ALL_PROGRAMS_CATALOG_CACHE.programs || [];
    const j = await r.json();
    const lletra = j?.resposta?.items?.lletra || [];
    const raw = lletra.flatMap((l) => l.item || []);
    const list = [];
    const seen = new Set();
    for (const p of raw) {
      if (!p?.id || !p?.titol || seen.has(String(p.id))) continue;
      const imgs = Array.isArray(p.imatges) ? p.imatges : (p?.imatges?.imatge || []);
      const domini = String(p.domini || "").toUpperCase();
      const emissora = DOMINI_TO_EMISSORA[domini] || "PUC_CR";
      const imatge = pickSquareCover(imgs) || pickImage(imgs, "326x184");
      if (!imatge) continue;
      seen.add(String(p.id));
      list.push({
        id: String(p.id),
        titol: p.titol,
        normTitol: normalizeSearchText(p.titol),
        nombonic: p.nombonic || null,
        emissora,
        imatge
      });
    }
    if (list.length) {
      ALL_PROGRAMS_CATALOG_CACHE = { ts: Date.now(), programs: list };
    }
    return list;
  } catch (e) {
    return ALL_PROGRAMS_CATALOG_CACHE.programs || [];
  }
}

async function handleSearch(req, res) {
  const q = String(req.query.q || "").trim();
  const fromParam = String(req.query.from || "").trim();
  const toParam = String(req.query.to || "").trim();
  const pagina = Math.max(1, Math.min(30, parseInt(req.query.pagina, 10) || 1));

  // Cerca per rang de dates (from / to en format YYYY-MM-DD), sola o combinada amb text q
  const fromDt = parseIsoYmd(fromParam);
  const toDt = parseIsoYmd(toParam) || fromDt;
  if (fromDt || toDt) {
    let startDt = fromDt || toDt;
    let endDt = toDt || fromDt;
    if (startDt.getTime() > endDt.getTime()) {
      const tmp = startDt; startDt = endDt; endDt = tmp;
    }
    const dayStrings = [];
    const cursor = new Date(endDt.getTime());
    while (cursor.getTime() >= startDt.getTime() && dayStrings.length < 31) {
      dayStrings.push(formatDdMmYyyyUtc(cursor));
      cursor.setUTCDate(cursor.getUTCDate() - 1);
    }

    const normQ = q.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const matchesQ = (item) => {
      if (!normQ) return true;
      const hay = `${item.titol || ""} ${item.programa || ""} ${item.entradeta || ""}`
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "");
      return hay.includes(normQ);
    };

    let items = [];
    let totalPagines = 1;
    if (dayStrings.length === 1) {
      const url = `https://api.3cat.cat/audios?data_publicacio=${encodeURIComponent(dayStrings[0])}&items_pagina=30&pagina=${pagina}&master=yes`;
      const r = await fetch(url, { headers: FETCH_HEADERS }).then((x) => x.json()).catch(() => null);
      const raw = r?.resposta?.items?.item || [];
      items = raw.map((x) => mapAudioItem(x)).filter((i) => i.mp3 && matchesQ(i));
      totalPagines = r?.resposta?.paginacio?.total_pagines || 1;
    } else {
      // Paginem el rang en blocs de 4 dies en paral·lel (del més recent al més antic)
      const DAYS_PER_PAGE = 4;
      totalPagines = Math.max(1, Math.ceil(dayStrings.length / DAYS_PER_PAGE));
      const slice = dayStrings.slice((pagina - 1) * DAYS_PER_PAGE, pagina * DAYS_PER_PAGE);
      const results = await Promise.all(
        slice.map((ds) =>
          fetch(`https://api.3cat.cat/audios?data_publicacio=${encodeURIComponent(ds)}&items_pagina=30&pagina=1&master=yes`, {
            headers: FETCH_HEADERS
          }).then((x) => x.json()).catch(() => null)
        )
      );
      const seenIds = new Set();
      for (const r of results) {
        const raw = r?.resposta?.items?.item || [];
        for (const x of raw) {
          const mapped = mapAudioItem(x);
          if (!mapped.mp3 || seenIds.has(String(mapped.id)) || !matchesQ(mapped)) continue;
          seenIds.add(String(mapped.id));
          items.push(mapped);
        }
      }
      items.sort((a, b) => String(b.data || "").localeCompare(String(a.data || "")));
    }

    const fromLabel = formatDdMmYyyyUtc(startDt);
    const toLabel = formatDdMmYyyyUtc(endDt);
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cache-Control", "s-maxage=120, stale-while-revalidate=300");
    return res.status(200).json({
      q,
      date: fromLabel === toLabel ? fromLabel : `${fromLabel} – ${toLabel}`,
      pagina,
      totalPagines,
      programs: [],
      items
    });
  }

  if (!q) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    return res.status(200).json({ q: "", pagina: 1, totalPagines: 1, programs: [], items: [] });
  }

  // Cerca directa per data (ex. "30/11/2026", "30 nov", "ahir", "avui")
  const dateParam = parseSearchDateQuery(q);
  if (dateParam) {
    const dateUrl = `https://api.3cat.cat/audios?data_publicacio=${encodeURIComponent(dateParam)}&items_pagina=30&pagina=${pagina}&master=yes`;
    const dateRes = await fetch(dateUrl, { headers: FETCH_HEADERS }).then((r) => r.json()).catch(() => null);
    const rawItems = dateRes?.resposta?.items?.item || [];
    const items = rawItems.map((x) => mapAudioItem(x)).filter((i) => i.mp3);
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cache-Control", "s-maxage=120, stale-while-revalidate=300");
    return res.status(200).json({
      q,
      date: dateParam,
      pagina,
      totalPagines: dateRes?.resposta?.paginacio?.total_pagines || 1,
      programs: [],
      items
    });
  }

  // WCR_AUDIO_MM inclou tant programes sencers com talls
  const audioSearchUrl = `https://api.3cat.cat/cercador/tot?_format=json&text=${encodeURIComponent(q)}&tipologia=WCR_AUDIO_MM&items_pagina=25&pagina=${pagina}&version=2.0`;
  const progSearchUrl = `https://api.3cat.cat/cercador/tot?_format=json&text=${encodeURIComponent(q)}&tipologia=WCR_PROGRAMA&items_pagina=12&pagina=1&version=2.0&master=yes`;

  const [audioRes, progRes, allCatalog] = await Promise.all([
    fetch(audioSearchUrl, { headers: FETCH_HEADERS }).then((r) => r.json()).catch(() => null),
    pagina === 1
      ? fetch(progSearchUrl, { headers: FETCH_HEADERS }).then((r) => r.json()).catch(() => null)
      : Promise.resolve(null),
    pagina === 1 ? getAllProgramsCatalog() : Promise.resolve([])
  ]);

  const rawProgs = progRes?.resposta?.items?.item || [];
  const exactProgs = rawProgs.map((p) => {
    const imgs = Array.isArray(p.imatges) ? p.imatges : (p?.imatges?.imatge || []);
    const domini = String(p.domini || "").toUpperCase();
    return {
      id: String(p.id),
      titol: p.titol || p.permatitle || "",
      nombonic: p.nombonic || null,
      emissora: DOMINI_TO_EMISSORA[domini] || "PUC_CR",
      imatge: pickSquareCover(imgs) || pickImage(imgs, "326x184")
    };
  }).filter((p) => p.id && p.titol && p.imatge);

  const normQ = normalizeSearchText(q);
  const partialMatches = (pagina === 1 && normQ.length >= 2 && Array.isArray(allCatalog))
    ? allCatalog
        .filter((p) => p.normTitol.includes(normQ))
        .sort((a, b) => {
          const aStart = a.normTitol.startsWith(normQ) ? 0 : 1;
          const bStart = b.normTitol.startsWith(normQ) ? 0 : 1;
          if (aStart !== bStart) return aStart - bStart;
          return a.titol.length - b.titol.length;
        })
        .map(({ normTitol, ...rest }) => rest)
    : [];

  const progSeen = new Set();
  const programs = [];
  for (const p of [...exactProgs, ...partialMatches]) {
    if (progSeen.has(String(p.id))) continue;
    progSeen.add(String(p.id));
    programs.push(p);
    if (programs.length >= 12) break;
  }

  const rawAudios = audioRes?.resposta?.items?.item || [];
  let items = rawAudios.map((x) => mapAudioItem(x)).filter((i) => i.id && i.titol);

  // Si hi ha un programa coincident a la pàgina 1, anteposem els seus últims àudios (sencers + talls)
  if (pagina === 1 && programs.length > 0) {
    try {
      const topProg = programs[0];
      const pResp = await fetch(`https://api.3cat.cat/audios?programaradio_id=${encodeURIComponent(topProg.id)}&items_pagina=20&pagina=1`, {
        headers: FETCH_HEADERS
      });
      const pData = await pResp.json();
      const pRaw = pData?.resposta?.items?.item || [];
      const progAudios = pRaw.map((x) => mapAudioItem(x, topProg.emissora)).filter((i) => i.mp3);
      if (progAudios.length > 0) {
        const seenIds = new Set(progAudios.map((c) => String(c.id)));
        items = progAudios.concat(items.filter((c) => !seenIds.has(String(c.id))));
      }
    } catch (e) {}
  }

  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=180");
  return res.status(200).json({
    q,
    pagina,
    totalPagines: audioRes?.resposta?.paginacio?.total_pagines || 1,
    totalItems: audioRes?.resposta?.paginacio?.total_items || items.length,
    programs,
    items
  });
}

async function handleTranscript(req, res) {
  const id = String(req.query.id || "").trim();
  if (!id) return res.status(400).json({ error: "Missing id" });

  const mediaResp = await fetch(`https://dinamics.3cat.cat/pvideo/media.jsp?media=audio&idint=${encodeURIComponent(id)}`, {
    headers: FETCH_HEADERS
  });
  const mediaJson = await mediaResp.json();
  const permalink = mediaJson?.informacio?.permalink;
  if (!permalink) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cache-Control", "s-maxage=600");
    return res.status(200).json({ id, items: [] });
  }

  const pageResp = await fetch(permalink, { headers: FETCH_HEADERS });
  if (!pageResp.ok) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cache-Control", "s-maxage=600");
    return res.status(200).json({ id, items: [] });
  }
  const html = await pageResp.text();
  const nextMatch = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  let events = null;
  if (nextMatch) {
    try {
      const nextJson = JSON.parse(nextMatch[1]);
      const walk = (obj) => {
        if (!obj || typeof obj !== "object" || events) return;
        if (Array.isArray(obj.eventsTranscripcio)) {
          events = obj.eventsTranscripcio;
          return;
        }
        for (const v of Object.values(obj)) walk(v);
      };
      walk(nextJson);
    } catch (e) {}
  }

  const items = Array.isArray(events)
    ? events
      .filter((e) => e && typeof e.text === "string" && e.text.trim())
      .map((e) => ({
        start: Math.max(0, (Number(e.startmillis) || 0) / 1000),
        end: Math.max(0, (Number(e.endmillis) || 0) / 1000),
        text: e.text.trim()
      }))
    : [];

  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Cache-Control", "s-maxage=3600, stale-while-revalidate=86400");
  return res.status(200).json({ id, items });
}

const PROGRAM_INFO_CACHE = new Map();
const PROGRAM_INFO_TTL_MS = 30 * 60 * 1000;

function sanitizeMesInfoHtml(rawHtml) {
  if (!rawHtml || typeof rawHtml !== "string") return "";
  return rawHtml
    .replace(/<(script|style|iframe|object|embed)[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/\sstyle\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
    .replace(/\sclass\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
    .replace(/\sid\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
    .replace(/<p>\s*(?:&nbsp;|\u00a0|\s)*<\/p>/gi, "")
    .trim();
}

async function handleProgramInfo(req, res) {
  const id = String(req.query.id || "").trim();
  let slug = String(req.query.slug || "").trim() || null;
  if (!id && !slug) return res.status(400).json({ error: "Missing program id or slug" });

  const cacheKey = `${id}:${slug || ""}`;
  const cached = PROGRAM_INFO_CACHE.get(cacheKey);
  if (cached && (Date.now() - cached.ts) < PROGRAM_INFO_TTL_MS) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cache-Control", "s-maxage=600, stale-while-revalidate=1800");
    return res.status(200).json(cached.data);
  }

  let progMeta = null;
  if (id) {
    try {
      const pr = await fetch(`https://api.3cat.cat/programesradio?id=${encodeURIComponent(id)}`, {
        headers: FETCH_HEADERS,
        signal: AbortSignal.timeout(2500)
      });
      if (pr.ok) {
        const pj = await pr.json();
        progMeta = pj?.resposta?.items?.lletra?.[0]?.item?.[0] || null;
        if (!slug && progMeta?.nombonic) slug = progMeta.nombonic;
      }
    } catch (e) {}
  }

  let cosHtml = "";
  let upcoming = [];
  if (slug) {
    try {
      const r = await fetch(`https://www.3cat.cat/3cat/${encodeURIComponent(slug)}/mes-info/`, {
        headers: FETCH_HEADERS,
        signal: AbortSignal.timeout(3000)
      });
      if (r.ok) {
        const html = await r.text();
        const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
        if (m && m[1]) {
          const pp = JSON.parse(m[1])?.props?.pageProps;
          const walk = (node) => {
            if (!node || typeof node !== "object") return;
            if (node.name === "ItemNoticia" && node.finalProps?.cos && !cosHtml) {
              cosHtml = sanitizeMesInfoHtml(node.finalProps.cos);
            }
            if (node.name === "ProperesEmissions" && Array.isArray(node.finalProps?.items)) {
              for (const grp of node.finalProps.items) {
                const arr = Array.isArray(grp?.item) ? grp.item : [];
                for (const it of arr) {
                  const startIso = parseCcmaDate(it.data_emissio);
                  const endIso = parseCcmaDate(it.data_emissio_fi);
                  if (!startIso) continue;
                  upcoming.push({
                    start: startIso,
                    end: endIso || null,
                    title: it.titol || progMeta?.titol || "",
                    channel: it.emissora || "",
                    reemissio: !!it.reemissio
                  });
                }
              }
            }
            for (const k of ["structure", "children"]) {
              if (Array.isArray(node[k])) node[k].forEach(walk);
            }
          };
          walk(pp?.layout);
        }
      }
    } catch (e) {}
  }

  // Dedupliquem i ordenem properes emissions cronològicament
  const seenUp = new Set();
  upcoming = upcoming
    .filter((u) => {
      const k = `${u.start}|${u.channel}`;
      if (seenUp.has(k)) return false;
      seenUp.add(k);
      return true;
    })
    .sort((a, b) => String(a.start).localeCompare(String(b.start)));

  // Un simulcast (ex. El matí de Catalunya Ràdio a 3CatInfo mentre s'emet en directe) no és reemissió
  const primarySlots = upcoming.filter((u) => !u.reemissio);
  upcoming = upcoming.map((u) => {
    if (!u.reemissio) return u;
    const uStart = new Date(u.start).getTime();
    const uEnd = u.end ? new Date(u.end).getTime() : uStart + 60 * 60 * 1000;
    const overlapsPrimary = primarySlots.some((p) => {
      const pStart = new Date(p.start).getTime();
      const pEnd = p.end ? new Date(p.end).getTime() : pStart + 60 * 60 * 1000;
      return uStart < pEnd && pStart < uEnd;
    });
    return overlapsPrimary ? { ...u, reemissio: false } : u;
  });

  const data = {
    id: id || null,
    slug: slug || null,
    presentador: progMeta?.presentador || "",
    infoDistribucio: progMeta?.info_distribucio || "",
    entradeta: progMeta?.entradeta || "",
    cosHtml,
    upcoming
  };

  PROGRAM_INFO_CACHE.set(cacheKey, { ts: Date.now(), data });
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Cache-Control", "s-maxage=600, stale-while-revalidate=1800");
  return res.status(200).json(data);
}

async function handleProgramDay(req, res) {
  let id = String(req.query.id || "").trim();
  const title = String(req.query.title || "").trim();
  const dateStr = String(req.query.date || "").trim(); // DD/MM/YYYY
  if (!dateStr || (!id && !title)) {
    return res.status(400).json({ error: "Missing date or program id/title" });
  }

  if (!id && title) {
    try {
      const sr = await fetch(
        `https://api.3cat.cat/cercador/tot?_format=json&text=${encodeURIComponent(title)}&tipologia=WCR_PROGRAMA&items_pagina=5&pagina=1&version=2.0`,
        { headers: FETCH_HEADERS }
      );
      const sj = await sr.json();
      const progs = sj?.resposta?.items?.item || [];
      const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
      const targetNorm = norm(title);
      const match = progs.find((p) => norm(p.titol) === targetNorm) || progs[0];
      if (match?.id) id = String(match.id);
    } catch (e) {}
  }

  if (!id) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    return res.status(200).json({ id: null, date: dateStr, items: [] });
  }

  // Consultem els últims 30 capítols sencers del programa i filtrem els del dia demanat (05:00 a 05:00 de l'endemà)
  const dmyMatch = dateStr.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  const targetIsoPrefix = dmyMatch ? `${dmyMatch[3]}-${dmyMatch[2]}-${dmyMatch[1]}` : "";
  let nextIsoPrefix = "";
  if (dmyMatch) {
    const dt = new Date(Date.UTC(Number(dmyMatch[3]), Number(dmyMatch[2]) - 1, Number(dmyMatch[1]) + 1));
    const pad2 = (n) => String(n).padStart(2, "0");
    nextIsoPrefix = `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
  }

  const matchesRadioDay = (iso) => {
    if (!iso || !targetIsoPrefix) return false;
    if (iso.startsWith(targetIsoPrefix)) {
      const hh = Number(iso.slice(11, 13));
      return !Number.isFinite(hh) || hh >= 5;
    }
    if (nextIsoPrefix && iso.startsWith(nextIsoPrefix)) {
      const hh = Number(iso.slice(11, 13));
      return Number.isFinite(hh) && hh < 5;
    }
    return false;
  };

  let raw = [];
  try {
    const r = await fetch(
      `https://api.3cat.cat/audios?programaradio_id=${encodeURIComponent(id)}&tipus_audio=CRTAPROG&items_pagina=30&pagina=1`,
      { headers: FETCH_HEADERS }
    );
    const j = await r.json();
    raw = j?.resposta?.items?.item || [];
  } catch (e) {}

  let items = raw
    .map((x) => mapAudioItem(x))
    .filter((i) => i.mp3 && (matchesRadioDay(i.data) || String(i.data || "").startsWith(targetIsoPrefix)))
    .sort((a, b) => String(a.data || "").localeCompare(String(b.data || "")));

  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=900");
  return res.status(200).json({ id, date: dateStr, items });
}

function normalizeMatchText(s) {
  return String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

async function handleDayPrograms(req, res) {
  const dateStr = String(req.query.date || "").trim(); // DD/MM/YYYY
  if (!dateStr) return res.status(400).json({ error: "Missing date" });
  const dmyMatch = dateStr.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  const targetIsoPrefix = dmyMatch ? `${dmyMatch[3]}-${dmyMatch[2]}-${dmyMatch[1]}` : "";
  let nextDateStr = "";
  if (dmyMatch) {
    const dt = new Date(Date.UTC(Number(dmyMatch[3]), Number(dmyMatch[2]) - 1, Number(dmyMatch[1]) + 1));
    const pad2 = (n) => String(n).padStart(2, "0");
    nextDateStr = `${pad2(dt.getUTCDate())}/${pad2(dt.getUTCMonth() + 1)}/${dt.getUTCFullYear()}`;
  }

  const [aud1, aud2, vidRes] = await Promise.all([
    fetch(`https://api.3cat.cat/audios?data_publicacio=${encodeURIComponent(dateStr)}&tipus_audio=CRTAPROG&items_pagina=80&pagina=1`, { headers: FETCH_HEADERS, signal: AbortSignal.timeout(4500) }).then((r) => r.json()).catch(() => null),
    nextDateStr
      ? fetch(`https://api.3cat.cat/audios?data_publicacio=${encodeURIComponent(nextDateStr)}&tipus_audio=CRTAPROG&items_pagina=30&pagina=1`, { headers: FETCH_HEADERS, signal: AbortSignal.timeout(4500) }).then((r) => r.json()).catch(() => null)
      : Promise.resolve(null),
    fetch(`https://api.3cat.cat/videos?data_publicacio=${encodeURIComponent(dateStr)}&tipus_contingut=PPD&ordre=-data_publicacio&items_pagina=80&pagina=1`, { headers: FETCH_HEADERS, signal: AbortSignal.timeout(4500) }).then((r) => r.json()).catch(() => null)
  ]);

  const audiosRaw = [
    ...(aud1?.resposta?.items?.item || []),
    ...(aud2?.resposta?.items?.item || []).filter((x) => {
      const iso = parseCcmaDate(x.data_publicacio);
      if (!iso) return false;
      const hh = Number(iso.slice(11, 13));
      return Number.isFinite(hh) && hh < 5;
    })
  ];
  const audios = audiosRaw
    .map((x) => mapAudioItem(x))
    .filter((i) => i.mp3)
    .sort((a, b) => String(a.data || "").localeCompare(String(b.data || "")));

  // Només vídeos de programes sencers (tipus_contingut === PPD i durada >= 10 min), mai talls
  const videosRaw = (vidRes?.resposta?.items?.item || []).filter(
    (x) => String(x.tipus_contingut || "").toUpperCase() === "PPD"
  );
  const videos = videosRaw
    .map((x) => mapVideoItem(x))
    .filter((i) => i.id && i.titol && (i.durada || 0) >= 600 && (!targetIsoPrefix || String(i.data || "").startsWith(targetIsoPrefix)))
    .sort((a, b) => String(a.data || "").localeCompare(String(b.data || "")));

  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=900");
  return res.status(200).json({ date: dateStr, audios, videos });
}

async function handleMatchAltMedia(req, res) {
  const programaId = String(req.query.programaId || "").trim();
  const isVideo = String(req.query.isVideo || "0") === "1";
  const dateIso = String(req.query.date || "").trim();
  const title = String(req.query.title || "").trim();
  if (!programaId) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    return res.status(200).json({ alt: null });
  }

  const radioProgId = TV_VIDEO_TO_RADIO_PROGRAM[programaId] || programaId;
  const videoProgParam = buildVideosProgramParam(radioProgId);

  const targetDay = dateIso.slice(0, 10); // YYYY-MM-DD
  const targetDaySlash = /^\d{4}-\d{2}-\d{2}$/.test(targetDay)
    ? `${targetDay.slice(8, 10)}/${targetDay.slice(5, 7)}/${targetDay.slice(0, 4)}`
    : "";
  const targetTitleNorm = normalizeMatchText(title);

  const pickBestMatch = (list) => {
    const sameDay = targetDay ? list.filter((i) => String(i.data || "").startsWith(targetDay)) : [];
    return (
      sameDay.find((i) => targetTitleNorm && normalizeMatchText(i.titol).includes(targetTitleNorm.slice(0, 18))) ||
      (sameDay.length === 1 ? sameDay[0] : null) ||
      list.find((i) => targetTitleNorm && normalizeMatchText(i.titol) === targetTitleNorm) ||
      sameDay[0] ||
      null
    );
  };

  const fetchDayAudios = async (daySlash) => {
    const rd = await fetch(
      `https://api.3cat.cat/audios?programaradio_id=${encodeURIComponent(radioProgId)}&tipus_audio=CRTAPROG&data_publicacio=${encodeURIComponent(daySlash)}&items_pagina=20&pagina=1`,
      { headers: FETCH_HEADERS, signal: AbortSignal.timeout(2500) }
    );
    const jd = await rd.json();
    return (jd?.resposta?.items?.item || [])
      .map((x) => mapAudioItem(x))
      .filter((i) => i.mp3)
      .sort((a, b) => String(a.data || "").localeCompare(String(b.data || "")));
  };

  try {
    if (isVideo) {
      // Estem mirant un vídeo -> busquem l'àudio sencer equivalent (o les hores del mateix dia)
      let match = null;
      let alts = null;
      if (targetDaySlash) {
        try {
          const dayList = await fetchDayAudios(targetDaySlash);
          const sameDay = targetDay ? dayList.filter((i) => String(i.data || "").startsWith(targetDay)) : dayList;
          const titleMatch = targetTitleNorm
            ? sameDay.find((i) => normalizeMatchText(i.titol).includes(targetTitleNorm.slice(0, 18)))
            : null;
          if (!titleMatch && sameDay.length >= 2) {
            match = sameDay[0];
            alts = sameDay;
          } else if (sameDay.length === 1) {
            match = sameDay[0];
          } else {
            match = pickBestMatch(dayList);
          }
        } catch (e) {}
      }
      if (!match) {
        const r = await fetch(
          `https://api.3cat.cat/audios?programaradio_id=${encodeURIComponent(radioProgId)}&tipus_audio=CRTAPROG&items_pagina=50&pagina=1`,
          { headers: FETCH_HEADERS, signal: AbortSignal.timeout(3000) }
        );
        const j = await r.json();
        const list = (j?.resposta?.items?.item || [])
          .map((x) => mapAudioItem(x))
          .filter((i) => i.mp3)
          .sort((a, b) => String(a.data || "").localeCompare(String(b.data || "")));
        const sameDay = targetDay ? list.filter((i) => String(i.data || "").startsWith(targetDay)) : [];
        const titleMatch = targetTitleNorm
          ? sameDay.find((i) => normalizeMatchText(i.titol).includes(targetTitleNorm.slice(0, 18)))
          : null;
        if (!titleMatch && sameDay.length >= 2) {
          match = sameDay[0];
          alts = sameDay;
        } else {
          match = pickBestMatch(list);
        }
      }
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=900");
      return res.status(200).json(alts ? { alt: match, alts } : { alt: match });
    } else {
      // Estem escoltant un àudio -> busquem el vídeo de programa sencer (PPD) equivalent
      const fallbackEm = EMISSORES.has(req.query.emissora) ? req.query.emissora : "PUC_CR";
      const hasTvMapping = Boolean(RADIO_TO_TV_VIDEO_PROGRAM[radioProgId]);
      let match = null;
      let sourceParts = [];

      const fetchDayVideoPromise = targetDaySlash
        ? fetch(
            `https://api.3cat.cat/videos?${videoProgParam}&tipus_contingut=PPD&data_publicacio=${encodeURIComponent(targetDaySlash)}&items_pagina=20&pagina=1`,
            { headers: FETCH_HEADERS, signal: AbortSignal.timeout(2500) }
          )
            .then((r) => r.json())
            .then((jd) => {
              const rawDay = (jd?.resposta?.items?.item || []).filter(
                (x) => String(x.tipus_contingut || "").toUpperCase() === "PPD"
              );
              const dayList = rawDay.map((x) => mapVideoItem(x, fallbackEm)).filter((i) => i.id && i.titol && (i.durada || 0) >= 600);
              return pickBestMatch(dayList);
            })
            .catch(() => null)
        : Promise.resolve(null);

      const fetchSourcePartsPromise = (targetDaySlash && hasTvMapping)
        ? fetchDayAudios(targetDaySlash).catch(() => [])
        : Promise.resolve(null);

      const [dayMatch, parallelParts] = await Promise.all([fetchDayVideoPromise, fetchSourcePartsPromise]);
      match = dayMatch;
      if (Array.isArray(parallelParts)) {
        sourceParts = targetDay ? parallelParts.filter((i) => String(i.data || "").startsWith(targetDay)) : parallelParts;
      }

      if (!match) {
        const r = await fetch(
          `https://api.3cat.cat/videos?${videoProgParam}&tipus_contingut=PPD&ordre=-data_publicacio&items_pagina=50&pagina=1`,
          { headers: FETCH_HEADERS, signal: AbortSignal.timeout(3000) }
        );
        const j = await r.json();
        const raw = (j?.resposta?.items?.item || []).filter(
          (x) => String(x.tipus_contingut || "").toUpperCase() === "PPD"
        );
        if (raw.length) {
          const list = raw.map((x) => mapVideoItem(x, fallbackEm)).filter((i) => i.id && i.titol && (i.durada || 0) >= 600);
          match = pickBestMatch(list);
        }
      }

      if (match && targetDaySlash && parallelParts === null) {
        const isTitleMatched = Boolean(
          targetTitleNorm && normalizeMatchText(match.titol).includes(targetTitleNorm.slice(0, 18))
        );
        if (!isTitleMatched) {
          try {
            const extraParts = await fetchDayAudios(targetDaySlash);
            sourceParts = targetDay ? extraParts.filter((i) => String(i.data || "").startsWith(targetDay)) : extraParts;
          } catch (e) {}
        }
      }

      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Cache-Control", match ? "s-maxage=300, stale-while-revalidate=900" : "s-maxage=600, stale-while-revalidate=1800");
      return res.status(200).json(sourceParts.length >= 2 ? { alt: match, sourceParts } : { alt: match });
    }
  } catch (e) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    return res.status(200).json({ alt: null });
  }
}

const TOP_AUDIOS_CACHE = { ts: 0, items: null };
const TOP_AUDIOS_TTL_MS = 15 * 60 * 1000;

async function handleTopAudios(res) {
  if (TOP_AUDIOS_CACHE.items && (Date.now() - TOP_AUDIOS_CACHE.ts) < TOP_AUDIOS_TTL_MS) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=900");
    return res.status(200).json({ items: TOP_AUDIOS_CACHE.items });
  }
  try {
    const html = await fetch("https://www.3cat.cat/catradio/", {
      headers: FETCH_HEADERS,
      signal: AbortSignal.timeout(4500)
    }).then((r) => (r.ok ? r.text() : ""));
    const block = html.split("F-mes-escoltat-catradio")[1]?.split("mixtab-content")[0]
      || html.split("F-mes-escoltat")[1]?.split("mixtab-content")[0]
      || "";
    const ids = [];
    const seen = new Set();
    const linkRegex = /href="[^"]*\/audio\/(\d+)\/?"/g;
    let m;
    while ((m = linkRegex.exec(block)) !== null) {
      if (!seen.has(m[1])) {
        seen.add(m[1]);
        ids.push(m[1]);
        if (ids.length >= 10) break;
      }
    }
    const fetched = await Promise.allSettled(
      ids.map((id) =>
        fetch(`https://api.3cat.cat/audios?id=${encodeURIComponent(id)}&master=yes`, {
          headers: FETCH_HEADERS,
          signal: AbortSignal.timeout(4000)
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((j) => {
            const raw = j?.resposta?.items?.item?.[0];
            if (!raw) return null;
            return mapAudioItem(raw, "PUC_CR");
          })
      )
    );
    const items = fetched
      .filter((r) => r.status === "fulfilled" && r.value)
      .map((r) => r.value)
      .slice(0, 10);
    if (items.length) {
      TOP_AUDIOS_CACHE.items = items;
      TOP_AUDIOS_CACHE.ts = Date.now();
    }
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=900");
    return res.status(200).json({ items });
  } catch (e) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    return res.status(200).json({ items: TOP_AUDIOS_CACHE.items || [] });
  }
}

export default async function handler(req, res) {
  try {
    if (req.query.mode === "sons") return await handleSonsDelDia(res);
    if (req.query.mode === "topAudios") return await handleTopAudios(res);
    if (req.query.mode === "programs") return await handleProgramsRanking(res);
    if (req.query.mode === "program") return await handleProgramAudios(req, res);
    if (req.query.mode === "programHero") return await handleProgramHero(req, res);
    if (req.query.mode === "search") return await handleSearch(req, res);
    if (req.query.mode === "transcript") return await handleTranscript(req, res);

    if (req.query.mode === "resolveVideo") {
      const id = String(req.query.id || "").trim();
      if (!id) return res.status(400).json({ error: "Missing id" });
      const resolved = await resolveVideoById(id);
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=600");
      return res.status(200).json(resolved);
    }

    if (req.query.mode === "programInfo") {
      return await handleProgramInfo(req, res);
    }

    if (req.query.mode === "programDay") {
      return await handleProgramDay(req, res);
    }

    if (req.query.mode === "dayPrograms") {
      return await handleDayPrograms(req, res);
    }

    if (req.query.mode === "matchAltMedia") {
      return await handleMatchAltMedia(req, res);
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
    const target = `https://api.3cat.cat/audios?emissora=${emissora}&tipus_audio=CRTATALL,CRTASEC&items_pagina=30&pagina=${pagina}&master=yes`;

    const response = await fetch(target, { headers: FETCH_HEADERS });
    const data = await response.json();
    const raw = data?.resposta?.items?.item || [];
    const items = raw.map((x) => mapAudioItem(x, emissora, true)).filter((i) => i.mp3);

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
