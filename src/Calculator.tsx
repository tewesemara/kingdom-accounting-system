// Kalkulator kecil untuk murid saat mengisi angka tugas. Tidak memakai eval: angka dan + − × ÷ dihitung sendiri.
import { useContext, useState } from 'react'
import { Calculator as CalcIcon, X } from 'lucide-react'
import { Language, useT } from './ui'
import { evaluate } from './calc'

const keys = ['7', '8', '9', '÷', '4', '5', '6', '×', '1', '2', '3', '−', '0', '000', ',', '+']

export function Calculator() {
  const t = useT()
  const language = useContext(Language)
  const [open, setOpen] = useState(false)
  const [entry, setEntry] = useState('')
  const [copied, setCopied] = useState(false)
  const result = evaluate(entry)
  const shown = (n: number) => new Intl.NumberFormat(language === 'id' ? 'id-ID' : 'en-US', { maximumFractionDigits: 2 }).format(n)
  const press = (k: string) => { setCopied(false); setEntry(e => e + k) }
  if (!open) return <button type="button" className="secondary calc-toggle" onClick={() => setOpen(true)}><CalcIcon size={17}/>{t('Kalkulator', 'Calculator')}</button>
  return <div className="calc" role="dialog" aria-label={t('Kalkulator', 'Calculator')}>
    <div className="calc-head"><strong>{t('Kalkulator', 'Calculator')}</strong>
      <button type="button" className="icon-button" aria-label={t('Tutup kalkulator', 'Close calculator')} onClick={() => setOpen(false)}><X size={16}/></button></div>
    <input className="calc-entry" inputMode="decimal" value={entry} placeholder="0" aria-label={t('Hitungan', 'Calculation')}
      onChange={e => { setCopied(false); setEntry(e.target.value.replace(/[^\d.,+\-−*/×÷ ]/g, '')) }}
      onKeyDown={e => { if (e.key === 'Enter' && result !== null) setEntry(String(result).replace('.', ',')) }}/>
    <p className="calc-result">= {result === null ? '…' : shown(result)}</p>
    <div className="calc-keys">
      {keys.map(k => <button type="button" key={k} className={'secondary' + ('÷×−+'.includes(k) ? ' calc-op' : '')} onClick={() => press(k)}>{k}</button>)}
      <button type="button" className="secondary" onClick={() => { setEntry(''); setCopied(false) }}>C</button>
      <button type="button" className="secondary" aria-label={t('Hapus satu', 'Backspace')} onClick={() => setEntry(e => e.slice(0, -1))}>⌫</button>
      <button type="button" className="primary calc-wide" disabled={result === null}
        onClick={() => { if (result !== null) setEntry(String(result).replace('.', ',')) }}>=</button>
    </div>
    <button type="button" className="secondary" disabled={result === null} onClick={async () => {
      if (result === null) return
      try { await navigator.clipboard.writeText(String(result).replace('.', ',')); setCopied(true) } catch { setCopied(false) }
    }}>{copied ? t('Tersalin, tempel di kolom angka', 'Copied, paste into an amount box') : t('Salin hasil', 'Copy result')}</button>
  </div>
}
