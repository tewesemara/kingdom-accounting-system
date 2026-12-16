import { useCallback, useEffect, useState, type ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'

// Kerangka konsol (permintaan Tewe, 16 Des 2026): menu di kiri seperti ruang kerja, satu bagian tampil sekaligus,
// supaya konsol tidak perlu digulir jauh ke bawah. Di layar kecil menu pindah ke atas dan bisa digeser.
export type ConsoleItem = { key: string; label: string; icon?: LucideIcon; count?: number; countLabel?: string; sub?: ConsoleItem[] }

// Bagian yang aktif disimpan di alamat (#bagian) agar tetap sama setelah halaman dimuat ulang.
export function useConsoleSection(fallback: string) {
  const read = () => decodeURIComponent(window.location.hash.replace(/^#/, '')) || fallback
  const [section, setState] = useState(read)
  useEffect(() => {
    const sync = () => setState(read())
    window.addEventListener('hashchange', sync)
    return () => window.removeEventListener('hashchange', sync)
  })
  const setSection = useCallback((key: string) => {
    setState(key)
    window.history.replaceState(null, '', '#' + encodeURIComponent(key))
    window.scrollTo({ top: 0 })
  }, [])
  return [section, setSection] as const
}

function flatten(items: ConsoleItem[]): ConsoleItem[] { return items.flatMap(item => [item, ...(item.sub ?? [])]) }

export function ConsoleLayout({ icon: Icon, name, eyebrow, items, section, onSection, actions, children }: {
  icon: LucideIcon; name: string; eyebrow: string; items: ConsoleItem[]; section: string; onSection: (key: string) => void
  actions?: ReactNode; children: ReactNode
}) {
  const current = flatten(items).find(item => item.key === section)
  return <div className="workspace console-shell" data-edition="education">
    <aside className="sidebar">
      <div className="edition-identity"><Icon size={22} aria-hidden="true"/><strong>{name}</strong></div>
      <nav aria-label={name}>
        {items.map(item => {
          const ItemIcon = item.icon
          const active = item.key === section || (item.sub ?? []).some(s => s.key === section)
          return <div key={item.key} className="nav-group">
            <button className="nav-core" aria-current={item.key === section ? 'page' : undefined} data-active={active || undefined}
              onClick={() => onSection(item.key)}>{ItemIcon && <ItemIcon size={18}/>}<span className="nav-label">{item.label}</span>
              {item.count ? <span className="nav-count" title={item.countLabel} aria-label={item.countLabel ? `${item.count} ${item.countLabel}` : undefined}>{item.count}</span> : null}</button>
            {item.sub && item.sub.length > 0 && <div className="nav-sub">{item.sub.map(sub =>
              <button key={sub.key} aria-current={sub.key === section ? 'page' : undefined} onClick={() => onSection(sub.key)}>
                <span className="nav-label">{sub.label}</span>{sub.count ? <span className="nav-count">{sub.count}</span> : null}</button>)}</div>}
          </div>
        })}
      </nav>
    </aside>
    <main className="workspace-main">
      <header className="page-heading owner-heading"><div><p className="eyebrow">{eyebrow}</p><h1>{current?.label ?? name}</h1></div>
        {actions}</header>
      {children}
    </main>
  </div>
}

// Bagian yang diminta alamat bisa sudah tidak ada (misalnya kelas yang dihapus): kembali ke bagian pertama.
export function shownSection(items: ConsoleItem[], section: string) {
  const all = flatten(items)
  return all.some(item => item.key === section) ? section : all[0]?.key ?? ''
}

// Tombol "Buka buku" di konsol: ruang kerja membuka perusahaan latihan ini di menu Jurnal.
export const openBookKey = 'kas-open-book'
