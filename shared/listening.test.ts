import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { chapterAt, defaultLanguage, LANGUAGES, positionOf, trackAt } from './listening.ts'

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
