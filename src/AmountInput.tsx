// Kolom isian nominal dengan pemisah ribuan otomatis (lihat amount.ts).
// Terkendali: value + onChange menerima nilai polos. Tanpa value: defaultValue + name, nilai polos dikirim lewat input tersembunyi.
import { useLayoutEffect, useRef, useState, type InputHTMLAttributes } from 'react'
import { Calculator as CalcIcon } from 'lucide-react'
import { CalcPad } from './Calculator'
import { caretAfterFormat, formatAmount, parseAmountInput } from './amount'

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'defaultValue' | 'onChange' | 'type'> & {
  value?: string; defaultValue?: string; onChange?: (value: string) => void; signed?: boolean
  // Tombol kalkulator kecil di dalam kolom; hasilnya langsung masuk ke kolom ini.
  calculator?: boolean
}

export function AmountInput({ value, defaultValue, onChange, signed, name, calculator, ...rest }: Props) {
  const [calcOpen, setCalcOpen] = useState(false)
  const wrap = useRef<HTMLSpanElement>(null)
  const controlled = value !== undefined
  const [own, setOwn] = useState(() => parseAmountInput(formatAmount(defaultValue ?? ''), signed))
  const plain = controlled ? value : own
  const ref = useRef<HTMLInputElement>(null)
  const caret = useRef<number | null>(null)
  const shown = plain === '-' ? '-' : formatAmount(plain)
  useLayoutEffect(() => {
    if (caret.current === null || !ref.current || document.activeElement !== ref.current) return
    ref.current.setSelectionRange(caret.current, caret.current); caret.current = null
  })
  const withCalc = calculator && !rest.readOnly && !rest.disabled
  const field = <>
    <input {...rest} ref={ref} type="text" inputMode="decimal" autoComplete="off" value={shown}
      onChange={e => {
        // Titik yang diketik dianggap pemisah ribuan (gaya Indonesia); desimal memakai koma.
        const text = e.target.value
        const at = e.target.selectionStart ?? text.length
        const next = parseAmountInput(text, signed)
        caret.current = caretAfterFormat(text, at, next === '-' ? '-' : formatAmount(next))
        if (!controlled) setOwn(next)
        onChange?.(next)
      }}/>
    {name && <input type="hidden" name={name} value={plain === '-' ? '' : plain}/>}
  </>
  if (!withCalc) return field
  return <span className="amount-calc" ref={wrap}>
    {field}
    <button type="button" className="amount-calc-button" aria-label="Kalkulator" title="Kalkulator" aria-expanded={calcOpen}
      onClick={e => { e.preventDefault(); setCalcOpen(o => !o) }}><CalcIcon size={16}/></button>
    {calcOpen && wrap.current && <CalcPad anchor={wrap.current} initial={plain} signed={signed} onClose={() => setCalcOpen(false)}
      onUse={v => { if (!controlled) setOwn(v); onChange?.(v) }}/>}
  </span>
}
