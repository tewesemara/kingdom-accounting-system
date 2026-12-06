import { useEffect, useState, type MouseEvent } from 'react'
import { Download, Laptop, Minus, Plus, Smartphone, X } from 'lucide-react'
import { useT } from './ui'
import { promptInstall, useInstall } from './install'

// Beranda publik KAS Education (pengunjung yang belum masuk).
// File unduhan ada di public/unduh dan ikut ter-deploy bersama aplikasi.
const base = import.meta.env.BASE_URL
const files = {
  installer: base + 'unduh/Pasang-KAS-Education.bat',
  tutorial: base + 'unduh/Tutorial-Penggunaan-KAS.pdf',
  guide: base + 'unduh/KAS-Fungsi-dan-Penerapan.pdf',
  qr: base + 'unduh/kas-qr.svg',
}
const whatsapp = 'https://wa.me/6285333003233'

type T = (id: string, en: string) => string
type Line = { acct: string; side: '' | 'D' | 'K'; amount: string }
const emptyLines = (): Line[] => [{ acct: '', side: '', amount: '' }, { acct: '', side: '', amount: '' }]
const key = [{ acct: 'Kas', side: 'D', amount: 50000000 }, { acct: 'Modal', side: 'K', amount: 50000000 }]
const digits = (v: string) => Number(v.replace(/\D/g, '') || 0)

function JournalTicker({ t }: { t: T }) {
  const txs = [
    { text: t('Pemilik menyetor modal tunai Rp50.000.000', 'Owner invests Rp50,000,000 cash'), lines: [['Kas', '50.000.000', ''], ['Modal', '', '50.000.000']] },
    { text: t('Membeli peralatan laundry tunai Rp12.000.000', 'Buys laundry equipment for Rp12,000,000 cash'), lines: [['Peralatan', '12.000.000', ''], ['Kas', '', '12.000.000']] },
    { text: t('Menerima pendapatan jasa Rp3.500.000', 'Receives Rp3,500,000 service revenue'), lines: [['Kas', '3.500.000', ''], ['Pendapatan Jasa', '', '3.500.000']] },
  ]
  const [i, setI] = useState(0)
  useEffect(() => {
    const timer = window.setInterval(() => setI(v => (v + 1) % 3), 3800)
    return () => window.clearInterval(timer)
  }, [])
  const tx = txs[i]
  return <div className="lp-ticker lp-float" aria-live="polite">
    <div className="lp-ticker-head"><span>{t('Jurnal umum · Latihan Rina', 'General journal · Rina practice')}</span><span className="lp-pill-good">{t('Seimbang', 'Balanced')}</span></div>
    <p className="lp-ticker-text" key={i}>{tx.text}</p>
    <div className="lp-mini-table">
      <div className="lp-mini-row lp-mini-headrow"><span>{t('Akun', 'Account')}</span><span>Debit</span><span>{t('Kredit', 'Credit')}</span></div>
      {tx.lines.map(l => <div className="lp-mini-row" key={l[0] + l[1]}><strong>{l[0]}</strong><span>{l[1]}</span><span>{l[2]}</span></div>)}
    </div>
    <div className="lp-ticker-score"><span>{t('Nilai otomatis', 'Automatic score')}</span><strong>100</strong></div>
    <div className="lp-dots">{txs.map((_, n) => <button key={n} aria-label={t(`Contoh transaksi ${n + 1}`, `Example ${n + 1}`)} aria-pressed={n === i} className={n === i ? 'on' : ''} onClick={() => setI(n)}/>)}</div>
  </div>
}

