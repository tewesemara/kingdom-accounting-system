import { useState } from 'react'
import { useT } from './ui'

// Panduan singkat di dalam aplikasi untuk guru dan siswa (isi sama dengan docs/PANDUAN.md).
type Step = [string, string, string, string]   // judul id, isi id, judul en, isi en

const teacher: Step[] = [
  ['Daftar dan masuk', 'Buka kas.kingdombali.com, pilih Daftar, isi nama, email, dan kata sandi, lalu klik tautan konfirmasi di email. Setelah itu masuk dengan email dan kata sandi tersebut.',
    'Sign up and sign in', 'Open kas.kingdombali.com, choose Sign up, enter your name, email and password, then click the confirmation link in the email. Sign in with that email and password.'],
  ['Buat sekolah dan perusahaan contoh', 'Menu Buat perusahaan baru: isi nama perusahaan, pilih Sekolah baru dan isi nama sekolah, pilih tahun buku dan daftar akun (jasa, dagang, manufaktur, atau instansi pemerintah), lalu Buat perusahaan. Tahun buku langsung dibuka.',
    'Create the school and a sample company', 'New company menu: enter the company name, choose New school and enter its name, pick the fiscal year and accounts list (service, trading, manufacturing or government), then Create company. The fiscal year opens automatically.'],
  ['Buat kelas', 'Menu Sekolah dan kelas › Buat kelas: pilih sekolah, isi nama kelas, tingkat (X/XI/XII), dan tahun ajaran. Kosongkan email guru bila Anda sendiri yang mengajar, atau isi email guru lain yang sudah punya akun KAS.',
    'Create a class', 'Schools and classes › Create class: choose the school, class name, grade (X/XI/XII) and academic year. Leave the teacher email empty to teach it yourself, or enter the email of another teacher who has a KAS account.'],
  ['Daftarkan siswa', 'Di Sekolah dan kelas › Daftarkan banyak siswa sekaligus, tempelkan email siswa (satu per baris), pilih daftar akun dan tahun buku. Siswa yang sudah punya akun langsung masuk kelas; siswa yang belum punya akun berstatus "Menunggu siswa mendaftar" dan otomatis masuk kelas begitu mendaftar dan mengonfirmasi email. Setiap siswa mendapat perusahaan latihan sendiri.',
    'Enroll students', 'In Schools and classes › Enroll many students, paste their emails (one per line), pick the accounts list and fiscal year. Students with an account join at once; the others show "Waiting for sign-up" and join automatically once they sign up and confirm their email. Each student gets their own practice company.'],
  ['Buat tugas atau ujian', 'Menu Tugas dan penilaian › pilih kelas › Tugas baru. Tambahkan soal: studi kasus jurnal (isi kunci jurnal), pilihan ganda (bisa PG kompleks), atau isian singkat; pilih elemen CP tiap soal. Pilih mode Tugas, Ujian (dengan durasi), atau Latihan mandiri, lalu Simpan draf dan Terbitkan. Paket siap pakai: UKK jasa, UKK dagang, latihan pemerintah, dan Simulasi TKA AKL.',
    'Create an assignment or exam', 'Assignments and grading › choose the class › New assignment. Add questions: journal case (enter the key journal), multiple choice (including multiple-answer), or short answer; set the CP element for each. Choose Task, Exam (with a duration) or Self-practice, Save draft and Publish. Ready-made packages: service UKK, trading UKK, government practice, and the TKA AKL simulation.'],
  ['Pantau dan nilai', 'Buka tugas yang terbit untuk melihat status tiap siswa. Nilai dihitung otomatis saat siswa mengumpulkan: jurnal dinilai per baris yang tepat (akun, sisi, nominal) ditambah cek saldo akhir. Anda bisa mengubah nilai akhir dan memberi catatan. Klik Tutup untuk mengumpulkan otomatis jawaban yang belum dikumpulkan dan membuka kunci jawaban bagi siswa. Pada Tugas, centang "Kirim kunci jawaban ke murid setelah ia mengumpulkan" agar setiap murid langsung mendapat kuncinya (bisa diunduh Excel) begitu mengumpulkan.',
    'Monitor and grade', 'Open a published assignment to see each student\'s status. Scores are calculated automatically on submission: journals are scored per matching line (account, side, amount) plus a final balance check. You can override the final grade and add a note. Click Close to auto-submit pending answers and reveal the key to students.'],
  ['Laporan nilai dan capaian CP', 'Di Tugas dan penilaian gunakan Ekspor Excel untuk rekap nilai, dan Capaian per elemen untuk melihat persentase tiap siswa per elemen CP (E1–E4, F1–F6).',
    'Grade and CP reports', 'In Assignments and grading use Export Excel for the grade summary, and Achievement per element to see each student\'s percentage per CP element (E1–E4, F1–F6).'],
  ['Periksa pekerjaan akuntansi siswa', 'Pilih ruang praktik siswa di pemilih perusahaan (atas), lalu buka Jurnal, Buku besar, Neraca saldo, Kertas kerja, dan laporan keuangan. Semua laporan dihitung dari jurnal yang diposting, sehingga debit selalu sama dengan kredit.',
    'Review students\' accounting work', 'Pick a student\'s practice workspace in the company selector, then open Journal, General ledger, Trial balance, Worksheet and the financial statements. All reports are computed from posted journals, so debits always equal credits.'],
]

