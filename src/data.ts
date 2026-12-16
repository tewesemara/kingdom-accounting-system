import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY
export const supabaseUrl: string | undefined = url
export const supabaseKey: string | undefined = key
export const supabase = url && key ? createClient(url, key) : null

export type Edition = 'education'
export type Company = { id: string; name: string; organization_id: string }
export type Account = { code: string; name: string; name_en: string; kind: string; is_header?: boolean; is_active?: boolean; normal_balance?: 'debit' | 'credit' }
export type Entry = { id: string; entry_date: string; memo: string; kind: string; reverses: string | null }
export type Period = { year: number; month: number; locked: boolean }
export type Trial = { code: string; name: string; name_en: string; kind: string; debit: string; credit: string; net: string }
export type LedgerLine = {
  entry_id: string; entry_date: string; memo: string; line_no: number; debit: string; credit: string; running: string
}
export type Classroom = { id: string; name: string; teacher_id: string; school_id: string; grade?: string | null; academic_year?: string | null; subjects?: string[] }
export type CpElement = { code: string; phase: 'E' | 'F'; name: string; sort: number }
export type School = { id: string; name: string; organization_id?: string; join_code?: string | null }
export type Audit = { id: number; action: string; occurred_at: string; actor_id: string; details: object }

export function unwrap<T>(response: { data: T; error: { message: string } | null }): NonNullable<T> {
  if (response.error) throw new Error(response.error.message)
  return response.data as NonNullable<T>
}

export function today() {
  const now = new Date()
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-')
}
