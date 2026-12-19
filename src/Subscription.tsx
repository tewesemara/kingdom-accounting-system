import { useCallback, useContext, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { BadgeCheck, CreditCard, Gift, Receipt, School as SchoolIcon, Ticket } from 'lucide-react'
import { supabase, unwrap } from './data'
import { DataTable, Field, Language, Notice, errorText, useT } from './ui'

// Langganan tahap 1 (keputusan Tewe, 19 Des 2026): paket, status langganan, kode webinar, dan faktur yang dicatat owner.
// Belum memungut uang dan batas paket belum mengunci fitur; semua akun memakai uji coba awal sampai 30 Juni 2027.

type Plan = { id: string; name: string; price_month: number | null; price_year: number | null; price_per_student: number | null
  min_year: number | null; max_classes: number | null; max_students: number | null; ai_credits: number; sort: number }
type PlanState = { plan_id: string; status: string; source: string | null; starts_on: string | null; ends_on: string | null; early: boolean; seats?: number | null }
type Invoice = { id: string; number: string; description: string; amount: number; status: string; issued_on: string; due_on: string
  paid_on: string | null; method: string | null; kind?: string; name?: string }
type Mine = { plan: PlanState; school_cover: { school_name: string; ends_on: string } | null; classes: number; students: number
  invoices: Invoice[]; codes: { code: string; redeemed_at: string }[] }
type SchoolSub = { school_id: string; school_name: string; plan: PlanState | null; students: number; teachers: number; invoices: Invoice[] }

const rupiah = (value: number | null | undefined) => value == null ? '—' : 'Rp' + Number(value).toLocaleString('id-ID')

function useDate() {
  const language = useContext(Language)
  return (iso: string | null | undefined) => iso
    ? new Date(iso.slice(0, 10) + 'T00:00:00').toLocaleDateString(language === 'id' ? 'id-ID' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
    : '—'
}
function daysLeft(iso: string | null | undefined) {
  if (!iso) return null
  const end = new Date(iso.slice(0, 10) + 'T00:00:00').getTime(), now = new Date(new Date().toDateString()).getTime()
  return Math.round((end - now) / 86_400_000)
}
function useMessage() {
  const t = useT()
  return (message: string) => ({
    code_invalid: t('Kode tidak dikenal, sudah dimatikan, atau masa berlakunya habis.', 'The code is unknown, switched off, or expired.'),
    code_used: t('Anda sudah pernah memakai kode ini.', 'You have already used this code.'),
    code_full: t('Kuota pemakai kode ini sudah penuh.', 'This code has reached its user limit.'),
    code_exists: t('Kode dengan nama ini sudah ada.', 'A code with this name already exists.'),
    invalid_input: t('Isian belum lengkap atau tidak sesuai.', 'Some fields are missing or invalid.'),
  } as Record<string, string>)[message] ?? errorText(t, message)
}

// Menu langganan untuk guru dan admin sekolah tampil hanya setelah owner menyalakannya (Admin KAS selalu melihatnya).
export function useBillingVisible() {
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    let live = true
    void supabase?.rpc('kas_billing_visible').then(r => { if (live && !r.error) setVisible(r.data === true) })
    return () => { live = false }
  }, [])
  return visible
}

