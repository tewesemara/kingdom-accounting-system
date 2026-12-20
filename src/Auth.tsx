import { useEffect, useState, type FormEvent } from 'react'
import { supabase } from './data'
import { Landing } from './Landing'
import { pendingInviteCode, rememberClassCode } from './ClassCode'

// Peran yang dipilih di halaman Buat akun; disimpan juga di browser agar ikut terpakai setelah daftar lewat Google.
export const roleKey = 'kas-signup-role'
// NIS murid yang mendaftar lewat Google: disimpan sampai akun aktif lalu dikirim ke profil.
export const nisKey = 'kas-signup-nis'
const nisPattern = /^[0-9A-Za-z./-]{1,30}$/
import { GraduationCap, MailCheck, Presentation, School } from 'lucide-react'
import { Field, Notice, PasswordInput, useT } from './ui'

type Mode = 'landing' | 'login' | 'register' | 'forgot' | 'reset' | 'check'
export function Auth({ recovery, onRecovered }: { recovery: boolean; onRecovered: () => void }) {
  const t = useT()
  const [mode, setMode] = useState<Mode>(() => pendingInviteCode() ? 'register' : 'landing')
  const [submittedEmail, setSubmittedEmail] = useState('')
  const [notice, setNotice] = useState('')
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const activeMode = recovery ? 'reset' : mode
  const title = {
    landing: '', check: t('Cek email Anda', 'Check your email'),
    login: t('Masuk', 'Sign in'), register: t('Buat akun', 'Create account'),
    forgot: t('Lupa kata sandi', 'Forgot password'), reset: t('Atur kata sandi baru', 'Set a new password'),
  }[activeMode]
  const heading = activeMode === 'login' ? `${title} KAS Education` : title
  const browserTitle = activeMode === 'landing'
    ? 'KAS Education · Praktik akuntansi SMK'
    : `${title} · KAS Education`
  useEffect(() => {
    document.title = browserTitle
  }, [browserTitle])
  const redirectTo = window.location.origin + window.location.pathname
  // Google sudah diaktifkan di Supabase (Authentication → Providers → Google), jadi tombolnya selalu tampil.
  const google = true
  type Role = 'student' | 'teacher' | 'school_admin'
  const [role, setRole] = useState<Role>(() => {
    const stored = localStorage.getItem(roleKey)
    return pendingInviteCode() ? 'student' : stored === 'teacher' || stored === 'school_admin' ? stored : 'student'
  })
  const [classCode, setClassCode] = useState(pendingInviteCode)
  const [nis, setNis] = useState(() => localStorage.getItem(nisKey) ?? '')
  const studentRegister = mode === 'register' && !recovery && role === 'student'
  function chooseRole(value: Role) { setRole(value); localStorage.setItem(roleKey, value) }
  async function withGoogle() {
    if (!supabase) return
    setNotice(''); setFailed(false); setBusy(true)
    if (activeMode === 'register') {
      localStorage.setItem(roleKey, role)
      if (role === 'student' && !nisPattern.test(nis.trim())) {
        setFailed(true); setBusy(false)
        setNotice(t('Isi NIS terlebih dahulu (angka atau huruf, tanpa spasi).', 'Fill in your NIS first (digits or letters, no spaces).'))
        return
      }
      if (role === 'student') localStorage.setItem(nisKey, nis.trim())
      if (role === 'student' && !rememberClassCode(classCode)) {
        setFailed(true); setBusy(false)
        setNotice(t('Kode kelas terdiri dari 6 huruf/angka. Periksa lagi atau kosongkan.', 'A class code has 6 letters/digits. Check it or leave it empty.'))
        return
      }
    }
    const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo, queryParams: { prompt: 'select_account' } } })
    if (error) { setFailed(true); setNotice(error.message); setBusy(false) }
  }
  function navigate(next: Mode) { setNotice(''); setMode(next) }
  // Alamat tujuan tautan konfirmasi: kembali ke KAS (dengan kode kelas bila murid datang dari undangan).
  const confirmRedirect = () => pendingInviteCode() ? `${redirectTo}?kode=${pendingInviteCode()}` : redirectTo
  // Kirim ulang email konfirmasi pendaftaran. Supabase membatasi pengiriman ulang (sekitar sekali per menit per alamat).
  async function resendConfirmation() {
    if (!supabase || !submittedEmail) return
    setNotice(''); setFailed(false); setBusy(true)
    const { error } = await supabase.auth.resend({ type: 'signup', email: submittedEmail, options: { emailRedirectTo: confirmRedirect() } })
    setBusy(false)
    if (error) {
      setFailed(true)
      setNotice(error.status === 429 || /security purposes|rate limit/i.test(error.message)
        ? t('Email baru saja dikirim. Tunggu sekitar satu menit, lalu coba kirim ulang.', 'An email was just sent. Wait about a minute, then try again.')
        : error.message)
      return
    }
    setNotice(t(`Email konfirmasi dikirim ulang ke ${submittedEmail}.`, `Confirmation email sent again to ${submittedEmail}.`))
  }
  function openEdition(action: 'register' | 'login') {
    setSubmittedEmail('')
    navigate(action)
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase) return
    const form = new FormData(event.currentTarget)
    const email = String(form.get('email') ?? '')
    setSubmittedEmail(email)
    const password = String(form.get('password') ?? '')
    setNotice('')
    setBusy(true)
    setFailed(false)
    try {
      if ((activeMode === 'register' || activeMode === 'reset') && password !== form.get('confirm')) {
        throw new Error(t('Konfirmasi kata sandi tidak cocok.', 'Password confirmation does not match.'))
      }
      if (activeMode === 'register' && role === 'student' && !rememberClassCode(classCode)) {
        throw new Error(t('Kode kelas terdiri dari 6 huruf/angka. Periksa lagi atau kosongkan.', 'A class code has 6 letters/digits. Check it or leave it empty.'))
      }
      if (activeMode === 'register') {
        const { data, error } = await supabase.auth.signUp({ email, password,
          options: { emailRedirectTo: confirmRedirect(), data: { display_name: form.get('name'), edition: 'education', role, ...(role === 'student' ? { nis: nis.trim() } : {}) } } })
        if (error && error.code !== 'user_already_exists' && error.code !== 'email_exists') throw error
        // Email yang sudah terdaftar (lewat email atau Google): Supabase tidak mengirim email apa pun dan mengembalikan
        // pengguna tanpa identitas. Arahkan ke Masuk, jangan ke halaman Cek email yang tidak akan pernah terisi.
        if (error || (data.user && (data.user.identities?.length ?? 0) === 0)) {
          setMode('login'); setFailed(false)
          setNotice(t('Email ini sudah terdaftar di KAS, jadi tidak ada email konfirmasi yang dikirim. Silakan Masuk dengan email dan kata sandinya, atau pilih Masuk dengan Google bila dulu mendaftar lewat Google. Lupa kata sandi? Pilih Lupa kata sandi.',
            'This email is already registered in KAS, so no confirmation email was sent. Sign in with its password, or choose Sign in with Google if you signed up with Google. Forgot the password? Choose Forgot password.'))
          return
        }
        // Akun baru menunggu konfirmasi email: ruang kerja baru terbuka setelah tautan di email diklik.
        if (!data.session) setMode('check')
      } else if (activeMode === 'forgot') {
        const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo })
        if (error) throw error
        setNotice(t('Jika akun terdaftar, tautan akan dikirim ke email tersebut.', 'If the account exists, a reset link will be sent.'))
      } else if (activeMode === 'reset') {
        const { error } = await supabase.auth.updateUser({ password })
        if (error) throw error
        onRecovered()
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email, password })
        if (error?.code === 'email_not_confirmed') {
          setMode('check')
          setNotice(t('Email ini belum dikonfirmasi. Buka tautan di email dari KAS, atau kirim ulang emailnya.', 'This email is not confirmed yet. Open the link in the email from KAS, or send it again.'))
          return
        }
        if (error) throw error
      }
    } catch (error) { setFailed(true); setNotice(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }
  const googleButton = <button type="button" className="secondary google-button" disabled={busy} onClick={() => void withGoogle()}>
        <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
        {activeMode === 'register' ? t('Daftar dengan Google', 'Sign up with Google') : t('Masuk dengan Google', 'Sign in with Google')}</button>
  if (activeMode === 'landing') return <Landing onLogin={() => openEdition('login')} onRegister={() => openEdition('register')}/>
  if (activeMode === 'check') return <main className="auth-wrap"><section className="panel auth-card check-email">
    <button className="link-button" onClick={() => navigate('landing')}>{t('Beranda', 'Home')}</button>
    <p className="eyebrow">KAS Education</p>
    <MailCheck size={44} className="check-email-icon" aria-hidden="true"/>
    <h1>{title}</h1>
    <p>{t('Kami mengirim tautan konfirmasi ke', 'We sent a confirmation link to')} <strong>{submittedEmail}</strong>.</p>
    <ol className="check-email-steps">
      <li>{t('Buka email dari KAS Education (cek juga folder Spam atau Promosi).', 'Open the email from KAS Education (also check Spam or Promotions).')}</li>
      <li>{t('Klik tombol Konfirmasi email di dalamnya.', 'Click the Confirm email button in it.')}</li>
      <li>{t('Anda otomatis masuk ke KAS. Akun guru dan admin sekolah lalu menunggu persetujuan.', 'You are signed in to KAS automatically. Teacher and school admin accounts then wait for approval.')}</li>
    </ol>
    <p className="muted">{t('Sebelum email dikonfirmasi, akun ini belum bisa masuk ke dasbor. Kalau email ini sudah pernah terdaftar, pilih Masuk.',
      'Until the email is confirmed, this account cannot open the dashboard. If this email was already registered, choose Sign in.')}</p>
    <button type="button" className="primary" disabled={busy || !supabase} onClick={() => void resendConfirmation()}>
      {busy ? t('Mengirim…', 'Sending…') : t('Kirim ulang email', 'Send the email again')}</button>
    {notice && <Notice error={failed}>{notice}</Notice>}
    <div className="actions">
      <button className="link-button" onClick={() => navigate('login')}>{t('Sudah konfirmasi? Masuk', 'Confirmed? Sign in')}</button>
      <button className="link-button" onClick={() => navigate('register')}>{t('Salah email? Daftar ulang', 'Wrong email? Sign up again')}</button>
    </div>
  </section></main>
  return <main className="auth-wrap"><section className="panel auth-card">
    {!recovery && <button className="link-button" onClick={() => navigate('landing')}>{t('Beranda', 'Home')}</button>}
    {!recovery && activeMode !== 'login' && <p className="eyebrow">KAS Education</p>}
    <h1>{heading}</h1>
    {!supabase && <Notice error>{t('Konfigurasi Supabase belum tersedia.', 'Supabase configuration is missing.')}</Notice>}
    {activeMode === 'register' && <fieldset className="role-choice" disabled={busy}>
      <legend>{t('Saya mendaftar sebagai', 'I am signing up as')}</legend>
      {(['student', 'teacher', 'school_admin'] as const).map(value => <label key={value} className={role === value ? 'role-option selected' : 'role-option'}>
        <input type="radio" name="role-choice" value={value} checked={role === value} onChange={() => chooseRole(value)}/>
        {value === 'student' ? <GraduationCap size={22} aria-hidden="true"/> : value === 'teacher' ? <Presentation size={22} aria-hidden="true"/> : <School size={22} aria-hidden="true"/>}
        <span><strong>{value === 'student' ? t('Murid', 'Student') : value === 'teacher' ? t('Guru', 'Teacher') : t('Admin sekolah', 'School admin')}</strong>
          <small>{value === 'student' ? t('Gabung kelas dengan kode dari guru', 'Join a class with a code from your teacher')
            : value === 'teacher' ? t('Gabung sekolah, buat kelas & kode kelas', 'Join a school, create classes & codes')
            : t('Kelola sekolah & setujui guru', 'Manage a school & approve teachers')}</small></span>
      </label>)}
    </fieldset>}
    {activeMode === 'register' && <p className="muted">{role === 'student'
      ? t('Isi kode kelas dari guru: begitu akun aktif, Anda langsung masuk kelas, seperti Google Classroom. Kode juga bisa dimasukkan nanti di Beranda → Gabung kelas.',
        'Enter the class code from your teacher: once your account is active you join the class right away, like Google Classroom. You can also enter it later under Home → Join a class.')
      : role === 'teacher'
      ? t('Setelah akun aktif, masukkan kode sekolah dari admin sekolah Anda. Akun guru aktif setelah disetujui admin sekolah atau owner KAS.',
        'Once your account is active, enter the school code from your school admin. Teacher accounts become active after approval by the school admin or the KAS owner.')
      : t('Akun admin sekolah aktif setelah disetujui owner KAS. Setelah itu Anda bisa membuat sekolah, kelas, dan menyetujui guru.',
        'School admin accounts become active after approval by the KAS owner. Then you can create your school and classes and approve teachers.')}</p>}
    {google && !studentRegister && (activeMode === 'login' || activeMode === 'register') && <div className="stack">
      {googleButton}
      <p className="muted auth-divider">{t('atau pakai email', 'or use email')}</p>
    </div>}
    <form key={activeMode} onSubmit={submit}><fieldset disabled={busy || !supabase}>
      {studentRegister && <Field label={t('Kode kelas dari guru', 'Class code from your teacher')}>
        <input name="class_code" value={classCode} onChange={e => setClassCode(e.target.value.toUpperCase())} maxLength={8} autoComplete="off" spellCheck={false}
          placeholder={t('mis. K7M3QX (boleh dikosongkan)', 'e.g. K7M3QX (optional)')} style={{ fontFamily: 'monospace', letterSpacing: '.2em', textTransform: 'uppercase' }}/></Field>}
      {activeMode === 'register' && !studentRegister && <Field label={t('Nama lengkap', 'Full name')}><input name="name" required maxLength={120}/></Field>}
      {activeMode !== 'reset' && <Field label="Email"><input name="email" type="email" autoComplete="email" defaultValue={submittedEmail} required/></Field>}
      {studentRegister && <Field label={t('NIS (Nomor Induk Siswa)', 'Student ID number (NIS)')}>
        <input name="nis" value={nis} onChange={e => setNis(e.target.value)} required maxLength={30} inputMode="numeric" autoComplete="off"
          pattern="[0-9A-Za-z./\-]{1,30}" title={t('Angka atau huruf, tanpa spasi', 'Digits or letters, no spaces')}/></Field>}
      {studentRegister && <Field label={t('Nama lengkap', 'Full name')}><input name="name" required maxLength={120} autoComplete="name"/></Field>}
      {activeMode !== 'forgot' && <Field label={t('Kata sandi', 'Password')}><PasswordInput name="password" required minLength={activeMode === 'login' ? undefined : 8} autoComplete={activeMode === 'login' ? 'current-password' : 'new-password'}/></Field>}
      {(activeMode === 'register' || activeMode === 'reset') && <Field label={t('Konfirmasi kata sandi', 'Confirm password')}><PasswordInput name="confirm" autoComplete="new-password" minLength={8} required/></Field>}
      <button type="submit" className="primary">{busy ? t('Memproses…', 'Working…') : activeMode === 'forgot' ? t('Kirim tautan', 'Send link') : title}</button>
    </fieldset></form>
    {google && studentRegister && <div className="stack">
      <p className="muted auth-divider">{t('atau daftar dengan Google (isi kode kelas dan NIS di atas dulu)', 'or sign up with Google (fill in the class code and NIS above first)')}</p>
      {googleButton}
    </div>}
    {activeMode === 'register' && <p className="muted privacy-consent">{t('Dengan mendaftar, Anda menyetujui ', 'By signing up you agree to the ')}<a href="privasi.html" target="_blank" rel="noopener">{t('Kebijakan privasi KAS', 'KAS privacy policy')}</a>.</p>}
    {notice && <Notice error={failed}>{notice}</Notice>}
    {!recovery && <div className="actions">
      {activeMode !== 'login' && <button className="link-button" onClick={() => navigate('login')}>{t('Masuk', 'Sign in')}</button>}
      {activeMode === 'login' && <><button className="link-button" onClick={() => navigate('register')}>{t('Buat akun', 'Create account')}</button>
        <button className="link-button" onClick={() => navigate('forgot')}>{t('Lupa kata sandi?', 'Forgot password?')}</button></>}
    </div>}
  </section></main>
}
