// Satu pintu ke tiga penyedia AI yang bisa dipilih owner di Konsol Owner › Otak AI:
// Google Gemini, ChatGPT (OpenAI), dan Claude (Anthropic). Salinan file ini SAMA PERSIS di kas-soal-ai dan kas-faq-ai
// (dicek oleh scripts/ai-providers.test.mjs), karena tiap fungsi diunggah sendiri-sendiri.
// Secret: GEMINI_API_KEY (gratis), GEMINI_API_KEY_PAID, OPENAI_API_KEY, ANTHROPIC_API_KEY. Isi kunci tidak pernah dikirim ke peramban.

export type Provider = 'gemini' | 'openai' | 'claude'
export type Brain = 'hemat' | 'standar' | 'pintar'
export type Part = { text: string } | { inline_data: { mime_type: string; data: string } }
export type Route = { provider: Provider; model: string; key: string }
export type Answer = { status: number; text: string; message: string | undefined }
export type Ask = { system: string; parts: Part[]; schema?: Record<string, unknown>; maxTokens: number; timeoutMs: number; temperature?: number }

export const OPENAI_MODELS: Record<Brain, string> = { hemat: 'gpt-6-luna', standar: 'gpt-6.1-terra', pintar: 'gpt-6.2-sol' }
export const CLAUDE_MODELS: Record<Brain, string> = { hemat: 'claude-haiku-5-5', standar: 'claude-sonnet-5-5', pintar: 'claude-opus-5-5' }
const EFFORT: Record<Brain, string> = { hemat: 'low', standar: 'low', pintar: 'medium' }

export type Config = { provider: Provider; brain: Brain; wantsPaid: boolean }
export function readConfig(raw: unknown): Config {
  const c = (raw ?? {}) as { provider?: string; brain?: string; key_tier?: string }
  const provider = c.provider === 'openai' || c.provider === 'claude' ? c.provider : 'gemini'
  const brain = c.brain === 'hemat' || c.brain === 'pintar' ? c.brain : 'standar'
  return { provider, brain, wantsPaid: c.key_tier === 'berbayar' }
}

export type Keys = { gemini?: string; geminiPaid?: string; openai?: string; claude?: string }
export function readKeys(env: (name: string) => string | undefined): Keys {
  return { gemini: env('GEMINI_API_KEY'), geminiPaid: env('GEMINI_API_KEY_PAID'), openai: env('OPENAI_API_KEY'), claude: env('ANTHROPIC_API_KEY') }
}

// Urutan percobaan: penyedia pilihan owner dulu (dicoba dua kali), lalu Gemini sebagai cadangan bila kuncinya ada.
// Bila kunci penyedia pilihan belum dipasang, langsung memakai Gemini agar fitur AI tetap jalan.
export function plan(config: Config, keys: Keys, geminiPair: [string, string]): Route[] {
  const gKey = config.wantsPaid && keys.geminiPaid ? keys.geminiPaid : keys.gemini
  const gemini: Route[] = gKey ? [geminiPair[0], geminiPair[1]].map(model => ({ provider: 'gemini' as const, model, key: gKey })) : []
  const own = config.provider === 'openai' ? keys.openai : config.provider === 'claude' ? keys.claude : undefined
  if (config.provider !== 'gemini' && own) {
    const model = config.provider === 'openai' ? OPENAI_MODELS[config.brain] : CLAUDE_MODELS[config.brain]
    const mine = { provider: config.provider, model, key: own }
    return [mine, mine, ...gemini]
  }
  if (config.provider !== 'gemini') console.error(`kunci ${config.provider} belum dipasang; memakai Gemini`)
  return [...gemini, ...gemini]
}

// Skema gaya Gemini (OBJECT, STRING, ...) diubah ke JSON Schema biasa untuk petunjuk di ChatGPT dan Claude.
export function plainSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(plainSchema)
  if (!value || typeof value !== 'object') return value
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value)) out[k] = k === 'type' && typeof v === 'string' ? v.toLowerCase() : plainSchema(v)
  return out
}

// Ambil objek JSON dari jawaban teks (bisa terbungkus ```json ... ``` atau diberi kalimat pembuka).
export function jsonText(text: string): string {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/)
  const body = (fenced ? fenced[1] : text).trim()
  const start = body.indexOf('{'), end = body.lastIndexOf('}')
  return start >= 0 && end > start ? body.slice(start, end + 1) : body
}

const jsonRule = (schema: Record<string, unknown>) =>
  `\n\nBalas HANYA dengan satu objek JSON yang valid (tanpa Markdown, tanpa teks lain) sesuai JSON Schema berikut:\n${JSON.stringify(plainSchema(schema))}`

