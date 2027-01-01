import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import {
  audiobooksSetUp,
  cancelAudiobookRequest,
  continueListening,
  deleteAudiobook,
  defaultLanguage,
  getAudiobook,
  getAudiobookRequest,
  grabRelease,
  knownRecordings,
  listAudiobookRequests,
  listAudiobooks,
  listReleases,
  requestActive,
  requestAudiobook,
  searchAudiobooks,
  searchLibrary,
  setFinished,
  type AudiobookSort,
  type NewAudiobookRequest,
} from '../audiobooks'
import type { Session } from '../jellyfin'
import { load, save } from '../storage'
import { getPlugin } from '../userSettings'

/**
 * Data of the Hörbücher pages for app and web. What is not set up is never asked for, so a server without the plugin
 * or without one of the two tools gets no calls for it.
 */
export const useAudiobooksSetUp = () => audiobooksSetUp(getPlugin())

const PAGE = 24
/** While a request is being worked on, its state is asked for this often. */
const LIVE = 10_000

export function useContinueListening(session: Session) {
  const { library } = useAudiobooksSetUp()
  return useQuery({ queryKey: ['audiobooks', 'continue'], queryFn: () => continueListening(session), enabled: library })
}

export function useAudiobookLibrary(session: Session, sort: AudiobookSort) {
  const { library } = useAudiobooksSetUp()
  return useInfiniteQuery({
    queryKey: ['audiobooks', 'library', sort],
    queryFn: ({ pageParam }) => listAudiobooks(session, { page: pageParam, limit: PAGE, sort }),
    initialPageParam: 0,
    // Ebooks are left out per page, so a page can be short without being the last one.
    getNextPageParam: (last) => ((last.page + 1) * last.limit < last.total ? last.page + 1 : undefined),
    enabled: library,
  })
}

export function useMyRequests(session: Session) {
  const { requests } = useAudiobooksSetUp()
  return useQuery({
    queryKey: ['audiobooks', 'requests'],
    queryFn: () => listAudiobookRequests(session),
    enabled: requests,
    refetchInterval: (query) => (query.state.data?.some((r) => requestActive(r.status) || r.attention) ? LIVE : false),
  })
}

/** Hits in the library and hits to request, each only where it is set up. */
export function useAudiobookSearch(session: Session, term: string) {
  const setUp = useAudiobooksSetUp()
  const enabled = term.length >= 2
  const library = useQuery({
    queryKey: ['audiobooks', 'search-library', term],
    queryFn: () => searchLibrary(session, term),
    enabled: enabled && setUp.library,
  })
  const requests = useQuery({
    queryKey: ['audiobooks', 'search', term],
    queryFn: () => searchAudiobooks(session, term),
    enabled: enabled && setUp.requests,
  })
  return { library, requests, setUp }
}

export function useAudiobook(session: Session, id: string) {
  return useQuery({ queryKey: ['audiobooks', 'item', id], queryFn: () => getAudiobook(session, id) })
}

/** Known recordings of a search hit, loaded only on its page, once per language. */
export function useKnownRecordings(session: Session, work: { title: string; author?: string } | null | undefined, language: string) {
  const { library } = useAudiobooksSetUp()
  return useQuery({
    queryKey: ['audiobooks', 'recordings', work?.title, work?.author, language],
    queryFn: () => knownRecordings(session, work!, language),
    enabled: library && !!work?.author,
    staleTime: 60 * 60_000,
  })
}

export function useAudiobookRequest(session: Session, id: number) {
  return useQuery({
    queryKey: ['audiobooks', 'request', id],
    queryFn: () => getAudiobookRequest(session, id),
    refetchInterval: (query) => (query.state.data && (requestActive(query.state.data.status) || query.state.data.attention) ? LIVE : false),
  })
}

export function useReleases(session: Session, id: number, enabled: boolean) {
  return useQuery({ queryKey: ['audiobooks', 'releases', id], queryFn: () => listReleases(session, id), enabled })
}

/** Request, cancel, choose a release, mark finished: each refreshes what shows it. */
export function useAudiobookActions(session: Session) {
  const client = useQueryClient()
  const refresh = () => client.invalidateQueries({ queryKey: ['audiobooks'] })
  return {
    request: useMutation({ mutationFn: (book: NewAudiobookRequest) => requestAudiobook(session, book), onSettled: refresh }),
    cancel: useMutation({ mutationFn: (id: number) => cancelAudiobookRequest(session, id), onSettled: refresh }),
    grab: useMutation({
      mutationFn: ({ id, releaseId }: { id: number; releaseId: number }) => grabRelease(session, id, releaseId),
      onSettled: refresh,
    }),
    /** Deletes a book for everybody; the caller stops its playback first. The book's own page is dropped, not refetched. */
    remove: useMutation({
      mutationFn: (id: string) => deleteAudiobook(session, id),
      onSuccess: (_, id) => client.removeQueries({ queryKey: ['audiobooks', 'item', id] }),
      onSettled: () => client.invalidateQueries({ queryKey: ['audiobooks'], predicate: (q) => q.queryKey[1] !== 'item' }),
    }),
    finished: useMutation({
      mutationFn: ({ id, finished }: { id: string; finished: boolean }) => setFinished(session, id, finished),
      onSettled: refresh,
    }),
  }
}

const LANGUAGE_KEY = 'bc.audiobooks.language'

/** The language for requests: the last one chosen, else the device's. */
export function useRequestLanguage(device?: string) {
  const [language, setLanguage] = useState(() => load<string | null>(LANGUAGE_KEY, null) ?? defaultLanguage(device))
  const choose = (code: string) => {
    save(LANGUAGE_KEY, code)
    setLanguage(code)
  }
  return [language, choose] as const
}
