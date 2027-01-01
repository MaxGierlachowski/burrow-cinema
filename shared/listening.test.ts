import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  bookChapters,
  hitFacts,
  releaseFacts,
  bookLanguage,
  clock,
  foundState,
  hours,
  requestable,
  chapterAt,
  chapterState,
  defaultLanguage,
  LANGUAGES,
  positionOf,
  seekRange,
  trackAt,
} from './listening.ts'

const tracks = [
  { startOffset: 0, duration: 100 },
  { startOffset: 100, duration: 50 },
  { startOffset: 150, duration: 200 },
]

describe('trackAt and positionOf', () => {
  it('finds the track and the offset in it', () => {
    assert.deepEqual(trackAt(tracks, 0), { track: 0, offset: 0 })
    assert.deepEqual(trackAt(tracks, 99.5), { track: 0, offset: 99.5 })
    assert.deepEqual(trackAt(tracks, 100), { track: 1, offset: 0 })
    assert.deepEqual(trackAt(tracks, 180), { track: 2, offset: 30 })
  })

  it('keeps positions inside the book', () => {
    assert.deepEqual(trackAt(tracks, -5), { track: 0, offset: 0 })
    assert.deepEqual(trackAt(tracks, 999), { track: 2, offset: 200 })
    assert.deepEqual(trackAt([], 10), { track: -1, offset: 0 })
  })

  it('goes back to the position in the whole book', () => {
    for (const position of [0, 42, 100, 149.9, 300]) {
      const { track, offset } = trackAt(tracks, position)
      assert.equal(positionOf(tracks, track, offset), position)
    }
  })
})

describe('chapterAt', () => {
  const chapters = [
    { start: 0, end: 60 },
    { start: 60, end: 130 },
    { start: 130, end: 350 },
  ]

  it('finds the chapter, also across tracks', () => {
    assert.equal(chapterAt(chapters, 0), 0)
    assert.equal(chapterAt(chapters, 60), 1)
    assert.equal(chapterAt(chapters, 129.9), 1)
    assert.equal(chapterAt(chapters, 200), 2)
  })

  it('stays on the last chapter at the end and knows when there is none', () => {
    assert.equal(chapterAt(chapters, 350), 2)
    assert.equal(chapterAt([{ start: 10, end: 20 }], 5), -1)
    assert.equal(chapterAt([], 5), -1)
  })
})

describe('defaultLanguage', () => {
  it('takes the language of the device', () => {
    assert.equal(defaultLanguage('de-AT'), 'de')
    assert.equal(defaultLanguage('en_US'), 'en')
    assert.equal(defaultLanguage('pt-BR'), 'pt-BR')
    assert.equal(defaultLanguage('pt-PT'), 'pt')
    assert.equal(defaultLanguage('nb-NO'), 'no')
  })

  it('falls back to English for languages Shelfarr does not know', () => {
    assert.equal(defaultLanguage('ga-IE'), 'en')
    assert.equal(defaultLanguage(''), 'en')
  })

  it('has every language once', () => {
    assert.equal(new Set(LANGUAGES.map((l) => l.code)).size, LANGUAGES.length)
  })
})

describe('bookChapters', () => {
  it('names chapters without a usable title by their number', () => {
    const chapters = bookChapters(
      [
        { start: 0, end: 10, title: 'Prolog' },
        { start: 10, end: 20, title: '' },
        { start: 20, end: 30, title: '003' },
        { start: 30, end: 40, title: '04 - Track.mp3' },
        { start: 40, end: 50, title: '  Das Ende ' },
      ],
      tracks,
    )
    assert.deepEqual(chapters.map((c) => c.title), ['Prolog', 'Kapitel 2', 'Kapitel 3', 'Kapitel 4', 'Das Ende'])
  })

  it('numbers chapters whose titles are only numbers', () => {
    const numbered = bookChapters(['001', '002', '12', ' 4. ', '5 - 6'].map((title, i) => ({ start: i * 10, end: i * 10 + 10, title })), tracks)
    assert.deepEqual(numbered.map((c) => c.title), ['Kapitel 1', 'Kapitel 2', 'Kapitel 3', 'Kapitel 4', 'Kapitel 5'])
  })

  it('keeps titles with a number in them and a single number among real titles', () => {
    const titles = (list: string[]) => bookChapters(list.map((title, i) => ({ start: i * 10, end: i * 10 + 10, title })), tracks).map((c) => c.title)
    assert.deepEqual(titles(['Kapitel 3', 'Teil 1984 beginnt', 'Élan', 'Глава']), ['Kapitel 3', 'Teil 1984 beginnt', 'Élan', 'Глава'])
    assert.deepEqual(titles(['Erster Teil', '1984', 'Zweiter Teil']), ['Erster Teil', '1984', 'Zweiter Teil'])
    assert.deepEqual(titles(['Erster Teil', '1984', '1985']), ['Erster Teil', 'Kapitel 2', 'Kapitel 3'])
    assert.deepEqual(titles(['1984']), ['Kapitel 1'])
  })

  it('takes the tracks as chapters when a book has none', () => {
    assert.deepEqual(bookChapters([], tracks), [
      { start: 0, end: 100, title: 'Kapitel 1' },
      { start: 100, end: 150, title: 'Kapitel 2' },
      { start: 150, end: 350, title: 'Kapitel 3' },
    ])
  })

  it('has no chapters for a single track without any', () => {
    assert.deepEqual(bookChapters(undefined, [{ startOffset: 0, duration: 100 }]), [])
    assert.deepEqual(bookChapters([], undefined), [])
  })
})

