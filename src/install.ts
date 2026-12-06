import { useEffect, useState } from 'react'

// Pemasangan KAS sebagai aplikasi lewat jendela "Instal aplikasi" bawaan Chrome dan Edge
// (Windows, macOS, Chromebook, Android). Browser mengirim beforeinstallprompt saat KAS bisa dipasang;
// event itu disimpan agar tombol di beranda dapat memunculkan jendela pemasangan dalam sekali klik.
type InstallPromptEvent = Event & {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

let deferred: InstallPromptEvent | null = null
let installed = false
const listeners = new Set<() => void>()
const notify = () => listeners.forEach(listener => listener())

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault()
    deferred = event as InstallPromptEvent
    notify()
  })
  window.addEventListener('appinstalled', () => {
    deferred = null
    installed = true
    notify()
  })
}

export type InstallResult = 'accepted' | 'dismissed' | 'unavailable'

export async function promptInstall(): Promise<InstallResult> {
  const event = deferred
  if (!event) return 'unavailable'
  deferred = null
  notify()
  await event.prompt()
  const choice = await event.userChoice
  if (choice.outcome === 'accepted') installed = true
  notify()
  return choice.outcome
}

export function useInstall() {
  const [, render] = useState(0)
  useEffect(() => {
    const listener = () => render(n => n + 1)
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }, [])
  const standalone = typeof window !== 'undefined' && window.matchMedia?.('(display-mode: standalone)').matches
  return { canPrompt: deferred !== null, installed: installed || Boolean(standalone) }
}
