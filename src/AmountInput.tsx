// Kolom isian nominal dengan pemisah ribuan otomatis (lihat amount.ts).
// Terkendali: value + onChange menerima nilai polos. Tanpa value: defaultValue + name, nilai polos dikirim lewat input tersembunyi.
import { useLayoutEffect, useRef, useState, type InputHTMLAttributes } from 'react'
import { caretAfterFormat, formatAmount, parseAmountInput } from './amount'

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'defaultValue' | 'onChange' | 'type'> & {
  value?: string; defaultValue?: string; onChange?: (value: string) => void; signed?: boolean
}

export function AmountInput({ value, defaultValue, onChange, signed, name, ...rest }: Props) {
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
  return <>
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
}
