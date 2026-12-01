// Talls a la carta: proxy i normalització de l'API oficial d'àudios de 3Cat (la mateixa que fan servir les apps)
const EMISSORES = new Set(["PUC_CR", "PUC_CI", "PUC_ICAT", "PUC_CM"]);
const AUDIO_BASE = "https://audios.3catvideos.cat/multimedia/";

function parseCcmaDate(str) {
  // "29/11/2026 13:30:00" (hora de Catalunya)
  const m = String(str || "").match(/^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  return `${m[3]}-${m[2]}-${m[1]}T${m[4]}:${m[5]}:${m[6] || "00"}`;
}

function durationToSeconds(str) {
  const parts = String(str || "").split(":").map((n) => parseInt(n, 10) || 0);
  if (parts.length !== 3) return 0;
  return parts[0] * 3600 + parts[1] * 60 + parts[2];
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

export default async function handler(req, res) {
  const emissora = EMISSORES.has(req.query.emissora) ? req.query.emissora : "PUC_CR";
  const pagina = Math.max(1, Math.min(50, parseInt(req.query.pagina, 10) || 1));
  const target = `https://api.3cat.cat/audios?emissora=${emissora}&tipus_audio=CRTATALL,CRTASEC&items_pagina=30&pagina=${pagina}`;

  try {
    const response = await fetch(target, { headers: { "User-Agent": "Mozilla/5.0", "Referer": "https://www.3cat.cat/" } });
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
