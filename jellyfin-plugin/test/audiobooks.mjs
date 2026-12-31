/**
 * Audiobooks: a real Audiobookshelf in Docker for the library, accounts and playback; Shelfarr as a small fake that
 * answers like its API (/api/v1, Bearer token with scopes), because a real one needs Rails setup and indexers.
 */
import { createServer } from 'node:http'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const ABS_IMAGE = 'ghcr.io/advplyr/audiobookshelf:3.0.1'
const SHELFARR_TOKEN = 'shelfarr-marker-7f3a'
const READ_ONLY_TOKEN = 'shelfarr-read-only-9c1d'
const ROOT_PASSWORD = 'root-marker-pw-4e2b'
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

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
function books() {
  const dir = mkdtempSync(join(tmpdir(), 'burrow-books-'))
  const add = (author, title, language, tracks) => {
    const folder = join(dir, author, title)
    mkdirSync(folder, { recursive: true })
    tracks.forEach((hz, i) => writeFileSync(join(folder, `${String(i + 1).padStart(2, '0')} - Teil ${i + 1}.wav`), tone(20, hz)))
    writeFileSync(join(folder, 'cover.png'), PNG)
    writeFileSync(join(folder, 'metadata.json'), JSON.stringify({ title, authors: [author], narrators: ['Erfundene Stimme'], language, description: 'Gemeinfrei.', tags: [], chapters: [], series: [], genres: [] }))
  }
  add('Franz Kafka', 'Die Verwandlung', 'de', [330, 440, 550])
  add('Lewis Carroll', "Alice's Adventures in Wonderland", 'en', [440])
  return dir
}

/** Shelfarr's API as far as the plugin uses it. */
function shelfarrFake() {
  const requests = []
  const seen = []
  const scopes = { [SHELFARR_TOKEN]: ['search:read', 'requests:read', 'requests:write'], [READ_ONLY_TOKEN]: ['search:read', 'requests:read'] }
  const works = [
    { work_id: 'ol:OL1W', title: 'Die Verwandlung', author: 'Franz Kafka', year: 1915, available_book_types: ['audiobook', 'ebook'] },
    { work_id: 'ol:OL2W', title: "Alice's Adventures in Wonderland", author: 'Lewis Carroll', year: 1865, available_book_types: ['audiobook'] },
    { work_id: 'ol:OL3W', title: 'Effi Briest', author: 'Theodor Fontane', year: 1896, available_book_types: ['audiobook'] },
    { work_id: 'ol:OL4W', title: 'Nur ein Buch', author: 'Niemand', year: 1900, available_book_types: ['ebook'] },
  ]
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://fake')
    let body = ''
    for await (const chunk of req) body += chunk
    const send = (data, status = 200) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data))
    const granted = scopes[(req.headers.authorization ?? '').replace('Bearer ', '')]
    seen.push({ method: req.method, path: url.pathname, query: url.search, authorization: req.headers.authorization, body: body && JSON.parse(body) })
    if (!granted) return send({ error: 'Unauthorized' }, 401)
    const need = (scope) => granted.includes(scope) || (send({ error: `Missing scope: ${scope}` }, 403), false)
    const path = url.pathname.replace('/api/v1/', '')
    const [, id, action] = /^requests\/(\d+)(?:\/(\w+))?$/.exec(path) ?? []
    const request = id && requests.find((r) => r.id === Number(id))
    if (path === 'search') return need('search:read') && send({ results: works.filter((w) => w.title.toLowerCase().includes(url.searchParams.get('q').toLowerCase())) })
    if (path === 'requests' && req.method === 'GET') return need('requests:read') && send({ requests })
    if (path === 'requests' && req.method === 'POST') {
      if (!need('requests:write')) return
      const made = { ...JSON.parse(body), id: requests.length + 1, status: 'pending', attention_needed: false }
      requests.push(made)
      return send({ requests: [made] }, 201)
    }
    if (req.method === 'DELETE' && !need('requests:write')) return
    if (!request) return send({ error: 'Not found' }, 404)
    if (req.method === 'DELETE') return send(Object.assign(request, { status: 'failed' }))
    if (action === 'search_results') return send({ search_results: [{ id: 5, title: 'Release', indexer: 'X', seeders: 3, size_bytes: 100, detected_language: 'de', confidence_score: 80, status: 'pending', downloadable: true, blocklisted: false, download_url: 'http://indexer/?apikey=indexer-secret' }] })
    if (action === 'grab') return send(Object.assign(request, { status: 'downloading' }))
    return send(request)
  }).listen(0, '0.0.0.0')
  return { server, requests, seen }
}

