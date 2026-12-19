import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildOverview, subjectKey } from '../src/schoolOverview.ts'

// Konsol Admin Sekolah: ringkasan guru, kelas, murid, mata pelajaran, dan tugas dari data yang sudah dimuat.
const student = (id, name) => ({ user_id: id, name, email: null, nis: null, blocked: false })
const schools = [{ id: 's1', name: 'SMK Satu' }, { id: 's2', name: 'SMK Dua' }]
const people = {
  s1: {
    teachers: [
      { user_id: 'g1', name: 'Bu Ani', email: 'ani@x', status: 'approved', blocked: false, classes: 2 },
      { user_id: 'g2', name: 'Pak Budi', email: 'budi@x', status: 'pending', blocked: false, classes: 0 },
    ],
    classes: [
      { class_id: 'c1', name: 'XI AK 1', grade: 'XI', academic_year: '2026/2027', teacher_id: 'g1', teacher_name: 'Bu Ani',
        students: [student('m1', 'Ayu'), student('m2', 'Bayu')] },
      { class_id: 'c2', name: 'XI AK 2', grade: 'XI', academic_year: null, teacher_id: 'g1', teacher_name: 'Bu Ani', students: [student('m3', 'Citra')] },
      { class_id: 'c3', name: 'X AK 1', grade: 'X', academic_year: null, teacher_id: 'a1', teacher_name: 'Admin', students: [] },
    ],
  },
  s2: {
    teachers: [{ user_id: 'g1', name: 'Bu Ani', email: 'ani@x', status: 'approved', blocked: false, classes: 1 }],
    classes: [{ class_id: 'c4', name: 'XII AK', grade: 'XII', academic_year: null, teacher_id: 'g1', teacher_name: 'Bu Ani', students: [student('m1', 'Ayu')] }],
  },
}
const tree = {
  classes: [
    { id: 'c1', school_id: 's1', subjects: ['Akuntansi Dasar', 'Praktikum Akuntansi'] },
    { id: 'c2', school_id: 's1', subjects: ['akuntansi  dasar'] },
    { id: 'c3', school_id: 's1', subjects: [] },
    { id: 'c4', school_id: 's2', subjects: [] },
    { id: 'lain', school_id: 'sx', subjects: ['Tidak dihitung'] },
  ],
  assignments: [
    { id: 'a1', class_id: 'c1', status: 'published', subject: 'Akuntansi Dasar' },
    { id: 'a2', class_id: 'c1', status: 'draft', subject: 'Praktikum Akuntansi' },
    { id: 'a3', class_id: 'c2', status: 'closed', subject: 'Akuntansi Dasar' },
    { id: 'a4', class_id: 'c4', status: 'published', subject: 'Perpajakan' },
    { id: 'a5', class_id: 'lain', status: 'published', subject: 'Tidak dihitung' },
  ],
}

test('subject names match regardless of case and spacing', () => {
  assert.equal(subjectKey('  Akuntansi   Dasar '), subjectKey('akuntansi dasar'))
})

test('totals count unique teachers and students across schools', () => {
  const o = buildOverview(schools, people, tree)
  assert.deepEqual(o.totals, { teachers: 1, pending: 1, blocked: 0, classes: 4, students: 3, subjects: 3, published: 3, drafts: 1 })
  assert.deepEqual(o.schools.map(s => [s.school_name, s.teachers, s.pending, s.classes, s.students, s.subjects, s.published]),
    [['SMK Satu', 1, 1, 3, 3, 2, 2], ['SMK Dua', 1, 0, 1, 1, 1, 1]])
})

test('subjects group classes, teachers, students and assignments', () => {
  const o = buildOverview(schools, people, tree)
  const dasar = o.subjects.find(s => s.key === 'akuntansi dasar')
  assert.equal(dasar.name, 'Akuntansi Dasar')
  assert.deepEqual(dasar.classes.map(c => c.name), ['XI AK 1', 'XI AK 2'])
  assert.deepEqual(dasar.teachers, ['Bu Ani'])
  assert.equal(dasar.students, 3)
  assert.equal(dasar.published, 2)
  // Mata pelajaran yang hanya dipakai tugas tetap muncul di kelasnya.
  const pajak = o.subjects.find(s => s.key === 'perpajakan')
  assert.deepEqual(pajak.classes.map(c => c.school_name), ['SMK Dua'])
  assert.ok(!o.subjects.some(s => s.name === 'Tidak dihitung'))
})

test('attention lists pending teachers and incomplete classes', () => {
  const o = buildOverview(schools, people, tree)
  assert.deepEqual(o.attention.pendingTeachers.map(g => g.name), ['Pak Budi'])
  assert.deepEqual(o.attention.emptyClasses.map(c => c.name), ['X AK 1'])
  assert.deepEqual(o.attention.noSubjectClasses.map(c => c.name), ['X AK 1'])
  assert.deepEqual(o.attention.quietClasses.map(c => c.name), [])
})

test('schools whose data has not loaded are skipped', () => {
  const o = buildOverview(schools, { s2: people.s2 }, null)
  assert.equal(o.schools.length, 1)
  assert.equal(o.totals.subjects, 0)
  assert.deepEqual(o.attention.quietClasses.map(c => c.name), ['XII AK'])
})