const student: Step[] = [
  ['Daftar akun', 'Buka kas.kingdombali.com, pilih Daftar, isi nama lengkap dan email (sebaiknya email belajar.id), lalu konfirmasi lewat email. Pakai email yang sama dengan yang didaftarkan guru; Anda otomatis masuk kelas setelah mengonfirmasi email.',
    'Sign up', 'Open kas.kingdombali.com, choose Sign up, enter your full name and email (preferably your belajar.id email), then confirm via email. Use the same email your teacher enrolled; you join the class automatically after confirming it.'],
  ['Pasang di HP (opsional)', 'Android: buka di Chrome › menu ⋮ › Instal aplikasi. iPhone: buka di Safari › Bagikan › Tambah ke Layar Utama. Ikon KAS akan muncul di layar utama.',
    'Install on your phone (optional)', 'Android: open in Chrome › ⋮ menu › Install app. iPhone: open in Safari › Share › Add to Home Screen. The KAS icon appears on your home screen.'],
  ['Kerjakan tugas', 'Menu Tugas dan penilaian menampilkan tugas dari guru. Untuk soal jurnal, pilih akun dan isi debit/kredit sampai seimbang. Klik Simpan jawaban sementara bila ingin melanjutkan nanti, dan Kumpulkan tugas bila selesai; setelah dikumpulkan jawaban tidak bisa diubah.',
    'Do assignments', 'Assignments and grading shows your teacher\'s assignments. For journal questions choose the accounts and fill in debits/credits until balanced. Click Save draft answers to continue later, and Submit assignment when done; submitted answers cannot be changed.'],
  ['Ujian berwaktu', 'Pada ujian, tekan Mulai ujian. Waktu berjalan walaupun halaman ditutup; jawaban tersimpan otomatis tiap 30 detik dan terkumpul otomatis saat waktu habis. Pastikan koneksi internet stabil.',
    'Timed exams', 'In an exam press Start exam. The timer keeps running even if you close the page; answers autosave every 30 seconds and are submitted automatically when time is up. Make sure your internet connection is stable.'],
  ['Latihan mandiri', 'Tugas bertanda Latihan bisa diulang. Setelah dikumpulkan, kunci jawaban langsung terlihat sehingga Anda bisa belajar dari kesalahan, lalu klik Ulangi latihan.',
    'Self-practice', 'Assignments marked Practice can be repeated. After submitting, the key is shown so you can learn from mistakes, then click Retry practice.'],
  ['Lihat hasil akuntansi Anda', 'Jurnal dari tugas dan ujian yang Anda kumpulkan diposting ke perusahaan latihan Anda (jurnal latihan mandiri tidak diposting). Lihat di Jurnal, Buku besar, Neraca saldo, Kertas kerja, Laba rugi, Perubahan ekuitas, Neraca, dan Arus kas.',
    'See your accounting results', 'Journals from submitted tasks and exams are posted to your practice company (self-practice journals are not). See them in Journal, General ledger, Trial balance, Worksheet, Income statement, Changes in equity, Balance sheet and Cash flow.'],
]

const tips: [string, string][] = [
  ['Pesan "Periode terkunci" atau "Buka tahun buku": minta guru membuka tahun buku di menu Periode.', '"Period locked" or "Open the fiscal year": ask your teacher to open the fiscal year in Periods.'],
  ['Jurnal ditolak karena tidak seimbang: total debit harus sama dengan total kredit dan lebih dari nol.', 'Journal rejected as unbalanced: total debits must equal total credits and be above zero.'],
  ['Salah posting jurnal? Jurnal tidak dihapus, tetapi dibalik (menu Jurnal › Balik jurnal), lalu catat ulang yang benar.', 'Posted a wrong journal? Journals are not deleted but reversed (Journal › Reverse entry), then record the correct one.'],
  ['Muncul banner offline: data tidak tersimpan sampai koneksi kembali. Tunggu sampai banner hilang lalu ulangi.', 'Offline banner shown: nothing is saved until you are back online. Wait for the banner to disappear and retry.'],
]

export function Guide({ student: isStudent }: { student: boolean }) {
  const t = useT()
  const [who, setWho] = useState<'teacher' | 'student'>(isStudent ? 'student' : 'teacher')
  const steps = who === 'teacher' ? teacher : student
  return <section className="panel stack guide">
    <div className="actions" role="tablist">
      <button role="tab" aria-selected={who === 'teacher'} className={who === 'teacher' ? 'primary' : 'secondary'} onClick={() => setWho('teacher')}>{t('Panduan guru', 'Teacher guide')}</button>
      <button role="tab" aria-selected={who === 'student'} className={who === 'student' ? 'primary' : 'secondary'} onClick={() => setWho('student')}>{t('Panduan siswa', 'Student guide')}</button>
    </div>
    <ol className="guide-steps">{steps.map(([title, body, titleEn, bodyEn]) => <li key={title}><h3>{t(title, titleEn)}</h3><p>{t(body, bodyEn)}</p></li>)}</ol>
    <h2>{t('Jika ada kendala', 'Troubleshooting')}</h2>
    <ul className="guide-tips">{tips.map(([id, en]) => <li key={id}>{t(id, en)}</li>)}</ul>
  </section>
}
