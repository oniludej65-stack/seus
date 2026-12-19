// Image generation for the SEUS AI tutor (Gemini "Nano Banana" image models).
// Uses the same GEMINI_API_KEY. Optional: GEMINI_IMAGE_MODEL to choose another image model.
const MODELS = [process.env.GEMINI_IMAGE_MODEL || "gemini-3.1-flash-image", "gemini-3.1-flash-lite-image"];
const clip = (s, n) => String(s ?? "").slice(0, n);

module.exports = async function handler(req, res) {
  if (req.method !== "POST") { res.status(405).json({ error: "Use POST" }); return; }
  const key = process.env.GEMINI_API_KEY;
  if (!key) { res.status(500).json({ error: "no_key" }); return; }
  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body || {};
  const prompt = clip(body.prompt, 1500).trim();
  if (!prompt) { res.status(400).json({ error: "no_prompt" }); return; }

  const parts = [{ text: "Create an image for a university student. Make it clear, accurate and good-looking. If it is a diagram, label it clearly in English. Request: " + prompt }];
  const img = body.image;
  if (img && typeof img.data === "string" && /^image\/(jpeg|png|webp)$/.test(img.mime || "") && img.data.length < 3500000 && /^[A-Za-z0-9+/=]+$/.test(img.data)) {
    parts.push({ inlineData: { mimeType: img.mime, data: img.data } });
    parts[0].text = "Edit or use this picture as described. " + parts[0].text;
  }

  let lastErr = "ai_error";
  for (const model of [...new Set(MODELS)]) {
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig: { responseModalities: ["TEXT", "IMAGE"] } })
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        const msg = JSON.stringify(data.error || {}).toLowerCase();
        lastErr = r.status === 429 ? (msg.includes("quota") || msg.includes("free") ? "no_quota" : "busy") : r.status === 403 || msg.includes("billing") ? "no_quota" : "ai_error";
        continue;
      }
      const ps = data.candidates?.[0]?.content?.parts || [];
      const pic = ps.find(p => p.inlineData && /^image\//.test(p.inlineData.mimeType || ""));
      const text = ps.filter(p => p.text && !p.thought).map(p => p.text).join("").trim();
      if (!pic) { lastErr = "no_image"; continue; }
      res.status(200).json({ mime: pic.inlineData.mimeType, data: pic.inlineData.data, text: clip(text, 600) });
      return;
    } catch (e) { lastErr = "ai_error"; }
  }
  res.status(502).json({ error: lastErr });
};
