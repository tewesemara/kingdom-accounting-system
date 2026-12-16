import type { CpElement } from './data'

// Mata pelajaran tugas diambil dari daftar kurikulum AKL (tabel cp_elements):
// kelas X memakai fase E, kelas XI dan XII memakai fase F.
export const noSubject: [string, string] = ['Belum ada mata pelajaran', 'No subject yet']

export function curriculumPhase(grade: string | null | undefined): 'E' | 'F' | null {
  const g = (grade ?? '').trim().toUpperCase().replace(/^KELAS\s+/, '')
  if (/^(XII|XI|11|12)\b/.test(g)) return 'F'
  if (/^(X|10)\b/.test(g)) return 'E'
  return null
}

// Nama mata pelajaran untuk satu kelas, berurutan sesuai kurikulum. Tanpa tingkat kelas yang dikenali, semua fase ditampilkan.
export function curriculumSubjects(elements: CpElement[], grade: string | null | undefined): string[] {
  const phase = curriculumPhase(grade)
  return [...elements].sort((a, b) => a.sort - b.sort).filter(e => !phase || e.phase === phase).map(e => e.name)
}

// Nama pendek untuk menu samping yang sempit. Nama lengkap tetap tersimpan di tugas dan tampil saat kursor diarahkan.
const shortNames: Record<string, string> = {
  'Proses bisnis dan tahapan proses akuntansi': 'Proses bisnis dan tahapan akuntansi',
  'Perkembangan teknologi dan aplikasi komputer akuntansi': 'Teknologi dan komputer akuntansi',
  'Profil entrepreneur, peluang usaha, dan profesi bidang AKL': 'Entrepreneur dan profesi AKL',
  'Lingkup kerja bidang Akuntansi dan Keuangan Lembaga': 'Lingkup kerja AKL',
  'Ekonomi bisnis dan administrasi umum': 'Ekonomi bisnis dan administrasi',
  'Akuntansi perusahaan jasa, dagang, dan manufaktur': 'Akuntansi jasa, dagang, manufaktur',
  'Akuntansi lembaga/instansi pemerintah': 'Akuntansi pemerintah',
}
export const shortSubject = (name: string) => shortNames[name] ?? name