function BillingSwitch() {
  const t = useT()
  const say = useMessage()
  const [state, setState] = useState<{ visible: boolean; updated_by_name: string | null } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    try { setState(unwrap(await supabase!.rpc('kas_admin_billing_settings')) as { visible: boolean; updated_by_name: string | null }) }
    catch (e) { setError(say(e instanceof Error ? e.message : String(e))) }
  }, [say])
  useEffect(() => { void load() }, [load])
  async function flip() {
    if (!state) return
    const next = !state.visible
    if (!window.confirm(next ? t('Tampilkan menu Langganan ke semua guru dan admin sekolah? Akses mereka tetap tidak dibatasi.', 'Show the Subscription menu to all teachers and school admins? Their access stays unrestricted.')
      : t('Sembunyikan lagi menu Langganan dari guru dan admin sekolah?', 'Hide the Subscription menu from teachers and school admins again?'))) return
    setBusy(true); setError('')
    try { unwrap(await supabase!.rpc('kas_admin_set_billing_visible', { new_visible: next })); await load() }
    catch (e) { setError(say(e instanceof Error ? e.message : String(e))) } finally { setBusy(false) }
  }
  if (!state) return error ? <Notice error>{error}</Notice> : null
  return <section className="panel stack">
    <div className="actions spread">
      <div><h2>{t('Menu langganan untuk guru dan sekolah', 'Subscription menu for teachers and schools')}</h2>
        <p className="muted">{state.visible ? t('Tampil: guru melihat Langganan saya, admin sekolah melihat Langganan sekolah.', 'Shown: teachers see My subscription, school admins see School subscription.')
          : t('Tersembunyi: hanya Admin KAS yang melihat menu langganan. Guru dan sekolah tetap memakai KAS tanpa batas.', 'Hidden: only KAS admins see the subscription menus. Teachers and schools keep using KAS without limits.')}</p></div>
      <button className={state.visible ? 'secondary' : 'primary'} disabled={busy} onClick={() => void flip()}>
        {state.visible ? t('Sembunyikan menu', 'Hide menu') : t('Tampilkan menu', 'Show menu')}</button>
    </div>
    {error && <Notice error>{error}</Notice>}
  </section>
}

export function usePlans() {
  const [plans, setPlans] = useState<Plan[]>([])
  useEffect(() => {
    let live = true
    void supabase?.from('plans').select('*').order('sort').then(r => { if (live && !r.error) setPlans((r.data ?? []) as Plan[]) })
    return () => { live = false }
  }, [])
  return plans
}

function statusBadge(t: (id: string, en: string) => string, plan: PlanState | null) {
  if (!plan) return <span className="badge">{t('Belum berlangganan', 'Not subscribed')}</span>
  if (plan.early) return <span className="badge admin">{t('Uji coba awal', 'Early trial')}</span>
  return { trial: <span className="badge admin">{plan.source === 'webinar' ? t('Uji coba webinar', 'Webinar trial') : t('Uji coba', 'Trial')}</span>,
    active: <span className="badge good">{t('Aktif', 'Active')}</span>,
    pending: <span className="badge warn">{t('Menunggu pembayaran', 'Awaiting payment')}</span>,
    expired: <span className="badge">{t('Berakhir', 'Expired')}</span> }[plan.status] ?? <span className="badge">{plan.status}</span>
}
function invoiceBadge(t: (id: string, en: string) => string, status: string) {
  return status === 'paid' ? <span className="badge good">{t('Lunas', 'Paid')}</span>
    : status === 'void' ? <span className="badge">{t('Dibatalkan', 'Void')}</span> : <span className="badge warn">{t('Menunggu', 'Pending')}</span>
}

function Meter({ label, used, max, note }: { label: string; used: number; max: number | null; note?: string }) {
  const t = useT()
  const share = max ? Math.min(100, Math.round(used / max * 100)) : 0
  return <div className="sub-meter">
    <div className="sub-meter-head"><span>{label}</span><strong>{max ? `${used} ${t('dari', 'of')} ${max}` : `${used} · ${t('tanpa batas', 'unlimited')}`}</strong></div>
    <div className="sub-meter-bar" role="img" aria-label={max ? `${share}%` : t('tanpa batas', 'unlimited')}><span className={share >= 90 ? 'full' : ''} style={{ width: `${share}%` }}/></div>
    {note && <small className="muted">{note}</small>}
  </div>
}

function EarlyNotice() {
  const t = useT()
  return <Notice>{t('Pembayaran belum dibuka. Semua guru dan sekolah memakai KAS dengan fitur penuh sampai 30 Juni 2027, dan batas paket di bawah baru ditampilkan, belum mengunci apa pun.',
    'Payments are not open yet. Every teacher and school uses KAS with full features until 30 June 2027; the plan limits below are shown only and lock nothing yet.')}</Notice>
}

