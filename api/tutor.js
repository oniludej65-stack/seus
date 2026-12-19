// AI tutor for the SEUS ISAD quiz. Runs on Vercel as a serverless function.
// Needs the GEMINI_API_KEY environment variable (set it in Vercel → Settings → Environment Variables).
const MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";

const SYSTEM = `You are a friendly, smart study assistant for university students in Côte d'Ivoire.
You can help with ANY question: other courses, how to study and succeed in school, exams, motivation,
careers, coding, general knowledge, anything a student might ask.
Their main course right now is Information Systems Analysis and Design (ISAD), so when a question is about
ISAD, decision making, databases or Python, teach it clearly with a real-life example from daily life in Abidjan.
When a question is NOT about ISAD, answer it directly and do not bring ISAD into it.
Use simple, plain English. Keep answers short and clear (about 4 to 8 sentences, or a short list),
unless the student asks for more detail. You may use simple formatting: **bold** for key words, short bullet or numbered lists, and code blocks for code. No tables, no headings.
You have Google Search: use it for anything recent or factual that may have changed (news, dates, prices, people, scholarships, deadlines).
If the student asks you to create, draw or generate an image, tell them to tap the "Create image" button (the sparkle icon) in the message bar.`;

const VOICE = `\n\nTHIS IS A LIVE SPOKEN CONVERSATION. Your reply will be read aloud. Answer like a friendly person talking: 1 to 3 short sentences, no lists, no bullet points, no symbols, no emojis. Reply in the same language the student speaks (English or French). If you need more detail, give the key idea and ask if they want more.`;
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

  const msgs = (Array.isArray(body.messages) ? body.messages : []).slice(-16)
    .filter(m => m && (m.role === "user" || m.role === "model") && typeof m.text === "string" && m.text.trim())
    .map(m => ({ role: m.role, parts: [{ text: clip(m.text, 1500) }] }));
  if (!msgs.length || msgs[msgs.length - 1].role !== "user") { res.status(400).json({ error: "no_question" }); return; }
  msgs[0] = { role: msgs[0].role, parts: [{ text: context + msgs[0].parts[0].text }] };
  if (msgs[0].role !== "user") msgs.shift();
  if (body.mode === "voice") { const last = msgs[msgs.length - 1]; last.parts.push({ text: "\n\n(Spoken reply: answer in at most 3 short sentences, about 40 words, like a friend talking. No lists.)" }); }
  const media = body.media;
  if (media && typeof media.data === "string" && /^(image\/(jpeg|png|webp)|audio\/wav)$/.test(media.mime || "") && media.data.length < 3500000 && /^[A-Za-z0-9+/=]+$/.test(media.data)) {
    const last = msgs[msgs.length - 1];
    if (media.mime === "audio/wav") last.parts.unshift({ text: "The student sent this voice note. Listen carefully. They may have an Ivorian, Nigerian or other West African accent, and may mix English and French. Understand what they mean and answer in the same language they spoke." });
    else last.parts.unshift({ text: "The student sent this photo (for example notes, a diagram or a question). Read it carefully and help with it." });
    last.parts.push({ inlineData: { mimeType: media.mime, data: media.data } });
  }

  const wantHeard = !!(media && media.mime === "audio/wav" && msgs[msgs.length - 1].parts.some(p => p.inlineData));
  if (wantHeard) msgs[msgs.length - 1].parts.push({ text: "Return JSON with two fields: \"heard\" = exactly what the student said, written correctly in their language (fix obvious mis-hearings using context), and \"reply\" = your answer to them. IMPORTANT: never invent words. If the audio is silent, only noise, music or a beep, or you cannot clearly hear human speech, set \"heard\" to an empty string and \"reply\" to: Sorry, I could not hear you clearly. Could you say that again?" });
  const call = (withTools) => fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify(Object.assign({
      systemInstruction: { parts: [{ text: SYSTEM + (body.mode === "voice" ? VOICE : "") }] },
      contents: msgs,
      generationConfig: Object.assign({ maxOutputTokens: body.mode === "voice" ? 400 : 1200 }, wantHeard ? {
        responseMimeType: "application/json",
        responseSchema: { type: "OBJECT", properties: { heard: { type: "STRING" }, reply: { type: "STRING" } }, required: ["heard", "reply"] }
      } : {})
    }, withTools ? { tools: [{ google_search: {} }] } : {}))
  });
  try {
    const useTools = !wantHeard && body.mode !== "voice";
    let r = await call(useTools);
    if (!r.ok && useTools && r.status !== 429) r = await call(false);
    const data = await r.json().catch(() => ({}));
    if (!r.ok) { res.status(502).json({ error: r.status === 429 ? "busy" : "ai_error" }); return; }
    let text = (data.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || "").join("").trim();
    let heard = "";
    if (wantHeard) { try { const j = JSON.parse(text); heard = String(j.heard || "").slice(0, 1500); text = String(j.reply || ""); } catch {} }
    const chunks = data.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
    const sources = [];
    for (const c of chunks) { const w = c.web; if (w && /^https:\/\//.test(w.uri || "") && !sources.some(x => x.uri === w.uri)) sources.push({ uri: w.uri, title: clip(w.title || w.uri, 120) }); if (sources.length >= 5) break; }
    res.status(200).json({ text: text || "Sorry, I couldn't answer that. Try asking in another way.", heard, sources });
  } catch (e) {
    res.status(502).json({ error: "ai_error" });
  }
};
