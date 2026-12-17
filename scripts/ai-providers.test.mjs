import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// Pilihan penyedia AI (Gemini, ChatGPT, Claude) di fungsi AI KAS. ai.ts dipakai dua fungsi dan harus sama persis.
const soal = await readFile(new URL('../supabase/functions/kas-soal-ai/ai.ts', import.meta.url), 'utf8')
const faq = await readFile(new URL('../supabase/functions/kas-faq-ai/ai.ts', import.meta.url), 'utf8')

test('ai.ts di kas-soal-ai dan kas-faq-ai sama persis', () => assert.equal(soal, faq))

// Muat ai.ts sebagai modul JavaScript (buang tipe TypeScript sederhana) untuk menguji urutan percobaan.
const { stripTypeScriptTypes } = await import('node:module')
const mod = await import('data:text/javascript,' + encodeURIComponent(stripTypeScriptTypes(soal)))

const pair = ['gemini-main', 'gemini-backup']
test('Gemini (bawaan): model utama dan cadangan, dicoba dua putaran', () => {
  const routes = mod.plan(mod.readConfig({ provider: 'gemini', brain: 'standar', key_tier: 'gratis' }), { gemini: 'g' }, pair)
  assert.deepEqual(routes.map(r => r.model), ['gemini-main', 'gemini-backup', 'gemini-main', 'gemini-backup'])
})
test('ChatGPT dipilih dan kuncinya ada: ChatGPT dua kali, lalu Gemini sebagai cadangan', () => {
  const routes = mod.plan(mod.readConfig({ provider: 'openai', brain: 'hemat' }), { gemini: 'g', openai: 'o' }, pair)
  assert.deepEqual(routes.map(r => `${r.provider}:${r.model}`), ['openai:gpt-6-luna', 'openai:gpt-6-luna', 'gemini:gemini-main', 'gemini:gemini-backup'])
})
test('Claude dipilih tetapi kuncinya belum dipasang: langsung memakai Gemini', () => {
  const routes = mod.plan(mod.readConfig({ provider: 'claude', brain: 'pintar' }), { gemini: 'g' }, pair)
  assert.ok(routes.length > 0 && routes.every(r => r.provider === 'gemini'))
})
test('Claude pintar memakai Opus; kunci Gemini berbayar dipakai bila dipilih dan terpasang', () => {
  assert.equal(mod.plan(mod.readConfig({ provider: 'claude', brain: 'pintar' }), { claude: 'c' }, pair)[0].model, 'claude-opus-5-5')
  const g = mod.plan(mod.readConfig({ provider: 'gemini', key_tier: 'berbayar' }), { gemini: 'free', geminiPaid: 'paid' }, pair)
  assert.equal(g[0].key, 'paid')
})
test('skema Gemini diubah ke JSON Schema dan jawaban JSON berbungkus dibersihkan', () => {
  assert.deepEqual(mod.plainSchema({ type: 'OBJECT', properties: { a: { type: 'ARRAY', items: { type: 'STRING' } } } }),
    { type: 'object', properties: { a: { type: 'array', items: { type: 'string' } } } })
  assert.equal(mod.jsonText('Berikut hasilnya:\n```json\n{"items":[]}\n```'), '{"items":[]}')
  assert.equal(mod.jsonText('{"items":[1]}'), '{"items":[1]}')
})
