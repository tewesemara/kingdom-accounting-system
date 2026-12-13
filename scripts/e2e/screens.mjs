// Menjalankan alur guru dan siswa di browser (Chromium) terhadap build lokal, mengambil tangkapan layar desktop dan HP,
// dan mencatat setiap error JavaScript/console. Hasil di folder screens/.
import { chromium } from 'playwright'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const base = 'http://localhost:4173/'
const PASSWORD = 'Kas-uji-lokal-2026'
const ids = JSON.parse(readFileSync('e2e-ids.json', 'utf8'))
const sizes = { desktop: { width: 1280, height: 900 }, hp: { width: 390, height: 844 } }
const problems = [], steps = []
mkdirSync('screens', { recursive: true })
const browser = await chromium.launch()

async function open(email, size) {
  const context = await browser.newContext({ viewport: sizes[size], locale: 'id-ID', deviceScaleFactor: size === 'hp' ? 2 : 1 })
  const page = await context.newPage()
  page.on('pageerror', e => problems.push(`[${email} ${size}] pageerror: ${e.message}`))
  page.on('console', m => { if (m.type() === 'error' && !/favicon|ERR_INTERNET|net::/.test(m.text())) problems.push(`[${email} ${size}] console: ${m.text()}`) })
  await page.goto(base)
  if (email) {
    if (!(await page.locator('input[name=email]').isVisible().catch(() => false))) await page.getByRole('button', { name: 'Masuk', exact: true }).first().click()
    await page.locator('input[name=email]').fill(email)
    await page.locator('input[name=password]').fill(PASSWORD)
    await page.locator('input[name=password]').press('Enter')
    await page.getByRole('navigation').waitFor({ timeout: 20000 })
    await page.waitForTimeout(1500)
  }
  return { context, page }
}
async function shot(page, name) {
  await page.waitForTimeout(1200)
  await page.screenshot({ path: `screens/${name}.png`, fullPage: true })
  steps.push(name)
}
// Menu atas ala MYOB: buka tombol Menu (HP) lalu tiap menu sampai halaman yang dicari ketemu.
async function go(page, label) {
  const nav = page.getByRole('navigation', { name: 'Menu utama' })
  const toggle = nav.getByRole('button', { name: 'Buka menu' })
  if (await toggle.isVisible()) await toggle.click()
  const direct = nav.getByRole('button', { name: label, exact: true })
  if (await direct.count()) { await direct.click(); await page.waitForTimeout(1500); return }
  for (const top of await nav.locator('button.menu-top[aria-expanded]').all()) {
    if (await top.getAttribute('aria-expanded') !== 'true') await top.click()
    const item = nav.getByRole('menuitem', { name: label, exact: true })
    if (await item.count()) { await item.click(); await page.waitForTimeout(1500); return }
  }
  throw new Error(`menu ${label} tidak ditemukan`)
}
async function workspace(page, name) {
  const select = page.getByLabel('Ruang praktik aktif')
  const value = await select.locator('option', { hasText: name }).first().getAttribute('value')
  await select.selectOption(value)
  await page.waitForTimeout(1500)
}
async function attempt(label, fn) {
  try { await fn() } catch (e) { problems.push(`[langkah gagal] ${label}: ${e.message.split('\n')[0]}`) }
}

for (const size of ['desktop', 'hp']) {
  await attempt(`landing ${size}`, async () => { const { page, context } = await open(null, size); await shot(page, `${size}-00-beranda-publik`); await context.close() })
  await attempt(`guru ${size}`, async () => {
    const { page, context } = await open('guru@kas.test', size)
    await workspace(page, 'UD Uji Coba')
    await shot(page, `${size}-01-guru-beranda`)
    for (const [label, file] of [['Jurnal umum', '02-guru-jurnal'], ['Buku besar', '03-guru-buku-besar'], ['Neraca saldo', '04-guru-neraca-saldo'],
      ['Kertas kerja', '05-guru-kertas-kerja'], ['Laba rugi', '06-guru-laba-rugi'], ['Neraca', '07-guru-neraca'], ['Arus kas', '08-guru-arus-kas'],
      ['Sekolah dan kelas', '09-guru-sekolah-kelas'], ['Panduan', '10-guru-panduan']])
      await attempt(`guru ${size} ${label}`, async () => { await go(page, label); await shot(page, `${size}-${file}`) })
    await attempt(`guru ${size} tugas`, async () => {
      await go(page, 'Tugas dan penilaian'); await shot(page, `${size}-11-guru-tugas`)
      await page.getByRole('button', { name: 'Lihat nilai' }).first().click(); await shot(page, `${size}-12-guru-nilai`)
      await page.getByRole('button', { name: 'Kembali' }).first().click().catch(() => {})
      await page.getByRole('button', { name: 'Capaian per elemen' }).first().click(); await shot(page, `${size}-13-guru-capaian-cp`)
    })
    await context.close()
  })
  await attempt(`siswa ${size}`, async () => {
    const { page, context } = await open('siswa1@kas.test', size)
    await shot(page, `${size}-20-siswa-beranda`)
    await attempt(`siswa ${size} tugas`, async () => {
      await go(page, 'Tugas dan penilaian'); await shot(page, `${size}-21-siswa-tugas`)
      await page.getByRole('button', { name: /^(Lihat|Kerjakan)$/ }).first().click(); await shot(page, `${size}-22-siswa-lembar-jawab`)
    })
    for (const [label, file] of [['Jurnal umum', '23-siswa-jurnal'], ['Neraca saldo', '24-siswa-neraca-saldo'], ['Panduan', '25-siswa-panduan']])
      await attempt(`siswa ${size} ${label}`, async () => { await go(page, label); await shot(page, `${size}-${file}`) })
    await context.close()
  })
}
await browser.close()
writeFileSync('screens/laporan.txt', `Langkah berhasil (${steps.length}):\n${steps.join('\n')}\n\nMasalah (${problems.length}):\n${problems.join('\n')}\n`)
console.log(readFileSync('screens/laporan.txt', 'utf8'))
for (const p of problems) console.log(`::warning title=E2E::${p.replace(/\n/g, ' ').slice(0, 900)}`)
if (problems.some(p => p.includes('pageerror') || p.includes('[langkah gagal]'))) process.exitCode = 1