// Kartu paket. Harga dibaca dari tabel plans agar sama dengan yang dicatat di database.
export function PlanCards({ current }: { current?: string }) {
  const t = useT()
  const plans = usePlans()
  const lines: Record<string, string[]> = {
    gratis: [t('1 guru, 1 kelas, maks. 36 murid', '1 teacher, 1 class, up to 36 students'), t('Perusahaan praktik, jurnal, neraca saldo', 'Practice company, journals, trial balance'), t('Tugas dan nilai otomatis', 'Assignments and auto grading')],
    guru_pro: [t('Sampai 4 kelas dan 150 murid', 'Up to 4 classes and 150 students'), t('Impor soal PDF dan naskah UKK', 'PDF and UKK question import'), t('Mode Jurnal dan Mode Transaksi', 'Journal and Transaction modes')],
    sekolah: [t('Semua guru dan murid sekolah', 'Every teacher and student in the school'), t('Konsol Admin Sekolah dan rekap nilai', 'School admin console and grade recap'), t('Faktur dan kwitansi untuk bendahara', 'Invoices and receipts for the treasurer')],
    kawasan: [t('Paket Sekolah untuk 10 sekolah atau lebih', 'School plan for 10 or more schools'), t('Laporan gabungan', 'Combined reports'), t('Pelatihan guru', 'Teacher training')],
  }
  const price = (p: Plan) => p.id === 'gratis' ? 'Rp0'
    : p.price_year ? `${rupiah(p.price_year)} / ${t('tahun', 'year')}`
    : p.id === 'kawasan' ? `${rupiah(p.price_per_student)} / ${t('murid/tahun', 'student/year')}` : `${rupiah(p.price_per_student)} / ${t('murid/tahun', 'student/year')}`
  const sub = (p: Plan) => p.price_month ? `${t('atau', 'or')} ${rupiah(p.price_month)} ${t('per bulan', 'per month')}`
    : p.min_year ? `${t('Minimum', 'Minimum')} ${rupiah(p.min_year)} ${t('per tahun', 'per year')}`
    : p.id === 'kawasan' ? t('Potongan 20% dari paket Sekolah', '20% off the School plan') : ''
  if (!plans.length) return null
  return <section className="panel stack">
    <h2>{t('Paket KAS', 'KAS plans')}</h2>
    <div className="plan-cards">
      {plans.map(p => <article key={p.id} className={'plan-card' + (p.id === current ? ' current' : '') + (p.id === 'sekolah' ? ' featured' : '')}>
        <h3>{p.name}</h3>
        <p className="plan-price">{price(p)}</p>
        {sub(p) && <p className="muted plan-sub">{sub(p)}</p>}
        <ul>{(lines[p.id] ?? []).map(line => <li key={line}>{line}</li>)}
          <li>{p.ai_credits} {t('kredit AI per bulan', 'AI credits per month')}</li></ul>
        {p.id === current && <span className="badge good">{t('Paket Anda', 'Your plan')}</span>}
      </article>)}
    </div>
    <p className="muted">{t('Harga masih usulan dan sudah termasuk pajak. Guru membayar lewat QRIS, virtual account, atau e-wallet; sekolah menerima faktur atas nama sekolah.',
      'Prices are proposals and include tax. Teachers pay by QRIS, virtual account, or e-wallet; schools receive an invoice in the school\'s name.')}</p>
  </section>
}

function InvoiceTable({ invoices }: { invoices: Invoice[] }) {
  const t = useT()
  const date = useDate()
  return <DataTable headers={[t('Nomor', 'Number'), t('Keterangan', 'Description'), t('Jumlah', 'Amount'), t('Jatuh tempo', 'Due'), t('Status', 'Status')]}
    rows={invoices.map(i => ({ key: i.id, cells: [<code>{i.number}</code>, i.description, rupiah(i.amount), date(i.due_on),
      <span>{invoiceBadge(t, i.status)}{i.paid_on ? <small className="muted"> {date(i.paid_on)}</small> : null}</span>] }))}/>
}

