// Angka nominal di kolom isian tampil dengan pemisah ribuan gaya Indonesia (1.500.000,50),
// tetapi nilai yang disimpan dan dihitung tetap angka polos dengan titik desimal (1500000.50).

// Nilai polos dari state/basis data (titik atau koma = desimal) → teks tampilan.
export function formatAmount(value: string | number | null | undefined): string {
  const text = String(value ?? '').trim()
  if (!text) return ''
  const negative = text.startsWith('-')
  const body = negative ? text.slice(1) : text
  const cut = body.search(/[.,]/)
  const whole = (cut < 0 ? body : body.slice(0, cut)).replace(/\D/g, '')
  const fraction = cut < 0 ? null : body.slice(cut + 1).replace(/\D/g, '')
  const grouped = whole.replace(/^0+(?=\d)/, '').replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  return (negative ? '-' : '') + (grouped || (fraction !== null ? '0' : '')) + (fraction !== null ? ',' + fraction : '')
}

// Teks yang diketik di kolom (titik = ribuan, koma = desimal) → nilai polos dengan titik desimal.
// Teks tempelan seperti "1500000.50" (satu titik, 1-2 angka di belakangnya, lebih dari 3 angka di depannya) tetap dibaca sebagai desimal.
export function parseAmountInput(text: string, signed = false): string {
  // Minus boleh ditulis "-", "−", atau dalam kurung "(500.000)" bila kolomnya menerima angka negatif.
  const negative = signed && /^\s*[-−(]/.test(text)
  const body = text.replace(/[^\d.,]/g, '')
  let whole: string, fraction: string | null = null
  const comma = body.indexOf(',')
  if (comma >= 0) {
    whole = body.slice(0, comma).replace(/\D/g, '')
    fraction = body.slice(comma + 1).replace(/\D/g, '')
  } else {
    const dots = body.split('.')
    if (dots.length === 2 && /^\d{1,2}$/.test(dots[1]) && dots[0].length > 3) { whole = dots[0]; fraction = dots[1] }
    else whole = body.replace(/\D/g, '')
  }
  whole = whole.replace(/^0+(?=\d)/, '').slice(0, 18)
  if (fraction !== null) fraction = fraction.slice(0, 2)
  if (!whole && fraction === null) return negative ? '-' : ''
  return (negative ? '-' : '') + (whole || '0') + (fraction !== null ? '.' + fraction : '')
}

// Letak kursor setelah format ulang: hitung angka/koma/minus di kiri kursor lalu cari posisi yang sama di teks baru.
export function caretAfterFormat(before: string, caret: number, after: string): number {
  const count = before.slice(0, caret).replace(/[^\d,-]/g, '').length
  if (!count) return 0
  let seen = 0
  for (let i = 0; i < after.length; i++) {
    if (/[\d,-]/.test(after[i])) seen++
    if (seen === count) return i + 1
  }
  return after.length
}
