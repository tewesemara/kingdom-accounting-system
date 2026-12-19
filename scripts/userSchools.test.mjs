import test from 'node:test'
import assert from 'node:assert/strict'
import { buildMemberships } from '../src/userSchools.ts'

test('pengguna dikelompokkan per sekolah: admin, guru (menunggu), murid dengan kelasnya', () => {
  const schools = [
    { school_id: 's1', school_name: 'SMK A', admin_id: 'a1', held_by_owner: false, teachers: [{ user_id: 'g1', status: 'approved' }, { user_id: 'g2', status: 'pending' }] },
    { school_id: 's2', school_name: 'SMK B', admin_id: 'owner', held_by_owner: true, teachers: [] },
  ]
  const people = { s1: { classes: [{ name: 'X AKL', students: [{ user_id: 'm1' }] }, { name: 'XI AKL', students: [{ user_id: 'm1' }, { user_id: 'm2' }] }] }, s2: null }
  const map = buildMemberships(schools, people)
  assert.deepEqual(map.a1, [{ school_id: 's1', school_name: 'SMK A', role: 'school_admin' }])
  assert.equal(map.g2[0].pending, true)
  assert.deepEqual(map.m1, [{ school_id: 's1', school_name: 'SMK A', role: 'student', classes: ['X AKL', 'XI AKL'] }])
  assert.equal(map.owner, undefined, 'sekolah yang dipegang owner tidak menjadikan owner admin sekolah')
})
