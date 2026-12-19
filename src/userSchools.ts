import type { SupabaseClient } from '@supabase/supabase-js'

// Keanggotaan sekolah tiap pengguna untuk Konsol Owner > Pengguna aplikasi:
// admin sekolah dan guru dari kas_admin_schools, murid (beserta kelasnya) dari kas_school_people tiap sekolah.
export type SchoolRole = 'school_admin' | 'teacher' | 'student'
export type Membership = { school_id: string; school_name: string; role: SchoolRole; pending?: boolean; classes?: string[] }
export type SchoolInfo = { id: string; name: string }

type AdminSchool = { school_id: string; school_name: string; admin_id: string; held_by_owner: boolean
  teachers: { user_id: string; status: 'pending' | 'approved' }[] }
type SchoolPeople = { classes: { name: string; students: { user_id: string }[] }[] }

export function buildMemberships(schools: AdminSchool[], people: Record<string, SchoolPeople | null>) {
  const map: Record<string, Membership[]> = {}
  const add = (user: string, m: Membership) => {
    const list = map[user] ??= []
    const same = list.find(x => x.school_id === m.school_id && x.role === m.role)
    if (same) { if (m.classes) same.classes = [...new Set([...(same.classes ?? []), ...m.classes])] } else list.push(m)
  }
  for (const s of schools) {
    const base = { school_id: s.school_id, school_name: s.school_name }
    // Sekolah yang dipegang owner (admin dihapus) tidak dihitung sebagai admin sekolah owner.
    if (s.admin_id && !s.held_by_owner) add(s.admin_id, { ...base, role: 'school_admin' })
    for (const g of s.teachers ?? []) add(g.user_id, { ...base, role: 'teacher', pending: g.status === 'pending' })
    for (const c of people[s.school_id]?.classes ?? [])
      for (const st of c.students ?? []) add(st.user_id, { ...base, role: 'student', classes: [c.name] })
  }
  return map
}

export const roleOrder: Record<SchoolRole, number> = { school_admin: 0, teacher: 1, student: 2 }

export async function loadMemberships(db: SupabaseClient) {
  const r = await db.rpc('kas_admin_schools')
  if (r.error) throw new Error(r.error.message)
  const schools = (r.data ?? []) as AdminSchool[]
  const people: Record<string, SchoolPeople | null> = {}
  await Promise.all(schools.map(async s => {
    const p = await db.rpc('kas_school_people', { school: s.school_id })
    people[s.school_id] = p.error ? null : p.data as SchoolPeople
  }))
  return { schools: schools.map(s => ({ id: s.school_id, name: s.school_name })) as SchoolInfo[], memberships: buildMemberships(schools, people) }
}
