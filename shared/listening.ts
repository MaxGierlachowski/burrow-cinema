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

/** Only digits with punctuation or spaces ("001", "12.", "3 - 4"). Written without Unicode property escapes, which Hermes reads differently. */
const numeric = (title: string) => /\d/.test(title) && !/[^\s\d!-/:-@[-`{-~\u2013\u2014\u2026\u00b7]/.test(title)
const fileName = (title: string) => /\.(mp3|m4a|m4b|aac|flac|ogg|opus|wav)$/i.test(title)
/** Something besides digits, punctuation and spaces: a title that says something. */
const worded = (title: string) => /[^\s\d!-/:-@[-`{-~\u2013\u2014\u2026\u00b7]/.test(title)

/**
 * The chapters to list for a book: its own, otherwise its tracks when there are several, otherwise none (the seek bar
 * covers the whole book then). A chapter without a title that says something (empty, a file name, only a number) is
 * "Kapitel N" by its place. A single number among real titles is kept when it is not just the place: that chapter is really called so ("1984").
 */
export function bookChapters(chapters: Chapter[] | undefined, tracks: TrackSpan[] | undefined): Chapter[] {
  if (chapters?.length) {
    const titles = chapters.map((c) => (c.title ?? '').trim())
    const real = titles.filter((title) => worded(title) && !fileName(title)).length
    const keepNumber = real > 0 && titles.filter(numeric).length === 1
    return chapters.map((c, i) => {
      const title = titles[i]
      // A number that is just the chapter's place ("003" as the third) stays a number, not a title.
      const place = /^\d+$/.test(title) && [i, i + 1].includes(Number(title))
      const usable = (worded(title) && !fileName(title)) || (keepNumber && numeric(title) && !place)
      return { start: c.start, end: c.end, title: usable ? title : t`Kapitel ${i + 1}` }
    })
  }
  if (tracks && tracks.length > 1) return tracks.map((tr, i) => ({ start: tr.startOffset, end: tr.startOffset + tr.duration, title: t`Kapitel ${i + 1}` }))
  return []
}

/** Why a book whose files are gone does not play. */
export const MISSING = t('Die Datei dieses Hörbuchs fehlt auf dem Server. Der Admin kann sie in Audiobookshelf wiederherstellen.')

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

type Found = { requests: { id?: number; language: string; mine: boolean }[]; inLibrary: { id: string; language: string | null }[] }

/** What already exists for a search hit: books in the library and requests, each with its language. */
export function foundState(found: Found) {
  const language = (code: string | null) => (code ? ` (${languageName(code)})` : '')
  const notes = [
    ...found.inLibrary.map((b) => t`In der Bibliothek${language(b.language)}`),
    ...found.requests.map((r) => (r.mine ? t`Von dir angefragt${language(r.language)}` : t`Schon angefragt${language(r.language)}`)),
  ]
  return { notes, libraryId: found.inLibrary[0]?.id, myRequest: found.requests.find((r) => r.mine && r.id !== undefined)?.id }
}

/** Whether a language can still be requested: not in the library and not asked for yet in it. */
export const requestable = (found: Found, language: string) =>
  !found.requests.some((r) => r.language === language) && !found.inLibrary.some((b) => b.language === language)

type Hit = {
  author?: string
  year?: number
  series?: string
  seriesPosition?: string
  publishers?: string[]
  sources?: { name: string; url?: string }[]
  twins?: number
}

/**
 * The lines that tell equal titles apart: who and when (an unknown author said so), then series, publisher and where
 * the entry comes from. Fields older plugins do not send are simply left out.
 */
export function hitFacts(hit: Hit) {
  const byline = [hit.author || t('Autor unbekannt'), hit.year].filter(Boolean).join(' · ')
  const series = hit.series ? (hit.seriesPosition ? `${hit.series} #${hit.seriesPosition}` : hit.series) : undefined
  const details = [series, hit.publishers?.[0], hit.sources?.[0]?.name].filter(Boolean).join(' · ')
  const twins = hit.twins
    ? hit.twins === 1
      ? t('1 gleicher Eintrag zusammengefasst')
      : t`${hit.twins} gleiche Einträge zusammengefasst`
    : undefined
  return { byline, details, twins }
}

/**
 * What a release name says about itself, only where it is plain: the audio format, abridged or unabridged, and the
 * narrator after "gelesen von", "read by" or "narrated by". Nothing is guessed.
 */
export function releaseFacts(name: string) {
  const format = /(?:^|[\s.\[(_-])(m4b|m4a|mp3|flac|aac|ogg|opus)(?=$|[\s.\])_-])/i.exec(name)?.[1].toUpperCase()
  const abridged = /\b(?:ungek(?:ü|ue)rzt|unabridged)\b/i.test(name)
    ? false
    : /(?:^|[^a-zäöüß])(?:gek(?:ü|ue)rzt|abridged)\b/i.test(name)
      ? true
      : undefined
  const narrator = /\b(?:gelesen von|read by|narrated by)\s+([^[\](){}|,;/]+)/i
    .exec(name)?.[1]
    .replace(/[\s._-]+$/, '')
    .replace(/[._]/g, ' ')
    .trim()
  return { format, abridged, narrator: narrator && narrator.split(/\s+/).length <= 5 ? narrator : undefined }
}

const WORKING = ['pending', 'searching', 'downloading', 'processing']
/** A request Shelfarr still works on: its state is asked for again and again. */
export const requestActive = (status: string) => WORKING.includes(status)
/** A request that can still be cancelled. */
export const requestCancellable = (status: string) =>
  WORKING.includes(status) || status === 'not_found' || status === 'failed' || status === 'awaiting_purchase'

/** 1:05:09 or 4:09, for durations and positions. */
export function clock(seconds: number) {
  const s = Math.max(0, Math.floor(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const rest = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${rest}` : `${m}:${rest}`
}

/** 12 Std. 5 Min. or 45 Min., for the length of a book. */
export function hours(seconds: number) {
  const h = Math.floor(seconds / 3600)
  const m = Math.round((seconds % 3600) / 60)
  return h ? t`${h} Std. ${m} Min.` : t`${m} Min.`
}

/** The language of a book as Audiobookshelf has it (a code or an English name such as German), for people. */
export function bookLanguage(value: string | undefined) {
  if (!value) return undefined
  const byName: Record<string, string> = {
    german: 'de',
    deutsch: 'de',
    english: 'en',
    englisch: 'en',
    french: 'fr',
    spanish: 'es',
    italian: 'it',
    dutch: 'nl',
  }
  const code = byName[value.toLowerCase()] ?? value
  return LANGUAGES.some((l) => l.code === code) ? languageName(code) : value
}
