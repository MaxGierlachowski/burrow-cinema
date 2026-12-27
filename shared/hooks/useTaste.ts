import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getArrItem } from '../arr'
import { discoverSource } from '../discover/source'
import type { Kind, Title } from '../discover/types'
import type { Folder, FolderItem } from '../folders'
import { t } from '../i18n'
import { getItem } from '../jellyfin'
import { getPlatform } from '../platform'
import { findSwipe, itemKind, NOTHING_LEARNED, ratedSwipes, swipeTitle, toSwipe, withoutSwipe, withSwipe, type Answer, type LearnedTaste, type Swipe } from '../swipe/learn'
import { tasteStore } from '../swipe/store'
import { useSession } from './useAuth'
import { useFolders } from './useFolders'

/** What the user said while swiping and what was learned from it. */
export function useTaste() {
  const session = useSession()
  return useQuery({ queryKey: ['taste', session.userId], queryFn: () => tasteStore(session).load() })
}

/** "Will ich" collects the titles here; found again when the app changed its language. */
const WATCHLIST = [t('Will ich sehen'), 'Will ich sehen', 'Want to watch']
export const isWatchlist = (folder: Folder) => WATCHLIST.includes(folder.name)

/** Changes to the answers: shown right away, then saved one after the other. */
export function useAnswers() {
  const session = useSession()
  const client = useQueryClient()
  const { folders, setInFolder } = useFolders()
  const store = tasteStore(session)
  const queryKey = ['taste', session.userId]

  const saving = useMutation({
    mutationFn: (call: () => Promise<unknown>) => call(),
    retry: 2,
    scope: { id: 'taste' },
    onError: (error) => {
      getPlatform().notify.error(t`Antwort nicht gespeichert: ${error.message}`)
      void client.invalidateQueries({ queryKey })
    },
  })
  const update = (change: (taste: LearnedTaste) => LearnedTaste, call: () => Promise<unknown>) => {
    void client.cancelQueries({ queryKey })
    client.setQueryData<LearnedTaste>(queryKey, (taste = NOTHING_LEARNED) => change(taste))
    saving.mutate(call)
  }

  const save = (swipe: Swipe) => update((taste) => withSwipe(taste, swipe), () => store.answer(swipe))
  const forget = (key: string) => update((taste) => withoutSwipe(taste, key), () => store.remove(key))
  const swipes = () => client.getQueryData<LearnedTaste>(queryKey)?.swipes ?? []

  const details = (kind: Kind, id: number) =>
    client.fetchQuery({ queryKey: ['discover-details', kind, id], queryFn: () => discoverSource(session)!.details(kind, id), staleTime: Infinity })

  /** Radarr knows films by TMDB id, Sonarr series by TVDB id; a series without one stays out of the folder. */
  const folderItem = async (title: Title): Promise<FolderItem | undefined> => {
    const { kind, id, year, rating, poster } = title
    const base = { title: title.title, year, rating: rating ? Math.round(rating * 10) / 10 : undefined, poster }
    if (kind === 'movie') return { ...base, key: `radarr:${id}`, source: 'radarr', id: String(id), type: 'movie' }
    const { tvdbId } = await details(kind, id)
    return tvdbId ? { ...base, key: `sonarr:${tvdbId}`, source: 'sonarr', id: String(tvdbId), type: 'series' } : undefined
  }
  const setWanted = (title: Title, wanted: boolean) =>
    folderItem(title)
      .then((item) => item && setInFolder(WATCHLIST, item, wanted))
      .catch((error: Error) => getPlatform().notify.error(t`Ordner nicht geändert: ${error.message}`))

  const tmdbIdOf = async ({ source, id }: FolderItem) => {
    if (source === 'radarr') return Number(id)
    if (source === 'sonarr') return (await getArrItem(source, id)).tmdbId
    return Number((await getItem(session, id)).ProviderIds?.Tmdb)
  }
  /** The other way round: a title from a folder with its TMDB id and genres. */
  const itemTitle = async (item: FolderItem, tmdbId?: number): Promise<Title> => {
    const known = findSwipe(swipes(), item, tmdbId)
    if (known) return swipeTitle(known)
    const kind = itemKind(item)
    const id = tmdbId ?? (await tmdbIdOf(item))
    if (!id) throw new Error(t`„${item.title}“ nicht bei TMDB gefunden`)
    const genres = await details(kind, id).then((d) => d.genres, () => [])
    return { kind, id, title: item.title, year: item.year, poster: item.poster, genres }
  }

  return {
    answer: (title: Title, answer: Answer) => {
      const swipe = toSwipe(title, answer)
      const wasWanted = swipes().find((s) => s.key === swipe.key)?.answer === 'like'
      save(swipe)
      if (wasWanted !== (answer === 'like')) void setWanted(title, answer === 'like')
    },
    remove: (swipe: Pick<Swipe, 'key'>) => {
      const old = swipes().find((s) => s.key === swipe.key)
      forget(swipe.key)
      if (old?.answer === 'like') void setWanted(swipeTitle(old), false)
    },
    /** Schon gesehen for a title from a folder: saves the answer and takes it out of "Will ich sehen". Returns the way back. */
    answerItem: async (item: FolderItem, answer: Answer, tmdbId?: number) => {
      const swipe = toSwipe(await itemTitle(item, tmdbId), answer)
      const old = swipes().find((s) => s.key === swipe.key)
      const listed = folders.some((f) => isWatchlist(f) && f.items.some((i) => i.key === item.key))
      save(swipe)
      if (listed) await setInFolder(WATCHLIST, item, false)
      return () => {
        if (old) save(old)
        else forget(swipe.key)
        if (listed) void setInFolder(WATCHLIST, item, true)
      }
    },
    setText: (text: string) => {
      const textSwipes = ratedSwipes(swipes()).length
      update((taste) => ({ ...taste, text, textSwipes }), () => store.setText(text, textSwipes))
    },
    clear: () => update(() => NOTHING_LEARNED, store.clear),
  }
}
