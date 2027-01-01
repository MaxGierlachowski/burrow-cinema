/**
 * Audiobooks against real services: Audiobookshelf for the library, accounts and playback, Shelfarr for requests. No
 * indexer runs, so Shelfarr's user, tokens, releases and states are set with `rails runner` inside its container.
 * Shelfarr's own search asks outside metadata services; that check only reports and never fails the build.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const ABS_IMAGE = `ghcr.io/advplyr/audiobookshelf:${process.env.AUDIOBOOKSHELF || '3.0.1'}`
const SHELFARR_IMAGE = 'ghcr.io/pedro-revez-silva/shelfarr:2026.12.14.1'
const ROOT_PASSWORD = 'root-marker-pw-4e2b'
const REOPENED = 'Reopened an Audiobookshelf session'
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Invented search hits for the order of the search, in Shelfarr's order. */
const hit = (id, title, author, year = 2001) => ({ work_id: `ol:OL${id}W`, title, author, year, cover_url: `https://covers.example/${id}.jpg` })
const GUIDES = [
  hit(91, 'Der gläserne Leuchtturm. Kopiervorlagen und Materialien', 'Petra Lehr'),
  hit(92, 'Der gläserne Leuchtturm. Mit Materialien zur Lektüre', 'Uwe Kurs'),
  { ...hit(93, 'Der gläserne Leuchtturm', null, 1950), author: null },
  hit(94, 'Lektürehilfe: Der gläserne Leuchtturm', 'Nora Fach'),
  hit(95, 'Der Gläserne Leuchtturm!', 'Ida Brenner', 1950),
  hit(96, 'Der gläserne Leuchtturm', 'Ida Brenner', 1950),
]
const HARBOUR = [
  hit(81, 'Nebelhafen in Zahlen und Bildern', 'Karl Stat'),
  hit(82, 'Handbuch Nebelhafen', 'Eva Rat'),
  hit(83, 'Nebelhafen Band 2', 'Ole Sand', 1990),
  hit(84, 'Nebelhafen: Ein Roman', 'Ole Sand', 1988),
]
/** Just enough of Shelfarr's API for the plugin's connection test and its search. */
async function fakeShelfarr() {
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://fake')
    const send = (data, status = 200) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data))
    if (url.pathname === '/api/v1/requests') return send({ requests: [] })
    if (url.pathname !== '/api/v1/search') return send({ errors: ['Not found'] }, 404)
    const q = url.searchParams.get('q') ?? ''
    send({ results: /leuchtturm/i.test(q) ? GUIDES : /nebel|sand/i.test(q) ? HARBOUR : [] })
  }).listen(0, '0.0.0.0')
  await new Promise((resolve) => server.once('listening', resolve))
  return server
}

/** A mono 16 bit WAV of a tone. */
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
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')

/** Two public domain books: one in three tracks, one in one. */
function books(dir) {
  const add = (author, title, language, tracks) => {
    const folder = join(dir, author, title)
    mkdirSync(folder, { recursive: true })
    tracks.forEach((hz, i) => writeFileSync(join(folder, `${String(i + 1).padStart(2, '0')} - Teil ${i + 1}.wav`), tone(20, hz)))
    writeFileSync(join(folder, 'cover.png'), PNG)
    writeFileSync(join(folder, 'metadata.json'), JSON.stringify({ title, authors: [author], narrators: ['Erfundene Stimme'], language, description: 'Gemeinfrei.', tags: [], chapters: [], series: [], genres: [] }))
  }
  add('Franz Kafka', 'Die Verwandlung', 'de', [330, 440, 550])
  add('Lewis Carroll', "Alice's Adventures in Wonderland", 'en', [440])
}

