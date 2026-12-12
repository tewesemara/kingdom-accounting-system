import { useEffect, useState, type FormEvent } from 'react'
import { Copy, KeyRound, RefreshCw } from 'lucide-react'
import { supabase, today, unwrap, type Classroom } from './data'
import { DataTable, Field, Notice, errorText, useT } from './ui'

// Kode kelas (seperti Google Classroom): guru membagikan kode atau tautan undangan, siswa bergabung sendiri.
const storageKey = 'kas-join-code'
const codePattern = /^[A-HJ-NP-Z2-9]{6}$/
const clean = (value: string) => value.toUpperCase().replace(/[\s-]/g, '')

// Tautan undangan ?kode=XXXXXX: kode disimpan sampai siswa masuk/daftar, lalu dihapus dari alamat.
export function captureInviteCode() {
  const params = new URLSearchParams(window.location.search)
  const raw = params.get('kode') ?? params.get('code')
  if (!raw) return
  const code = clean(raw)
  if (codePattern.test(code)) localStorage.setItem(storageKey, code)
  params.delete('kode'); params.delete('code')
  const query = params.toString()
  history.replaceState(null, '', window.location.pathname + (query ? `?${query}` : '') + window.location.hash)
}
export const pendingInviteCode = () => localStorage.getItem(storageKey) ?? ''
// Kode kelas yang diketik murid di halaman Buat akun: disimpan sampai akun aktif, lalu dipakai otomatis.
export function rememberClassCode(raw: string) {
  const code = clean(raw)
  if (codePattern.test(code)) localStorage.setItem(storageKey, code)
  return codePattern.test(code) || code === ''
}
export const inviteLink = (code: string) => `${window.location.origin}${import.meta.env.BASE_URL}?kode=${code}`

type JoinResult = { status: string; class_id: string | null; class_name: string | null; company_id: string | null }

export function JoinClass({ onJoined, autoJoin = false }: { onJoined: (company: string | null) => void; autoJoin?: boolean }) {
  const db = supabase!
  const t = useT()
  const [code, setCode] = useState(pendingInviteCode)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null)
  const messages: Record<string, [string, string]> = {
    invalid_code: ['Kode kelas tidak ditemukan. Periksa lagi kode dari guru.', 'Class code not found. Check the code from your teacher.'],
    closed: ['Kelas ini sedang tidak menerima siswa baru lewat kode. Hubungi guru.', 'This class is not accepting new students by code. Contact your teacher.'],
    invalid_student: ['Guru atau admin sekolah kelas ini tidak bisa bergabung sebagai siswa.', 'The teacher or school admin of this class cannot join as a student.'],
    too_many_attempts: ['Terlalu banyak kode salah. Coba lagi 15 menit lagi.', 'Too many wrong codes. Try again in 15 minutes.'],
  }
  // Murid yang mengisi kode saat mendaftar langsung digabungkan begitu masuk pertama kali.
  const [autoTried, setAutoTried] = useState(false)
  useEffect(() => {
    if (autoJoin && !autoTried && codePattern.test(clean(code))) { setAutoTried(true); void join(clean(code)) }
  }, [autoJoin, autoTried, code]) // eslint-disable-line react-hooks/exhaustive-deps
  async function submit(e: FormEvent) {
    e.preventDefault()
    await join(clean(code))
  }
  async function join(value: string) {
    if (!codePattern.test(value)) { setMessage({ text: t('Kode kelas terdiri dari 6 huruf/angka.', 'A class code has 6 letters/digits.'), error: true }); return }
    setBusy(true); setMessage(null)
    try {
      const result = (unwrap(await db.rpc('kas_join_class', { join_code: value })) as JoinResult[])[0]
      if (result.status === 'joined' || result.status === 'already') {
        localStorage.removeItem(storageKey)
        setCode('')
        setMessage({ text: result.status === 'joined'
          ? t(`Berhasil bergabung ke kelas ${result.class_name}. Perusahaan latihan Anda sudah dibuat.`, `Joined ${result.class_name}. Your practice company is ready.`)
          : t(`Anda sudah terdaftar di kelas ${result.class_name}.`, `You are already in ${result.class_name}.`), error: false })
        onJoined(result.company_id)
      } else {
        if (result.status !== 'too_many_attempts') localStorage.removeItem(storageKey)
        setMessage({ text: t(...(messages[result.status] ?? [result.status, result.status])), error: true })
      }
    } catch (error) {
      setMessage({ text: errorText(t, error instanceof Error ? error.message : String(error)), error: true })
    } finally { setBusy(false) }
  }
  return <section className="panel stack">
    <h2><KeyRound size={20} aria-hidden="true"/> {t('Gabung kelas', 'Join a class')}</h2>
    <p>{t('Masukkan kode kelas dari guru. Anda langsung masuk kelas dan mendapat perusahaan latihan.',
      'Enter the class code from your teacher. You join right away and get a practice company.')}</p>
    <form className="action-form" onSubmit={submit}><fieldset disabled={busy}>
      <Field label={t('Kode kelas', 'Class code')}><input value={code} onChange={e => setCode(e.target.value.toUpperCase())}
        maxLength={8} autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="K7M3QX" required
        style={{ fontFamily: 'monospace', letterSpacing: '.2em', textTransform: 'uppercase' }}/></Field>
      <button className="primary" type="submit">{busy ? t('Memproses…', 'Working…') : t('Gabung', 'Join')}</button>
    </fieldset></form>
    {message && <Notice error={message.error}>{message.text}</Notice>}
  </section>
}