export async function checkAudiobooks({ base, call, ok, docker, name, admin, user, userId, HOST }) {
  const answers = []
  const api = async (method, path, body, token = user) => {
    const res = await call(method, `/BurrowCinema/${path}`, body, token)
    answers.push(res.text)
    return res
  }
  const abs = `${name}-abs`
  const shelfarr = shelfarrFake()
  await new Promise((resolve) => shelfarr.server.once('listening', resolve))
  const SHELFARR = `http://${HOST}:${shelfarr.server.address().port}`

  try {
    docker('run', '-d', '--name', abs, '-p', '127.0.0.1::80', ABS_IMAGE)
    docker('cp', `${books()}/.`, `${abs}:/books`)
    const outside = () => `http://${docker('port', abs, '80').split('\n')[0]}`
    const inside = () => `http://${docker('inspect', '-f', '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}', abs)}:80`
    const absCall = async (method, path, body, token) => {
      const res = await fetch(outside() + path, { method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) })
      const text = await res.text()
      try { return { status: res.status, data: JSON.parse(text) } } catch { return { status: res.status, data: text } }
    }
    const waitForAbs = async () => {
      for (let i = 0; i < 120; i++) {
        if ((await absCall('GET', '/status').catch(() => ({}))).data?.app === 'audiobookshelf') return
        await wait(500)
      }
      throw new Error(`Audiobookshelf did not start\n${docker('logs', '--tail', '40', abs)}`)
    }

    // Requests first, while Audiobookshelf is not set up yet: one for a book that will be in the library.
    ok((await api('GET', 'Audiobooks/search?q=kafka')).status === 503, 'Shelfarr is not set up yet')
    ok((await api('PUT', 'Audiobooks/shelfarr', { url: SHELFARR, apiKey: SHELFARR_TOKEN })).status === 403, 'a user cannot connect Shelfarr')
    const wrongToken = await api('PUT', 'Audiobooks/shelfarr', { url: SHELFARR, apiKey: 'wrong' }, admin)
    ok(wrongToken.status >= 400 && wrongToken.data.message === 'Der Shelfarr Token ist ungültig', `a wrong Shelfarr token is refused (${wrongToken.text})`)
    const readOnly = await api('PUT', 'Audiobooks/shelfarr', { url: SHELFARR, apiKey: READ_ONLY_TOKEN }, admin)
    ok(readOnly.status >= 400 && readOnly.data.message === 'Dem Shelfarr Token fehlt das Recht requests:write', `a token without requests:write is refused (${readOnly.text})`)
    ok((await api('PUT', 'Audiobooks/shelfarr', { url: SHELFARR, apiKey: SHELFARR_TOKEN }, admin)).status < 300, 'the admin connects Shelfarr')
    const status = await api('GET', 'Arr')
    ok(status.data.shelfarr && !status.data.shelfarr.url && !status.data.audiobookshelf, `status for a user (${status.text})`)
    ok((await api('GET', 'Arr', undefined, admin)).data.shelfarr.url === SHELFARR, 'the admin sees the address')

    const found = await api('GET', 'Audiobooks/search?q=e')
    ok(found.data.length === 3 && !found.text.includes('Nur ein Buch'), `search finds audiobooks only (${found.data.length})`)
    ok((await api('POST', 'Audiobooks/requests', { workId: 'ol:OL3W', title: 'Effi Briest', author: 'Theodor Fontane' })).status === 400, 'a request needs a language')
    ok((await api('POST', 'Audiobooks/requests', { workId: 'ol:OL3W', title: 'Effi Briest', language: 'xx' })).status === 400, 'a known language')
    ok((await api('POST', 'Audiobooks/requests', { workId: '../x', title: 'Effi Briest', language: 'de' })).status === 400, 'and a clean work id')
    const effi = await api('POST', 'Audiobooks/requests', { workId: 'ol:OL3W', title: 'Effi Briest', author: 'Theodor Fontane', language: 'de' }, admin)
    const sent = shelfarr.seen.at(-1)
    ok(effi.status === 201 && sent.body.book_type === 'audiobook' && sent.body.language === 'de' && sent.body.notes.includes('admin'), `the admin requests a book (${effi.text})`)
    const alice = await api('POST', 'Audiobooks/requests', { workId: 'ol:OL2W', title: "Alice's Adventures in Wonderland", author: 'Lewis Carroll', language: 'en' })
    ok(alice.status === 201 && alice.data.mine && alice.data.status === 'pending', 'the user requests one')
    const again = await api('POST', 'Audiobooks/requests', { workId: 'ol:OL3W', title: 'Effi Briest', author: 'Theodor Fontane', language: 'de' })
    ok(again.status === 409 && again.data.message === 'Dieses Hörbuch hat schon jemand angefragt', 'the same book in the same language is refused')
    ok((await api('POST', 'Audiobooks/requests', { workId: 'ol:OL3W', title: 'Effi Briest', author: 'Theodor Fontane', language: 'en' })).status === 201, 'in another language it is fine')
    const mine = await api('GET', 'Audiobooks/requests')
    ok(mine.data.length === 2 && mine.data.every((r) => r.mine), 'a user lists only own requests')
    ok((await api('GET', 'Audiobooks/requests?all=true')).data.length === 2, 'also when asking for all')
    ok((await api('GET', 'Audiobooks/requests?all=true', undefined, admin)).data.length === 3, 'the admin may see all')
    const effiId = effi.data.id
    ok((await api('GET', `Audiobooks/requests/${effiId}`)).status === 404, 'a foreign request cannot be read')
    ok((await api('DELETE', `Audiobooks/requests/${effiId}`)).status === 404 && shelfarr.requests[effiId - 1].status === 'pending', 'nor cancelled')
    ok((await api('GET', `Audiobooks/requests/${effiId}/releases`)).status === 404 && (await api('POST', `Audiobooks/requests/${effiId}/grab`, { releaseId: 5 })).status === 404, 'nor its releases chosen')
    const search = (await api('GET', 'Audiobooks/search?q=effi')).data[0]
    ok(search.requests.some((r) => !r.mine && r.id == null && r.language === 'de'), 'search shows foreign requests without their id')
    const releases = await api('GET', `Audiobooks/requests/${alice.data.id}/releases`)
    ok(releases.data[0]?.id === 5 && !releases.text.includes('indexer-secret'), 'releases come without download links')
    ok((await api('POST', `Audiobooks/requests/${alice.data.id}/grab`, { releaseId: 5 })).data.status === 'downloading', 'a release can be chosen')
    const cancelled = await api('DELETE', `Audiobooks/requests/${effiId}`, undefined, admin)
    ok(cancelled.data.status === 'cancelled', 'the owner cancels')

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
    const accounts = await api('GET', 'Audiobooks/accounts', undefined, admin)
    const own = accounts.data.accounts[userId.replace(/-/g, '')]
    ok(own && own.id !== taken.id && own.username === 'user-burrow' && !own.linked, `the existing account "user" is not linked (${JSON.stringify(own)})`)
    const absUsers = (await absCall('GET', '/api/users', undefined, rootToken)).data.users
    ok(absUsers.filter((u) => u.username.startsWith('user')).length === 2, 'and only one account was created')
    const created = absUsers.find((u) => u.id === own.id)
    ok(created.type === 'user' && !created.permissions.upload && !created.permissions.delete && !created.permissions.update, 'a plain account without upload or delete')
    ok((await api('GET', 'Audiobooks/accounts')).status === 403, 'a user cannot see accounts')

    // Library
    const items = await api('GET', 'Audiobooks/items?limit=1&sort=title')
    ok(items.data.total === 2 && items.data.items.length === 1 && items.data.items[0].title.startsWith('Alice'), `books with paging (${items.text.slice(0, 120)})`)
    ok((await api('GET', 'Audiobooks/items?limit=1000')).status === 400 || (await api('GET', 'Audiobooks/items?limit=1000')).data.limit <= 100, 'the page size has a limit')
    const kafka = (await api('GET', 'Audiobooks/items/search?q=kafka')).data[0]
    ok(kafka?.title === 'Die Verwandlung' && kafka.language === 'de', 'search in the library')
    const detail = await api('GET', `Audiobooks/items/${kafka.id}`)
    ok(detail.data.authors[0] === 'Franz Kafka' && detail.data.narrators[0] === 'Erfundene Stimme' && detail.data.duration > 50, `details (${detail.text.slice(0, 160)})`)
    ok((await api('GET', 'Audiobooks/items/..%2F..%2Fapi%2Fusers')).status >= 400 && (await api('GET', 'Audiobooks/items/a%20b')).status >= 400, 'ids are checked')
    const cover = await fetch(`${base()}${kafka.cover}`)
    ok(cover.status === 200 && cover.headers.get('content-type').startsWith('image/'), `the cover loads without a login (${cover.status})`)
    ok((await fetch(`${base()}${kafka.cover.replace(/\/[^/]+$/, '/forged')}`)).status >= 400, 'but not with a forged signature')

    // Requests that finished link to the book with the same title, author and language.
    shelfarr.requests[alice.data.id - 1].status = 'completed'
    const aliceItem = (await api('GET', 'Audiobooks/items/search?q=alice')).data[0]
    ok((await api('GET', `Audiobooks/requests/${alice.data.id}`)).data.itemId === aliceItem.id, 'a finished request links to its book')
    const inLibrary = await api('POST', 'Audiobooks/requests', { workId: 'ol:OL1W', title: 'Die Verwandlung', author: 'Franz Kafka', language: 'de' })
    ok(inLibrary.status === 409 && inLibrary.data.message === 'Das Hörbuch ist schon in der Bibliothek', 'a book in the library is not requested again')

    // Playback: two Jellyfin users, each with own progress.
    const play = await api('POST', `Audiobooks/items/${kafka.id}/play`)
    const tracks = play.data.tracks
    ok(play.status === 200 && tracks.length === 3 && tracks[1].startOffset > 0 && tracks[0].url.startsWith('/BurrowCinema/Audiobooks/stream/'), `playback starts (${play.text.slice(0, 160)})`)
    const range = await fetch(`${base()}${tracks[1].url}`, { headers: { Range: 'bytes=0-99' } })
    ok(range.status === 206 && range.headers.get('content-range')?.startsWith('bytes 0-99/') && (await range.arrayBuffer()).byteLength === 100, `a range of a track (${range.status} ${range.headers.get('content-range')})`)
    ok((await fetch(`${base()}${tracks[0].url.replace(/stream\/[^/]+/, 'stream/guessed')}`)).status === 404, 'a guessed playback id streams nothing')
    ok((await fetch(`${base()}${tracks[0].url.replace(/\/\d+$/, '/7')}`)).status >= 400, 'nor a track that does not exist')
    ok((await api('POST', `Audiobooks/sessions/${play.data.id}/sync`, { currentTime: 12, timeListened: 5 })).status === 204, 'the position is synced')
    const theirs = await api('POST', `Audiobooks/items/${kafka.id}/play`, undefined, admin)
    ok(theirs.data.currentTime === 0, 'another user starts at the beginning')
    ok((await api('POST', `Audiobooks/sessions/${theirs.data.id}/sync`, { currentTime: 3, timeListened: 3 }, admin)).status === 204, 'and syncs their own')
    ok((await api('POST', `Audiobooks/sessions/${theirs.data.id}/sync`, { currentTime: 9, timeListened: 1 })).status === 404, 'nobody uses a foreign playback')

    docker('restart', abs)
    await waitForAbs()
    ok((await api('POST', `Audiobooks/sessions/${play.data.id}/sync`, { currentTime: 20, timeListened: 8 })).status === 204, 'after Audiobookshelf lost its sessions the playback goes on')
    ok((await fetch(`${base()}${tracks[2].url}`, { headers: { Range: 'bytes=10-19' } })).status === 206, 'and streams')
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
    const renewed = (await api('GET', 'Audiobooks/accounts', undefined, admin)).data.accounts[userId.replace(/-/g, '')]
    ok(renewed.id !== own.id && renewed.id !== taken.id, 'as a new account, not the one with the name')

    // The admin links the existing account by hand; nothing gets deleted.
    ok((await api('PUT', `Audiobooks/accounts/${userId}`, { absUserId: root.id }, admin)).status >= 400, 'root is never linked')
    ok((await api('PUT', `Audiobooks/accounts/${userId}`, { absUserId: taken.id })).status === 403, 'a user cannot link')
    ok((await api('PUT', `Audiobooks/accounts/${userId}`, { absUserId: taken.id }, admin)).status < 300, 'the admin links the existing account')
    const linked = (await api('GET', 'Audiobooks/accounts', undefined, admin)).data.accounts[userId.replace(/-/g, '')]
    ok(linked.id === taken.id && linked.linked, 'linked')
    ok((await api('GET', `Audiobooks/items/${kafka.id}`)).data.progress === null, 'now the progress of that account counts')
    ok((await api('DELETE', `Audiobooks/accounts/${userId}`, undefined, admin)).status < 300, 'the link is removed')
    const still = (await absCall('GET', '/api/users', undefined, rootToken)).data.users.map((u) => u.id)
    ok(still.includes(taken.id) && still.includes(renewed.id), 'and no account was deleted')

    // Keys and passwords never leave the server.
    const logs = docker('logs', name) + docker('logs', abs)
    const leaks = [ABS_KEY, SHELFARR_TOKEN, ROOT_PASSWORD, 'indexer-secret'].filter((secret) => answers.some((text) => text.includes(secret)) || logs.includes(secret))
    ok(leaks.length === 0, `no key in answers or logs (${leaks.length})`)
    ok(shelfarr.seen.every((r) => !r.query.includes(SHELFARR_TOKEN)), 'the Shelfarr token goes into the header only')

    ok((await api('DELETE', 'Audiobooks/audiobookshelf')).status === 403, 'a user cannot disconnect')
    ok((await api('DELETE', 'Audiobooks/audiobookshelf', undefined, admin)).status === 204 && (await api('DELETE', 'Audiobooks/shelfarr', undefined, admin)).status === 204, 'the admin can')
    ok(!(await api('GET', 'Arr')).data.audiobookshelf, 'and it is off')
  } catch (error) {
    ok(false, `${error.stack}\n${(() => { try { return docker('logs', '--tail', '30', abs) } catch { return '' } })()}`)
  } finally {
    try { docker('rm', '-f', '-v', abs) } catch {}
    shelfarr.server.close()
  }
}
