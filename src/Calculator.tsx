// Kalkulator kecil yang muncul dari kolom angka. Hasilnya langsung masuk ke kolom itu. Tidak memakai eval (lihat calc.ts).
import { useContext, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { Language, useT } from './ui'
import { evaluate } from './calc'

const keys = ['7', '8', '9', '÷', '4', '5', '6', '×', '1', '2', '3', '−', '0', '000', ',', '+']
const toEntry = (plain: string) => plain && plain !== '-' ? plain.replace('-', '−').replace('.', ',') : ''

export function CalcPad({ anchor, initial, signed, onUse, onClose }: {
  anchor: HTMLElement; initial: string; signed?: boolean; onUse: (plain: string) => void; onClose: () => void
}) {
  const t = useT()
  const language = useContext(Language)
  const [entry, setEntry] = useState(() => toEntry(initial))
  // Angka lama di kolom: tombol angka pertama menggantinya, tombol operasi melanjutkannya.
  const [fresh, setFresh] = useState(true)
  const box = useRef<HTMLDivElement>(null)
  const result = evaluate(entry)
  const usable = result !== null && (signed || result >= 0)
  const shown = (n: number) => new Intl.NumberFormat(language === 'id' ? 'id-ID' : 'en-US', { maximumFractionDigits: 2 }).format(n)
  const rect = anchor.getBoundingClientRect()
  const width = Math.min(290, window.innerWidth - 24)
  const left = Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12)) + window.scrollX
  const top = rect.bottom + 6 + window.scrollY
  useEffect(() => {
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node) && !anchor.contains(e.target as Node)) onClose() }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc) }
  }, [anchor, onClose])
  const use = () => { if (result === null || !usable) return; onUse(String(result)); onClose() }
  return createPortal(<div ref={box} className="calc" role="dialog" aria-label={t('Kalkulator', 'Calculator')} style={{ top, left, width }}>
    <div className="calc-head"><strong>{t('Kalkulator', 'Calculator')}</strong>
      <button type="button" className="icon-button" aria-label={t('Tutup kalkulator', 'Close calculator')} onClick={onClose}><X size={16}/></button></div>
    <input className="calc-entry" inputMode="decimal" autoFocus onFocus={e => { if (fresh) e.target.select() }} value={entry} placeholder="0" aria-label={t('Hitungan', 'Calculation')}
      onChange={e => { setFresh(false); setEntry(e.target.value.replace(/[^\d.,+\-−*/×÷ ]/g, '')) }}
      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); use() } }}/>
    <p className="calc-result">= {result === null ? '…' : shown(result)}</p>
    <div className="calc-keys">
      {keys.map(k => <button type="button" key={k} className={'secondary' + ('÷×−+'.includes(k) ? ' calc-op' : '')} onClick={() => { setEntry(e => fresh && /^[\d,]/.test(k) ? (k === ',' ? '0,' : k) : e + k); setFresh(false) }}>{k}</button>)}
      <button type="button" className="secondary" onClick={() => { setEntry(''); setFresh(false) }}>C</button>
      <button type="button" className="secondary" aria-label={t('Hapus satu', 'Backspace')} onClick={() => { setEntry(e => e.slice(0, -1)); setFresh(false) }}>⌫</button>
      <button type="button" className="primary calc-wide" disabled={!usable} onClick={use}>{t('= Masukkan', '= Use')}</button>
    </div>
    {result !== null && !usable && <p className="muted">{t('Hasilnya minus, kolom ini hanya menerima angka positif.', 'The result is negative; this box only takes positive amounts.')}</p>}
  </div>, document.body)
}