// ===== Guru: Langganan saya =====
export function MySubscription() {
  const t = useT()
  const date = useDate()
  const say = useMessage()
  const plans = usePlans()
  const [mine, setMine] = useState<Mine | null>(null)
  const [error, setError] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState('')
  const load = useCallback(async () => {
    try { setMine(unwrap(await supabase!.rpc('kas_my_subscription')) as Mine); setError('') }
    catch (e) { setError(say(e instanceof Error ? e.message : String(e))) }
  }, [say])
  useEffect(() => { void load() }, [load])
  async function redeem(e: FormEvent) {
    e.preventDefault(); setBusy(true); setDone(''); setError('')
    try {
      const end = unwrap(await supabase!.rpc('kas_redeem_code', { input: code })) as string
      setDone(t(`Kode dipakai. Guru Pro berlaku sampai ${date(end)}.`, `Code applied. Guru Pro is valid until ${date(end)}.`)); setCode(''); await load()
    } catch (e) { setError(say(e instanceof Error ? e.message : String(e))) } finally { setBusy(false) }
  }
  if (!mine) return error ? <Notice error>{error}</Notice> : <p role="status">{t('Memuat langganan…', 'Loading subscription…')}</p>
  const plan = plans.find(p => p.id === mine.plan.plan_id)
  const left = daysLeft(mine.plan.ends_on)
  return <div className="stack">
    {mine.plan.early && <EarlyNotice/>}
    {!mine.plan.early && left !== null && left <= 30 && <Notice>{t(`${plan?.name ?? 'Paket'} Anda berakhir ${left} hari lagi, pada ${date(mine.plan.ends_on)}. Kelas dan nilai tetap ada setelahnya.`,
      `Your ${plan?.name ?? 'plan'} ends in ${left} days, on ${date(mine.plan.ends_on)}. Classes and grades stay afterwards.`)}</Notice>}
    <section className="panel sub-summary">
      <div><span className="muted">{t('Paket aktif', 'Current plan')}</span><strong>{plan?.name ?? mine.plan.plan_id}</strong>{statusBadge(t, mine.plan)}</div>
      <div><span className="muted">{t('Berlaku sampai', 'Valid until')}</span><strong>{mine.plan.ends_on ? date(mine.plan.ends_on) : t('Tanpa batas waktu', 'No end date')}</strong>
        {left !== null && left >= 0 && <small className="muted">{left} {t('hari lagi', 'days left')}</small>}</div>
      <div><span className="muted">{t('Sekolah yang menanggung', 'Covered by school')}</span><strong>{mine.school_cover?.school_name ?? '—'}</strong>
        {mine.school_cover && <small className="muted">{t('sampai', 'until')} {date(mine.school_cover.ends_on)}</small>}</div>
    </section>
    <section className="panel stack">
      <h2>{t('Pemakaian', 'Usage')}</h2>
      <div className="sub-meters">
        <Meter label={t('Kelas', 'Classes')} used={mine.classes} max={plan?.max_classes ?? null}/>
        <Meter label={t('Murid', 'Students')} used={mine.students} max={plan?.max_students ?? null}/>
        <div className="sub-meter"><div className="sub-meter-head"><span>{t('Kredit AI per bulan', 'AI credits per month')}</span><strong>{plan?.ai_credits ?? '—'}</strong></div>
          <small className="muted">{t('Pemakaian kredit AI mulai dihitung di tahap berikutnya.', 'AI credit usage will be counted in the next stage.')}</small></div>
      </div>
    </section>
    <div className="sub-two">
      <section className="panel stack">
        <h2><Ticket size={18} aria-hidden="true"/> {t('Kode webinar', 'Webinar code')}</h2>
        <p className="muted">{t('Kode dari webinar KAS membuka Guru Pro sesuai masa kodenya. Setelah habis, paket kembali tanpa tagihan otomatis.',
          'A KAS webinar code unlocks Guru Pro for the code\'s period. Afterwards the plan falls back with no automatic charge.')}</p>
        <form className="actions" onSubmit={redeem}>
          <Field label={t('Kode', 'Code')}><input value={code} onChange={e => setCode(e.target.value.toUpperCase())} autoComplete="off" required minLength={4} maxLength={40}/></Field>
          <button className="primary" disabled={busy || code.trim().length < 4}>{busy ? t('Memeriksa…', 'Checking…') : t('Pakai kode', 'Apply code')}</button>
        </form>
        {done && <Notice>{done}</Notice>}
        {error && <Notice error>{error}</Notice>}
        {mine.codes.length > 0 && <p className="muted">{t('Sudah dipakai', 'Used')}: {mine.codes.map(c => c.code).join(', ')}</p>}
      </section>
      <section className="panel stack">
        <h2><Receipt size={18} aria-hidden="true"/> {t('Riwayat pembayaran', 'Payment history')}</h2>
        {mine.invoices.length ? <InvoiceTable invoices={mine.invoices}/> : <p className="muted">{t('Belum ada pembayaran.', 'No payments yet.')}</p>}
      </section>
    </div>
    <PlanCards current={mine.plan.early ? undefined : mine.plan.plan_id}/>
  </div>
}

