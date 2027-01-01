import { useSegments } from 'expo-router'
import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react'
import { AppState } from 'react-native'
import { toast } from 'sonner-native'
import { audiobooksSetUp, clock, listenApi, type AudiobookDetail } from '@shared/audiobooks'
import { useAuth } from '@shared/hooks/useAuth'
import { useListenState } from '@shared/hooks/useListenState'
import { Listener, UNDO_FOR, type ListenBook } from '@shared/listen'
import { t } from '@shared/i18n'
import { load, save } from '@shared/storage'
import { getPlugin } from '@shared/userSettings'
import { useCastPlayback } from '@/lib/castPlayback'
import { createListenEngine } from '@/lib/listenEngine'
import { isTV } from '@/lib/tv'

const Context = createContext<Listener | null>(null)

/**
 * The audiobook player of the signed in user (shared/listen.ts), across the app. Phones only: TVs get no audiobooks.
 * Films and Cast pause it and it pauses Cast; signing out or switching the user stops it and forgets it.
 */
export function ListenProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth()
  const cast = useCastPlayback()
  const library = !!session && !isTV && audiobooksSetUp(getPlugin()).library

  const listener = useMemo(() => {
    if (!session || !library) return null
    const engine = createListenEngine((status) => created.status(status))
    const created: Listener = new Listener({ engine, api: listenApi(session), storage: { load, save }, user: session.userId })
    return created
  }, [session, library])

  // The book starting pauses our Cast.
  useEffect(() => {
    if (!listener) return
    let was = listener.getState().playing
    return listener.subscribe(() => {
      const { playing } = listener.getState()
      if (playing && !was && cast?.current && cast.ours && !cast.paused) cast.togglePause()
      was = playing
    })
  }, [listener, cast])

  useEffect(() => {
    if (!listener) return
    void listener.flushPending()
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') listener.background()
      if (state === 'active') void listener.flushPending()
    })
    return () => {
      subscription.remove()
      void listener.stop({ forget: true })
    }
  }, [listener])

  // After a jump to a chapter, a way back for a short while: one wrong tap must not lose the place in a long book.
  useEffect(() => {
    if (!listener) return
    let shown: unknown = null
    return listener.subscribe(() => {
      const { undo } = listener.getState()
      if (!undo || undo === shown) return
      shown = undo
      toast(t('Zum Kapitel gesprungen'), {
        duration: UNDO_FOR,
        action: { label: t`Zurück zu ${clock(undo.position)}`, onClick: () => listener.undoJump() },
      })
    })
  }, [listener])

  // A film or Cast starting pauses the book.
  const segments = useSegments()
  const film = segments[0] === 'player'
  const castPlaying = !!cast?.current && !cast.paused
  useEffect(() => {
    if ((film || castPlaying) && listener?.getState().playing) listener.pause()
  }, [film, castPlaying, listener])

  return <Context.Provider value={listener}>{children}</Context.Provider>
}

/** The player and its state; listener is null where audiobooks are not available. */
export function useListen() {
  const listener = useContext(Context)
  return { listener, state: useListenState(listener) }
}

/** The player's view of a book from the library. */
export const listenBook = (book: AudiobookDetail): ListenBook => ({
  id: book.id,
  title: book.title,
  author: book.author,
  cover: book.cover,
  duration: book.duration ?? 0,
  chapters: book.chapters,
  tracks: book.tracks,
  progress: book.progress,
})