export async function ask(route: Route, q: Ask, brain: Brain): Promise<Answer> {
  if (route.provider === 'openai') return openai(route, q, brain)
  if (route.provider === 'claude') return claude(route, q, brain)
  return gemini(route, q)
}

async function gemini(route: Route, q: Ask): Promise<Answer> {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${route.model}:generateContent`, {
    method: 'POST',
    signal: AbortSignal.timeout(q.timeoutMs),
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': route.key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: q.system }] },
      contents: [{ role: 'user', parts: q.parts }],
      generationConfig: { temperature: q.temperature ?? 0.5, maxOutputTokens: q.maxTokens,
        ...(q.schema ? { responseMimeType: 'application/json', responseSchema: q.schema } : {}) },
    }),
  })
  const body = await res.json().catch(() => ({}))
  const text = (body?.candidates?.[0]?.content?.parts ?? [])
    .map((p: { text?: string; thought?: boolean }) => (p.thought ? '' : p.text ?? '')).join('').trim()
  return { status: res.status, text, message: body?.error?.message as string | undefined }
}

// ChatGPT lewat OpenAI Responses API. Gambar dikirim sebagai data URL.
async function openai(route: Route, q: Ask, brain: Brain): Promise<Answer> {
  const content = q.parts.map(p => 'text' in p ? { type: 'input_text', text: p.text }
    : { type: 'input_image', image_url: `data:${p.inline_data.mime_type};base64,${p.inline_data.data}` })
  const res = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    signal: AbortSignal.timeout(q.timeoutMs),
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${route.key}` },
    body: JSON.stringify({
      model: route.model,
      instructions: q.schema ? q.system + jsonRule(q.schema) : q.system,
      input: [{ role: 'user', content }],
      max_output_tokens: q.maxTokens,
      reasoning: { effort: EFFORT[brain] },
      ...(q.schema ? { text: { format: { type: 'json_object' } } } : {}),
    }),
  })
  const body = await res.json().catch(() => ({}))
  const text = ((body?.output ?? []) as { type?: string; content?: { type?: string; text?: string }[] }[])
    .filter(o => o.type === 'message').flatMap(o => o.content ?? [])
    .filter(c => c.type === 'output_text').map(c => c.text ?? '').join('').trim()
  const status = res.status === 200 && !text ? 502 : res.status
  return { status, text: q.schema ? jsonText(text) : text, message: body?.error?.message ?? (body?.incomplete_details?.reason as string | undefined) }
}

// Claude lewat Anthropic Messages API. Gambar didahulukan sebelum teks. Model Sonnet/Opus memakai cadangan
// bawaan Anthropic bila permintaan ditolak oleh pengaman (fallbacks "default").
async function claude(route: Route, q: Ask, brain: Brain): Promise<Answer> {
  const images = q.parts.filter(p => 'inline_data' in p).map(p => {
    const d = (p as { inline_data: { mime_type: string; data: string } }).inline_data
    return { type: 'image', source: { type: 'base64', media_type: d.mime_type, data: d.data } }
  })
  const texts = q.parts.filter(p => 'text' in p).map(p => ({ type: 'text', text: (p as { text: string }).text }))
  const withFallback = route.model !== CLAUDE_MODELS.hemat
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    signal: AbortSignal.timeout(q.timeoutMs),
    headers: {
      'Content-Type': 'application/json', 'x-api-key': route.key, 'anthropic-version': '2026-10-21',
      ...(withFallback ? { 'anthropic-beta': 'server-side-fallback-2026-07-01' } : {}),
    },
    body: JSON.stringify({
      model: route.model,
      max_tokens: q.maxTokens,
      system: q.schema ? q.system + jsonRule(q.schema) : q.system,
      messages: [{ role: 'user', content: [...images, ...texts] }],
      output_config: { effort: EFFORT[brain] },
      ...(withFallback ? { fallbacks: 'default' } : {}),
    }),
  })
  const body = await res.json().catch(() => ({}))
  if (res.status === 200 && body?.stop_reason === 'refusal') return { status: 502, text: '', message: 'refusal' as string | undefined }
  const text = ((body?.content ?? []) as { type?: string; text?: string }[])
    .filter(c => c.type === 'text').map(c => c.text ?? '').join('').trim()
  // 529 = Anthropic sedang penuh; diperlakukan sama dengan 503 agar dicoba lagi.
  const status = res.status === 529 ? 503 : res.status === 200 && !text ? 502 : res.status
  return { status, text: q.schema ? jsonText(text) : text, message: body?.error?.message as string | undefined }
}