function GradingDemo({ t }: { t: T }) {
  const [lines, setLines] = useState<Line[]>(emptyLines)
  const [graded, setGraded] = useState(false)
  const set = (n: number, patch: Partial<Line>) => { setGraded(false); setLines(ls => ls.map((l, j) => j === n ? { ...l, ...patch } : l)) }
  const used = [false, false]
  const marks = lines.map(l => {
    if (!l.acct && !l.side && !l.amount) return null
    const k = key.findIndex((x, j) => !used[j] && x.acct === l.acct && x.side === l.side && x.amount === digits(l.amount))
    if (k >= 0) { used[k] = true; return true }
    return false
  })
  const filled = marks.filter(m => m !== null).length
  const right = marks.filter(m => m === true).length
  const denom = Math.max(key.length, filled)
  const score = Math.round(right / denom * 100)
  const sum = (side: string) => lines.filter(l => l.side === side).reduce((s, l) => s + digits(l.amount), 0)
  const balanced = sum('D') > 0 && sum('D') === sum('K')
  return <div className="lp-demo">
    <div><p className="lp-small">{t('Soal studi kasus · 100 poin', 'Case question · 100 points')}</p>
      <p className="lp-demo-q">{t('2 Januari: pemilik menyetor modal tunai Rp50.000.000 ke usaha jasa laundry. Buat jurnalnya.', 'January 2: the owner invests Rp50,000,000 cash in a laundry business. Record the journal entry.')}</p></div>
    {lines.map((l, n) => {
      const m = marks[n]; const show = graded && m !== null
      return <div key={n} className={'lp-demo-row' + (show ? (m ? ' good' : ' bad') : '')}>
        <label className="lp-demo-field lp-grow">{t('Akun', 'Account')}
          <select value={l.acct} onChange={e => set(n, { acct: e.target.value })}>
            <option value="">{t('Pilih akun', 'Choose account')}</option>
            {['Kas', 'Peralatan', 'Modal', 'Pendapatan Jasa'].map(a => <option key={a} value={a}>{a}</option>)}
          </select></label>
        <div className="lp-demo-field">{t('Posisi', 'Side')}
          <div className="lp-seg">
            <button type="button" aria-pressed={l.side === 'D'} onClick={() => set(n, { side: 'D' })}>Debit</button>
            <button type="button" aria-pressed={l.side === 'K'} onClick={() => set(n, { side: 'K' })}>{t('Kredit', 'Credit')}</button>
          </div></div>
        <label className="lp-demo-field lp-grow">{t('Nominal (Rp)', 'Amount (Rp)')}
          <input inputMode="numeric" placeholder="50000000" value={l.amount} onChange={e => set(n, { amount: e.target.value.replace(/[^\d.]/g, '') })}/></label>
        {show && <strong className="lp-mark">{m ? t('Tepat', 'Correct') : t('Belum tepat', 'Not yet')}</strong>}
      </div>
    })}
    <div className="lp-row">
      <button type="button" className="lp-btn lp-btn-ghost" disabled={lines.length >= 4} onClick={() => { setGraded(false); setLines(ls => [...ls, { acct: '', side: '', amount: '' }]) }}>{t('Tambah baris', 'Add line')}</button>
      <button type="button" className="lp-btn lp-btn-navy" onClick={() => setGraded(true)}>{t('Nilai jawaban', 'Grade answer')}</button>
      <button type="button" className="lp-btn lp-btn-text" onClick={() => { setGraded(false); setLines(emptyLines()) }}>{t('Ulangi', 'Reset')}</button>
    </div>
    {graded && <div className="lp-result" role="status">
      <div><p>{t(`${right} baris tepat dari ${denom} baris terbanyak (kunci ${key.length}, jawaban ${filled}).`, `${right} correct line(s) out of ${denom} (key ${key.length}, answer ${filled}).`)}</p>
        <p>{balanced ? t('Jurnal seimbang: debit = kredit.', 'Balanced: debit = credit.') : t('Jurnal belum seimbang: total debit harus sama dengan total kredit.', 'Not balanced: total debit must equal total credit.')}</p></div>
      <strong>{score}/100</strong>
    </div>}
  </div>
}

