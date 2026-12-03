/**
 * Resum per IA de la transcripció d'un tall de Catalunya Ràdio / 3Cat.
 * Requereix una clau d'API a les variables d'entorn de Vercel:
 *   GEMINI_API_KEY (o GOOGLE_API_KEY), OPENAI_API_KEY, GROQ_API_KEY o ANTHROPIC_API_KEY.
 */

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

    const clipped = rawText.slice(0, 28000);
    const prompt = [
      "Ets un periodista i editor de Catalunya Ràdio / 3Cat.",
      "Redacta un resum real, sintètic i redactat amb les teves pròpies paraules en català (MAI copiïs frases literals de la transcripció).",
      "Explica de què tracta el tall, les idees principals i les conclusions o dades rellevants.",
      "Format: 1 frase breu de context + 3 o 4 punts clau concisos començant amb «• ».",
      program ? `Programa: ${program}` : "",
      title ? `Títol: ${title}` : "",
      `Transcripció:\n${clipped}`
    ].filter(Boolean).join("\n");

    const geminiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
    const openaiKey = process.env.OPENAI_API_KEY;
    const groqKey = process.env.GROQ_API_KEY;
    const anthropicKey = process.env.ANTHROPIC_API_KEY;

    let lastProviderError = "";

    if (geminiKey) {
      const geminiErrors = [];
      const tryGeminiModel = async (model) => {
        const r = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [{ parts: [{ text: prompt }] }],
              generationConfig: { temperature: 0.35, maxOutputTokens: 1024 }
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
      const baseModels = ["gemini-flash-lite-latest", "gemini-flash-latest", "gemini-2.5-flash", "gemini-2.5-flash-lite"];
      for (const model of baseModels) {
        tried.add(model);
        const out = await tryGeminiModel(model);
        if (out) return res.status(200).json({ summary: out, mode: "ai", provider: model });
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
            if (out) return res.status(200).json({ summary: out, mode: "ai", provider: model });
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
          temperature: 0.35,
          max_tokens: 500
        })
      });
      if (r.ok) {
        const j = await r.json();
        const out = j?.choices?.[0]?.message?.content?.trim();
        if (out) return res.status(200).json({ summary: out, mode: "ai", provider: openaiKey ? "openai" : "groq" });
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
          max_tokens: 500,
          messages: [{ role: "user", content: prompt }]
        })
      });
      if (r.ok) {
        const j = await r.json();
        const out = j?.content?.[0]?.text?.trim();
        if (out) return res.status(200).json({ summary: out, mode: "ai", provider: "anthropic" });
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