describe('chapterState and seekRange', () => {
  const chapters = [
    { start: 0, end: 100 },
    { start: 100, end: 200 },
    { start: 200, end: 300 },
  ]
  it('marks heard, current with its progress, and open chapters', () => {
    const current = chapterAt(chapters, 150)
    assert.deepEqual(chapters.map((c, i) => chapterState(c, i, current, 150)), [
      { state: 'done', progress: 1 },
      { state: 'current', progress: 0.5 },
      { state: 'open', progress: 0 },
    ])
  })

  it('covers the chapter or the whole book', () => {
    assert.deepEqual(seekRange(chapters, 150, 300, false), { start: 100, end: 200 })
    assert.deepEqual(seekRange(chapters, 150, 300, true), { start: 0, end: 300 })
    assert.deepEqual(seekRange([], 150, 300, false), { start: 0, end: 300 })
  })
})

describe('foundState and requestable', () => {
  const found = {
    requests: [
      { id: 4, language: 'de', mine: true },
      { language: 'en', mine: false },
    ],
    inLibrary: [{ id: 'b1', language: 'fr' }],
  }
  it('says what exists already, with languages', () => {
    const state = foundState(found)
    assert.deepEqual(state.notes, ['In der Bibliothek (Französisch)', 'Von dir angefragt (Deutsch)', 'Schon angefragt (Englisch)'])
    assert.equal(state.libraryId, 'b1')
    assert.equal(state.myRequest, 4)
  })
  it('allows only languages without a book or request', () => {
    assert.equal(requestable(found, 'de'), false)
    assert.equal(requestable(found, 'fr'), false)
    assert.equal(requestable(found, 'es'), true)
    assert.deepEqual(foundState({ requests: [], inLibrary: [] }).notes, [])
  })
})

describe('clock, hours and bookLanguage', () => {
  it('formats times', () => {
    assert.equal(clock(65), '1:05')
    assert.equal(clock(3909), '1:05:09')
    assert.equal(hours(43500), '12 Std. 5 Min.')
    assert.equal(hours(2700), '45 Min.')
  })
  it('names the language of a book', () => {
    assert.equal(bookLanguage('German'), 'Deutsch')
    assert.equal(bookLanguage('fr'), 'Französisch')
    assert.equal(bookLanguage('Klingonisch'), 'Klingonisch')
  })
})

describe('hitFacts and releaseFacts', () => {
  it('says what tells equal titles apart and names an unknown author', () => {
    assert.deepEqual(hitFacts({}), { byline: 'Autor unbekannt', details: '', twins: undefined })
    const facts = hitFacts({
      author: 'Mary Shelley',
      year: 1818,
      series: 'Reihe',
      seriesPosition: '2',
      publishers: ['Verlag'],
      sources: [{ name: 'Open Library' }],
      twins: 2,
    })
    assert.deepEqual(facts, {
      byline: 'Mary Shelley · 1818',
      details: 'Reihe #2 · Verlag · Open Library',
      twins: '2 gleiche Einträge zusammengefasst',
    })
  })

  it('reads format, abridged and narrator only where the name says so', () => {
    assert.deepEqual(releaseFacts('Fontane - Effi Briest (Hörbuch, ungekürzt) gelesen von Lena Brandt [M4B]'), {
      format: 'M4B',
      abridged: false,
      narrator: 'Lena Brandt',
    })
    assert.deepEqual(releaseFacts('Effi.Briest.Gekuerzt.MP3'), { format: 'MP3', abridged: true, narrator: undefined })
    assert.deepEqual(releaseFacts('Alice read by Tom Hale, unabridged 64kbps mp3'), {
      format: 'MP3',
      abridged: false,
      narrator: 'Tom Hale',
    })
    assert.deepEqual(releaseFacts('Effi Briest [Hörspiel]'), { format: undefined, abridged: undefined, narrator: undefined })
    assert.equal(releaseFacts('Something.mp3s').format, undefined)
    assert.equal(releaseFacts('Moby Dick narrated by A B C D E F G').narrator, undefined)
  })
})
