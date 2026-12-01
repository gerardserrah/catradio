/**
 * Resum automàtic per IA de la transcripció d'un tall de Catalunya Ràdio / 3Cat.
 * Suporta GEMINI_API_KEY, OPENAI_API_KEY o GROQ_API_KEY a les variables d'entorn de Vercel,
 * amb fallback extractiu en català si no hi ha cap clau configurada.
 */

function extractiveCatalanSummary(text, title) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (!clean) return "No hi ha text suficient per resumir.";

  const rawSentences = clean
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 28 && s.length <= 280);

  if (rawSentences.length <= 4) {
    return rawSentences.map((s) => `• ${s}`).join("\n");
  }

  const stop = new Set([
    "que", "del", "els", "les", "amb", "per", "una", "uns", "unes", "com", "més",
    "però", "aquest", "aquesta", "aquests", "aquestes", "això", "allò", "també",
    "molt", "quan", "on", "qui", "què", "està", "són", "era", "va", "van", "han",
    "hem", "heu", "ens", "vos", "seu", "seva", "seus", "seves", "llur", "tot", "tota"
  ]);

  const freq = new Map();
  const words = clean.toLowerCase().match(/[a-zàáèéíïòóúüç·]{4,}/g) || [];
  for (const w of words) {
    if (stop.has(w)) continue;
    freq.set(w, (freq.get(w) || 0) + 1);
  }
  const titleWords = new Set((String(title || "").toLowerCase().match(/[a-zàáèéíïòóúüç·]{4,}/g) || []));

  const scored = rawSentences.map((s, idx) => {
    const sw = s.toLowerCase().match(/[a-zàáèéíïòóúüç·]{4,}/g) || [];
    let score = 0;
    for (const w of sw) {
      score += (freq.get(w) || 0);
      if (titleWords.has(w)) score += 4;
    }
    score = score / Math.sqrt(Math.max(4, sw.length));
    if (idx < 2) score *= 1.2;
    return { s, idx, score };
  });

  const top = scored
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .sort((a, b) => a.idx - b.idx)
    .map((x) => `• ${x.s}`);

  return top.join("\n");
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
    const rawText = String(body.text || "").replace(/\s+/g, " ").trim();
    if (!rawText) {
      return res.status(400).json({ error: "Transcripció buida" });
    }

    const clipped = rawText.slice(0, 24000);
    const prompt = [
      "Ets un editor de Catalunya Ràdio / 3Cat.",
      "Fes un resum clar, fidel i directe en català de la següent transcripció d'àudio.",
      "Format: 1 frase curta d'introducció + 3 o 4 punts clau concisos amb «• » (sense títols llargs ni markdown complex).",
      program ? `Programa: ${program}` : "",
      title ? `Títol: ${title}` : "",
      `Transcripció:\n${clipped}`
    ].filter(Boolean).join("\n");

    const geminiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
    const openaiKey = process.env.OPENAI_API_KEY;
    const groqKey = process.env.GROQ_API_KEY;

    if (geminiKey) {
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.3, maxOutputTokens: 450 }
          })
        }
      );
      if (r.ok) {
        const j = await r.json();
        const out = j?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
        if (out) return res.status(200).json({ summary: out, mode: "ai", provider: "gemini" });
      }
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
          max_tokens: 450
        })
      });
      if (r.ok) {
        const j = await r.json();
        const out = j?.choices?.[0]?.message?.content?.trim();
        if (out) return res.status(200).json({ summary: out, mode: "ai", provider: openaiKey ? "openai" : "groq" });
      }
    }

    // Fallback local/extractiu sense dependència externa
    const fallback = extractiveCatalanSummary(clipped, title);
    return res.status(200).json({ summary: fallback, mode: "extractive" });
  } catch (err) {
    return res.status(500).json({ error: err?.message || "Error generant el resum" });
  }
}