// ===== Admin sekolah: Langganan sekolah =====
export function SchoolSubscription({ schools }: { schools: { id: string; name: string }[] }) {
  const t = useT()
  const date = useDate()
  const say = useMessage()
  const plans = usePlans()
  const [data, setData] = useState<SchoolSub[] | null>(null)
  const [error, setError] = useState('')
  const [count, setCount] = useState('')
  useEffect(() => {
    let live = true
    void Promise.all(schools.map(s => supabase!.rpc('kas_school_subscription', { target: s.id })))
      .then(results => {
        if (!live) return
        const failed = results.find(r => r.error)
        if (failed?.error) setError(say(failed.error.message))
        setData(results.filter(r => !r.error).map(r => r.data as SchoolSub))
      })
    return () => { live = false }
  }, [schools, say])
  const sekolah = plans.find(p => p.id === 'sekolah')
  const students = Number(count) || data?.[0]?.students || 0
  const yearly = sekolah ? Math.max(students * (sekolah.price_per_student ?? 0), sekolah.min_year ?? 0) : 0
  if (!schools.length) return <section className="panel"><p className="muted">{t('Anda belum memiliki sekolah.', 'You have no school yet.')}</p></section>
  if (!data) return error ? <Notice error>{error}</Notice> : <p role="status">{t('Memuat langganan…', 'Loading subscription…')}</p>
  return <div className="stack">
    {error && <Notice error>{error}</Notice>}
    {data.some(s => s.plan?.early) && <EarlyNotice/>}
    {data.map(s => {
      const plan = plans.find(p => p.id === s.plan?.plan_id)
      const seats = s.plan?.seats ?? null
      return <section key={s.school_id} className="stack">
        <div className="sub-stats">
          <div className="sub-stat dark"><span>{t('Paket', 'Plan')}</span><strong>{plan?.name ?? t('Belum ada', 'None')}</strong>{statusBadge(t, s.plan)}</div>
          <div className="sub-stat"><span>{t('Berlaku', 'Valid')}</span><strong>{s.plan?.ends_on ? `${t('s.d.', 'until')} ${date(s.plan.ends_on)}` : '—'}</strong></div>
          <div className="sub-stat"><span>{t('Murid aktif', 'Active students')}</span><strong>{seats ? `${s.students} ${t('dari', 'of')} ${seats}` : s.students}</strong>
            {seats && seats > s.students ? <small className="muted">{seats - s.students} {t('kursi masih kosong', 'seats free')}</small> : null}</div>
          <div className="sub-stat"><span>{t('Guru yang mengajar', 'Teachers')}</span><strong>{s.teachers}</strong></div>
        </div>
        <section className="panel stack">
          <h2><Receipt size={18} aria-hidden="true"/> {t('Faktur dan kwitansi', 'Invoices and receipts')}{data.length > 1 ? ` · ${s.school_name}` : ''}</h2>
          {s.invoices.length ? <InvoiceTable invoices={s.invoices}/> : <p className="muted">{t('Belum ada faktur. Faktur atas nama sekolah dibuat tim KAS saat sekolah mulai berlangganan.',
            'No invoices yet. The KAS team issues an invoice in the school\'s name when the school subscribes.')}</p>}
        </section>
      </section>
    })}
    <section className="panel stack sub-calc">
      <h2><CreditCard size={18} aria-hidden="true"/> {t('Hitung biaya per tahun', 'Yearly cost')}</h2>
      <Field label={t('Jumlah murid', 'Number of students')}><input inputMode="numeric" value={count} placeholder={String(data[0]?.students ?? 0)}
        onChange={e => setCount(e.target.value.replace(/\D/g, ''))}/></Field>
      {sekolah && <p className="muted">{students} × {rupiah(sekolah.price_per_student)}{students * (sekolah.price_per_student ?? 0) < (sekolah.min_year ?? 0) ? ` (${t('minimum', 'minimum')} ${rupiah(sekolah.min_year)})` : ''}</p>}
      <p className="sub-total"><span>{t('Total per tahun', 'Total per year')}</span><strong>{rupiah(yearly)}</strong></p>
      <p className="muted">{t('Harga masih usulan. Untuk penawaran resmi atau RKAS, hubungi tim KAS.', 'Prices are proposals. Contact the KAS team for an official quote.')}</p>
    </section>
    <PlanCards/>
  </div>
}

