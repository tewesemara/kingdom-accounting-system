import { Ban, School as SchoolIcon, X } from 'lucide-react'
import { useT } from './ui'

export type Blockers = {
  role: 'teacher' | 'student' | 'school_admin' | null
  schools: { name: string; classes: number; teachers: number; companies: number }[]
  other_orgs: number
  classes: { name: string; school: string; students: number }[]
  student_in: { name: string; school: string }[]
  companies: number; journals: number; logs: number; assignments: number; materials: number; submissions: number
}

// Ada yang menahan penghapusan akun? (sama dengan pemeriksaan kas_admin_delete_user, ditambah tugas/materi yang ia buat)
export function hasBlockers(b: Blockers) {
  return b.schools.length > 0 || b.classes.length > 0 || b.student_in.length > 0 || Number(b.other_orgs) > 0
    || [b.companies, b.journals, b.logs, b.assignments, b.materials, b.submissions].some(n => Number(n) > 0)
}

// Konsol Owner > Pengguna aplikasi: pemberitahuan saat akun belum bisa dihapus. Menjelaskan alasannya
// (sekolah, kelas, murid, data) dan langkah berikutnya, dengan tombol ke tempat yang tepat.
export function DeleteBlockersNotice({ name, email, info, blocked, onSchools, onBlock, onClose }: {
  name: string; email: string | null; info: Blockers; blocked: boolean
  onSchools: () => void; onBlock: () => void; onClose: () => void
}) {
  const t = useT()
  const staff = info.role === 'teacher' || info.role === 'school_admin'
  const reasons: string[] = []
  for (const s of info.schools) reasons.push(t(
    `Menjadi admin sekolah ${s.name} (${s.classes} kelas, ${s.teachers} guru lain).`,
    `Is the admin of ${s.name} (${s.classes} classes, ${s.teachers} other teachers).`))
  for (const k of info.classes) reasons.push(t(
    `Mengajar kelas ${k.name} di ${k.school} (${k.students} murid).`,
    `Teaches class ${k.name} at ${k.school} (${k.students} students).`))
  for (const k of info.student_in) reasons.push(t(
    `Terdaftar sebagai murid di kelas ${k.name}, ${k.school}.`,
    `Is enrolled as a student in ${k.name}, ${k.school}.`))
  if (!info.schools.length && Number(info.other_orgs) > 0) reasons.push(t(
    `Memiliki ${info.other_orgs} perusahaan atau organisasi sendiri.`, `Owns ${info.other_orgs} companies or organizations.`))
  if (Number(info.companies) > 0) reasons.push(t(`Anggota ${info.companies} perusahaan.`, `Member of ${info.companies} companies.`))
  if (Number(info.journals) > 0) reasons.push(t(`Pernah membuat ${info.journals} jurnal.`, `Made ${info.journals} journals.`))
  if (Number(info.logs) > 0) reasons.push(t(`Tercatat di ${info.logs} log aktivitas.`, `Appears in ${info.logs} activity logs.`))
  if (Number(info.assignments) > 0 || Number(info.materials) > 0) reasons.push(t(
    `Membuat ${info.assignments} tugas dan ${info.materials} materi kelas.`, `Made ${info.assignments} assignments and ${info.materials} class materials.`))
  if (Number(info.submissions) > 0) reasons.push(t(`Punya ${info.submissions} jawaban tugas.`, `Has ${info.submissions} assignment submissions.`))

  const steps: string[] = []
  if (staff && (info.schools.length || info.classes.length || Number(info.companies) > 0 || Number(info.journals) > 0)) {
    steps.push(t('Buka Daftar sekolah, cari sekolahnya, lalu pilih Hapus pada nama akun ini. Sekolah dan kelasnya pindah ke Owner, sedangkan murid, tugas, dan nilai tetap ada.',
      'Open the School list, find the school, and choose Remove on this account. Its schools and classes move to the Owner; students, assignments and grades are kept.'))
    steps.push(t('Akun yang tidak punya riwayat langsung terhapus. Akun yang masih punya riwayat pindah ke panel "Akun guru & admin sekolah yang dihapus" di halaman ini, tempat Anda bisa memilih Aktifkan kembali, Lepaskan email, atau Hapus total.',
      'An account without history is deleted right away. One with history moves to the "Removed teacher & school admin accounts" panel on this page, where you can restore it, release its email, or delete it completely.'))
    if (info.schools.some(s => Number(s.classes) === 0 || info.classes.every(k => Number(k.students) === 0))) steps.push(t(
      'Bila sekolah dan kelasnya memang tidak dipakai: di Daftar sekolah buka Kelas & murid, hapus kelasnya, lalu pilih Hapus sekolah. Setelah itu akun ini bisa dihapus di sini.',
      'If the school and classes are unused: in the School list open Classes & students, delete the classes, then choose Delete school. Then this account can be deleted here.'))
  } else if (info.student_in.length) {
    steps.push(t('Buka Daftar sekolah, buka Kelas & murid pada kelas itu, lalu keluarkan murid ini. Buku latihan dan jawabannya di kelas itu ikut terhapus. Setelah itu akun ini bisa dihapus di sini.',
      'Open the School list, open Classes & students for that class, and remove this student. Their practice book and answers in that class are deleted too. Then this account can be deleted here.'))
  } else {
    steps.push(t('Akun ini punya data akuntansi yang tidak bisa dihapus dari sini. Pakai Nonaktifkan login supaya akun tidak bisa masuk; datanya tetap tersimpan.',
      'This account has accounting data that cannot be deleted here. Use Block sign-in so it cannot sign in; its data is kept.'))
  }
  const toSchools = info.schools.length > 0 || info.classes.length > 0 || info.student_in.length > 0 || staff

  return <section className="panel stack delete-blockers" role="alert">
    <div className="actions spread">
      <h3>{t(`Akun ${name} belum bisa dihapus`, `${name} cannot be deleted yet`)}</h3>
      <button type="button" className="icon-button" aria-label={t('Tutup', 'Close')} onClick={onClose}><X size={16}/></button>
    </div>
    {email && <p className="muted">{email}</p>}
    <div>
      <strong>{t('Alasannya:', 'Why:')}</strong>
      <ul>{reasons.map(r => <li key={r}>{r}</li>)}</ul>
    </div>
    <div>
      <strong>{t('Yang bisa Anda lakukan:', 'What you can do:')}</strong>
      <ol>{steps.map(s => <li key={s}>{s}</li>)}</ol>
    </div>
    <div className="actions">
      {toSchools && <button type="button" className="primary" onClick={onSchools}><SchoolIcon size={16}/>{t('Buka Daftar sekolah', 'Open School list')}</button>}
      {!blocked && <button type="button" className="secondary" onClick={onBlock}><Ban size={16}/>{t('Nonaktifkan login saja', 'Just block sign-in')}</button>}
      <button type="button" className="secondary" onClick={onClose}>{t('Tutup', 'Close')}</button>
    </div>
  </section>
}
