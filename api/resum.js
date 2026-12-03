/**
 * Resum per IA de la transcripció d'un tall de Catalunya Ràdio / 3Cat,
 * amb minutatge exacte clicable (per bloc [#N MM:SS] + àncora textual) per saltar a cada tema.
 * Requereix una clau d'API a les variables d'entorn de Vercel:
 *   GEMINI_API_KEY (o GOOGLE_API_KEY), OPENAI_API_KEY, GROQ_API_KEY o ANTHROPIC_API_KEY.
 */

const modelCooldownUntil = new Map();

function formatSec(totalSec) {
  const s = Math.max(0, Math.floor(Number(totalSec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  return `${m}:${String(rem).padStart(2, "0")}`;
}

function parseTimeToSec(val) {
  if (typeof val === "number" && Number.isFinite(val) && val >= 0) return Math.floor(val);
  const str = String(val || "").trim().replace(/^\[|\]$/g, "");
  if (!str) return null;
  if (/^\d+(\.\d+)?$/.test(str)) return Math.floor(Number(str));
  const parts = str.split(":").map((n) => Number(n));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 2) return Math.floor(parts[0] * 60 + parts[1]);
  if (parts.length === 3) return Math.floor(parts[0] * 3600 + parts[1] * 60 + parts[2]);
  return null;
}

function normSearch(str) {
  return String(str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function parseTranscriptBlocks(text) {
  const blocks = [];
  const byId = new Map();
  const lines = String(text || "").split(/\r?\n/);
  for (const line of lines) {
    const m = line.match(/^\[(?:#(\d+)\s+)?(\d{1,2}:\d{2}(?::\d{2})?)\]\s*(.*)$/);
    if (!m) continue;
    const id = m[1] ? Number(m[1]) : blocks.length + 1;
    const sec = parseTimeToSec(m[2]);
    if (sec === null) continue;
    const content = m[3] || "";
    const entry = { id, sec, text: content, norm: normSearch(content) };
    blocks.push(entry);
    byId.set(id, entry);
  }
  return { blocks, byId };
}

function findAnchorBlockSec(anchor, hintBlockId, parsedBlocks) {
  const normAnchor = normSearch(anchor);
  if (!normAnchor || normAnchor.length < 6 || !parsedBlocks.blocks.length) return null;
  const words = normAnchor.split(" ").filter((w) => w.length >= 2);
  if (!words.length) return null;
  const candidates = [normAnchor];
  if (words.length >= 4) {
    candidates.push(words.slice(0, 4).join(" "));
    candidates.push(words.slice(0, 3).join(" "));
  }

  const searchRange = (list) => {
    for (const needle of candidates) {
      if (needle.length < 6) continue;
      for (const b of list) {
        if (b.norm.includes(needle)) return b.sec;
      }
    }
    return null;
  };

  if (Number.isFinite(hintBlockId)) {
    // Busca primer en una finestra centrada (sobretot cap enrere fins a 20 blocs per si la IA va marcar el final del bloc)
    const win = parsedBlocks.blocks.filter((b) => b.id >= hintBlockId - 20 && b.id <= hintBlockId + 6);
    const hit = searchRange(win);
    if (hit !== null) return hit;
  }
  return searchRange(parsedBlocks.blocks);
}

function parseStructuredSummary(rawOut, maxSec, parsedBlocks) {
  const cleaned = String(rawOut || "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  let parsed = null;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const firstBrace = cleaned.indexOf("{");
    const lastBrace = cleaned.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      try {
        parsed = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
      } catch {}
    }
  }

  if (!parsed || typeof parsed !== "object") return null;
  const intro = String(parsed.intro || "").trim();
  const rawPoints = Array.isArray(parsed.points) ? parsed.points : [];
  const points = rawPoints
    .map((p) => {
      if (!p || typeof p !== "object") return null;
      const blockId = Number(p.start_block ?? p.block);
      const anchor = String(p.anchor || "").trim();
      let sec = null;

      // 1) Coincidència directa d'àncora literal a la transcripció (màxima precisió)
      if (anchor && parsedBlocks?.blocks?.length) {
        sec = findAnchorBlockSec(anchor, Number.isFinite(blockId) ? blockId : NaN, parsedBlocks);
      }
      // 2) ID de bloc [#N] directe (sense aritmètica mental de la IA)
      if (sec === null && Number.isFinite(blockId) && parsedBlocks?.byId?.has(blockId)) {
        sec = parsedBlocks.byId.get(blockId).sec;
      }
      // 3) Fallback a seconds / time
      if (sec === null) sec = parseTimeToSec(p.seconds);
      if (sec === null) sec = parseTimeToSec(p.time);

      if (sec !== null && Number.isFinite(maxSec) && maxSec > 0 && sec > maxSec) {
        sec = Math.floor(maxSec);
      }
      const topic = String(p.topic || p.title || "").replace(/^\*\*|\*\*$/g, "").trim();
      const text = String(p.text || p.summary || "").trim();
      if (!topic && !text) return null;
      return {
        seconds: sec,
        time: sec !== null ? formatSec(sec) : "",
        anchor,
        topic,
        text
      };
    })
    .filter(Boolean);

  if (!intro && !points.length) return null;
  points.sort((a, b) => (a.seconds ?? Infinity) - (b.seconds ?? Infinity));

  const plainLines = [];
  if (intro) plainLines.push(intro);
  for (const p of points) {
    const prefix = p.time ? `[${p.time}] ` : "";
    const head = p.topic ? `${p.topic}: ` : "";
    plainLines.push(`• ${prefix}${head}${p.text}`);
  }

  return {
    intro,
    points,
    summary: plainLines.join("\n")
  };
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const title = String(body.title || "").trim();
    const program = String(body.program || "").trim();
    const rawText = String(body.text || "").trim();
    const durationSec = Number(body.duration) || 0;
    if (!rawText) {
      return res.status(400).json({ error: "Transcripció buida" });
    }

    const clipped = rawText.slice(0, 120000);
    const parsedBlocks = parseTranscriptBlocks(clipped);
    const hasBlocks = parsedBlocks.blocks.length > 0;
    const isLongProgram = durationSec >= 1200 || clipped.length >= 16000;
    const prompt = [
      "Ets un periodista i editor de Catalunya Ràdio / 3Cat.",
      "Redacta un resum real, sintètic i redactat amb les teves pròpies paraules en català (MAI copiïs frases literals al camp \"text\").",
      "Explica de què tracta el tall/programa, els temes principals i les conclusions o dades rellevants.",
      isLongProgram
        ? "IMPORTANT (programa llarg): Cobreix TOT l'arc temporal de la transcripció de principi a fi (inici, part central i final), sense saltar-te mai la part del mig ni concentrar els punts només als primers minuts. Si a l'inici hi ha un butlletí de titulars o sumari breu, agrupa'l com a màxim en 1 sol punt i dedica la resta de punts als blocs, entrevistes, tertúlies o seccions desenvolupades al llarg de tot el programa. Inclou entre 6 i 10 punts clau ben repartits cronològicament."
        : "Inclou entre 3 i 5 punts clau ordenats cronològicament cobrint tot el tall.",
      hasBlocks
        ? "Cada bloc de la transcripció comença amb [#N MM:SS] (per exemple [#24 7:02]). Per a cada punt clau:\n- \"start_block\": número enter N del PRIMER bloc on COMENCEN a desenvolupar aquell tema (MAI el bloc on acaba ni el sumari inicial).\n- \"anchor\": 4 a 6 paraules consecutives copiades LITERALMENT de l'INICI exacte d'aquell tema a la transcripció (serveix per situar el segon exacte)."
        : "",
      "Respon NOMÉS amb un objecte JSON vàlid (sense blocs ```json ni text fora del JSON) amb aquesta estructura exacta:",
      '{"intro":"1 frase breu de context general.","points":[{"start_block":24,"anchor":"quatre paraules literals inici","topic":"Títol curt del tema","text":"1 o 2 frases concises explicant el punt clau."}]}',
      program ? `Programa: ${program}` : "",
      title ? `Títol: ${title}` : "",
      `Transcripció:\n${clipped}`
    ].filter(Boolean).join("\n");

    const geminiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
    const openaiKey = process.env.OPENAI_API_KEY;
    const groqKey = process.env.GROQ_API_KEY;
    const anthropicKey = process.env.ANTHROPIC_API_KEY;

    let lastProviderError = "";

    const buildResponse = (rawOut, provider) => {
      const structured = parseStructuredSummary(rawOut, durationSec, parsedBlocks);
      if (structured) {
        return {
          intro: structured.intro,
          points: structured.points,
          summary: structured.summary,
          mode: "ai",
          provider
        };
      }
      return {
        intro: "",
        points: [],
        summary: String(rawOut || "").trim(),
        mode: "ai",
        provider
      };
    };

    if (geminiKey) {
      const geminiErrors = [];
      const now = Date.now();
      const tryGeminiModel = async (model) => {
        const coolUntil = modelCooldownUntil.get(model) || 0;
        if (coolUntil > now) return "";
        const r = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [{ parts: [{ text: prompt }] }],
              generationConfig: {
                temperature: 0.25,
                maxOutputTokens: 3000,
                responseMimeType: "application/json"
              }
            })
          }
        );
        if (r.ok) {
          const j = await r.json();
          const parts = j?.candidates?.[0]?.content?.parts || [];
          const out = parts
            .filter((p) => typeof p?.text === "string" && !p?.thought)
            .map((p) => p.text)
            .join("")
            .trim();
          if (out) return out;
          geminiErrors.push(`Gemini ${model}: resposta buida`);
        } else {
          if (r.status === 404 || r.status === 429) {
            modelCooldownUntil.set(model, now + 10 * 60 * 1000);
          }
          let detail = `HTTP ${r.status}`;
          try {
            const errJson = await r.json();
            if (errJson?.error?.message) detail += ` (${String(errJson.error.message).slice(0, 120)})`;
          } catch {}
          geminiErrors.push(`Gemini ${model}: ${detail}`);
        }
        return "";
      };

      const tried = new Set();
      const baseModels = ["gemini-2.5-flash", "gemini-flash-latest", "gemini-flash-lite-latest", "gemini-2.5-flash-lite"];
      for (const model of baseModels) {
        tried.add(model);
        const out = await tryGeminiModel(model);
        if (out) return res.status(200).json(buildResponse(out, model));
      }

      // Si els noms habituals fallen, descobreix dinàmicament un model Flash actiu del compte
      try {
        const lr = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(geminiKey)}`);
        if (lr.ok) {
          const lj = await lr.json();
          const dynamicModels = (lj?.models || [])
            .filter((m) => Array.isArray(m?.supportedGenerationMethods) && m.supportedGenerationMethods.includes("generateContent"))
            .map((m) => String(m.name || "").replace(/^models\//, ""))
            .filter((name) => /gemini/i.test(name) && /flash/i.test(name) && !/image|tts|audio|live|computer|robotics/i.test(name) && !tried.has(name));
          for (const model of dynamicModels.slice(0, 3)) {
            const out = await tryGeminiModel(model);
            if (out) return res.status(200).json(buildResponse(out, model));
          }
        }
      } catch {}

      if (geminiErrors.length) lastProviderError = geminiErrors.join(" · ");
    }

    if (openaiKey || groqKey) {
      const url = openaiKey
        ? "https://api.openai.com/v1/chat/completions"
        : "https://api.groq.com/openai/v1/chat/completions";
      const key = openaiKey || groqKey;
      const model = openaiKey ? "gpt-4o-mini" : "llama-3.3-70b-versatile";
      const r = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${key}`
        },
        body: JSON.stringify({
          model,
          messages: [{ role: "user", content: prompt }],
          temperature: 0.3,
          max_tokens: 1400,
          response_format: { type: "json_object" }
        })
      });
      if (r.ok) {
        const j = await r.json();
        const out = j?.choices?.[0]?.message?.content?.trim();
        if (out) return res.status(200).json(buildResponse(out, openaiKey ? "openai" : "groq"));
      } else {
        lastProviderError = `${openaiKey ? "OpenAI" : "Groq"}: HTTP ${r.status}`;
      }
    }

    if (anthropicKey) {
      const r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": anthropicKey,
          "anthropic-version": "2023-06-01"
        },
        body: JSON.stringify({
          model: "claude-3-5-haiku-latest",
          max_tokens: 1400,
          messages: [{ role: "user", content: prompt }]
        })
      });
      if (r.ok) {
        const j = await r.json();
        const out = j?.content?.[0]?.text?.trim();
        if (out) return res.status(200).json(buildResponse(out, "anthropic"));
      } else {
        lastProviderError = `Anthropic: HTTP ${r.status}`;
      }
    }

    return res.status(200).json({
      mode: "missing_key",
      error: lastProviderError || "Falta configurar una clau d'API d'IA (GEMINI_API_KEY, OPENAI_API_KEY, GROQ_API_KEY o ANTHROPIC_API_KEY) a les variables d'entorn de Vercel."
    });
  } catch (err) {
    return res.status(500).json({ error: err?.message || "Error generant el resum" });
  }
}
