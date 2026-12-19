import { Fragment, createContext, useContext, useEffect, useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from 'react'
import { CircleAlert, Eye, EyeOff } from 'lucide-react'

export const Language = createContext<'id' | 'en'>('id')
export function useT() {
  const language = useContext(Language)
  return (id: string, en: string) => language === 'id' ? id : en
}
export function Brand() {
  return <div className="brand"><img className="brand-logo" src={`${import.meta.env.BASE_URL}kas-logo.png`} alt="" width={58} height={58}/><span className="brand-text"><b>Kingdom</b><small>ACCOUNTING SYSTEM<i className="brand-version">V2.0</i></small></span></div>
}
// Hiasan bilah atas bergaya panel sci-fi (garis cahaya atas dan bawah tengah). Murni dekorasi.
export function TopbarDecor() {
  return <svg className="topbar-decor" viewBox="0 0 640 116" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id="tb-fade" x1="0" x2="1"><stop offset="0" stopColor="#3fc4ff" stopOpacity="0"/><stop offset=".5" stopColor="#5fd6ff"/><stop offset="1" stopColor="#3fc4ff" stopOpacity="0"/></linearGradient>
      <linearGradient id="tb-notch" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#10345f"/><stop offset="1" stopColor="#0a2444"/></linearGradient>
      <filter id="tb-glow" x="-20%" y="-200%" width="140%" height="500%"><feGaussianBlur stdDeviation="2.2" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
    </defs>
    <path d="M150 0 L180 30 L460 30 L490 0 Z" fill="url(#tb-notch)"/>
    <path d="M150 0 L180 30 L460 30 L490 0" fill="none" stroke="#2f8fd6" strokeWidth="1.4"/>
    <path d="M205 29 L435 29" stroke="url(#tb-fade)" strokeWidth="2.4" filter="url(#tb-glow)"/>
    <g stroke="#2a74b3" strokeWidth="1.2" fill="none"><path d="M6 21 H95 L104 27 H112"/><path d="M634 21 H545 L528 27"/></g>
    <g fill="#3a86c4"><circle cx="6" cy="21" r="2.6"/><circle cx="634" cy="21" r="2.6"/></g>
    <circle cx="110" cy="27" r="2.6" fill="none" stroke="#3a86c4" strokeWidth="1.1"/>
    <g fill="#4fd0ff" filter="url(#tb-glow)"><path d="M120 18 h9 l8 8 h-9 z"/><path d="M131 18 h4 l8 8 h-4 z"/><path d="M500 26 h9 l8 -8 h-9 z"/><path d="M512 26 h5 l8 -8 h-5 z"/><path d="M521 26 h3 l8 -8 h-3 z" opacity=".6"/></g>
    <path d="M165 116 L190 88 L450 88 L475 116 Z" fill="url(#tb-notch)"/>
    <path d="M165 116 L190 88 L450 88 L475 116" fill="none" stroke="#2f8fd6" strokeWidth="1.4"/>
    <path d="M215 89 L425 89" stroke="url(#tb-fade)" strokeWidth="1.6" opacity=".7"/>
    <g stroke="#2a74b3" strokeWidth="1.2" fill="none"><path d="M6 105 H70 L78 100 H100"/><path d="M634 105 H580 L560 100 H540"/></g>
    <g fill="#3a86c4"><circle cx="6" cy="105" r="2.6"/><circle cx="634" cy="105" r="2.6"/></g>
    <g fill="#4fd0ff" filter="url(#tb-glow)"><path d="M106 105 h6 l6 -6 h-6 z" opacity=".5"/><path d="M116 105 h6 l6 -6 h-6 z" opacity=".7"/><path d="M126 105 h6 l6 -6 h-6 z"/><path d="M136 105 h6 l6 -6 h-6 z"/><path d="M146 105 h6 l6 -6 h-6 z"/>
      <path d="M494 99 h6 l6 6 h-6 z"/><path d="M504 99 h6 l6 6 h-6 z"/><path d="M514 99 h6 l6 6 h-6 z" opacity=".7"/><path d="M524 99 h6 l6 6 h-6 z" opacity=".5"/></g>
  </svg>
}
export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="field">{label}{children}</label>
}
// Kotak kata sandi dengan tombol mata untuk menampilkan/menyembunyikan isinya.
export function PasswordInput(props: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const t = useT()
  const [shown, setShown] = useState(false)
  return <span className="password-input">
    <input {...props} type={shown ? 'text' : 'password'} autoCapitalize="none" spellCheck={false}/>
    <button type="button" className="password-toggle" onClick={e => { e.preventDefault(); setShown(v => !v) }}
      aria-label={shown ? t('Sembunyikan kata sandi', 'Hide password') : t('Tampilkan kata sandi', 'Show password')}
      aria-pressed={shown} title={shown ? t('Sembunyikan kata sandi', 'Hide password') : t('Tampilkan kata sandi', 'Show password')}>
      {shown ? <EyeOff size={18} aria-hidden="true"/> : <Eye size={18} aria-hidden="true"/>}
    </button>
  </span>
}
export function Notice({ children, error = false }: { children: ReactNode; error?: boolean }) {
  const t = useT()
  // Pesan error mentah dari server (kode seperti invalid_lines atau teks bahasa Inggris) selalu diterjemahkan di sini.
  const shown = error && typeof children === 'string' ? errorText(t, children) : children
  return <p role={error ? 'alert' : 'status'} className={error ? 'notice error' : 'notice'}>{error && <CircleAlert size={17}/>} {shown}</p>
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
    opening_after_entries: t('Sudah ada jurnal yang bertanggal sebelum tanggal saldo awal ini. Pilih tahun buku yang lebih awal.', 'A journal is dated before this opening date.'),
    before_opening: t('Tanggal jurnal sebelum saldo awal.', 'The entry date is before the opening balance.'),
    user_has_data: t('Akun ini sudah memiliki data akuntansi atau keanggotaan, jadi tidak dapat dihapus.', 'This account has accounting data or memberships and cannot be deleted.'),
    approval_required: t('Akun Anda belum disetujui untuk membuat sekolah. Tunggu persetujuan owner KAS atau admin sekolah.', 'Your account is not yet approved to create a school. Wait for approval by the KAS owner or a school admin.'),
    invalid_input: t('Data yang dimasukkan tidak valid.', 'The entered data is invalid.'),
    school_has_classes: t('Sekolah ini masih punya kelas. Hapus kelasnya dulu, lalu hapus sekolahnya.', 'This school still has classes. Delete them first, then delete the school.'),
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
    no_opening: t('Belum ada jurnal saldo awal di buku ini.', 'This book has no opening balance entry yet.'),
    acquired_after_opening: t('Aset ini dibeli setelah tanggal saldo awal, jadi tidak punya akumulasi awal.', 'This asset was bought after the opening date, so it has no opening accumulation.'),
    insufficient_stock: t('Persediaan tidak cukup untuk dikeluarkan pada tanggal tersebut.', 'Not enough stock on hand to issue on that date.'),
    invalid_amount: t('Nominal tidak valid: gunakan angka positif dengan paling banyak 2 angka desimal.', 'Invalid amount: use a positive number with at most 2 decimals.'),
    invalid_lines: t('Jurnal harus berisi 2 sampai 200 baris akun.', 'A journal must have 2 to 200 account lines.'),
    invalid_kind: t('Jenis jurnal tidak dikenal.', 'Unknown journal type.'),
    invalid_event: t('Jenis aktivitas tidak dikenal.', 'Unknown activity type.'),
    invalid_student: t('Akun ini bukan akun siswa atau sudah terdaftar sebagai guru/admin di kelas ini.', 'This account cannot be enrolled as a student in this class.'),
    too_many_materials: t('Satu kelas paling banyak punya 20 materi.', 'A class can have at most 20 materials.'),
    missing_contact: t('Pilih pelanggan atau pemasok untuk bukti ini.', 'Choose a customer or supplier for this document.'),
    over_settled: t('Jumlah yang dilunasi melebihi sisa tagihan faktur.', 'The amount applied is more than the invoice balance.'),
    duplicate_number: t('Nomor bukti ini sudah dipakai.', 'This document number is already used.'),
    document_settled: t('Faktur ini sudah ada pelunasannya. Batalkan dulu penerimaan/pembayarannya.', 'This invoice already has payments. Void them first.'),
    stock_used: t('Barang dari pembelian ini sudah dikeluarkan, jadi pembelian tidak dapat dibatalkan.', 'Stock from this purchase was already issued.'),
    follows_material: t('Buku latihan mengikuti pengaturan materi dari guru.', 'A practice book follows the material settings from the teacher.'),
    invalid_date: t('Tanggal belum diisi atau tidak valid.', 'The date is missing or invalid.'),
    request_conflict: t('Jurnal ini sudah pernah dikirim dengan isi berbeda. Muat ulang halaman lalu coba lagi.', 'This entry was already sent with different content. Reload the page and try again.'),
  }
  if (translated[message]) return translated[message]
  // Pesan umum dari jaringan, sesi login, dan database.
  if (/failed to fetch|networkerror|load failed|network request failed/i.test(message))
    return t('Tidak dapat terhubung ke server. Periksa koneksi internet lalu coba lagi.', 'Cannot reach the server. Check your internet connection and try again.')
  if (/jwt expired|invalid jwt|refresh token|not authenticated/i.test(message))
    return t('Sesi login sudah berakhir. Silakan keluar lalu masuk kembali.', 'Your session has expired. Please sign out and sign in again.')
  if (/classes_school_id_name_key/i.test(message))
    return t('Kelas dengan nama ini sudah ada di sekolah tersebut. Pakai nama lain (mis. X AKL 2) atau buka kelas yang sudah ada di tabel kelas.', 'A class with this name already exists in that school. Use another name or open the existing class in the class table.')
  if (/duplicate key|already exists|unique constraint/i.test(message))
    return t('Data dengan kode atau nama yang sama sudah ada. Gunakan kode lain.', 'An item with the same code or name already exists. Use another code.')
  if (/violates foreign key|still referenced/i.test(message))
    return t('Data ini masih dipakai oleh data lain sehingga tidak dapat diubah atau dihapus.', 'This item is still used by other data and cannot be changed or deleted.')
  if (/statement timeout|canceling statement/i.test(message))
    return t('Server sedang sibuk. Tunggu sebentar lalu coba lagi.', 'The server is busy. Wait a moment and try again.')
  return message
}

