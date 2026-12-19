// Konsol Admin Sekolah › Ringkasan, Kelas, dan Mata pelajaran (permintaan Tewe, 19 Des 2026: admin sekolah memantau
// sekolah, guru, murid, dan mata pelajarannya seperti owner memantau platform). Semua dihitung di peramban dari
// kas_school_people (guru, kelas, murid per sekolah) dan kas_practice_tree (mata pelajaran kelas dan tugas),
// yang sudah dibatasi ke sekolah milik admin. Tidak butuh migrasi.

export type OverviewTeacher = { user_id: string; name: string; email: string | null; status: 'pending' | 'approved'; blocked: boolean; classes: number }
export type OverviewStudent = { user_id: string; name: string; email: string | null; nis: string | null; blocked: boolean }
export type OverviewClass = { class_id: string; name: string; grade: string | null; academic_year: string | null
  teacher_id: string; teacher_name: string | null; students: OverviewStudent[] }
export type OverviewPeople = { teachers: OverviewTeacher[]; classes: OverviewClass[] }
export type OverviewTree = {
  classes: { id: string; school_id: string; subjects?: string[] }[]
  assignments: { id: string; class_id: string; status: string; subject: string | null; mode?: string }[]
}

export type ClassRow = {
  class_id: string; school_id: string; school_name: string; name: string; grade: string | null; academic_year: string | null
  teacher_name: string | null; subjects: string[]; students: number; published: number; drafts: number; closed: number
}
export type SubjectRow = {
  key: string; name: string; classes: { class_id: string; name: string; school_name: string; teacher_name: string | null }[]
  teachers: string[]; students: number; published: number; drafts: number
}
export type SchoolSummary = {
  school_id: string; school_name: string; teachers: number; pending: number; classes: number; students: number; subjects: number; published: number
}
export type Overview = {
  schools: SchoolSummary[]; classes: ClassRow[]; subjects: SubjectRow[]
  totals: { teachers: number; pending: number; blocked: number; classes: number; students: number; subjects: number; published: number; drafts: number }
  attention: { pendingTeachers: { school_name: string; name: string; email: string | null }[]
    emptyClasses: ClassRow[]; noSubjectClasses: ClassRow[]; quietClasses: ClassRow[] }
}

// Nama mata pelajaran dibandingkan tanpa beda huruf besar/kecil dan spasi ganda; nama yang tampil = ejaan pertama.
export const subjectKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase()

export function buildOverview(schools: { id: string; name: string }[], people: Record<string, OverviewPeople | undefined>,
  tree: OverviewTree | null): Overview {
  const treeClass = new Map((tree?.classes ?? []).map(c => [c.id, c]))
  const works = tree?.assignments ?? []
  const classes: ClassRow[] = []
  const summaries: SchoolSummary[] = []
  const pendingTeachers: Overview['attention']['pendingTeachers'] = []
  const teacherIds = new Set<string>(), pendingIds = new Set<string>(), blockedIds = new Set<string>(), studentIds = new Set<string>()
  for (const school of schools) {
    const p = people[school.id]
    if (!p) continue
    const schoolStudents = new Set<string>()
    const schoolSubjects = new Set<string>()
    let schoolPublished = 0
    for (const c of p.classes) {
      const mine = works.filter(w => w.class_id === c.class_id)
      const named = treeClass.get(c.class_id)?.subjects ?? []
      // Mata pelajaran kelas: daftar yang diketik guru, ditambah mata pelajaran yang dipakai tugas tetapi belum ada di daftar.
      const subjects: string[] = []
      const seen = new Set<string>()
      for (const s of [...named, ...mine.map(w => w.subject ?? '')]) {
        const k = subjectKey(s)
        if (!k || seen.has(k)) continue
        seen.add(k); subjects.push(s.trim().replace(/\s+/g, ' '))
      }
      const row: ClassRow = { class_id: c.class_id, school_id: school.id, school_name: school.name, name: c.name, grade: c.grade,
        academic_year: c.academic_year, teacher_name: c.teacher_name, subjects, students: c.students.length,
        published: mine.filter(w => w.status === 'published').length, drafts: mine.filter(w => w.status === 'draft').length,
        closed: mine.filter(w => w.status === 'closed').length }
      classes.push(row)
      c.students.forEach(s => { schoolStudents.add(s.user_id); studentIds.add(s.user_id) })
      subjects.forEach(s => schoolSubjects.add(subjectKey(s)))
      schoolPublished += row.published + row.closed
    }
    let schoolPending = 0
    for (const g of p.teachers) {
      if (g.status === 'pending') { schoolPending++; pendingIds.add(g.user_id); pendingTeachers.push({ school_name: school.name, name: g.name, email: g.email }) }
      else teacherIds.add(g.user_id)
      if (g.blocked) blockedIds.add(g.user_id)
    }
    summaries.push({ school_id: school.id, school_name: school.name, teachers: p.teachers.length - schoolPending, pending: schoolPending,
      classes: p.classes.length, students: schoolStudents.size, subjects: schoolSubjects.size, published: schoolPublished })
  }

  const bySubject = new Map<string, SubjectRow>()
  const studentsBySubject = new Map<string, Set<string>>()
  for (const row of classes) {
    const roster = people[row.school_id]?.classes.find(c => c.class_id === row.class_id)?.students ?? []
    for (const name of row.subjects) {
      const key = subjectKey(name)
      let s = bySubject.get(key)
      if (!s) { s = { key, name, classes: [], teachers: [], students: 0, published: 0, drafts: 0 }; bySubject.set(key, s); studentsBySubject.set(key, new Set()) }
      s.classes.push({ class_id: row.class_id, name: row.name, school_name: row.school_name, teacher_name: row.teacher_name })
      if (row.teacher_name && !s.teachers.includes(row.teacher_name)) s.teachers.push(row.teacher_name)
      roster.forEach(st => studentsBySubject.get(key)!.add(st.user_id))
      const mine = works.filter(w => w.class_id === row.class_id && subjectKey(w.subject ?? '') === key)
      s.published += mine.filter(w => w.status !== 'draft').length
      s.drafts += mine.filter(w => w.status === 'draft').length
    }
  }
  const subjects = [...bySubject.values()].map(s => ({ ...s, students: studentsBySubject.get(s.key)!.size }))
    .sort((a, b) => a.name.localeCompare(b.name, 'id'))
  classes.sort((a, b) => a.school_name.localeCompare(b.school_name, 'id') || a.name.localeCompare(b.name, 'id', { numeric: true }))
  return {
    schools: summaries, classes, subjects,
    totals: { teachers: teacherIds.size, pending: pendingIds.size, blocked: blockedIds.size, classes: classes.length, students: studentIds.size,
      subjects: subjects.length, published: classes.reduce((n, c) => n + c.published + c.closed, 0), drafts: classes.reduce((n, c) => n + c.drafts, 0) },
    attention: {
      pendingTeachers,
      emptyClasses: classes.filter(c => c.students === 0),
      noSubjectClasses: classes.filter(c => c.subjects.length === 0),
      // Kelas yang sudah punya murid tetapi belum ada tugas yang diterbitkan.
      quietClasses: classes.filter(c => c.students > 0 && c.published + c.closed === 0),
    },
  }
}