type CodeRow = { class_id: string; code: string; account_template: string; fiscal_year: number; active: boolean }

export function ClassCodes({ classes, templateNames }: { classes: Classroom[]; templateNames: Record<string, [string, string]> }) {
  const db = supabase!
  const t = useT()
  const [codes, setCodes] = useState<CodeRow[]>([])
  const [version, setVersion] = useState(0)
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null)
  const [editing, setEditing] = useState('')
  useEffect(() => {
    let live = true
    void db.from('class_codes').select('class_id,code,account_template,fiscal_year,active').then(r => { if (live && !r.error) setCodes(r.data ?? []) })
    return () => { live = false }
  }, [db, classes, version])
  const rows = classes.map(room => ({ room, entry: codes.find(c => c.class_id === room.id) })).filter(x => x.entry)
  if (!rows.length) return null
  async function save(entry: CodeRow, change: Partial<CodeRow>, regenerate = false) {
    setMessage(null)
    const next = { ...entry, ...change }
    const r = await db.rpc('kas_class_code', { classroom: entry.class_id, account_template: next.account_template,
      fiscal_year: next.fiscal_year, is_active: next.active, regenerate })
    if (r.error) setMessage({ text: errorText(t, r.error.message), error: true })
    else { setVersion(v => v + 1); setEditing('') }
  }
  async function copy(text: string, what: string) {
    try { await navigator.clipboard.writeText(text); setMessage({ text: t(`${what} disalin.`, `${what} copied.`), error: false }) }
    catch { window.prompt(t('Salin manual:', 'Copy manually:'), text) }
  }
  return <section className="stack">
    <h3><KeyRound size={18} aria-hidden="true"/> {t('Kode kelas', 'Class codes')}</h3>
    <p className="muted">{t('Bagikan kode atau tautan undangan ke siswa. Siswa yang sudah punya akun KAS membuka menu Beranda → Gabung kelas, lalu mengetik kode. Setiap siswa otomatis mendapat perusahaan latihan sesuai pengaturan di bawah.',
      'Share the code or invite link with students. Students with a KAS account open Home → Join a class and type the code. Each student automatically gets a practice company with the settings below.')}</p>
    <DataTable headers={[t('Kelas', 'Class'), t('Kode', 'Code'), t('Perusahaan latihan', 'Practice company'), t('Status', 'Status'), '']}
      rows={rows.map(({ room, entry }) => {
        const e = entry!
        return { key: room.id, cells: [
          room.name,
          <strong style={{ fontFamily: 'monospace', fontSize: '1.15rem', letterSpacing: '.15em' }}>{e.code}</strong>,
          editing === room.id
            ? <form className="badges" onSubmit={async ev => {
                ev.preventDefault()
                const form = new FormData(ev.currentTarget)
                await save(e, { account_template: String(form.get('template')), fiscal_year: Number(form.get('year')) })
              }}>
                <select name="template" defaultValue={e.account_template} aria-label={t('Jenis perusahaan', 'Company type')}>
                  {Object.keys(templateNames).map(key => <option key={key} value={key}>{t(...templateNames[key])}</option>)}</select>
                <input name="year" type="number" min={1900} max={9998} defaultValue={e.fiscal_year || Number(today().slice(0, 4))} style={{ width: '6rem' }} aria-label={t('Tahun buku', 'Fiscal year')}/>
                <button className="primary" type="submit">{t('Simpan', 'Save')}</button>
                <button className="link-button" type="button" onClick={() => setEditing('')}>{t('Batal', 'Cancel')}</button>
              </form>
            : <span>{t(...(templateNames[e.account_template] ?? [e.account_template, e.account_template]))} · {e.fiscal_year} <button className="link-button" onClick={() => setEditing(room.id)}>{t('Ubah', 'Edit')}</button></span>,
          <button className={e.active ? 'badge good' : 'badge warn'} title={t('Klik untuk membuka/menutup', 'Click to open/close')}
            onClick={() => void save(e, { active: !e.active })}>{e.active ? t('Terbuka', 'Open') : t('Ditutup', 'Closed')}</button>,
          <span className="badges">
            <button className="link-button" onClick={() => void copy(e.code, t('Kode', 'Code'))}><Copy size={14}/> {t('Salin kode', 'Copy code')}</button>
            <button className="link-button" onClick={() => void copy(inviteLink(e.code), t('Tautan undangan', 'Invite link'))}><Copy size={14}/> {t('Salin tautan', 'Copy link')}</button>
            <button className="link-button" onClick={() => {
              if (window.confirm(t('Buat kode baru? Kode lama langsung tidak berlaku (siswa yang sudah bergabung tetap di kelas).', 'Create a new code? The old code stops working (students already in the class stay).')))
                void save(e, {}, true)
            }}><RefreshCw size={14}/> {t('Kode baru', 'New code')}</button>
          </span>,
        ] }
      })}/>
    {message && <Notice error={message.error}>{message.text}</Notice>}
  </section>
}