// ===== Konsol Owner: Langganan & tagihan =====
type AdminData = { subscriptions: (PlanState & { id: string; kind: string; target: string; name: string; seats: number | null; note: string | null })[]
  invoices: Invoice[]; codes: { code: string; days: number; max_uses: number; valid_until: string; active: boolean; used: number }[]
  schools: { id: string; name: string }[]; teachers: { id: string; name: string }[]; early_trial_end: string }

function AdminForm({ title, icon, children, onSubmit, label }: { title: string; icon: ReactNode; children: ReactNode; onSubmit: (f: FormData) => Promise<void>; label: string }) {
  const t = useT()
  const say = useMessage()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null)
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const form = e.currentTarget; setBusy(true); setNote(null)
    try { await onSubmit(new FormData(form)); setNote({ text: t('Tersimpan.', 'Saved.'), error: false }); form.reset() }
    catch (err) { setNote({ text: say(err instanceof Error ? err.message : String(err)), error: true }) } finally { setBusy(false) }
  }
  return <section className="panel stack">
    <h2>{icon} {title}</h2>
    <form className="sub-form" onSubmit={submit}><fieldset disabled={busy}>{children}<button className="primary" type="submit">{busy ? t('Menyimpan…', 'Saving…') : label}</button></fieldset></form>
    {note && <Notice error={note.error}>{note.text}</Notice>}
  </section>
}