// Banner saat perangkat offline: data akuntansi selalu disimpan di server, jadi pengguna perlu tahu kapan koneksi putus.
export function OfflineBanner() {
  const t = useT()
  const [offline, setOffline] = useState(() => typeof navigator !== 'undefined' && navigator.onLine === false)
  useEffect(() => {
    const on = () => setOffline(false), off = () => setOffline(true)
    window.addEventListener('online', on); window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])
  if (!offline) return null
  return <div className="offline-banner" role="status">{t('Anda sedang offline. Tampilan tetap terbuka, tetapi data baru tidak bisa dimuat atau disimpan sampai koneksi kembali.',
    'You are offline. The app stays open, but new data cannot be loaded or saved until the connection returns.')}</div>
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
// Angka, nominal, tanggal, dan nilai (mis. 26.25 / 100) tidak boleh terpotong ke baris berikutnya.
const compact = /^[\s\d.,:/%()+\-−Rp]{1,40}$/
// Tanggal ISO (2026-01-31) ditampilkan 31/01/2026 pada bahasa Indonesia.
const showDate = (cell: ReactNode, language: 'id' | 'en') =>
  language === 'id' && typeof cell === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(cell) ? cell.split('-').reverse().join('/') : cell
// detail: isi tambahan yang tampil tepat di bawah barisnya (mis. rincian jurnal saat baris diklik).
export function DataTable({ headers, rows }: { headers: string[]; rows: { key: string; cells: ReactNode[]; detail?: ReactNode }[] }) {
  const t = useT()
  const language = useContext(Language)
  if (!rows.length) return <p className="empty">{t('Belum ada data.', 'No records yet.')}</p>
  return <div className="table-scroll" tabIndex={0} role="region" aria-label={headers[0]}>
    <table><thead><tr>{headers.map(header => <th key={header} scope="col">{header}</th>)}</tr></thead>
      <tbody>{rows.map(row => <Fragment key={row.key}><tr className={row.detail ? 'row-open' : undefined}>{row.cells.map((cell, index) => <td key={index}
        className={(typeof cell === 'string' || typeof cell === 'number') && compact.test(String(cell)) ? 'nowrap' : undefined}>{showDate(cell, language)}</td>)}</tr>
        {row.detail && <tr className="row-detail"><td colSpan={headers.length}>{row.detail}</td></tr>}</Fragment>)}</tbody>
    </table></div>
}