export async function checkAudiobooks({ base, call, ok, docker, name, admin, user, userId, HOST }) {
  const answers = []
  const api = async (method, path, body, token = user) => {
    const res = await call(method, `/BurrowCinema/${path}`, body, token)
    answers.push(res.text)
    return res
  }
  const note = (msg) => console.log('note', msg)
  const abs = `${name}-abs`
  const shelfarr = `${name}-shelfarr`
  const files = mkdtempSync(join(tmpdir(), 'burrow-books-'))
  const id = userId.replace(/-/g, '')

  try {
    // Both run from the start; Audiobookshelf also on the Docker host, as a second address of the same server.
    docker('run', '-d', '--name', abs, '-p', '127.0.0.1::80', '-p', `${HOST}::80`, ABS_IMAGE)
    docker('run', '-d', '--name', shelfarr, '-p', '127.0.0.1::80', '-e', `SECRET_KEY_BASE=${randomBytes(64).toString('hex')}`, SHELFARR_IMAGE)
    books(files)
    docker('cp', `${files}/.`, `${abs}:/books`)
    const port = (container, prefix) => docker('port', container, '80/tcp').split('\n').find((line) => line.startsWith(prefix))
    const outside = () => `http://${port(abs, '127.0.0.1')}`
    const address = (container) => `http://${docker('inspect', '-f', '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}', container)}:80`
    const inside = () => address(abs)
    const SHELFARR = address(shelfarr)
    const absCall = async (method, path, body, token) => {
      const res = await fetch(outside() + path, { method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) })
      const text = await res.text()
      try { return { status: res.status, data: JSON.parse(text) } } catch { return { status: res.status, data: text } }
    }
    const waitFor = async (what, ready, container) => {
      for (let i = 0; i < 240; i++) {
        if (await ready().catch(() => false)) return
        await wait(500)
      }
      throw new Error(`${what} did not start\n${docker('logs', '--tail', '40', container)}`)
    }
    const waitForAbs = () => waitFor('Audiobookshelf', async () => (await absCall('GET', '/status')).data?.app === 'audiobookshelf', abs)
    /** Ruby inside Shelfarr, through its entrypoint for the generated keys; the last line is what the script puts. */
    const rails = (ruby) => {
      writeFileSync(join(files, 'run.rb'), ruby)
      docker('cp', join(files, 'run.rb'), `${shelfarr}:/tmp/run.rb`)
      return docker('exec', shelfarr, '/rails/bin/docker-entrypoint', './bin/rails', 'runner', '/tmp/run.rb')
    }

    await waitFor('Shelfarr', async () => (await fetch(`http://${port(shelfarr, '127.0.0.1')}/up`)).ok, shelfarr)
    const [full, readOnly, noUser] = rails(`
      user = User.create!(username: "burrow", name: "Burrow", password: "Burrow-Test-Password-1")
      scopes = %w[search:read requests:read requests:write]
      puts [APIToken.issue!(name: "full", user: user, scopes: scopes).last,
        APIToken.issue!(name: "read", user: user, scopes: %w[search:read requests:read]).last,
        APIToken.issue!(name: "nobody", user: nil, scopes: scopes).last].join(" ")
    `).split('\n').at(-1).split(' ')
    ok(full?.startsWith('shf_') && readOnly && noUser, 'Shelfarr has a user and tokens')

    // Requests first, while Audiobookshelf is not set up yet: one for a book that will be in the library.
    ok((await api('GET', 'Audiobooks/requests')).status === 503, 'Shelfarr is not set up yet')
    ok((await api('PUT', 'Audiobooks/shelfarr', { url: SHELFARR, apiKey: full })).status === 403, 'a user cannot connect Shelfarr')
    const wrongToken = await api('PUT', 'Audiobooks/shelfarr', { url: SHELFARR, apiKey: 'shf_wrong' }, admin)
    ok(wrongToken.status === 400 && wrongToken.data.message === 'Der Shelfarr Token ist ungültig', `a wrong Shelfarr token is refused (${wrongToken.text})`)
    const scope = await api('PUT', 'Audiobooks/shelfarr', { url: SHELFARR, apiKey: readOnly }, admin)
    ok(scope.status === 400 && scope.data.message === 'Dem Shelfarr Token fehlt das Recht requests:write', `a token without requests:write is refused (${scope.text})`)

    const effiBook = { workId: 'ol:OL1000001W', title: 'Effi Briest', author: 'Theodor Fontane', year: 1896 }
    ok((await api('PUT', 'Audiobooks/shelfarr', { url: SHELFARR, apiKey: noUser }, admin)).status === 200, 'a token without a user passes the test')
    const nobody = await api('POST', 'Audiobooks/requests', { ...effiBook, language: 'de' })
    ok(nobody.data.message?.startsWith('Der Shelfarr Token gehört zu keinem Benutzer'), `but cannot request (${nobody.text})`)
    ok((await api('PUT', 'Audiobooks/shelfarr', { url: SHELFARR, apiKey: full }, admin)).status === 200, 'the admin connects Shelfarr')
    const status = await api('GET', 'Arr')
    ok(status.data.shelfarr && !status.data.shelfarr.url && !status.data.audiobookshelf, `status for a user (${status.text})`)
    ok((await api('GET', 'Arr', undefined, admin)).data.shelfarr.url === SHELFARR, 'the admin sees the address')

    // The order of hits, against invented hits: the exact title first, study guides about it behind.
    const fake = await fakeShelfarr()
    try {
      ok((await api('PUT', 'Audiobooks/shelfarr', { url: `http://${HOST}:${fake.address().port}`, apiKey: 'shf_fake' }, admin)).status === 200, 'a fake Shelfarr for the order')
      const order = async (q) => (await api('GET', `Audiobooks/search?q=${encodeURIComponent(q)}`)).data
      const ids = (hits) => hits.map((h) => h.workId.replace(/\D/g, '')).join(' ')
      const guides = await order('Der gläserne Leuchtturm')
      ok(ids(guides) === '95 93 94 91 92', `the exact title beats study guides, without an author second (${ids(guides)})`)
      ok(guides[0].twins === 1 && guides[0].workId === 'ol:OL95W', 'twins are grouped, the shown hit is the one requested')
      ok(ids(await order('der glaserne leuchtturm brenner')) === '95 91 92 94 93', 'also with the author in the search, a hit without an author last')
      ok(ids(await order('Ida Brenner Der gläserne Leuchtturm')).startsWith('95 '), 'also with the author first')
      const harbour = await order('Nebelhafen')
      ok(ids(harbour) === '83 84 82 81', `subtitles and volumes next, then fewer extra words (${ids(harbour)})`)
      ok(ids(await order('Nebel')) === '81 82 83 84', 'the start of a title keeps Shelfarr\'s order')
      const author = ids(await order('Ole Sand'))
      ok(author === '83 84 81 82', `an author search puts that author first, in Shelfarr's order (${author})`)
    } finally {
      fake.close()
    }
    ok((await api('PUT', 'Audiobooks/shelfarr', { url: SHELFARR, apiKey: full }, admin)).status === 200, 'the real Shelfarr again')

    const found = await api('GET', 'Audiobooks/search?q=Effi%20Briest')
    note(`Shelfarr search (outside metadata, not checked): ${found.status} ${found.data.length ?? ''}`)
    ok((await api('POST', 'Audiobooks/requests', { ...effiBook })).status === 400, 'a request needs a language')
    ok((await api('POST', 'Audiobooks/requests', { ...effiBook, language: 'xx' })).status === 400, 'a known language')
    ok((await api('POST', 'Audiobooks/requests', { ...effiBook, workId: '../x', language: 'de' })).status === 400, 'and a clean work id')
    const effi = await api('POST', 'Audiobooks/requests', { ...effiBook, language: 'de' }, admin)
    ok(effi.status === 201 && effi.data.status === 'pending' && effi.data.mine, `the admin requests a book in Shelfarr (${effi.text})`)
    const stored = rails(`r = Request.find(${effi.data.id}); puts [r.language, r.book.book_type, r.notes, r.external_source].join("|")`).split('\n').at(-1)
    ok(stored === 'de|audiobook|Burrow Cinema: admin|burrow-cinema', `Shelfarr stores language, type and who asked (${stored})`)
    const aliceBook = { workId: 'ol:OL1000002W', title: "Alice's Adventures in Wonderland", author: 'Lewis Carroll', year: 1865 }
    const alice = await api('POST', 'Audiobooks/requests', { ...aliceBook, language: 'en' })
    ok(alice.status === 201 && alice.data.mine && alice.data.status === 'pending', 'the user requests one')
    const again = await api('POST', 'Audiobooks/requests', { ...effiBook, language: 'de' })
    ok(again.status === 409 && again.data.message === 'Dieses Hörbuch hat schon jemand angefragt', 'the same book in the same language is refused')
    const other = await api('POST', 'Audiobooks/requests', { ...effiBook, language: 'en' })
    ok(other.status === 201 && other.data.language === 'en', `in another language Shelfarr takes it (${other.status})`)
    const mine = await api('GET', 'Audiobooks/requests')
    ok(mine.data.length === 2 && mine.data.every((r) => r.mine && r.status === 'pending'), 'a user lists only own requests, with the state from Shelfarr')
    ok((await api('GET', 'Audiobooks/requests?all=true')).data.length === 2, 'also when asking for all')
    ok((await api('GET', 'Audiobooks/requests?all=true', undefined, admin)).data.length === 3, 'the admin may see all')
    const effiId = effi.data.id
    ok((await api('GET', `Audiobooks/requests/${effiId}`)).status === 404, 'a foreign request cannot be read')
    ok((await api('DELETE', `Audiobooks/requests/${effiId}`)).status === 404, 'nor cancelled')
    ok((await api('GET', `Audiobooks/requests/${effiId}/releases`)).status === 404 && (await api('POST', `Audiobooks/requests/${effiId}/grab`, { releaseId: 1 })).status === 404, 'nor its releases chosen')
    ok(rails(`puts Request.find(${effiId}).status`).split('\n').at(-1) === 'pending', 'it is untouched in Shelfarr')
    ok((await api('GET', `Audiobooks/requests/${alice.data.id}`)).data.title === aliceBook.title, 'the own request can be read')

    rails(`SearchResult.create!(request_id: ${alice.data.id}, guid: "g1", title: "Lewis Carroll - Alice (Hörbuch)", indexer: "Test", seeders: 3, size_bytes: 100,
      detected_language: "en", confidence_score: 80, download_url: "http://indexer.invalid/?apikey=indexer-secret")`)
    const releases = await api('GET', `Audiobooks/requests/${alice.data.id}/releases`)
    ok(releases.data[0]?.title.startsWith('Lewis Carroll') && releases.data[0].language === 'en' && !releases.text.includes('indexer-secret'), `releases from Shelfarr, without download links (${releases.text.slice(0, 160)})`)
    const missing = await api('POST', `Audiobooks/requests/${alice.data.id}/grab`, { releaseId: 999999 })
    ok(missing.status >= 400 && missing.data.message === 'Dieses Release gibt es nicht', `a release that does not exist (${missing.text})`)
    const cancelled = await api('DELETE', `Audiobooks/requests/${effiId}`, undefined, admin)
    ok(cancelled.data.status === 'cancelled' && rails(`puts Request.find(${effiId}).status`).split('\n').at(-1) === 'failed', 'the owner cancels, Shelfarr marks it failed')

    // Audiobookshelf: a root account, its key for the plugin, a library from the files.
    await waitForAbs()
    await absCall('POST', '/init', { newRoot: { username: 'root', password: ROOT_PASSWORD } })
    const root = (await absCall('POST', '/login', { username: 'root', password: ROOT_PASSWORD })).data.user
    const rootToken = root.accessToken ?? root.token
    const ABS_KEY = (await absCall('POST', '/api/api-keys', { name: 'burrow', userId: root.id, isActive: true }, rootToken)).data.apiKey.apiKey
    const library = (await absCall('POST', '/api/libraries', { name: 'Books', folders: [{ fullPath: '/books' }], mediaType: 'book' }, rootToken)).data
    await absCall('POST', `/api/libraries/${library.id}/scan`, undefined, rootToken)
    for (let i = 0; i < 60 && (await absCall('GET', `/api/libraries/${library.id}/items`, undefined, rootToken)).data.total < 2; i++) await wait(500)
    const taken = (await absCall('POST', '/api/users', { username: 'user', password: 'other-pw', type: 'user', isActive: true }, rootToken)).data.user

    ok((await api('GET', 'Audiobooks/items')).status === 503, 'Audiobookshelf is not set up yet')
    ok((await api('PUT', 'Audiobooks/audiobookshelf', { url: inside(), apiKey: ABS_KEY })).status === 403, 'a user cannot connect Audiobookshelf')
    const notAbs = await api('PUT', 'Audiobooks/audiobookshelf', { url: SHELFARR, apiKey: ABS_KEY }, admin)
    ok(notAbs.status >= 400 && notAbs.data.message === 'Unter dieser Adresse läuft kein Audiobookshelf', `Shelfarr is not taken for Audiobookshelf (${notAbs.text})`)
    ok((await api('PUT', 'Audiobooks/audiobookshelf', { url: inside(), apiKey: 'wrong' }, admin)).status >= 400, 'a wrong key is refused')
    const connected = await api('PUT', 'Audiobooks/audiobookshelf', { url: inside(), apiKey: ABS_KEY }, admin)
    ok(connected.status === 200 && connected.data.version, `the admin connects Audiobookshelf (${connected.text})`)

    // Accounts: created on first use, never the one that already has the name.
    const [first, second] = await Promise.all([api('GET', 'Audiobooks/libraries'), api('GET', 'Audiobooks/continue')])
    ok(first.status === 200 && second.status === 200 && first.data.length === 1, `two first calls at once (${first.status} ${second.status})`)
    const accounts = async () => (await api('GET', 'Audiobooks/accounts', undefined, admin)).data.accounts[id]
    const own = await accounts()
    ok(own && own.id !== taken.id && own.username === 'user-burrow' && !own.linked && own.own === own.id, `the existing account "user" is not linked (${JSON.stringify(own)})`)
    const absUsers = (await absCall('GET', '/api/users', undefined, rootToken)).data.users
    ok(absUsers.filter((u) => u.username.startsWith('user')).length === 2, 'and only one account was created')
    const created = absUsers.find((u) => u.id === own.id)
    ok(created.type === 'user' && !created.permissions.upload && !created.permissions.delete && !created.permissions.update, 'a plain account without upload or delete')
    ok((await api('GET', 'Audiobooks/accounts')).status === 403, 'a user cannot see accounts')

    // Library
    const items = await api('GET', 'Audiobooks/items?limit=1&sort=title')
    ok(items.data.total === 2 && items.data.items.length === 1 && items.data.items[0].title.startsWith('Alice'), `books with paging (${items.text.slice(0, 120)})`)
    const big = await api('GET', 'Audiobooks/items?limit=1000')
    ok(big.status === 400 || big.data.limit <= 100, 'the page size has a limit')
    const kafka = (await api('GET', 'Audiobooks/items/search?q=kafka')).data[0]
    ok(kafka?.title === 'Die Verwandlung' && kafka.language === 'de', 'search in the library, also by author')
    const detail = await api('GET', `Audiobooks/items/${kafka.id}`)
    ok(detail.data.authors[0] === 'Franz Kafka' && detail.data.narrators[0] === 'Erfundene Stimme' && detail.data.duration > 50, `details (${detail.text.slice(0, 160)})`)
    ok(detail.data.tracks?.length === 3 && detail.data.tracks[1].startOffset > 19 && detail.data.tracks[2].duration > 19, `details list the tracks (${JSON.stringify(detail.data.tracks)})`)
    ok((await api('GET', 'Audiobooks/items/..%2F..%2Fapi%2Fusers')).status >= 400 && (await api('GET', 'Audiobooks/items/a%20b')).status >= 400, 'ids are checked')
    const cover = await fetch(`${base()}${kafka.cover}`)
    ok(cover.status === 200 && cover.headers.get('content-type').startsWith('image/'), `the cover loads without a login (${cover.status})`)
    ok((await fetch(`${base()}${kafka.cover.replace(/\/[^/]+$/, '/forged')}`)).status >= 400, 'but not with a forged signature')

    // Requests that finished link to the book with the same title, author and language.
    rails(`Request.find(${alice.data.id}).update_columns(status: Request.statuses[:completed])`)
    const aliceItem = (await api('GET', 'Audiobooks/items/search?q=alice')).data[0]
    const done = await api('GET', `Audiobooks/requests/${alice.data.id}`)
    ok(done.data.status === 'completed' && done.data.itemId === aliceItem.id, 'a finished request links to its book')
    const late = await api('DELETE', `Audiobooks/requests/${alice.data.id}`)
    ok(late.status >= 400 && late.data.message === 'Die Anfrage lässt sich nicht mehr abbrechen', `a finished request cannot be cancelled (${late.text})`)
    const inLibrary = await api('POST', 'Audiobooks/requests', { workId: 'ol:OL1000003W', title: 'Die Verwandlung', author: 'Franz Kafka', language: 'de' })
    ok(inLibrary.status === 409 && inLibrary.data.message === 'Das Hörbuch ist schon in der Bibliothek', 'a book in the library is not requested again')

    // Playback: two Jellyfin users, each with own progress.
    const play = await api('POST', `Audiobooks/items/${kafka.id}/play`)
    const tracks = play.data.tracks
    ok(play.status === 200 && tracks.length === 3 && tracks[1].startOffset > 0 && tracks[0].url.startsWith('/BurrowCinema/Audiobooks/stream/'), `playback starts (${play.text.slice(0, 160)})`)
    const range = await fetch(`${base()}${tracks[1].url}`, { headers: { Range: 'bytes=0-99' } })
    ok(range.status === 206 && range.headers.get('content-range')?.startsWith('bytes 0-99/') && (await range.arrayBuffer()).byteLength === 100, `a range of a track (${range.status} ${range.headers.get('content-range')})`)
    ok((await fetch(`${base()}${tracks[0].url.replace(/stream\/[^/]+/, 'stream/guessed')}`)).status === 404, 'a guessed playback id streams nothing')
    ok((await fetch(`${base()}${tracks[0].url.replace(/\/\d+$/, '/7')}`)).status === 404, 'nor a track that does not exist')
    ok((await api('POST', `Audiobooks/sessions/${play.data.id}/sync`, { currentTime: 12, timeListened: 5 })).status === 204, 'the position is synced')
    const theirs = await api('POST', `Audiobooks/items/${kafka.id}/play`, undefined, admin)
    ok(theirs.data.currentTime === 0, 'another user starts at the beginning')
    ok((await api('POST', `Audiobooks/sessions/${theirs.data.id}/sync`, { currentTime: 3, timeListened: 3 }, admin)).status === 204, 'and syncs their own')
    ok((await api('POST', `Audiobooks/sessions/${theirs.data.id}/sync`, { currentTime: 9, timeListened: 1 })).status === 404, 'nobody uses a foreign playback')

    // After a restart Audiobookshelf has no sessions. Ranges and a sync at once open it again exactly once.
    docker('restart', abs)
    await waitForAbs()
    const reopened = () => docker('logs', name).split(REOPENED).length - 1
    const before = reopened()
    const burst = await Promise.all([
      ...[0, 1, 2, 0].map((t, i) => fetch(`${base()}${tracks[t].url}`, { headers: { Range: `bytes=${i * 10}-${i * 10 + 9}` } }).then((res) => res.status)),
      api('POST', `Audiobooks/sessions/${play.data.id}/sync`, { currentTime: 20, timeListened: 8 }).then((res) => res.status),
    ])
    ok(burst.join() === '206,206,206,206,204', `after a restart parallel calls go on (${burst.join()})`)
    ok(reopened() - before === 1, `the session was opened again once (${reopened() - before})`)
    ok((await fetch(`${base()}${tracks[2].url}`, { headers: { Range: 'bytes=10-19' } })).status === 206 && reopened() - before === 1, 'and the stored session is the live one')
    ok((await api('POST', `Audiobooks/sessions/${play.data.id}/close`, { currentTime: 21, timeListened: 1 })).status === 204, 'playback ends')
    ok((await fetch(`${base()}${tracks[0].url}`)).status === 404, 'its streams end with it')
    const after = (await api('GET', `Audiobooks/items/${kafka.id}`)).data.progress
    const adminSees = (await api('GET', `Audiobooks/items/${kafka.id}`, undefined, admin)).data.progress
    ok(Math.round(after?.currentTime) === 21 && Math.round(adminSees?.currentTime) === 3, `each user keeps their own progress (${after?.currentTime} and ${adminSees?.currentTime})`)
    ok((await api('GET', 'Audiobooks/continue')).data.some((b) => b.id === kafka.id), 'continue listening')
    await api('PUT', `Audiobooks/items/${kafka.id}/progress`, { finished: true })
    ok((await api('GET', `Audiobooks/items/${kafka.id}`)).data.progress.isFinished, 'a book can be marked finished')
    await api('PUT', `Audiobooks/items/${kafka.id}/progress`, { finished: false })
    ok(!(await api('GET', `Audiobooks/items/${kafka.id}`)).data.progress?.isFinished, 'and unfinished')

    // Broken accounts: a revoked key is replaced, a deleted account is created again, never someone else's.
    const keys = (await absCall('GET', '/api/api-keys', undefined, rootToken)).data.apiKeys
    for (const key of keys.filter((k) => k.userId === own.id)) await absCall('DELETE', `/api/api-keys/${key.id}`, undefined, rootToken)
    ok((await api('GET', `Audiobooks/items/${kafka.id}`)).status === 200, 'a revoked key is replaced')
    await absCall('DELETE', `/api/users/${own.id}`, undefined, rootToken)
    ok((await api('GET', 'Audiobooks/continue')).status === 200, 'a deleted account is created again')
    const renewed = await accounts()
    ok(renewed.id !== own.id && renewed.id !== taken.id && renewed.own === renewed.id, 'as a new account, not the one with the name')

    // Linking by mistake and back: the own account and its progress return.
    await api('PUT', `Audiobooks/items/${kafka.id}/progress`, { currentTime: 33 })
    ok((await api('PUT', `Audiobooks/accounts/${userId}`, { absUserId: root.id }, admin)).status >= 400, 'root is never linked')
    ok((await api('PUT', `Audiobooks/accounts/${userId}`, { absUserId: taken.id })).status === 403, 'a user cannot link')
    ok((await api('PUT', `Audiobooks/accounts/${userId}`, { absUserId: taken.id }, admin)).status === 204, 'the admin links the existing account')
    const linked = await accounts()
    ok(linked.id === taken.id && linked.linked && linked.own === renewed.id, 'linked, the own account is remembered')
    ok((await api('GET', `Audiobooks/items/${kafka.id}`)).data.progress === null, 'now the progress of that account counts')
    ok((await api('DELETE', `Audiobooks/accounts/${userId}`, undefined, admin)).status === 204, 'the link is removed')
    const back = await accounts()
    ok(back.id === renewed.id && !back.linked, `back on the same own account (${back.id === renewed.id})`)
    ok(Math.round((await api('GET', `Audiobooks/items/${kafka.id}`)).data.progress?.currentTime) === 33, 'with its progress')
    const still = (await absCall('GET', '/api/users', undefined, rootToken)).data.users.map((u) => u.id)
    ok(still.includes(taken.id) && still.includes(renewed.id), 'and no account was deleted')

    // Accounts belong to one Audiobookshelf address. Another address starts fresh, going back finds the old mapping.
    const ALT = `http://${port(abs, HOST)}`
    ok((await api('PUT', 'Audiobooks/audiobookshelf', { url: ALT, apiKey: ABS_KEY }, admin)).status === 200, 'the admin enters another address')
    ok((await api('GET', `Audiobooks/items/${kafka.id}`)).data.progress === null, 'there the user has a new account')
    const elsewhere = await accounts()
    ok(elsewhere.id !== renewed.id && elsewhere.id !== taken.id, `which is not the old one (${elsewhere.username})`)
    ok((await api('PUT', 'Audiobooks/audiobookshelf', { url: inside(), apiKey: ABS_KEY }, admin)).status === 200, 'and goes back')
    ok((await accounts()).id === renewed.id && Math.round((await api('GET', `Audiobooks/items/${kafka.id}`)).data.progress?.currentTime) === 33, 'the old account and its progress are there again')

    // Known recordings come from Audible through Audiobookshelf's metadata search: only reported, it is outside.
    const editions = await api('GET', `Audiobooks/editions?title=${encodeURIComponent('Die Verwandlung')}&author=${encodeURIComponent('Franz Kafka')}&language=de`)
    ok(editions.status === 200 && Array.isArray(editions.data), `known recordings answer (${editions.status})`)
    note(`known recordings (outside metadata, not checked): ${editions.data.length} ${editions.data.every((r) => r.author?.includes('Kafka')) ? 'all by the author' : 'OTHER AUTHORS'}`)
    const noAuthor = await api('GET', 'Audiobooks/editions?title=Die%20Verwandlung&language=de')
    const noShop = await api('GET', 'Audiobooks/editions?title=Die%20Verwandlung&author=Franz%20Kafka&language=cs')
    ok(noAuthor.data.length === 0 && noShop.data.length === 0, 'none without an author or an Audible shop for the language')

    // Files gone: marked, not playable, and no longer "in the library" for requests.
    docker('exec', abs, 'rm', '-rf', "/books/Lewis Carroll/Alice's Adventures in Wonderland")
    await absCall('POST', `/api/libraries/${library.id}/scan`, undefined, rootToken)
    let lost
    for (let i = 0; i < 60 && !lost?.missing; i++) {
      lost = (await api('GET', `Audiobooks/items/${aliceItem.id}`)).data
      if (!lost?.missing) await wait(500)
    }
    ok(lost?.missing === true, `a book without files is marked (${JSON.stringify(lost?.missing)})`)
    const listed = (await api('GET', 'Audiobooks/items?limit=100')).data.items.find((b) => b.id === aliceItem.id)
    ok(listed?.missing === true, 'also in the list')
    const unplayable = await api('POST', `Audiobooks/items/${aliceItem.id}/play`)
    ok(unplayable.status === 409 && unplayable.data.message === 'Die Dateien dieses Hörbuchs fehlen auf dem Server', `and does not start (${unplayable.text})`)
    rails(`Request.find(${alice.data.id}).book.update_columns(file_path: "/audiobooks/alice")`)
    const requestAgain = await api('POST', 'Audiobooks/requests', { ...aliceBook, workId: 'ol:OL1000009W', language: 'en' })
    ok(!['Das Hörbuch ist schon in der Bibliothek', 'Du hast dieses Hörbuch schon angefragt'].includes(requestAgain.data.message), `the plugin lets it be requested again (${requestAgain.status})`)
    note(`Shelfarr on requesting it again: ${requestAgain.status} ${requestAgain.data.message ?? requestAgain.data.status}`)

    // Deleting: only with Jellyfin's right to delete media, for everybody, with the files, playbacks end.
    // The Radarr tests before gave the user the right, it is taken away first.
    const policy = (await call('GET', `/Users/${userId}`, undefined, admin)).data.Policy
    await call('POST', `/Users/${userId}/Policy`, { ...policy, EnableContentDeletion: false }, admin)
    ok(!(await api('GET', `Audiobooks/items/${kafka.id}`)).data.canDelete, 'without the right no delete')
    ok((await api('DELETE', `Audiobooks/items/${kafka.id}`)).status === 403, 'and the plugin refuses it (403)')
    const granted = await call('POST', `/Users/${userId}/Policy`, { ...policy, EnableContentDeletion: true }, admin)
    ok(granted.status === 204 && (await api('GET', `Audiobooks/items/${kafka.id}`)).data.canDelete === true, `with the right it may (${granted.status})`)
    ok((await api('DELETE', 'Audiobooks/items/unknown-book')).status === 404, 'an unknown book is 404')
    const running = await api('POST', `Audiobooks/items/${kafka.id}/play`, undefined, admin)
    ok(running.status === 200 && (await fetch(`${base()}${running.data.tracks[0].url}`, { headers: { Range: 'bytes=0-9' } })).status === 206, 'someone else listens to it')
    const removed = await api('DELETE', `Audiobooks/items/${kafka.id}`)
    ok(removed.status === 204, `the user deletes it (${removed.status} ${removed.text})`)
    ok((await fetch(`${base()}${running.data.tracks[0].url}`, { headers: { Range: 'bytes=0-9' } })).status === 404, 'the running playback ends')
    ok((await api('GET', `Audiobooks/items/${kafka.id}`, undefined, admin)).status === 404, 'it is gone for everybody')
    ok(docker('exec', abs, 'sh', '-c', 'find /books -name "*.wav" -path "*Verwandlung*" | wc -l') === '0', 'with its files')
    const lostRemoved = await api('DELETE', `Audiobooks/items/${aliceItem.id}`)
    ok(lostRemoved.status === 204, `a book without files can be removed too (${lostRemoved.status})`)
    ok(!(await api('GET', `Audiobooks/requests/${alice.data.id}`)).data.itemId, 'its request points to nothing any more')

    // Keys and passwords never leave the server.
    const logs = docker('logs', name) + docker('logs', abs) + docker('logs', shelfarr)
    const leaks = [ABS_KEY, full, readOnly, noUser, ROOT_PASSWORD, 'indexer-secret'].filter((secret) => answers.some((text) => text.includes(secret)) || logs.includes(secret))
    ok(leaks.length === 0, `no key in answers or logs (${leaks.length})`)

    ok((await api('DELETE', 'Audiobooks/audiobookshelf')).status === 403, 'a user cannot disconnect')
    ok((await api('DELETE', 'Audiobooks/audiobookshelf', undefined, admin)).status === 204 && (await api('DELETE', 'Audiobooks/shelfarr', undefined, admin)).status === 204, 'the admin can')
    ok(!(await api('GET', 'Arr')).data.audiobookshelf, 'and it is off')
  } catch (error) {
    const tail = (container) => { try { return docker('logs', '--tail', '30', container) } catch { return '' } }
    ok(false, `${error.stack}\n${tail(abs)}\n${tail(shelfarr)}`)
  } finally {
    for (const container of [abs, shelfarr]) try { docker('rm', '-f', '-v', container) } catch {}
    rmSync(files, { recursive: true, force: true })
  }
}
