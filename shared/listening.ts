import { getLanguage, t } from './i18n.ts'

// Pure helpers for audiobooks (shared/audiobooks.ts): positions in a book of several tracks, chapters, languages.

export type Chapter = { start: number; end: number; title: string }

type TrackSpan = { startOffset: number; duration: number }

/** The track (its place in the list) and the offset in it for a position in the whole book. */
export function trackAt(tracks: TrackSpan[], position: number): { track: number; offset: number } {
  if (tracks.length === 0) return { track: -1, offset: 0 }
  const clamped = Math.max(0, position)
  let track = tracks.findIndex((t) => clamped < t.startOffset + t.duration)
  if (track === -1) track = tracks.length - 1
  return { track, offset: Math.min(Math.max(0, clamped - tracks[track].startOffset), tracks[track].duration) }
}

/** The position in the whole book for an offset in a track. */
export const positionOf = (tracks: Pick<TrackSpan, 'startOffset'>[], track: number, offset: number) => (tracks[track]?.startOffset ?? 0) + offset

/** The chapter (its place in the list) at a position, or -1 before the first or without chapters. */
export function chapterAt(chapters: Pick<Chapter, 'start' | 'end'>[], position: number) {
  const index = chapters.findIndex((c) => position >= c.start && position < c.end)
  if (index !== -1 || chapters.length === 0) return index
  const last = chapters.length - 1
  return position >= chapters[last].end ? last : -1
}

/** A chapter title that says something: not empty, not just a number or the name of a file. */
const usable = (title: string | undefined) => !!title && /\p{L}/u.test(title) && !/\.(mp3|m4a|m4b|aac|flac|ogg|opus|wav)$/i.test(title.trim())

/**
 * The chapters to list for a book: its own (untitled ones as "Kapitel N"), otherwise its tracks when there are
 * several, otherwise none (the seek bar covers the whole book then).
 */
export function bookChapters(chapters: Chapter[] | undefined, tracks: TrackSpan[] | undefined): Chapter[] {
  const label = (title: string | undefined, i: number) => (usable(title) ? title!.trim() : t`Kapitel ${i + 1}`)
  if (chapters?.length) return chapters.map((c, i) => ({ start: c.start, end: c.end, title: label(c.title, i) }))
  if (tracks && tracks.length > 1) return tracks.map((tr, i) => ({ start: tr.startOffset, end: tr.startOffset + tr.duration, title: t`Kapitel ${i + 1}` }))
  return []
}

export type ChapterState = 'done' | 'current' | 'open'

/** Where a chapter stands at a position: heard, the current one (with its progress from 0 to 1) or still open. */
export function chapterState(chapter: Pick<Chapter, 'start' | 'end'>, index: number, current: number, position: number): { state: ChapterState; progress: number } {
  if (index === current) {
    const length = chapter.end - chapter.start
    return { state: 'current', progress: length > 0 ? Math.min(1, Math.max(0, (position - chapter.start) / length)) : 0 }
  }
  return position >= chapter.end || index < current ? { state: 'done', progress: 1 } : { state: 'open', progress: 0 }
}

/** The part of the book the seek bar covers: the current chapter, or the whole book without chapters. */
export function seekRange(chapters: Pick<Chapter, 'start' | 'end'>[], position: number, duration: number, wholeBook: boolean) {
  const index = chapterAt(chapters, position)
  if (wholeBook || index === -1) return { start: 0, end: duration }
  return { start: chapters[index].start, end: chapters[index].end }
}

/** The languages Shelfarr knows (ReleaseParserService::LANGUAGES there), the same list the plugin checks. */
export const LANGUAGES: { code: string; name: string }[] = [
  { code: 'de', name: t('Deutsch') },
  { code: 'en', name: t('Englisch') },
  { code: 'nl', name: t('Niederländisch') },
  { code: 'fr', name: t('Französisch') },
  { code: 'es', name: t('Spanisch') },
  { code: 'it', name: t('Italienisch') },
  { code: 'pt', name: t('Portugiesisch') },
  { code: 'pt-BR', name: t('Portugiesisch (Brasilien)') },
  { code: 'ru', name: t('Russisch') },
  { code: 'ja', name: t('Japanisch') },
  { code: 'ko', name: t('Koreanisch') },
  { code: 'zh', name: t('Chinesisch') },
  { code: 'pl', name: t('Polnisch') },
  { code: 'sv', name: t('Schwedisch') },
  { code: 'da', name: t('Dänisch') },
  { code: 'no', name: t('Norwegisch') },
  { code: 'fi', name: t('Finnisch') },
  { code: 'tr', name: t('Türkisch') },
  { code: 'ar', name: t('Arabisch') },
  { code: 'he', name: t('Hebräisch') },
  { code: 'hi', name: t('Hindi') },
  { code: 'th', name: t('Thailändisch') },
  { code: 'vi', name: t('Vietnamesisch') },
  { code: 'cs', name: t('Tschechisch') },
  { code: 'hu', name: t('Ungarisch') },
  { code: 'ro', name: t('Rumänisch') },
  { code: 'bg', name: t('Bulgarisch') },
  { code: 'uk', name: t('Ukrainisch') },
  { code: 'el', name: t('Griechisch') },
]

const ALIASES: Record<string, string> = { nb: 'no', nn: 'no', iw: 'he' }

/** The request language to preselect for a device language such as de-AT or pt-BR; English when Shelfarr lacks it. */
export function defaultLanguage(device: string = getLanguage()) {
  const [primary, region] = device.replace('_', '-').toLowerCase().split('-')
  if (primary === 'pt' && region === 'br') return 'pt-BR'
  const code = ALIASES[primary] ?? primary
  return LANGUAGES.some((l) => l.code === code) ? code : 'en'
}

export const languageName = (code: string) => LANGUAGES.find((l) => l.code === code)?.name ?? code
