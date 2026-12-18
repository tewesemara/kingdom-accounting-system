import { useEffect, useState } from 'react'
import { BookPlus } from 'lucide-react'
import { supabase, today, unwrap, type Classroom } from './data'
import { ActionForm, DataTable, Field, Notice, errorText, useT } from './ui'

// Materi kelas: guru menambah materi baru (misalnya perusahaan dagang) di kelas yang sama, tanpa kode kelas baru.
// Semua siswa kelas langsung mendapat perusahaan latihan baru; siswa yang bergabung nanti juga mendapatkannya.
type Material = { id: string; class_id: string; title: string; account_template: string; fiscal_year: number
  company_name: string | null; add_student_name: boolean; created_at: string; inventory_system?: string; tax_code?: string }

const get = (form: FormData, key: string) => String(form.get(key) ?? '').trim()

function namePreview(company: string, addName: boolean, title: string, t: (id: string, en: string) => string) {
  const student = t('Budi', 'Budi')
  if (!company) return `Latihan ${student} – ${title || t('<judul materi>', '<material title>')}`
  return addName ? `${company} – ${student}` : company
}

export function ClassMaterials({ classes, templateNames }: { classes: Classroom[]; templateNames: Record<string, [string, string]> }) {
  const db = supabase!
  const t = useT()
  const [materials, setMaterials] = useState<Material[]>([])
  const [version, setVersion] = useState(0)
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null)
  const [editing, setEditing] = useState('')
  const [draft, setDraft] = useState({ title: '', company: '', addName: true })
  useEffect(() => {
    let live = true
    void db.from('class_materials').select('id,class_id,title,account_template,fiscal_year,company_name,add_student_name,created_at,inventory_system,tax_code')
      .order('created_at').then(r => { if (live && !r.error) setMaterials(r.data ?? []) })
    return () => { live = false }
  }, [db, classes, version])
  async function settings(m: Material, system: string, tax: string) {
    setMessage(null)
    const r = await db.rpc('kas_material_settings', { material: m.id, system, tax })
    if (r.error) setMessage({ text: errorText(t, r.error.message), error: true })
    else { setVersion(v => v + 1); setMessage({ text: t(`Pengaturan "${m.title}" disimpan: persediaan ${system === 'perpetual' ? 'perpetual' : 'periodik'}, pajak ${tax}.`,
      `"${m.title}" settings saved: ${system} inventory, tax ${tax}.`), error: false }) }
  }
  const ids = new Set(classes.map(c => c.id))
  const shown = materials.filter(m => ids.has(m.class_id))
  const className = (id: string) => classes.find(c => c.id === id)?.name ?? '—'
  const companyLabel = (m: Material) => m.company_name
    ? (m.add_student_name ? `${m.company_name} – ${t('<nama siswa>', '<student name>')}` : m.company_name)
    : `Latihan ${t('<nama siswa>', '<student name>')} – ${m.title}`
  return <section className="stack">
    <h3><BookPlus size={18} aria-hidden="true"/> {t('Materi kelas', 'Class materials')}</h3>
    <p className="muted">{t('Mulai materi baru (misalnya perusahaan dagang) di kelas yang sama. Kode kelas tetap sama dan siswa tidak perlu diundang lagi: setiap siswa langsung mendapat perusahaan latihan baru, dan siswa yang bergabung nanti juga mendapatkannya. Perusahaan latihan lama tetap tersimpan; siswa berpindah lewat pilihan "Ruang praktik aktif".',
      'Start a new material (for example a trading company) in the same class. The class code stays the same and students need no new invite: every student gets a new practice company right away, and students who join later get it too. Old practice companies are kept; students switch via "Active practice workspace".')}</p>
    {shown.length > 0 && <DataTable headers={[t('Kelas', 'Class'), t('Materi', 'Material'), t('Jenis', 'Type'), t('Nama perusahaan', 'Company name'), t('Mode Transaksi', 'Transaction mode'), '']}
      rows={shown.map(m => ({ key: m.id, cells: [
        className(m.class_id),
        m.title,
        `${t(...(templateNames[m.account_template] ?? [m.account_template, m.account_template]))} · ${m.fiscal_year}`,
        editing === m.id
          ? <form className="badges" onSubmit={async ev => {
              ev.preventDefault()
              const form = new FormData(ev.currentTarget)
              setMessage(null)
              const r = await db.rpc('kas_material_rename', { material: m.id, material_title: get(form, 'title'),
                company_name: get(form, 'company') || null, add_student_name: form.get('add') === 'on' })
              if (r.error) setMessage({ text: errorText(t, r.error.message), error: true })
              else { setEditing(''); setVersion(v => v + 1); setMessage({ text: t('Nama materi dan perusahaan siswa diperbarui.', 'Material and student company names updated.'), error: false }) }
            }}>
              <input name="title" required maxLength={80} defaultValue={m.title} aria-label={t('Judul materi', 'Material title')}/>
              <input name="company" maxLength={100} defaultValue={m.company_name ?? ''} placeholder={t('Nama perusahaan (opsional)', 'Company name (optional)')} aria-label={t('Nama perusahaan', 'Company name')}/>
              <label className="choice"><input type="checkbox" name="add" defaultChecked={m.add_student_name}/> {t('+ nama siswa', '+ student name')}</label>
              <button className="primary" type="submit">{t('Simpan', 'Save')}</button>
              <button className="link-button" type="button" onClick={() => setEditing('')}>{t('Batal', 'Cancel')}</button>
            </form>
          : companyLabel(m),
        <span className="badges">
          <select className="small" value={m.inventory_system ?? 'periodic'} aria-label={t('Sistem persediaan', 'Inventory system')}
            onChange={e => void settings(m, e.target.value, m.tax_code ?? 'PPN')}>
            <option value="periodic">{t('Periodik', 'Periodic')}</option><option value="perpetual">{t('Perpetual', 'Perpetual')}</option></select>
          <select className="small" value={m.tax_code ?? 'PPN'} aria-label={t('Kode pajak bawaan', 'Default tax code')}
            onChange={e => void settings(m, m.inventory_system ?? 'periodic', e.target.value)}>
            <option value="PPN">PPN 12%</option><option value="PPN-DPP">PPN 12% DPP 11/12</option><option value="BEBAS">{t('Bebas PPN', 'VAT exempt')}</option></select>
        </span>,
        editing === m.id ? '' : <button className="link-button" onClick={() => setEditing(m.id)}>{t('Ubah nama', 'Rename')}</button>,
      ] }))}/>}
    <details><summary>{t('Tambah materi baru (kelas dan kode kelas tetap sama)', 'Add a new material (same class and class code)')}</summary>
      <ActionForm label={t('Buat perusahaan latihan untuk semua siswa', 'Create practice companies for all students')} onSubmit={async form => {
        const room = get(form, 'classroom')
        unwrap(await db.rpc('kas_material_add', { classroom: room, material_title: draft.title.trim(), account_template: get(form, 'template'),
          fiscal_year: Number(get(form, 'year')), company_name: draft.company.trim() || null, add_student_name: draft.addName }))
        setDraft({ title: '', company: '', addName: true })
        setVersion(v => v + 1)
        setMessage({ text: t(`Materi "${draft.title.trim()}" dibuat. Setiap siswa ${className(room)} sudah punya perusahaan latihannya.`,
          `Material "${draft.title.trim()}" created. Every student in ${className(room)} now has its practice company.`), error: false })
      }}><div className="fields">
        <Field label={t('Kelas', 'Class')}><select name="classroom">{classes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <Field label={t('Judul materi', 'Material title')}><input required maxLength={80} value={draft.title} placeholder={t('Perusahaan dagang', 'Trading company')}
          onChange={e => setDraft(d => ({ ...d, title: e.target.value }))}/></Field>
        <Field label={t('Jenis perusahaan / template akun', 'Company type / account template')}><select name="template" defaultValue="trading">
          {Object.keys(templateNames).map(key => <option key={key} value={key}>{t(...templateNames[key])}</option>)}</select></Field>
        <Field label={t('Tahun buku', 'Fiscal year')}><input name="year" type="number" required min={1900} max={9998} defaultValue={today().slice(0, 4)}/></Field>
        <Field label={t('Nama perusahaan (opsional)', 'Company name (optional)')}><input maxLength={100} value={draft.company} placeholder="UD Sinar Jaya"
          onChange={e => setDraft(d => ({ ...d, company: e.target.value }))}/></Field>
      </div>
      <label className="choice"><input type="checkbox" checked={draft.addName} disabled={!draft.company.trim()}
        onChange={e => setDraft(d => ({ ...d, addName: e.target.checked }))}/>
        <span>{t('Tambahkan nama siswa di belakang nama perusahaan (agar guru mudah membedakan)', 'Add the student name after the company name (easier for the teacher to tell apart)')}</span></label>
      <p className="muted">{t('Contoh nama perusahaan siswa:', 'Example student company name:')} <strong>{namePreview(draft.company.trim(), draft.addName, draft.title.trim(), t)}</strong></p>
      </ActionForm></details>
    <details><summary>{t('Ganti nama perusahaan materi awal', 'Rename first-material companies')}</summary>
      <p className="muted">{t('Materi awal adalah perusahaan latihan yang dibuat saat siswa bergabung ke kelas. Kosongkan nama untuk kembali ke "Latihan <nama siswa>".',
        'The first material is the practice company created when a student joins the class. Leave the name empty to go back to "Latihan <student name>".')}</p>
      <ActionForm label={t('Simpan nama', 'Save name')} onSubmit={async form => {
        unwrap(await db.rpc('kas_base_company_rename', { classroom: get(form, 'classroom'), company_name: get(form, 'company') || null,
          add_student_name: form.get('add') === 'on' }))
        setMessage({ text: t('Nama perusahaan materi awal diperbarui.', 'First-material company names updated.'), error: false })
      }}><div className="fields">
        <Field label={t('Kelas', 'Class')}><select name="classroom">{classes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <Field label={t('Nama perusahaan', 'Company name')}><input name="company" maxLength={100} placeholder="CV Jasa Prima"/></Field>
      </div>
      <label className="choice"><input type="checkbox" name="add" defaultChecked/>
        <span>{t('Tambahkan nama siswa di belakang nama perusahaan', 'Add the student name after the company name')}</span></label>
      </ActionForm></details>
    {message && <Notice error={message.error}>{message.text}</Notice>}
  </section>
}
