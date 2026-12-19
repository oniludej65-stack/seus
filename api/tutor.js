// AI tutor for the SEUS ISAD quiz. Runs on Vercel as a serverless function.
// Needs the GEMINI_API_KEY environment variable (set it in Vercel → Settings → Environment Variables).
const MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";

const SYSTEM = `You are a friendly tutor for university students in Côte d'Ivoire studying
Information Systems Analysis and Design (ISAD), including decision making, decision support systems,
databases and some Python. Explain in simple, plain English, as if to a classmate.
Keep answers short: 3 to 6 sentences, or a short list. Always give one real-life example,
for instance a shop, a school portal, a hospital or mobile money in Abidjan.
If a quiz question is given, explain why the correct answer is right and, if the student chose
a wrong answer, why that choice is wrong. Do not use markdown headings or tables.
Only help with study topics. If asked something unrelated, kindly bring the student back to the course.`;

const clip = (s, n) => String(s ?? "").slice(0, n);

module.exports = async function handler(req, res) {
  if (req.method !== "POST") { res.status(405).json({ error: "Use POST" }); return; }
  const key = process.env.GEMINI_API_KEY;
  if (!key) { res.status(500).json({ error: "no_key" }); return; }

  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body || {};

  const ctx = body.context || {};
  let context = "";
  if (ctx.question) {
    context = `Quiz question (topic: ${clip(ctx.topic, 80)}): ${clip(ctx.question, 500)}\n` +
      `Options: ${(Array.isArray(ctx.options) ? ctx.options : []).slice(0, 4).map(o => clip(o, 200)).join(" | ")}\n` +
      `Correct answer: ${clip(ctx.correct, 200)}\n` +
      (ctx.picked ? `The student chose: ${clip(ctx.picked, 200)}\n` : "") +
      `Short explanation from the quiz: ${clip(ctx.explanation, 400)}\n\n`;
  } else if (ctx.topic) {
    context = `The student is studying the topic: ${clip(ctx.topic, 80)}.\n\n`;
  }

  const msgs = (Array.isArray(body.messages) ? body.messages : []).slice(-10)
    .filter(m => m && (m.role === "user" || m.role === "model") && typeof m.text === "string" && m.text.trim())
    .map(m => ({ role: m.role, parts: [{ text: clip(m.text, 1500) }] }));
  if (!msgs.length || msgs[msgs.length - 1].role !== "user") { res.status(400).json({ error: "no_question" }); return; }
  msgs[0] = { role: msgs[0].role, parts: [{ text: context + msgs[0].parts[0].text }] };
  if (msgs[0].role !== "user") msgs.shift();

  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM }] },
        contents: msgs,
        generationConfig: { maxOutputTokens: 600 }
      })
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) { res.status(502).json({ error: r.status === 429 ? "busy" : "ai_error" }); return; }
    const text = (data.candidates?.[0]?.content?.parts || []).map(p => p.text || "").join("").trim();
    res.status(200).json({ text: text || "Sorry, I couldn't answer that. Try asking in another way." });
  } catch (e) {
    res.status(502).json({ error: "ai_error" });
  }
};