export function OwnerSubscriptions() {
  const t = useT()
  const date = useDate()
  const say = useMessage()
  const plans = usePlans()
  const [data, setData] = useState<AdminData | null>(null)
  const [error, setError] = useState('')
  const [kind, setKind] = useState<'school' | 'teacher'>('school')
  const [invoiceKind, setInvoiceKind] = useState<'school' | 'teacher'>('school')
  const load = useCallback(async () => {
    try { setData(unwrap(await supabase!.rpc('kas_admin_subscriptions')) as AdminData); setError('') }
    catch (e) { setError(say(e instanceof Error ? e.message : String(e))) }
  }, [say])
  useEffect(() => { void load() }, [load])
  async function call(fn: string, args: Record<string, unknown>) { unwrap(await supabase!.rpc(fn, args)); await load() }
  async function setInvoice(id: string, status: string) {
    try { await call('kas_admin_set_invoice', { invoice: id, new_status: status, new_method: status === 'paid' ? 'transfer' : null }) }
    catch (e) { setError(say(e instanceof Error ? e.message : String(e))) }
  }
  async function toggleCode(code: string, active: boolean) {
    try { await call('kas_admin_set_code_active', { target: code, new_active: active }) }
    catch (e) { setError(say(e instanceof Error ? e.message : String(e))) }
  }
  if (!data) return error ? <Notice error>{error}</Notice> : <p role="status">{t('Memuat langganan…', 'Loading subscriptions…')}</p>
  const planName = (id: string) => plans.find(p => p.id === id)?.name ?? id
  const pending = data.invoices.filter(i => i.status === 'pending').reduce((sum, i) => sum + Number(i.amount), 0)
  const targets = (k: string) => k === 'school' ? data.schools : data.teachers
  return <div className="stack">
    {error && <Notice error>{error}</Notice>}
    <BillingSwitch/>
    <Notice>{t(`Tahap 1: belum ada pembayaran otomatis. Akun tanpa langganan memakai uji coba awal sampai ${date(data.early_trial_end)}. Catat pembayaran transfer dengan Tandai lunas.`,
      `Stage 1: no automatic payments yet. Accounts without a subscription use the early trial until ${date(data.early_trial_end)}. Record transfers with Mark paid.`)}</Notice>
    <section className="kpis" aria-label={t('Ringkasan langganan', 'Subscription summary')}>
      <div className="kpi"><SchoolIcon/><span>{t('Sekolah aktif', 'Active schools')}</span><strong>{data.subscriptions.filter(s => s.kind === 'school' && s.status === 'active').length}</strong></div>
      <div className="kpi"><BadgeCheck/><span>{t('Guru Pro berbayar', 'Paid Guru Pro')}</span><strong>{data.subscriptions.filter(s => s.kind === 'teacher' && s.status === 'active' && s.plan_id === 'guru_pro').length}</strong></div>
      <div className="kpi"><Gift/><span>{t('Uji coba webinar', 'Webinar trials')}</span><strong>{data.subscriptions.filter(s => s.source === 'webinar' && s.status === 'trial').length}</strong></div>
      <div className="kpi"><Receipt/><span>{t('Faktur menunggu', 'Invoices pending')}</span><strong>{rupiah(pending)}</strong></div>
    </section>
    <section className="panel stack">
      <h2>{t('Pelanggan', 'Customers')}</h2>
      <DataTable headers={[t('Pelanggan', 'Customer'), t('Paket', 'Plan'), t('Berlaku sampai', 'Valid until'), t('Status', 'Status'), t('Catatan', 'Note')]}
        rows={data.subscriptions.map(s => ({ key: s.id, cells: [<span><strong>{s.name}</strong> <small className="muted">{s.kind === 'school' ? t('sekolah', 'school') : t('guru', 'teacher')}</small></span>,
          `${planName(s.plan_id)}${s.seats ? ` · ${s.seats}` : ''}`, date(s.ends_on), statusBadge(t, s), s.note ?? '—'] }))}/>
    </section>
    <section className="panel stack">
      <h2>{t('Faktur', 'Invoices')}</h2>
      <DataTable headers={[t('Nomor', 'Number'), t('Untuk', 'For'), t('Jumlah', 'Amount'), t('Jatuh tempo', 'Due'), t('Status', 'Status'), t('Tindakan', 'Actions')]}
        rows={data.invoices.map(i => ({ key: i.id, cells: [<code>{i.number}</code>, <span>{i.name}<br/><small className="muted">{i.description}</small></span>, rupiah(i.amount), date(i.due_on),
          invoiceBadge(t, i.status), i.status === 'pending' ? <span className="actions">
            <button className="secondary" onClick={() => void setInvoice(i.id, 'paid')}>{t('Tandai lunas', 'Mark paid')}</button>
            <button className="secondary" onClick={() => void setInvoice(i.id, 'void')}>{t('Batalkan', 'Void')}</button></span>
          : i.status === 'paid' ? <button className="secondary" onClick={() => void setInvoice(i.id, 'pending')}>{t('Kembalikan ke menunggu', 'Back to pending')}</button> : '—'] }))}/>
    </section>
    <div className="sub-two">
      <AdminForm title={t('Atur langganan', 'Set subscription')} icon={<BadgeCheck size={18} aria-hidden="true"/>} label={t('Simpan langganan', 'Save subscription')}
        onSubmit={async f => call('kas_admin_set_subscription', { kind, target: f.get('target'), new_plan: f.get('plan'), new_status: f.get('status'),
          new_ends: f.get('ends'), new_seats: kind === 'school' && f.get('seats') ? Number(f.get('seats')) : null, new_note: f.get('note') || null })}>
        <Field label={t('Untuk', 'For')}><select value={kind} onChange={e => setKind(e.target.value as 'school' | 'teacher')}>
          <option value="school">{t('Sekolah', 'School')}</option><option value="teacher">{t('Guru', 'Teacher')}</option></select></Field>
        <Field label={kind === 'school' ? t('Sekolah', 'School') : t('Guru', 'Teacher')}><select name="target" required defaultValue="">
          <option value="" disabled>{t('Pilih…', 'Choose…')}</option>{targets(kind).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
        <Field label={t('Paket', 'Plan')}><select name="plan" key={kind}>{(kind === 'school' ? ['sekolah', 'kawasan'] : ['guru_pro', 'gratis']).map(id => <option key={id} value={id}>{planName(id)}</option>)}</select></Field>
        <Field label={t('Status', 'Status')}><select name="status" defaultValue="active">
          <option value="active">{t('Aktif', 'Active')}</option><option value="pending">{t('Menunggu pembayaran', 'Awaiting payment')}</option>
          <option value="trial">{t('Uji coba', 'Trial')}</option><option value="expired">{t('Berakhir', 'Expired')}</option></select></Field>
        <Field label={t('Berlaku sampai', 'Valid until')}><input type="date" name="ends" required/></Field>
        {kind === 'school' && <Field label={t('Kuota murid', 'Student seats')}><input type="number" name="seats" min={1}/></Field>}
        <Field label={t('Catatan', 'Note')}><input name="note" maxLength={300}/></Field>
      </AdminForm>
      <AdminForm title={t('Buat faktur', 'Create invoice')} icon={<Receipt size={18} aria-hidden="true"/>} label={t('Buat faktur', 'Create invoice')}
        onSubmit={async f => call('kas_admin_create_invoice', { kind: invoiceKind, target: f.get('target'), new_description: f.get('description'),
          new_amount: Number(String(f.get('amount')).replace(/\D/g, '')), new_due: f.get('due') })}>
        <Field label={t('Untuk', 'For')}><select value={invoiceKind} onChange={e => setInvoiceKind(e.target.value as 'school' | 'teacher')}>
          <option value="school">{t('Sekolah', 'School')}</option><option value="teacher">{t('Guru', 'Teacher')}</option></select></Field>
        <Field label={invoiceKind === 'school' ? t('Sekolah', 'School') : t('Guru', 'Teacher')}><select name="target" required defaultValue="">
          <option value="" disabled>{t('Pilih…', 'Choose…')}</option>{targets(invoiceKind).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
        <Field label={t('Keterangan', 'Description')}><input name="description" required maxLength={200} placeholder={t('Paket Sekolah 324 murid, 2027/2028', 'School plan, 324 students')}/></Field>
        <Field label={t('Jumlah (Rp)', 'Amount (Rp)')}><input name="amount" inputMode="numeric" required/></Field>
        <Field label={t('Jatuh tempo', 'Due date')}><input type="date" name="due" required/></Field>
      </AdminForm>
    </div>
    <div className="sub-two">
      <AdminForm title={t('Buat kode webinar', 'Create webinar code')} icon={<Ticket size={18} aria-hidden="true"/>} label={t('Buat kode', 'Create code')}
        onSubmit={async f => call('kas_admin_create_code', { new_code: f.get('code'), new_days: Number(f.get('days')), new_max: Number(f.get('max')), new_until: f.get('until') })}>
        <Field label={t('Kode', 'Code')}><input name="code" required minLength={4} maxLength={40} pattern="[A-Za-z0-9\-]+" placeholder="WEBINAR-AKL-JAN"/></Field>
        <Field label={t('Masa Guru Pro (hari)', 'Guru Pro period (days)')}><input type="number" name="days" min={1} max={365} defaultValue={90} required/></Field>
        <Field label={t('Batas pemakai', 'User limit')}><input type="number" name="max" min={1} max={10000} defaultValue={200} required/></Field>
        <Field label={t('Bisa dipakai sampai', 'Usable until')}><input type="date" name="until" required/></Field>
      </AdminForm>
      <section className="panel stack">
        <h2><Ticket size={18} aria-hidden="true"/> {t('Daftar kode', 'Codes')}</h2>
        <DataTable headers={[t('Kode', 'Code'), t('Masa', 'Period'), t('Dipakai', 'Used'), t('Sampai', 'Until'), t('Tindakan', 'Action')]}
          rows={data.codes.map(c => ({ key: c.code, cells: [<code>{c.code}</code>, `${c.days} ${t('hari', 'days')}`, `${c.used}/${c.max_uses}`, date(c.valid_until),
            <button className="secondary" onClick={() => void toggleCode(c.code, !c.active)}>{c.active ? t('Matikan', 'Switch off') : t('Hidupkan', 'Switch on')}</button>] }))}/>
      </section>
    </div>
  </div>
}
