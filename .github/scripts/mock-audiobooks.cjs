// Audiobooks of the Burrow Cinema plugin for the mock Jellyfin (MOCK_PLUGIN=1): Shelfarr requests and the Audiobookshelf
// library, as the plugin answers below /BurrowCinema/Audiobooks/. Public domain titles, invented narrators, generated
// tones as audio. Progress lives in memory while the mock runs. The real rules are tested in jellyfin-plugin/test.mjs.
const crypto = require('crypto')

const BASE = '/BurrowCinema/Audiobooks'
const TRACK_SECONDS = 150

/** A mono 16 bit WAV with a quiet tone, different per track so a jump is audible. */
function tone(seconds, hz, rate = 8000) {
  const samples = seconds * rate
  const wav = Buffer.alloc(44 + samples * 2)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(36 + samples * 2, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(rate, 24)
  wav.writeUInt32LE(rate * 2, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(samples * 2, 40)
  for (let i = 0; i < samples; i++) wav.writeInt16LE(Math.round(Math.sin((2 * Math.PI * hz * i) / rate) * 6000), 44 + i * 2)
  return wav
}
const tracks = [330, 440, 550].map((hz) => tone(TRACK_SECONDS, hz))
const duration = tracks.length * TRACK_SECONDS

const book = (id, poster, title, author, language, narrator, extra = {}) => ({
  id, poster, title, author, language, narrator, duration, genres: ['Klassiker'], authors: [author], narrators: [narrator],
  description: `${title} von ${author}, gelesen von ${narrator}. Gemeinfreier Text, erfundene Lesung für die Tests.`,
  chapters: [
    { start: 0, end: 100, title: 'Erstes Kapitel' },
    { start: 100, end: 250, title: 'Zweites Kapitel' },
    { start: 250, end: 380, title: 'Drittes Kapitel' },
    { start: 380, end: duration, title: 'Viertes Kapitel' },
  ],
  addedAt: Date.now() - Number(poster.slice(1)) * 86_400_000,
  ...extra,
})
const library = [
  book('ab-verwandlung', 'm1', 'Die Verwandlung', 'Franz Kafka', 'German', 'Lena Brandt', { year: '1915' }),
  // One chapter without a title (the apps call it Kapitel 2), one book without chapters (its tracks stand in) and
  // one with 120 chapters, for scrolling a long list.
  book('ab-alice', 'm2', "Alice's Adventures in Wonderland", 'Lewis Carroll', 'English', 'Tom Hale', {
    year: '1865',
    chapters: [{ start: 0, end: 200, title: 'Down the Rabbit-Hole' }, { start: 200, end: 330, title: '' }, { start: 330, end: duration, title: 'The Caucus-Race' }],
  }),
  book('ab-pride', 'm3', 'Pride and Prejudice', 'Jane Austen', 'en', 'Ruth Moore', { year: '1813', subtitle: 'A Novel', chapters: [] }),
  book('ab-odyssee', 'm6', 'Die Odyssee', 'Homer', 'de', 'Karl Sommer', {
    year: '1781',
    chapters: Array.from({ length: 120 }, (_, i) => ({ start: i * 0.5, end: (i + 1) * 0.5, title: `Gesang ${Math.floor(i / 5) + 1}, Teil ${(i % 5) + 1}` })),
  }),
  book('ab-tour', 'm4', 'Le Tour du monde en quatre-vingts jours', 'Jules Verne', 'fr', 'Paul Girard', { year: '1872', series: [{ name: 'Voyages extraordinaires', sequence: '11' }] }),
  // Chapters named only by numbers, as some rips have them: the apps show "Kapitel N" instead.
  book('ab-schimmelreiter', 'm5', 'Der Schimmelreiter', 'Theodor Storm', 'de', 'Jonas Weber', {
    year: '1888',
    chapters: [{ start: 0, end: 100, title: '001' }, { start: 100, end: 250, title: '002' }, { start: 250, end: duration, title: '003' }],
  }),
  // Audiobookshelf still lists it, but its files are gone (isMissing): marked, no playing, it can be requested again.
  book('ab-sandmann', 'm0', 'Der Sandmann', 'E. T. A. Hoffmann', 'de', 'Lena Brandt', { year: '1816', missing: true }),
]

/**
 * What Shelfarr finds, already as the plugin answers: sources, publishers, equal entries folded. Frankenstein comes
 * three times, like real searches for a classic: with author and cover, once without an author, once from another source.
 */
const OL = (id) => ({ name: 'Open Library', url: `https://openlibrary.org/works/${id}` })
const catalog = [
  { workId: 'ol:OL1W', title: 'Die Verwandlung', author: 'Franz Kafka', year: 1915, cover: null, sources: [OL('OL1W')] },
  { workId: 'ol:OL2W', title: 'Der Schimmelreiter', author: 'Theodor Storm', year: 1888, cover: null, sources: [OL('OL2W')] },
  { workId: 'ol:OL3W', title: 'Effi Briest', author: 'Theodor Fontane', year: 1896, cover: null, publishers: ['Gemeinfrei Verlag'], sources: [OL('OL3W')] },
  { workId: 'ol:OL4W', title: 'Moby Dick', author: 'Herman Melville', year: 1851, cover: null, sources: [OL('OL4W')] },
  { workId: 'ol:OL5W', title: 'Frankenstein', author: 'Mary Shelley', year: 1818, cover: null, publishers: ['Lackington'], sources: [OL('OL5W'), { name: 'Google Books' }], twins: 2 },
  { workId: 'ol:OL55W', title: 'Frankenstein', year: 1831, cover: null, sources: [OL('OL55W')] },
  { workId: 'gb:FRANK', title: 'Frankenstein', author: 'Mary Shelley', year: 2012, cover: null, publishers: ['Beispiel Klassiker'], sources: [{ name: 'Google Books' }] },
  { workId: 'ol:OL6W', title: 'Die Leiden des jungen Werthers', author: 'Johann Wolfgang von Goethe', year: 1774, cover: null, sources: [OL('OL6W')] },
  { workId: 'ol:OL8W', title: 'Der Sandmann', author: 'E. T. A. Hoffmann', year: 1816, cover: null, sources: [OL('OL8W')] },
  { workId: 'ol:OL7W', title: 'Twenty Thousand Leagues Under the Seas', author: 'Jules Verne', year: 1870, cover: null, series: 'Voyages extraordinaires', seriesPosition: '6', sources: [OL('OL7W')] },
]

/** Known recordings (Audible through Audiobookshelf in the plugin), by title, author and language. Invented narrators. */
const recordings = {
  'Frankenstein|Mary Shelley|en': [
    { title: 'Frankenstein', author: 'Mary Shelley', narrator: 'Tom Hale', publisher: 'Beispiel Audio', year: '2019', duration: 8.5 * 3600, language: 'en', description: 'A young scientist creates a living being and flees from it. Unabridged reading of the 1818 text.' },
    { title: 'Frankenstein', subtitle: 'Abridged', author: 'Mary Shelley', narrator: 'Ruth Moore', publisher: 'Beispiel Audio', year: '2007', duration: 3 * 3600, language: 'en', abridged: true },
  ],
  'Frankenstein|Mary Shelley|de': [
    { title: 'Frankenstein', author: 'Mary Shelley', narrator: 'Lena Brandt', publisher: 'Beispiel Hörbuch', year: '2021', duration: 9 * 3600, language: 'de', description: 'Die ungekürzte Lesung des Romans.' },
  ],
}

// One request walks through the states every 20 seconds and lands in the library; one waits for a release choice.
const STEPS = ['pending', 'searching', 'downloading', 'processing', 'completed']
const started = Date.now()
const requests = [
  { id: 1, workId: 'ol:OL2W', title: 'Der Schimmelreiter', author: 'Theodor Storm', language: 'de', year: 1888, walks: started, itemId: 'ab-schimmelreiter', mine: true, requestedBy: 'Max' },
  { id: 2, workId: 'ol:OL3W', title: 'Effi Briest', author: 'Theodor Fontane', language: 'de', year: 1896, status: 'searching', attention: true, issue: 'Bitte ein Release wählen', mine: true, requestedBy: 'Max' },
  { id: 3, workId: 'ol:OL4W', title: 'Moby Dick', author: 'Herman Melville', language: 'en', year: 1851, status: 'pending', mine: false, requestedBy: 'Diana' },
]
const releases = {
  2: [
    { id: 21, title: 'Theodor Fontane - Effi Briest (Hörbuch, ungekürzt) gelesen von Lena Brandt [M4B]', indexer: 'Mock', seeders: 12, size: 412_000_000, language: 'de', confidence: 91, status: 'available', downloadable: true, blocklisted: false },
    { id: 22, title: 'Effi Briest [Hörspiel]', indexer: 'Mock', seeders: 3, size: 98_000_000, language: 'de', confidence: 54, status: 'available', downloadable: true, blocklisted: false },
  ],
}

module.exports = function createAudiobooks({ sendFile, media }) {
  const progress = {}
  const playbacks = {}
  // Every report of a playback, for the smoke checks (GET /__report).
  const syncs = []
  // Books deleted through the apps, for the smoke checks.
  const deleted = []

  const statusOf = (r) => {
    if (r.cancelled) return 'cancelled'
    if (!r.walks) return r.status
    return STEPS[Math.min(STEPS.length - 1, Math.floor((Date.now() - r.walks) / 20_000))]
  }
  const view = ({ walks, cancelled, ...r }) => {
    const status = statusOf({ walks, cancelled, ...r })
    return { attention: false, createdAt: started, cover: null, ...r, status, itemId: status === 'completed' ? r.itemId : undefined }
  }
  const visible = () => library.filter((b) => b.id !== 'ab-schimmelreiter' || statusOf(requests[0]) === 'completed')

  const summary = (b) => ({
    id: b.id, title: b.title, subtitle: b.subtitle, author: b.author, narrator: b.narrator, series: b.series?.[0]?.name, language: b.language,
    duration: b.duration, cover: `${BASE}/covers/u1/${b.id}/mock`, progress: progress[b.id] ?? null, missing: b.missing || undefined,
  })
  const detail = (b) => ({
    ...summary(b), series: b.series ?? [], description: b.description, authors: b.authors, narrators: b.narrators, genres: b.genres, year: b.year, publisher: 'Gemeinfrei', chapters: b.chapters,
    tracks: tracks.map((_, i) => ({ startOffset: i * TRACK_SECONDS, duration: TRACK_SECONDS })),
    size: tracks.reduce((sum, track) => sum + track.length, 0), canDelete: true,
  })
  const save = (id, currentTime, isFinished = currentTime >= duration - 1) =>
    (progress[id] = { currentTime: isFinished ? duration : currentTime, progress: isFinished ? 1 : currentTime / duration, isFinished, lastUpdate: Date.now() })

  const sorts = {
    added: (a, b) => b.addedAt - a.addedAt,
    title: (a, b) => a.title.localeCompare(b.title),
    author: (a, b) => a.author.localeCompare(b.author),
    published: (a, b) => Number(b.year) - Number(a.year),
  }
  const ok = (body, status = 200) => ({ status, body })
  const fail = (status, message) => ({ status, body: { message } })
  const same = (a, b) => a.toLowerCase().includes(b.toLowerCase())

  /** Answers below /BurrowCinema/Audiobooks/ with { status, body }, or undefined for an unknown path. */
  function answer(method, path, body, q) {
    const [area, id, part] = path.split('/').map(decodeURIComponent)
    const input = body ? JSON.parse(body) : {}

    if (area === 'editions') return ok(q.author ? (recordings[`${q.title}|${q.author}|${q.language}`] ?? []) : [])
    if (area === 'search') {
      return ok(catalog.filter((w) => same(w.title, q.q ?? '') || same(w.author ?? '', q.q ?? '')).map((w) => ({
        ...w,
        requests: requests.filter((r) => r.workId === w.workId && !r.cancelled).map((r) => ({ id: r.mine ? r.id : undefined, language: r.language, mine: r.mine })),
        inLibrary: visible().filter((b) => b.title === w.title && !b.missing).map((b) => ({ id: b.id, language: b.language.length === 2 ? b.language : b.language === 'German' ? 'de' : 'en' })),
      })))
    }

    if (area === 'requests') {
      if (!id && method === 'GET') return ok(requests.filter((r) => r.mine).map(view))
      if (!id && method === 'POST') {
        if (!input.language) return fail(400, 'Bitte eine Sprache wählen')
        const taken = requests.find((r) => r.workId === input.workId && r.language === input.language && !r.cancelled)
        if (taken) return fail(409, taken.mine ? 'Du hast dieses Hörbuch schon angefragt' : 'Dieses Hörbuch hat schon jemand angefragt')
        const request = { ...input, id: requests.length + 1, walks: Date.now(), itemId: library.find((b) => b.title === input.title)?.id, mine: true, requestedBy: 'Max' }
        requests.push(request)
        return ok(view(request), 201)
      }
      const request = requests.find((r) => r.id === Number(id) && r.mine)
      if (!request) return fail(404, 'Shelfarr kennt diese Anfrage nicht')
      if (method === 'GET' && !part) return ok(view(request))
      if (method === 'DELETE') {
        if (statusOf(request) === 'completed') return fail(409, 'Die Anfrage lässt sich nicht mehr abbrechen')
        request.cancelled = true
        return ok(view(request))
      }
      if (part === 'releases') return ok(releases[request.id] ?? [])
      if (part === 'grab') {
        if (!releases[request.id]?.some((r) => r.id === input.releaseId)) return fail(404, 'Dieses Release gibt es nicht')
        Object.assign(request, { status: 'downloading', attention: false, issue: undefined })
        return ok(view(request))
      }
    }

    if (area === 'libraries') return ok([{ id: 'lib-books', name: 'Hörbücher' }])
    if (area === 'continue') return ok(visible().filter((b) => progress[b.id] && !progress[b.id].isFinished).sort((a, b) => progress[b.id].lastUpdate - progress[a.id].lastUpdate).map(summary))
    if (area === 'items' && id === 'search') return ok(visible().filter((b) => same(b.title, q.q ?? '') || same(b.author, q.q ?? '')).map(summary))
    if (area === 'items' && !id) {
      const page = Number(q.page ?? 0)
      const limit = Math.min(100, Number(q.limit ?? 50))
      const sorted = [...visible()].sort(sorts[q.sort] ?? sorts.added)
      return ok({ items: sorted.slice(page * limit, (page + 1) * limit).map(summary), total: sorted.length, page, limit })
    }
    if (area === 'items') {
      const item = visible().find((b) => b.id === id)
      if (!item) return fail(404, 'Dieses Hörbuch gibt es nicht')
      if (!part && method === 'DELETE') {
        // Like the plugin: gone for everybody, its playbacks end, requests stop pointing to it.
        library.splice(library.indexOf(item), 1)
        for (const [key, p] of Object.entries(playbacks)) if (p.itemId === id) delete playbacks[key]
        delete progress[id]
        for (const r of requests) if (r.itemId === id) r.itemId = undefined
        deleted.push(id)
        return { status: 204 }
      }
      if (!part) return ok(detail(item))
      if (part === 'progress') {
        if (input.finished === false) delete progress[id]
        else save(id, input.currentTime ?? duration, input.finished === true)
        return { status: 204 }
      }
      if (part === 'play') {
        if (item.missing) return fail(409, 'Die Dateien dieses Hörbuchs fehlen auf dem Server')
        for (const [key, p] of Object.entries(playbacks)) if (p.itemId === id) delete playbacks[key]
        const playback = crypto.randomBytes(32).toString('base64url')
        playbacks[playback] = { itemId: id }
        const currentTime = progress[id]?.isFinished ? 0 : (progress[id]?.currentTime ?? 0)
        return ok({
          id: playback, itemId: id, currentTime, duration, chapters: item.chapters,
          // Audiobookshelf counts tracks from 1.
          tracks: tracks.map((_, i) => ({ index: i + 1, startOffset: i * TRACK_SECONDS, duration: TRACK_SECONDS, mimeType: 'audio/wav', url: `${BASE}/stream/${playback}/${i + 1}` })),
        })
      }
    }

    if (area === 'sessions') {
      const playback = playbacks[id]
      if (!playback) return fail(404, 'Die Wiedergabe ist beendet')
      syncs.push({ itemId: playback.itemId, part, currentTime: input.currentTime, timeListened: input.timeListened, at: Date.now() })
      save(playback.itemId, Number(input.currentTime) || 0)
      if (part === 'close') delete playbacks[id]
      return { status: 204 }
    }
  }

  /** Streams and covers load without a login, like the plugin's. Returns false for other paths. */
  function open(req, res, path) {
    const stream = /^stream\/([\w-]+)\/(\d+)$/.exec(path)
    if (stream) {
      const track = playbacks[stream[1]] && tracks[Number(stream[2]) - 1]
      if (!track) return res.writeHead(404).end()
      return sendBuffer(req, res, track, 'audio/wav')
    }
    const cover = /^covers\/u1\/([\w-]+)\/mock$/.exec(path)
    if (cover) {
      const item = library.find((b) => b.id === cover[1])
      if (!item) return res.writeHead(404).end()
      return sendFile(req, res, `${media}/img/${item.poster}-Primary.jpg`, 'image/jpeg')
    }
    return false
  }

  const state = () => ({ progress, syncs, deleted, requests: requests.map(view) })

  return { answer, open, state }
}

function sendBuffer(req, res, data, type) {
  const size = data.length
  const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range ?? '')
  if (!range) {
    res.writeHead(200, { 'content-type': type, 'content-length': size, 'accept-ranges': 'bytes' })
    return res.end(req.method === 'HEAD' ? undefined : data)
  }
  const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]))
  const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1
  if (start >= size) return res.writeHead(416, { 'content-range': `bytes */${size}` }).end()
  res.writeHead(206, { 'content-type': type, 'content-length': end - start + 1, 'content-range': `bytes ${start}-${end}/${size}`, 'accept-ranges': 'bytes' })
  return res.end(req.method === 'HEAD' ? undefined : data.subarray(start, end + 1))
}