export function Landing({ onLogin, onRegister }: { onLogin: () => void; onRegister: () => void }) {
  const t = useT()
  const [tab, setTab] = useState<'guru' | 'siswa' | 'sekolah'>('guru')
  const [mod, setMod] = useState(0)
  const [device, setDevice] = useState<0 | 1 | 2>(() => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ? (/Android/i.test(navigator.userAgent) ? 0 : 1) : 2)
  const [faq, setFaq] = useState(0)
  const install = useInstall()
  const [installNote, setInstallNote] = useState('')
  // Chrome/Edge: tombol memunculkan jendela "Instal aplikasi" bawaan browser (tanpa unduhan).
  // Browser lain: tautan tetap mengunduh pemasang Windows sebagai cadangan.
  const [downloadHelp, setDownloadHelp] = useState(false)
  const installHere = (event: MouseEvent<HTMLElement>) => {
    // Tanpa jendela Instal bawaan: biarkan tautan mengunduh pemasang, lalu tampilkan petunjuk membukanya.
    if (!install.canPrompt) { setDownloadHelp(true); return }
    event.preventDefault()
    void promptInstall().then(result => setInstallNote(result === 'accepted'
      ? t('KAS sudah terpasang dan terbuka sebagai aplikasi. Ikonnya tersimpan di komputer ini.', 'KAS is installed and opens as an app. Its icon is saved on this device.')
      : result === 'dismissed' ? t('Pemasangan dibatalkan. Klik tombolnya lagi kapan saja.', 'Install cancelled. Click the button again any time.') : ''))
  }

  const features: Record<typeof tab, [string, string][]> = {
    guru: [
      [t('Tugas dan ujian otomatis', 'Automatic tasks and exams'), t('Studi kasus jurnal, pilihan ganda, PG kompleks, dan isian. Ujian berwaktu dengan soal dan pilihan diacak per siswa.', 'Journal cases, multiple choice, multiple-answer and short answer. Timed exams with questions and options shuffled per student.')],
      [t('Bank soal dan paket siap pakai', 'Question bank and ready-made packages'), t('Simpan soal untuk dipakai lagi atau dibagikan. Paket UKK jasa, UKK dagang, latihan pemerintah, dan Simulasi TKA AKL.', 'Save questions to reuse or share. Service UKK, trading UKK, government practice and the TKA AKL simulation.')],
      [t('Rekap nilai dan capaian CP', 'Grades and curriculum achievement'), t('Nilai per siswa, per soal, dan per elemen CP. Guru tetap bisa mengubah nilai dan memberi catatan, lalu ekspor ke Excel.', 'Scores per student, question and CP element. Teachers can still override grades and add notes, then export to Excel.')],
    ],
    siswa: [
      [t('Perusahaan latihan sendiri', 'Your own practice company'), t('Setiap siswa mencatat transaksi di perusahaannya sendiri, terpisah dari teman sekelas.', 'Each student records transactions in their own company, separate from classmates.')],
      [t('Dari jurnal sampai laporan', 'From journal to statements'), t('Jurnal yang dikumpulkan langsung masuk buku besar, neraca saldo, kertas kerja, dan laporan keuangan.', 'Submitted journals flow into the ledger, trial balance, worksheet and financial statements.')],
      [t('Latihan mandiri yang bisa diulang', 'Self-practice you can retry'), t('Kunci jawaban terlihat setelah mengumpulkan, sehingga siswa belajar dari kesalahan lalu mencoba lagi.', 'The answer key appears after submitting, so students learn from mistakes and try again.')],
    ],
    sekolah: [
      [t('Sesuai Kurikulum Nasional', 'Follows the national curriculum'), t('Disusun mengikuti Capaian Pembelajaran AKL dalam Keputusan Kepala BSKAP Nomor 046/H/KR/2025.', 'Built on the AKL learning outcomes in BSKAP Decree 046/H/KR/2025.')],
      [t('Data antarsekolah terpisah', 'Schools are kept apart'), t('Siswa hanya melihat pekerjaannya sendiri, dan guru hanya melihat kelas di sekolahnya.', 'Students see only their own work; teachers see only classes in their school.')],
      [t('Tanpa instalasi rumit', 'No complicated setup'), t('Dibuka lewat browser di laptop atau HP, dan bisa dipasang seperti aplikasi.', 'Opens in the browser on laptops and phones, and installs like an app.')],
    ],
  }
  const modules: [string, string, string[]][] = [
    [t('Perusahaan jasa', 'Service company'), 'F2', [t('Jurnal umum', 'General journal'), t('Jurnal penyesuaian', 'Adjusting entries'), t('Kertas kerja 10 kolom', '10-column worksheet'), t('Laba rugi', 'Income statement'), t('Perubahan ekuitas', 'Changes in equity'), t('Neraca', 'Balance sheet'), t('Arus kas', 'Cash flow')]],
    [t('Perusahaan dagang', 'Trading company'), 'F2', [t('Buku pembantu piutang dan utang', 'Receivable and payable ledgers'), t('Jurnal khusus', 'Special journals'), t('Kartu persediaan FIFO', 'FIFO stock cards'), t('Rata-rata bergerak', 'Moving average')]],
    [t('Akuntansi keuangan', 'Financial accounting'), 'F4', [t('Kas kecil sistem imprest', 'Imprest petty cash'), t('Rekonsiliasi bank', 'Bank reconciliation'), t('Aset tetap dan penyusutan', 'Fixed assets and depreciation'), t('Utang obligasi', 'Bonds payable'), t('Pinjaman bank', 'Bank loans')]],
    [t('Manufaktur', 'Manufacturing'), 'F2', [t('Laporan harga pokok produksi', 'Cost of goods manufactured'), t('Harga pokok pesanan', 'Job order costing'), t('Harga pokok proses', 'Process costing'), t('Tarif BOP', 'Overhead rate')]],
    [t('Perpajakan', 'Taxation'), 'F6', ['PPh Pasal 21', t('Faktur PPN 12%', '12% VAT invoice'), t('SPT Masa PPN', 'Monthly VAT return')]],
    [t('Instansi pemerintah', 'Government entity'), 'F3', [t('SAP akrual PP 71/2010', 'Accrual SAP (PP 71/2010)'), t('Laporan Realisasi Anggaran', 'Budget realisation report'), t('Laporan Operasional', 'Operational report'), t('Neraca', 'Balance sheet')]],
  ]
  const devices: [string, string, string[]][] = [
    [t('HP Android', 'Android phone'), t('Pakai Chrome', 'Use Chrome'), [t('Pindai QR, lalu buka tautannya di Chrome.', 'Scan the QR code and open the link in Chrome.'), t('Ketuk menu ⋮ di kanan atas.', 'Tap the ⋮ menu at the top right.'), t('Pilih Instal aplikasi (atau Tambahkan ke layar utama).', 'Choose Install app (or Add to Home screen).'), t('Ketuk Instal. Ikon KAS muncul di layar utama.', 'Tap Install. The KAS icon appears on your home screen.')]],
    [t('iPhone / iPad', 'iPhone / iPad'), t('Pakai Safari', 'Use Safari'), [t('Pindai QR dengan aplikasi Kamera, buka di Safari.', 'Scan the QR code with the Camera app and open it in Safari.'), t('Ketuk tombol Bagikan (kotak berpanah ke atas).', 'Tap the Share button (box with an up arrow).'), t('Pilih Tambah ke Layar Utama.', 'Choose Add to Home Screen.'), t('Ketuk Tambah. Ikon KAS muncul di layar utama.', 'Tap Add. The KAS icon appears on your home screen.')]],
    [t('Laptop / PC', 'Laptop / PC'), t('Buka halaman ini di Chrome atau Edge (Windows atau Mac)', 'Open this page in Chrome or Edge (Windows or Mac)'), [t('Klik tombol Instal di Laptop/PC.', 'Click Install on Laptop/PC.'), t('Pada jendela yang muncul dari browser, klik Instal.', 'In the window the browser shows, click Install.'), t('KAS langsung terbuka sebagai aplikasi, dan ikonnya tersimpan di menu Start (Windows) atau Launchpad (Mac).', 'KAS opens as an app right away, with its icon in the Start menu (Windows) or Launchpad (Mac).'), t('Kalau yang terjadi justru file terunduh, buka file Pasang-KAS-Education.bat itu. Bila Windows memberi peringatan, klik Info selengkapnya, lalu Tetap jalankan.', 'If a file downloads instead, open Pasang-KAS-Education.bat. If Windows warns you, click More info, then Run anyway.')]],
  ]
  const faqs: [string, string][] = [
    [t('Apakah KAS berbayar?', 'Is KAS paid?'), t('Tersedia gratis uji coba untuk sekolah, tanpa kewajiban melanjutkan.', 'Schools can try it free, with no obligation to continue.')],
    [t('Apakah bisa dibuka di HP?', 'Does it work on phones?'), t('Bisa. KAS berjalan di browser HP maupun laptop, dan bisa dipasang seperti aplikasi di layar utama.', 'Yes. KAS runs in phone and laptop browsers and installs like an app.')],
    [t('Siswa harus punya akun dulu sebelum didaftarkan?', 'Must students have an account before enrolment?'), t('Tidak. Guru cukup menempel email siswa. Siswa yang belum punya akun otomatis masuk kelas setelah mendaftar dan mengonfirmasi email yang sama.', 'No. Teachers paste student emails. Students without an account join automatically after signing up and confirming the same email.')],
    [t('Bagaimana mencegah menyontek?', 'How do you prevent cheating?'), t('Gunakan ujian berwaktu dengan urutan soal dan pilihan jawaban diacak per siswa. Kunci jawaban tersembunyi sampai guru menutup tugas.', 'Use timed exams with questions and options shuffled per student. Keys stay hidden until the teacher closes the task.')],
    [t('Bagaimana kalau nilai otomatis kurang tepat?', 'What if an automatic score is off?'), t('Guru tetap memegang keputusan akhir: nilai bisa diubah dan diberi catatan untuk setiap siswa.', 'Teachers have the final say: scores can be changed and annotated per student.')],
  ]
  const activeModule = modules[mod]
  const activeDevice = devices[device]

  return <main className="lp">
    <nav className="lp-subnav" aria-label={t('Bagian halaman', 'Page sections')}>
      <div className="lp-wrap lp-subnav-inner">
        <div className="lp-links">
          <a href="#fitur">{t('Fitur', 'Features')}</a><a href="#coba">{t('Coba penilaian', 'Try grading')}</a>
          <a href="#modul">{t('Modul', 'Modules')}</a><a href="#pasang">{t('Pasang aplikasi', 'Install')}</a>
          <a href="#unduhan">{t('Unduhan', 'Downloads')}</a><a href="#tanya">{t('Tanya jawab', 'FAQ')}</a>
        </div>
        <div className="lp-row">
          <button className="lp-btn lp-btn-outline-light" onClick={onRegister}>{t('Daftar', 'Sign up')}</button>
          <button className="lp-btn lp-btn-amber" onClick={onLogin}>{t('Masuk', 'Sign in')}</button>
        </div>
      </div>
    </nav>

    <section className="lp-hero">
      <div className="lp-wrap lp-hero-inner">
        <div className="lp-hero-copy lp-up">
          <span className="lp-badge">{t('Untuk SMK program keahlian AKL', 'For vocational AKL programs')}</span>
          <h1>{t('Praktik akuntansi nyata, nilai keluar otomatis.', 'Real accounting practice, graded automatically.')}</h1>
          <p className="lp-lead">{t('Setiap siswa punya perusahaan latihan sendiri. Guru membuat tugas dan ujian, KAS menilai jurnal per baris dan memetakan capaian ke elemen CP Kurikulum Nasional.', 'Every student gets a practice company. Teachers set tasks and exams; KAS grades each journal line and maps results to national curriculum elements.')}</p>
          <div className="lp-row">
            <button className="lp-btn lp-btn-amber lp-btn-lg lp-pulse" onClick={onRegister}>{t('Gratis uji coba', 'Free trial')}</button>
            <a className="lp-btn lp-btn-white lp-btn-lg lp-hide-phone" href={files.installer} download="Pasang KAS Education.bat" onClick={installHere}><Laptop size={20} aria-hidden="true"/>{t('Instal di Laptop/PC', 'Install on Laptop/PC')}</a>
            <a className="lp-btn lp-btn-outline-light lp-btn-lg" href="#pasang">{t('Pasang di HP', 'Install on phone')}</a>
          </div>
          <div className="lp-hero-notes"><span>{t('Sesuai CP Keputusan BSKAP 046/H/KR/2025', 'Aligned with BSKAP Decree 046/H/KR/2025')}</span><span>{t('Bisa di HP dan laptop', 'Works on phones and laptops')}</span><span>{t('Pasang di laptop sekali klik', 'One-click laptop install')}</span></div>
        {installNote && <p className="lp-install-note" role="status">{installNote}</p>}
        </div>
        <div className="lp-hero-art"><JournalTicker t={t}/></div>
      </div>
    </section>

    <section className="lp-wrap lp-stats-wrap">
      <div className="lp-stats">
        <div><strong>{t('4 jenis perusahaan', '4 company types')}</strong><span>{t('Jasa, dagang, manufaktur, instansi pemerintah', 'Service, trading, manufacturing, government')}</span></div>
        <div><strong>{t('Elemen E1–E4, F1–F6', 'Elements E1–E4, F1–F6')}</strong><span>{t('Capaian siswa dihitung per elemen CP', 'Achievement measured per CP element')}</span></div>
        <div><strong>{t('Paket UKK dan TKA', 'UKK and TKA packages')}</strong><span>{t('Simulasi siap pakai, 100 poin', 'Ready-made 100-point simulations')}</span></div>
        <div><strong>{t('Gratis uji coba', 'Free trial')}</strong><span>{t('Tanpa kewajiban lanjut', 'No obligation to continue')}</span></div>
      </div>
    </section>

    <section id="fitur" className="lp-wrap lp-section">
      <p className="lp-eyebrow">{t('FITUR', 'FEATURES')}</p>
      <h2>{t('Satu aplikasi untuk guru, siswa, dan sekolah', 'One app for teachers, students and schools')}</h2>
      <div className="lp-row" role="tablist" aria-label={t('Pilih peran', 'Choose a role')}>
        {(['guru', 'siswa', 'sekolah'] as const).map(id => <button key={id} role="tab" aria-selected={tab === id} className={'lp-chip' + (tab === id ? ' on' : '')} onClick={() => setTab(id)}>
          {{ guru: t('Untuk guru', 'For teachers'), siswa: t('Untuk siswa', 'For students'), sekolah: t('Untuk sekolah', 'For schools') }[id]}</button>)}
      </div>
      <div className="lp-cards" key={tab}>
        {features[tab].map(([title, body], n) => <article className="lp-card lp-up" key={title}><span className="lp-num">{n + 1}</span><h3>{title}</h3><p>{body}</p></article>)}
      </div>
    </section>

    <section id="coba" className="lp-band">
      <div className="lp-wrap lp-split">
        <div className="lp-split-copy">
          <p className="lp-eyebrow">{t('COBA SENDIRI', 'TRY IT')}</p>
          <h2>{t('Begini KAS menilai jurnal siswa', 'How KAS grades a student journal')}</h2>
          <p>{t('Setiap baris dinilai benar jika akun, posisi debit/kredit, dan nominalnya tepat. Baris tambahan yang salah ikut mengurangi nilai, jadi siswa tidak diuntungkan dengan menebak.', 'A line is correct when the account, debit/credit side and amount all match. Extra wrong lines lower the score, so guessing does not pay.')}</p>
          <p className="lp-formula"><strong>{t('Poin soal', 'Question points')}</strong> = {t('baris tepat ÷ jumlah baris terbanyak (kunci atau jawaban) × poin soal', 'correct lines ÷ larger line count (key or answer) × question points')}</p>
        </div>
        <GradingDemo t={t}/>
      </div>
    </section>

    <section className="lp-wrap lp-section">
      <p className="lp-eyebrow">{t('CARA KERJA', 'HOW IT WORKS')}</p>
      <h2>{t('Siap dipakai dalam satu pertemuan', 'Ready in a single lesson')}</h2>
      <ol className="lp-steps">
        <li><span>01</span><h3>{t('Buat kelas', 'Create a class')}</h3><p>{t('Isi nama kelas, tingkat X/XI/XII, dan tahun ajaran.', 'Enter the class name, grade X/XI/XII and academic year.')}</p></li>
        <li><span>02</span><h3>{t('Tempel email siswa', 'Paste student emails')}</h3><p>{t('Hingga 200 sekaligus. Siswa yang belum punya akun otomatis masuk kelas setelah mendaftar.', 'Up to 200 at once. Students without an account join automatically after signing up.')}</p></li>
        <li><span>03</span><h3>{t('Terbitkan tugas', 'Publish a task')}</h3><p>{t('Buat soal sendiri, ambil dari bank soal, atau pakai paket UKK dan TKA.', 'Write questions, reuse the bank, or use the UKK and TKA packages.')}</p></li>
        <li><span>04</span><h3>{t('Nilai langsung keluar', 'Instant scores')}</h3><p>{t('Lihat rekap per siswa, per soal, dan per elemen CP, lalu ekspor ke Excel.', 'See results per student, question and CP element, then export to Excel.')}</p></li>
      </ol>
    </section>

    <section id="modul" className="lp-wrap lp-section">
      <p className="lp-eyebrow">{t('MODUL', 'MODULES')}</p>
      <h2>{t('Materi lengkap, dipetakan ke elemen CP', 'Full coverage, mapped to CP elements')}</h2>
      <p className="lp-muted">{t('Klik modul untuk melihat isinya.', 'Click a module to see what it covers.')}</p>
      <div className="lp-row">
        {modules.map(([name, cp], n) => <button key={name} aria-pressed={mod === n} className={'lp-chip lp-chip-square' + (mod === n ? ' amber' : '')} onClick={() => setMod(n)}>{name} <span className="lp-chip-cp">· {cp}</span></button>)}
      </div>
      <div className="lp-module lp-up" key={mod}>
        <div><p className="lp-module-cp">{t('ELEMEN', 'ELEMENT')} {activeModule[1]}</p><h3>{activeModule[0]}</h3></div>
        <div className="lp-tags">{activeModule[2].map(item => <span key={item}>{item}</span>)}</div>
      </div>
    </section>

    <section id="pasang" className="lp-band">
      <div className="lp-wrap lp-install">
        <div className="lp-install-card">
          {device === 2
            ? <div className="lp-pc-card lp-up">
                <Laptop size={42} aria-hidden="true"/>
                <h3>{t('Pasang di laptop sekali klik', 'One-click laptop install')}</h3>
                <p>{t('Klik tombol di bawah, lalu pilih Instal. KAS langsung terpasang dan terbuka sebagai aplikasi. Tanpa kamera, tanpa QR.', 'Click the button below, then choose Install. KAS installs and opens as an app. No camera or QR needed.')}</p>
                <a className="lp-btn lp-btn-amber lp-pulse" href={files.installer} download="Pasang KAS Education.bat" onClick={installHere}><Download size={18} aria-hidden="true"/>{t('Instal di Laptop/PC', 'Install on Laptop/PC')}</a>
                <button className="lp-btn lp-btn-outline-light" onClick={onLogin}>{t('Buka KAS di laptop ini', 'Open KAS on this laptop')}</button>
                {installNote && <p role="status">{installNote}</p>}
                <small>{t('Chrome atau Edge · tanpa unduhan. Cadangan: ', 'Chrome or Edge · no download. Fallback: ')}<a href={files.installer} download="Pasang KAS Education.bat" onClick={() => setDownloadHelp(true)}>{t('pemasang Windows (.bat)', 'Windows installer (.bat)')}</a></small>
              </div>
            : <div className="lp-qr-card lp-float">
                <div className="lp-qr"><img src={files.qr} alt={t('Kode QR untuk membuka dan memasang KAS', 'QR code to open and install KAS')} width={240} height={240}/></div>
                <strong>{t('Pindai dengan kamera HP', 'Scan with your phone camera')}</strong>
                <span>kas.kingdombali.com</span>
                {install.canPrompt && <button className="lp-btn lp-btn-amber" onClick={installHere}>{t('Pasang di perangkat ini', 'Install on this device')}</button>}
                {installNote && <p className="lp-install-note" role="status">{installNote}</p>}
              </div>}
        </div>
        <div className="lp-install-copy">
          <p className="lp-eyebrow">{t('PASANG APLIKASI', 'INSTALL THE APP')}</p>
          <h2>{t('Pasang KAS di HP dan laptop', 'Install KAS on phones and laptops')}</h2>
          <p>{t('Pilih perangkat Anda. Tanpa Play Store atau App Store, ikon KAS langsung ada di layar utama.', 'Choose your device. No Play Store or App Store: the KAS icon goes straight to your home screen.')}</p>
          <div className="lp-row" role="tablist" aria-label={t('Pilih perangkat', 'Choose a device')}>
            {devices.map(([label], n) => <button key={label} role="tab" aria-selected={device === n} className={'lp-chip' + (device === n ? ' on' : '')} onClick={() => setDevice(n as 0 | 1 | 2)}>
              {n === 2 ? <Laptop size={16} aria-hidden="true"/> : <Smartphone size={16} aria-hidden="true"/>}{label}</button>)}
          </div>
          <div className="lp-steps-card lp-up" key={device}>
            <p className="lp-small">{activeDevice[1]}</p>
            <ol>{activeDevice[2].map(step => <li key={step}>{step}</li>)}</ol>
          </div>
          <p className="lp-small">{t('Tombol Instal tidak muncul? KAS tetap bisa dipakai langsung dari browser.', 'No Install button? KAS still works straight from the browser.')}</p>
        </div>
      </div>
    </section>

    <section id="unduhan" className="lp-wrap lp-section">
      <p className="lp-eyebrow">{t('UNDUHAN UNTUK GURU', 'DOWNLOADS FOR TEACHERS')}</p>
      <h2>{t('Panduan siap cetak dan dibagikan', 'Guides ready to print and share')}</h2>
      <p className="lp-muted">{t('Unduh gratis, lalu cetak atau bagikan ke rekan guru lewat WhatsApp.', 'Free to download, print, or share with colleagues on WhatsApp.')}</p>
      <div className="lp-downloads">
        <article className="lp-card lp-file">
          <span className="lp-file-badge">PDF</span>
          <div><h3>{t('Tutorial Penggunaan KAS', 'KAS user tutorial')}</h3>
            <p>{t('Langkah demi langkah untuk guru dan siswa: daftar akun, kelas, tugas, nilai, sampai setiap modul akuntansi.', 'Step by step for teachers and students: accounts, classes, tasks, scores and every accounting module.')}</p>
            <small>{t('13 halaman · 400 KB', '13 pages · 400 KB')}</small>
            <a className="lp-btn lp-btn-navy" href={files.tutorial} download="Tutorial Penggunaan KAS Education.pdf"><Download size={18} aria-hidden="true"/>{t('Unduh tutorial', 'Download tutorial')}</a></div>
        </article>
        <article className="lp-card lp-file">
          <span className="lp-file-badge amber">PDF</span>
          <div><h3>{t('Fungsi dan Penerapan KAS', 'KAS functions and classroom use')}</h3>
            <p>{t('Fungsi, kegunaan, pemetaan elemen CP, contoh pertemuan, rencana semester, dan sistem penilaian.', 'Functions, uses, CP mapping, a sample lesson, a semester plan and the grading system.')}</p>
            <small>{t('6 halaman · 165 KB', '6 pages · 165 KB')}</small>
            <a className="lp-btn lp-btn-navy" href={files.guide} download="KAS Education - Fungsi dan Penerapan.pdf"><Download size={18} aria-hidden="true"/>{t('Unduh dokumen', 'Download document')}</a></div>
        </article>
      </div>
    </section>

    <section id="tanya" className="lp-wrap lp-section lp-narrow">
      <p className="lp-eyebrow">{t('TANYA JAWAB', 'FAQ')}</p>
      <h2>{t('Yang sering ditanyakan guru', 'Questions teachers often ask')}</h2>
      <div className="lp-faq">
        {faqs.map(([q, a], n) => <div key={q} className="lp-faq-item">
          <button aria-expanded={faq === n} onClick={() => setFaq(faq === n ? -1 : n)}>{q}{faq === n ? <Minus size={20} aria-hidden="true"/> : <Plus size={20} aria-hidden="true"/>}</button>
          {faq === n && <p className="lp-up">{a}</p>}
        </div>)}
      </div>
    </section>

    <section className="lp-wrap lp-section">
      <div className="lp-cta">
        <div>
          <h2>{t('Gratis uji coba untuk sekolah Anda', 'A free trial for your school')}</h2>
          <p>{t('Mulai dari satu kelas dan satu tugas. Pendampingan dan pelatihan singkat untuk guru disediakan.', 'Start with one class and one task. Coaching and a short teacher workshop are included.')}</p>
          <div className="lp-row">
            <button className="lp-btn lp-btn-amber lp-btn-lg" onClick={onRegister}>{t('Daftar di KAS', 'Sign up for KAS')}</button>
            <a className="lp-btn lp-btn-outline-light lp-btn-lg" href={whatsapp} target="_blank" rel="noopener noreferrer">{t('Hubungi via WhatsApp', 'Contact on WhatsApp')}</a>
          </div>
          <p className="lp-small lp-light">{t('I Wayan Semarajaya (Tewe Amurwabumi), guru akuntansi · WA +62 853-3300-3233', 'I Wayan Semarajaya (Tewe Amurwabumi), accounting teacher · WhatsApp +62 853-3300-3233')}</p>
        </div>
        <div className="lp-qr-card small">
          <div className="lp-qr"><img src={files.qr} alt={t('Kode QR menuju kas.kingdombali.com', 'QR code for kas.kingdombali.com')} width={170} height={170}/></div>
          <strong>{t('Pindai untuk membuka KAS', 'Scan to open KAS')}</strong>
        </div>
      </div>
    </section>

    {downloadHelp && <aside className="lp-toast lp-up" role="status" aria-live="polite">
      <div className="lp-toast-head">
        <Download size={22} aria-hidden="true"/>
        <strong>{t('Pemasang KAS sedang diunduh', 'The KAS installer is downloading')}</strong>
        <button className="lp-toast-close" aria-label={t('Tutup', 'Close')} onClick={() => setDownloadHelp(false)}><X size={18} aria-hidden="true"/></button>
      </div>
      <ol>
        <li>{t('Setelah unduhan selesai, buka file Pasang-KAS-Education.bat: klik di daftar unduhan browser (ikon unduhan di kanan atas Chrome/Edge, atau tekan Ctrl+J), atau buka folder Unduhan.', 'When the download finishes, open Pasang-KAS-Education.bat: click it in the browser downloads list (download icon at the top right of Chrome/Edge, or press Ctrl+J), or open your Downloads folder.')}</li>
        <li>{t('Jika browser bertanya, pilih Simpan atau Tetap simpan.', 'If the browser asks, choose Keep.')}</li>
        <li>{t('Jika muncul peringatan biru Windows, klik Info selengkapnya, lalu Tetap jalankan.', 'If a blue Windows warning appears, click More info, then Run anyway.')}</li>
        <li>{t('Tunggu jendela loading selesai: ikon KAS muncul di desktop dan menu Start, lalu KAS terbuka otomatis.', 'Wait for the loading window: the KAS icon appears on the desktop and Start menu, then KAS opens.')}</li>
      </ol>
    </aside>}

    <footer className="lp-wrap landing-footer"><span>KAS Education · V0.19</span><span>kas.kingdombali.com</span></footer>
  </main>
}
