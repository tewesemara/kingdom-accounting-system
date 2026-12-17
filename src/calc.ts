// Hitungan kalkulator murid (tanpa eval). Titik = pemisah ribuan, koma = desimal.
type Token = number | '+' | '-' | '*' | '/'

// "1.500.000 + 2,5 × 3" → hasil. Titik = pemisah ribuan, koma = desimal (gaya Indonesia).
export function evaluate(expression: string): number | null {
  const tokens: Token[] = []
  const text = expression.replace(/\s/g, '').replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-')
  let i = 0
  while (i < text.length) {
    const c = text[i]
    if ('+-*/'.includes(c)) {
      const unary = c === '-' && (tokens.length === 0 || typeof tokens[tokens.length - 1] !== 'number')
      if (unary) { const m = /^-[\d.,]+/.exec(text.slice(i)); if (!m) return null; tokens.push(toNumber(m[0])); i += m[0].length; continue }
      tokens.push(c as Token); i++; continue
    }
    const m = /^[\d.,]+/.exec(text.slice(i))
    if (!m) return null
    tokens.push(toNumber(m[0])); i += m[0].length
  }
  if (!tokens.length || typeof tokens[tokens.length - 1] !== 'number' || tokens.some(t => typeof t === 'number' && Number.isNaN(t))) return null
  // × dan ÷ lebih dulu, lalu + dan −.
  const terms: Token[] = [tokens[0]]
  for (let k = 1; k < tokens.length; k += 2) {
    const op = tokens[k], value = tokens[k + 1]
    if (typeof op === 'number' || typeof value !== 'number') return null
    if (op === '*' || op === '/') {
      const left = terms.pop() as number
      if (op === '/' && value === 0) return null
      terms.push(op === '*' ? left * value : left / value)
    } else terms.push(op, value)
  }
  let result = terms[0] as number
  for (let k = 1; k < terms.length; k += 2) result = terms[k] === '+' ? result + (terms[k + 1] as number) : result - (terms[k + 1] as number)
  return Math.round(result * 100) / 100
}
function toNumber(text: string) {
  const negative = text.startsWith('-')
  const body = (negative ? text.slice(1) : text).replace(/\./g, '').replace(',', '.')
  const value = body === '' ? NaN : Number(body)
  return negative ? -value : value
}

