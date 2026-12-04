import { createContext, useContext, useState, type FormEvent, type ReactNode } from 'react'
import { BookOpen, CircleAlert } from 'lucide-react'

export const Language = createContext<'id' | 'en'>('id')
export function useT() {
  const language = useContext(Language)
  return (id: string, en: string) => language === 'id' ? id : en
}
export function Brand() {
  return <div className="brand"><span className="brand-icon"><BookOpen size={21} aria-hidden="true"/></span><span>Kingdom<small>ACCOUNTING SYSTEM</small></span></div>
}
export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="field">{label}{children}</label>
}
export function Notice({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return <p role={error ? 'alert' : 'status'} className={error ? 'notice error' : 'notice'}>{error && <CircleAlert size={17}/>} {children}</p>
}
export function errorText(t: (id: string, en: string) => string, message: string) {
  const translated: Record<string, string> = {
    unbalanced: t('Total debit dan kredit harus sama dan lebih besar dari nol.', 'Debit and credit totals must match and be above zero.'),
    locked_period: t('Periode terkunci.', 'The period is locked.'),
    missing_period: t('Buka tahun buku untuk tanggal ini terlebih dahulu.', 'Open the fiscal year for this date first.'),
    invalid_opening: t('Saldo awal harus menjadi jurnal pertama pada 1 Januari dan hanya memakai akun neraca.', 'Opening balances must be the first entry on January 1 and use balance-sheet accounts only.'),
    not_allowed: t('Peran Anda tidak memiliki izin untuk tindakan ini.', 'Your role does not allow this action.'),
    invalid_account: t('Akun tidak ditemukan, merupakan akun induk, atau nonaktif.', 'The account is missing, a header account, or inactive.'),
    invalid_closing: t('Jurnal penutup harus bertanggal 31 Desember.', 'Closing entries must be dated December 31.'),
    invalid_original: t('Jurnal ini tidak dapat dibalik atau sudah pernah dibalik.', 'This entry cannot be reversed or was already reversed.'),
    before_opening: t('Tanggal jurnal sebelum saldo awal.', 'The entry date is before the opening balance.'),
    user_has_data: t('Akun ini sudah memiliki data akuntansi atau keanggotaan, jadi tidak dapat dihapus.', 'This account has accounting data or memberships and cannot be deleted.'),
    invalid_input: t('Data yang dimasukkan tidak valid.', 'The entered data is invalid.'),
    user_not_found: t('Pengguna dengan email atau ID tersebut belum terdaftar di KAS.', 'No registered KAS user has that email or ID.'),
    invalid_item: t('Ada soal yang belum lengkap: periksa teks soal, poin, pilihan, kunci jawaban, dan keseimbangan jurnal kunci.', 'A question is incomplete: check the prompt, points, options, answer key, and that key journals balance.'),
    assignment_locked: t('Tugas yang sudah diterbitkan tidak dapat diubah.', 'A published assignment can no longer be edited.'),
    invalid_status: t('Perubahan status tugas tidak diizinkan.', 'This assignment status change is not allowed.'),
    past_due: t('Batas waktu tugas sudah lewat.', 'The assignment deadline has passed.'),
    already_submitted: t('Tugas ini sudah dikumpulkan.', 'This assignment was already submitted.'),
    invalid_answer: t('Ada jurnal jawaban yang belum seimbang atau belum lengkap.', 'An answer journal is unbalanced or incomplete.'),
    missing_practice: t('Perusahaan latihan Anda untuk kelas ini belum dibuat. Hubungi guru.', 'Your practice company for this class does not exist yet. Contact your teacher.'),
    not_submitted: t('Siswa belum mengumpulkan tugas ini.', 'The student has not submitted this assignment.'),
    exam_not_started: t('Tekan Mulai ujian terlebih dahulu.', 'Press Start exam first.'),
    time_up: t('Waktu ujian sudah habis.', 'The exam time is up.'),
    invalid_contact: t('Pelanggan atau pemasok tidak ditemukan di perusahaan ini.', 'The customer or supplier does not belong to this company.'),
    already_posted: t('Sudah pernah diposting.', 'Already posted.'),
    nothing_to_post: t('Tidak ada yang perlu diposting.', 'There is nothing to post.'),
    insufficient_stock: t('Persediaan tidak cukup untuk dikeluarkan pada tanggal tersebut.', 'Not enough stock on hand to issue on that date.'),
  }
  return translated[message] ?? message
}
export function ActionForm({ children, onSubmit, label, className }: {
  children: ReactNode; onSubmit: (data: FormData) => Promise<void>; label: string; className?: string
}) {
  const t = useT()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [failed, setFailed] = useState(false)
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy(true)
    setMessage('')
    try {
      await onSubmit(new FormData(e.currentTarget))
      setFailed(false)
      setMessage(t('Perubahan disimpan.', 'Changes saved.'))
    } catch (error) {
      setFailed(true)
      const message = error instanceof Error ? error.message : String(error)
      setMessage(errorText(t, message))
    } finally { setBusy(false) }
  }
  return <form className={className ?? 'action-form'} onSubmit={submit}>
    <fieldset disabled={busy}>{children}<button className="primary" type="submit">{busy ? t('Menyimpan…', 'Saving…') : label}</button></fieldset>
    {message && <Notice error={failed}>{message}</Notice>}
  </form>
}
export function DataTable({ headers, rows }: { headers: string[]; rows: { key: string; cells: ReactNode[] }[] }) {
  const t = useT()
  if (!rows.length) return <p className="empty">{t('Belum ada data.', 'No records yet.')}</p>
  return <div className="table-scroll" tabIndex={0} role="region" aria-label={headers[0]}>
    <table><thead><tr>{headers.map(header => <th key={header} scope="col">{header}</th>)}</tr></thead>
      <tbody>{rows.map(row => <tr key={row.key}>{row.cells.map((cell, index) => <td key={index}>{cell}</td>)}</tr>)}</tbody>
    </table></div>
}
