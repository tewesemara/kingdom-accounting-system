import { useEffect, useState } from 'react'
import { MailX, RotateCcw, Trash2, UserX } from 'lucide-react'
import { supabase } from './data'
import { staffChanged } from './Approvals'
import { Notice, errorText, useT } from './ui'

type Removed = {
  user_id: string; display_name: string; email: string; account_role: 'teacher' | 'school_admin'; removed_at: string | null
  journals: number; logs: number; companies: number; private_companies: number; shared_journals: number; email_released: boolean
}

// Konsol Owner (Super Admin saja): akun guru/admin sekolah yang sudah dihapus tapi disimpan karena masih punya riwayat.
// Emailnya tidak bisa dipakai daftar lagi sampai Owner memilih: aktifkan kembali, lepaskan email, atau hapus total.
export function OwnerRemovedStaff() {
  const db = supabase!
  const t = useT()
  const [list, setList] = useState<Removed[]>([])
  const [loaded, setLoaded] = useState(false)
  const [version, setVersion] = useState(0)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState('')
  const [purging, setPurging] = useState<string | null>(null)
  const [typed, setTyped] = useState('')
  useEffect(() => {
    let live = true
    void db.rpc('kas_admin_removed_staff').then(r => {
      if (!live) return
      if (r.error) setError(r.error.message); else setList((r.data ?? []) as Removed[])
      setLoaded(true)
    })
    return () => { live = false }
  }, [db, version])
  useEffect(() => {
    const again = () => setVersion(v => v + 1)
    window.addEventListener(staffChanged, again)
    return () => window.removeEventListener(staffChanged, again)
  }, [])
  const messages: Record<string, string> = {
    email_released: t('Email akun ini sudah dilepas, jadi akun lama tidak bisa diaktifkan kembali.', 'This account\'s email was released, so it cannot be restored.'),
    not_removed: t('Akun ini tidak lagi berstatus dihapus. Muat ulang halaman.', 'This account is no longer removed. Reload the page.'),
    confirm_mismatch: t('Email yang diketik tidak sama dengan email akun.', 'The typed email does not match the account.'),
    still_in_use: t('Akun ini masih mengajar kelas, memiliki sekolah, atau terdaftar sebagai murid. Pindahkan dulu, lalu coba lagi.', 'This account still teaches a class, owns a school, or is enrolled as a student.'),
  }
  const explain = (message: string) => messages[message] ?? errorText(t, message)
  async function run(person: Removed, action: () => PromiseLike<{ error: { message: string } | null }>, done: string) {
    setError(''); setNotice(''); setBusy(person.user_id)
    const r = await action()
    setBusy('')
    if (r.error) { setError(explain(r.error.message)); return }
    setNotice(done); setPurging(null); setTyped('')
    setVersion(v => v + 1)
    window.dispatchEvent(new Event(staffChanged))
  }
  const role = (p: Removed) => p.account_role === 'school_admin' ? t('Admin sekolah', 'School admin') : t('Guru', 'Teacher')
  const date = (value: string | null) => value ? new Date(value).toLocaleDateString('id-ID', { dateStyle: 'medium' }) : '—'

  return <section className="panel stack removed-staff">
    <h2><UserX size={20} aria-hidden="true"/> {t('Akun guru & admin sekolah yang dihapus', 'Removed teacher & school admin accounts')} <span className="muted">({list.length})</span></h2>
    <p className="muted">{t('Akun ini disimpan karena masih punya riwayat jurnal atau log, jadi emailnya belum bisa dipakai daftar lagi. Pilih salah satu: aktifkan kembali akun lama, lepaskan emailnya, atau hapus total.',
      'These accounts are kept because they still have journal or log history, so their email cannot sign up again. Restore the old account, release its email, or delete it completely.')}</p>
    {error && <Notice error>{error}</Notice>}
    {notice && <Notice>{notice}</Notice>}
    {loaded && !list.length && <p className="empty">{t('Tidak ada akun yang menunggu.', 'No accounts waiting.')}</p>}
    {list.map(p => <article key={p.user_id} className="removed-row">
      <div className="removed-head">
        <span className="user-cell"><strong>{p.display_name}</strong><small>{p.email_released ? t('Email sudah dilepas', 'Email released') : p.email}</small></span>
        <span className="badges"><span className="badge">{role(p)}</span><span className="badge danger">{t('Dihapus', 'Removed')} {date(p.removed_at)}</span></span>
      </div>
      <p className="muted removed-history">{t(`Riwayat: ${p.journals} jurnal, ${p.logs} log, di ${p.companies} perusahaan.`, `History: ${p.journals} journals, ${p.logs} logs, in ${p.companies} companies.`)}</p>
      <div className="actions">
        <button type="button" className="secondary" disabled={busy === p.user_id || p.email_released}
          title={p.email_released ? t('Email sudah dilepas', 'Email released') : undefined}
          onClick={() => {
            if (!window.confirm(t(`Aktifkan kembali akun ${p.display_name} (${p.email})?\n\nBlokirnya dibuka dan akun disetujui lagi. Ia masuk dengan email atau Google lamanya, lalu memasukkan kode sekolah lagi untuk bergabung ke sekolah.`,
              `Restore ${p.display_name} (${p.email})?\n\nThe block is lifted and the account approved. They sign in as before, then enter a school code to rejoin a school.`))) return
            void run(p, () => db.rpc('kas_admin_restore_staff', { target: p.user_id }), t(`Akun ${p.display_name} aktif kembali.`, `${p.display_name} was restored.`))
          }}><RotateCcw size={16}/>{t('Aktifkan kembali', 'Restore')}</button>
        <button type="button" className="secondary" disabled={busy === p.user_id || p.email_released}
          onClick={() => {
            if (!window.confirm(t(`Lepaskan email ${p.email}?\n\nAkun lama diberi alamat arsip dan tidak bisa dipakai masuk lagi (email maupun Google). Email ini lalu bisa dipakai daftar akun baru. Riwayat jurnal dan log tetap tersimpan di akun lama. Langkah ini tidak bisa dibatalkan.`,
              `Release ${p.email}?\n\nThe old account gets an archive address and can no longer sign in (email or Google). The email can then sign up again. Journal and log history stay with the old account. This cannot be undone.`))) return
            void run(p, () => db.rpc('kas_admin_release_email', { target: p.user_id }), t(`Email ${p.email} sudah bebas dipakai daftar lagi.`, `${p.email} can sign up again.`))
          }}><MailX size={16}/>{t('Lepaskan email', 'Release email')}</button>
        <button type="button" className="secondary danger" disabled={busy === p.user_id}
          onClick={() => { setPurging(purging === p.user_id ? null : p.user_id); setTyped(''); setError('') }}>
          <Trash2 size={16}/>{t('Hapus total', 'Delete completely')}</button>
      </div>
      {purging === p.user_id && <div className="purge-box">
        <strong>{t('Hapus total bersifat permanen dan tidak bisa dibatalkan.', 'A complete delete is permanent and cannot be undone.')}</strong>
        <ul>
          <li>{t('Akun, nama, dan cara masuknya dihapus. Email bisa dipakai daftar lagi.', 'The account, name and sign-in methods are deleted. The email can sign up again.')}</li>
          <li>{t(`Perusahaan pribadinya ikut dihapus (${p.private_companies}), termasuk jurnal dan bukti di dalamnya.`, `Their private companies are deleted too (${p.private_companies}), with their journals and documents.`)}</li>
          <li>{t('Semua log aktivitasnya dihapus, termasuk catatan siapa mengubah apa.', 'All their activity logs are deleted, including who changed what.')}</li>
          {p.shared_journals > 0 && <li>{t(`${p.shared_journals} jurnal atau bukti yang ia buat di buku murid atau sekolah tidak dihapus agar saldo mereka tetap benar; pembuatnya dicatat atas nama Owner.`,
            `${p.shared_journals} journals or documents they made in student or school books are kept so balances stay correct; they are recorded under the Owner.`)}</li>}
          <li>{t('Kelas, murid, tugas, dan nilai tidak terhapus.', 'Classes, students, assignments and grades are kept.')}</li>
        </ul>
        <label className="field"><span>{t('Ketik email akun untuk konfirmasi', 'Type the account email to confirm')}: <code>{p.email}</code></span>
          <input value={typed} onChange={e => setTyped(e.target.value)} autoComplete="off" spellCheck={false}/></label>
        <div className="actions">
          <button type="button" className="danger-solid" disabled={busy === p.user_id || typed.trim().toLowerCase() !== p.email.toLowerCase()}
            onClick={() => void run(p, () => db.rpc('kas_admin_purge_staff', { target: p.user_id, confirm_email: typed.trim() }),
              t(`Akun ${p.display_name} sudah dihapus total.`, `${p.display_name} was deleted completely.`))}>
            <Trash2 size={16}/>{busy === p.user_id ? t('Menghapus…', 'Deleting…') : t('Hapus total permanen', 'Delete permanently')}</button>
          <button type="button" className="secondary" onClick={() => { setPurging(null); setTyped('') }}>{t('Batal', 'Cancel')}</button>
        </div>
      </div>}
    </article>)}
  </section>
}
