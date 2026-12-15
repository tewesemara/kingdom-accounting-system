import { mkdir, copyFile } from 'node:fs/promises'
import { join } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Static hosts (GitHub Pages, Hostinger) serve <base>/owner from owner/index.html,
// so the owner console has its own address without server rewrites.
function ownerPage(): Plugin {
  let outDir = 'dist'
  return {
    name: 'kas-owner-page',
    apply: 'build',
    configResolved(config) { outDir = config.build.outDir },
    async closeBundle() {
      await mkdir(join(outDir, 'owner'), { recursive: true })
      await copyFile(join(outDir, 'index.html'), join(outDir, 'owner', 'index.html'))
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), ownerPage()],
  // Worker pdf.js (.mjs) disimpan sebagai .js: sebagian hosting menyajikan .mjs dengan MIME yang salah sehingga worker gagal dimuat.
  build: { rolldownOptions: { output: { assetFileNames: info => (info.names?.[0] ?? '').endsWith('.mjs') ? 'assets/[name]-[hash].js' : 'assets/[name]-[hash][extname]' } } },
})
