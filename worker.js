// SADA backend proxy — Cloudflare Worker / Deno Deploy compatible (fetch handler).
// Holds HF_TOKEN as a secret env var; forwards generation to HF Spaces server-side
// so visitors never depend on anonymous ZeroGPU quota. Token never reaches browsers.
const HOSTS = {
  voicetut: "https://mohammedaly22-voicetut-tts.hf.space",
  kokoro: "https://pendrokar-kokoro-tts.hf.space",
  nabra: "https://oddadmix-nabra-saudi-demo.hf.space",
};
const FN_INDEX = { voicetut: 2, kokoro: 0, nabra: 0 };
const ALLOWED_ORIGINS = ["https://engmohamedmamdouh5-glitch.github.io"];
const SPEAKERS = ["Yasmin","Hadeer","Hanan","Mariam","Rana","Sarah","Yara","Ahmed","Ali","Hassan","Karim","Mahmoud","Mohammed","Mostafa","Ramy","Shaker","Tareq","Yehia","Youssef"];
function normalizeSpeaker(s) {
  const t = String(s || "").trim();
  const hit = SPEAKERS.find((x) => x.toLowerCase() === t.toLowerCase());
  return hit || "Yasmin";
}

function corsHeaders(req) {
  const origin = req.headers.get("Origin") || "";
  const allow = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  };
}
function json(req, obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status, headers: { "Content-Type": "application/json", ...corsHeaders(req) },
  });
}
async function queueGenerate(host, fnIndex, data, token) {
  const sh = "sada" + Math.random().toString(36).slice(2, 12);
  const auth = token ? { Authorization: "Bearer " + token } : {};
  const join = await fetch(host + "/gradio_api/queue/join", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...auth },
    body: JSON.stringify({ data, fn_index: fnIndex, session_hash: sh }),
  });
  if (!join.ok) throw new Error("join failed " + join.status);
  const stream = await fetch(host + "/gradio_api/queue/data?session_hash=" + sh, { headers: auth });
  if (!stream.ok || !stream.body) throw new Error("queue stream failed");
  const reader = stream.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  const deadline = Date.now() + 240000;
  while (Date.now() < deadline) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split("\n"); buf = lines.pop();
    for (const line of lines) {
      const t = line.trim();
      if (!t.startsWith("data:")) continue;
      let msg; try { msg = JSON.parse(t.slice(5).trim()); } catch { continue; }
      if (msg.msg === "process_completed") {
        if (msg.success && msg.output && msg.output.data) return msg.output.data;
        throw new Error((msg.output && msg.output.error) || "generation failed");
      }
      if (msg.msg === "process_failed") throw new Error("generation failed");
    }
  }
  throw new Error("generation timeout");
}
async function audioResponse(req, outData, host, token) {
  const first = outData && outData[0];
  const url = typeof first === "string" ? first : (first && (first.url || (first.path && host + "/gradio_api/file=" + first.path)));
  if (!url) throw new Error("no audio in result");
  const auth = token ? { Authorization: "Bearer " + token } : {};
  const audio = await fetch(url, { headers: auth });
  if (!audio.ok) throw new Error("audio fetch failed");
  return new Response(audio.body, {
    headers: { "Content-Type": audio.headers.get("Content-Type") || "audio/wav", ...corsHeaders(req) },
  });
}
async function handle(req, env) {
  const token = (env && env.HF_TOKEN) || "";
  const url = new URL(req.url);
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders(req) });
  if (url.pathname === "/health") return json(req, { ok: true, service: "sada-backend" });
  if (req.method !== "POST") return json(req, { error: "method not allowed" }, 405);
  try {
    if (url.pathname === "/clone") {
      const form = await req.formData();
      const text = String(form.get("text") || "").slice(0, 1000);
      const refText = String(form.get("ref_text") || "");
      const speed = Math.min(1.5, Math.max(0.5, Number(form.get("speed")) || 1));
      const file = form.get("ref_audio");
      if (!text || !file) return json(req, { error: "text and ref_audio required" }, 400);
      const up = new FormData();
      up.append("files", file, file.name || "ref.wav");
      const auth = token ? { Authorization: "Bearer " + token } : {};
      const upRes = await fetch(HOSTS.voicetut + "/gradio_api/upload", { method: "POST", headers: auth, body: up });
      if (!upRes.ok) throw new Error("upload failed");
      const paths = await upRes.json();
      const ref = { path: paths[0], orig_name: file.name || "ref.wav", mime_type: file.type || "audio/wav", size: file.size || null, is_stream: false, meta: { _type: "gradio.FileData" } };
      const out = await queueGenerate(HOSTS.voicetut, FN_INDEX.voicetut, [text, "arz", "clone", null, ref, refText || null, 32, 2.0, speed, true], token);
      return audioResponse(req, out, HOSTS.voicetut, token);
    }
    const body = await req.json().catch(() => ({}));
    const text = String(body.text || "").slice(0, 1000);
    if (!text) return json(req, { error: "text required" }, 400);
    const speed = Math.min(1.5, Math.max(0.5, Number(body.speed) || 1));
    if (url.pathname === "/egyptian") {
      const speaker = normalizeSpeaker(body.speaker);
      const out = await queueGenerate(HOSTS.voicetut, FN_INDEX.voicetut, [text, "arz", "builtin", speaker, null, null, 32, 2.0, speed, true], token);
      return audioResponse(req, out, HOSTS.voicetut, token);
    }
    if (url.pathname === "/english") {
      const voice = String(body.voice || "af_heart");
      const out = await queueGenerate(HOSTS.kokoro, FN_INDEX.kokoro, [text, voice, speed], token);
      return audioResponse(req, out, HOSTS.kokoro, token);
    }
    if (url.pathname === "/saudi") {
      const out = await queueGenerate(HOSTS.nabra, FN_INDEX.nabra, [text, speed], token);
      return audioResponse(req, out, HOSTS.nabra, token);
    }
    return json(req, { error: "not found" }, 404);
  } catch (e) {
    return json(req, { error: String(e && e.message || e) }, 502);
  }
}
export default { fetch: handle };
