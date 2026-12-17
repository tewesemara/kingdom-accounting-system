import { useEffect, useState } from 'react'
import { BookOpenCheck } from 'lucide-react'
import { supabase } from './data'
import { openBookKey } from './ConsoleLayout'
import type { PracticeTree, TreeBook } from './PracticeMenu'
import { useT } from './ui'

// Buku latihan murid ditampilkan di bawah nama murid (Konsol Guru, Konsol Admin Sekolah, Daftar sekolah owner, Daftar murid).
// Sumbernya kas_practice_tree, yang sudah menyaring sesuai peran: owner semua sekolah, admin sekolahnya, guru kelas yang diajarnya.

export const openBookEvent = 'kas:open-book'

// Dari konsol (/konsol, /owner) buku dititipkan lalu ruang kerja dibuka; di ruang kerja buku langsung dibuka.
export function openStudentBook(book: TreeBook) {
  const inConsole = /\/(konsol|owner)\/?$/.test(window.location.pathname) || window.location.hash === '#owner'
  if (inConsole) {
    sessionStorage.setItem(openBookKey, book.id)
    history.pushState(null, '', import.meta.env.BASE_URL.endsWith('/') ? import.meta.env.BASE_URL : import.meta.env.BASE_URL + '/')
    window.dispatchEvent(new PopStateEvent('popstate'))
  } else window.dispatchEvent(new CustomEvent<TreeBook>(openBookEvent, { detail: book }))
}

// Buku utama (tanpa judul materi) didahulukan, lalu buku per materi.
export const booksOf = (books: TreeBook[], classId: string, studentId: string) =>
  books.filter(b => b.class_id === classId && b.student_id === studentId)
    .sort((a, b) => Number(a.material_id !== null) - Number(b.material_id !== null) || a.name.localeCompare(b.name))

export function usePracticeBooks(given?: TreeBook[]): TreeBook[] {
  const [books, setBooks] = useState<TreeBook[]>(given ?? [])
  useEffect(() => {
    if (given) { setBooks(given); return }
    const db = supabase
    if (!db) return
    let live = true
    void db.rpc('kas_practice_tree').then(r => { if (live && !r.error) setBooks(((r.data as PracticeTree | null)?.books) ?? []) })
    return () => { live = false }
  }, [given])
  return books
}

export function BookLinks({ books, classId, studentId, name }: { books: TreeBook[]; classId: string; studentId: string; name: string }) {
  const t = useT()
  const list = booksOf(books, classId, studentId)
  if (!list.length) return null
  return <span className="book-links">{list.map(book =>
    <button key={book.id} type="button" className="link-button" onClick={() => openStudentBook(book)}
      aria-label={t(`Buka buku ${name}: ${book.name}`, `Open ${name}'s book: ${book.name}`)} title={book.name}>
      <BookOpenCheck size={13} aria-hidden="true"/> {book.name}</button>)}</span>
}
