// Membagi skor total tugas (mis. 100) ke setiap soal. Dihitung dalam sen (0,01 poin) agar jumlahnya tepat sama dengan total:
// setiap soal mendapat bagian dibulatkan ke bawah, lalu sisa sen diberikan ke soal dengan pecahan terbesar.
// mode 'weight' mempertahankan perbandingan poin yang ada sekarang, 'equal' memberi setiap soal poin yang sama.
export function splitScore(weights: number[], total: number, mode: 'weight' | 'equal'): string[] {
  const target = Math.round(total * 100)
  if (!weights.length || !(target > 0)) return weights.map(String)
  const w = weights.map(x => mode === 'equal' || !(x > 0) ? 1 : x)
  const sum = w.reduce((a, b) => a + b, 0)
  const raw = w.map(x => target * x / sum)
  const cents = raw.map(Math.floor)
  let left = target - cents.reduce((a, b) => a + b, 0)
  const order = raw.map((x, i) => [x - Math.floor(x), i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1])
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) cents[order[k][1]]++
  // Poin soal minimal 0,01: ambil sen dari soal terbesar bila perlu.
  for (let i = 0; i < cents.length; i++) if (cents[i] === 0) { const j = cents.indexOf(Math.max(...cents)); if (cents[j] > 1) { cents[j]--; cents[i]++ } }
  return cents.map(c => (c % 100 === 0 ? String(c / 100) : (c / 100).toFixed(2)))
}
