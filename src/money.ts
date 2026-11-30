export function cents(value: string): bigint {
  const negative = value.startsWith('-')
  const [whole, fraction = ''] = (negative ? value.slice(1) : value).split('.')
  const amount = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'))
  return negative ? -amount : amount
}

export function formatMoney(value: bigint, locale: string): string {
  const absolute = value < 0n ? -value : value
  const integer = new Intl.NumberFormat(locale).format(absolute / 100n)
  const fraction = String(absolute % 100n).padStart(2, '0')
  return (value < 0n ? '−' : '') + integer + (locale === 'id' ? ',' : '.') + fraction
}
