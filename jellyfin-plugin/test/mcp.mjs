import { createHash, randomBytes } from 'node:crypto'

/** Claude's way in: discovery, registration, login with the Jellyfin account, then the tools. */
export async function checkMcp({ base, call, ok, docker, name, admin, seen, FAKE, KEY }) {
  await addLibrary({ call, docker, name, admin })
  const BASE = `${base()}/BurrowCinema`
  const json = (url, options) => fetch(url, options).then((res) => res.json())
  const post = (url, body, headers) => fetch(url, { method: 'POST', redirect: 'manual', headers, body: new URLSearchParams(body) })
  const register = (body) => fetch(`${BASE}/oauth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

  const closed = await fetch(`${BASE}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
  const pointer = closed.headers.get('www-authenticate')?.match(/resource_metadata="([^"]+)"/)?.[1]
  ok(closed.status === 401 && pointer?.startsWith(BASE), `MCP asks for a login (${pointer})`)
  const resource = await json(pointer)
  const metadata = await json(`${base()}/.well-known/oauth-authorization-server/BurrowCinema`)
  ok(resource.resource === `${BASE}/mcp` && resource.authorization_servers[0] === BASE && metadata.issuer === BASE, 'the metadata fits together')
  ok((await json(`${BASE}/.well-known/openid-configuration`)).token_endpoint === metadata.token_endpoint, 'also where other clients look')
  const proxied = await json(pointer, { headers: { 'X-Forwarded-Proto': 'https', 'X-Forwarded-Host': 'media.example' } })
  ok(proxied.resource === 'https://media.example/BurrowCinema/mcp', 'behind a proxy it has the public address')

  const callback = 'https://claude.ai/api/mcp/auth_callback'
  ok((await register({ redirect_uris: ['http://evil.example/cb'] })).status === 400 && (await register({ redirect_uris: ['javascript:alert(1)'] })).status === 400, 'unsafe return addresses are refused')
  const client = await (await register({ client_name: 'Claude <b>', redirect_uris: [callback] })).json()
  const verifier = randomBytes(32).toString('base64url')
  const authorize = (changes = {}) =>
    `${metadata.authorization_endpoint}?${new URLSearchParams({ response_type: 'code', client_id: client.client_id, redirect_uri: callback, state: 'xyz', code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', ...changes })}`
  ok((await fetch(authorize({ redirect_uri: 'https://evil.example' }), { redirect: 'manual' })).status === 400, 'an unknown return address gets nothing')
  ok((await fetch(authorize({ code_challenge: '' }), { redirect: 'manual' })).headers.get('location')?.includes('error=invalid_request'), 'PKCE is required')

  const openLogin = async (language = 'de') => {
    const page = await (await fetch(authorize(), { headers: { 'Accept-Language': language } })).text()
    return { page, request_id: page.match(/name="request_id" value="([^"]+)"/)?.[1] }
  }
  const { page, request_id } = await openLogin()
  ok(page.includes('Burrow Cinema verbinden') && page.includes('Claude &lt;b&gt;') && !page.includes('{{'), 'the login page')
  ok((await openLogin('en')).page.includes('Connect Burrow Cinema'), 'also in English')
  const signIn = (id, password) => post(metadata.authorization_endpoint, { request_id: id, username: 'user', password, action: 'allow' }, { 'Accept-Language': 'de' })
  const wrong = await signIn(request_id, 'nope')
  ok(wrong.status === 401 && (await wrong.text()).includes('Passwort stimmt nicht'), `a wrong password shows an error (${wrong.status})`)
  const denied = await post(metadata.authorization_endpoint, { request_id: (await openLogin()).request_id, action: 'deny' })
  ok(denied.headers.get('location')?.includes('error=access_denied'), 'the user can cancel')

  const login = await signIn(request_id, 'user-pw')
  const location = new URL(login.headers.get('location') ?? 'http://none')
  ok(login.status === 302 && location.searchParams.get('state') === 'xyz' && location.searchParams.get('iss') === BASE, 'the login returns to the client')
  const exchange = (code, code_verifier) => post(metadata.token_endpoint, { grant_type: 'authorization_code', code, client_id: client.client_id, redirect_uri: callback, code_verifier })
  const code = location.searchParams.get('code')
  ok((await exchange(code, 'wrong')).status === 400 && (await exchange(code, verifier)).status === 400, 'a wrong verifier burns the code')
  const second = await signIn((await openLogin()).request_id, 'user-pw')
  let tokens = await (await exchange(new URL(second.headers.get('location')).searchParams.get('code'), verifier)).json()
  ok(tokens.access_token && tokens.refresh_token && tokens.token_type === 'Bearer', 'the client gets its tokens')
  const refresh = () => post(metadata.token_endpoint, { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: client.client_id })
  const renewed = await (await refresh()).json()
  ok(renewed.access_token && (await refresh()).status === 400, 'a refresh token works once')
  tokens = renewed

  const send = (message) =>
    fetch(`${BASE}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${tokens.access_token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify(message) })
  const rpc = async (method, params) => (await send({ jsonrpc: '2.0', id: 1, method, params })).json()
  const tool = async (toolName, args = {}) => {
    const { result } = await rpc('tools/call', { name: toolName, arguments: args })
    const text = result?.content?.[0]?.text
    let data
    try { data = JSON.parse(text) } catch { data = undefined }
    return { error: result?.isError, text, data }
  }
  const hello = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } })
  ok(hello.result?.serverInfo.name === 'burrow-cinema' && hello.result.protocolVersion === '2025-06-18' && hello.result.capabilities.tools, 'initialize')
  ok((await send({ jsonrpc: '2.0', method: 'notifications/initialized' })).status === 202, 'notifications')
  const { tools } = (await rpc('tools/list')).result
  ok(tools.length === 24 && tools.every((t) => t.inputSchema.type === 'object'), 'tools/list')
  ok((await rpc('nothing')).error?.code === -32601 && (await tool('nothing')).error, 'unknown calls')
  ok((await tool('search_library')).error && (await tool('browse_library', { type: 'x' })).error && (await tool('next_up', { limit: 500 })).error, 'wrong arguments are explained')

  // Library
  const [dune] = (await tool('search_library', { query: 'Dune' })).data ?? []
  ok(dune?.title === 'Dune' && dune.year === 2021 && dune.genres?.[0] === 'Science Fiction', `search_library (${JSON.stringify(dune)})`)
  const browse = await tool('browse_library', { type: 'movie', genre: 'Science Fiction', sort: 'name' })
  ok(browse.data?.total === 2 && browse.data.items[0].title === 'Arrival', `browse_library (${browse.text?.slice(0, 80)})`)
  ok((await tool('list_genres', { type: 'movie' })).data?.join() === 'Comedy,Science Fiction', 'list_genres')
  const [show] = (await tool('browse_library', { type: 'series' })).data.items
  const series = (await tool('get_title', { id: show.id })).data
  ok(series.title === 'Show' && series.seasons.length === 1 && series.seasons[0].episodeCount === 2, 'get_title of a series')
  const season = series.seasons[0]
  ok((await tool('get_title', { id: season.id })).data.episodes.map((e) => e.episode).join() === 'S1E1,S1E2', 'get_title of a season')
  ok((await tool('rate_title', { id: dune.id, stars: 5 })).data.myStars === 5 && (await tool('rate_title', { id: season.id, stars: 3 })).data.title === 'Show Season 1', 'rate_title')
  ok((await tool('rate_title', { id: show.id, stars: 3 })).error, 'a whole series is not rated')
  ok((await tool('my_ratings')).data.map((r) => r.myStars).join() === '5,3', 'my_ratings')
  await tool('set_watched', { id: dune.id, watched: true })
  ok((await tool('browse_library', { type: 'movie', filter: 'unwatched' })).data.total === 2, 'set_watched')
  const [first] = (await tool('get_title', { id: season.id })).data.episodes
  await tool('set_watched', { id: first.id, watched: true })
  ok((await tool('next_up')).data[0]?.episode === 'S1E2', 'next_up')
  const recent = await tool('recently_added', { type: 'movie' })
  ok(Array.isArray((await tool('continue_watching')).data) && recent.data?.some((m) => m.title === 'Arrival'), `continue_watching and recently_added (${recent.text})`)

  // Folders
  const added = await tool('add_to_folder', { folder: 'Filmabend', id: dune.id })
  ok(added.data?.added && added.data.titles === 1, `add_to_folder (${added.text})`)
  const wish = await tool('add_to_folder', { folder: 'filmabend', id: '77', source: 'radarr' })
  ok(wish.data?.titles === 2 && !wish.data.inLibrary && !(await tool('add_to_folder', { folder: 'filmabend', id: '77', source: 'radarr' })).data.added, 'also a title that is not there yet, once')
  ok((await tool('list_users')).data.join() === 'admin', 'list_users')
  ok((await tool('share_folder', { folder: 'Filmabend', with: ['nobody'] })).error, 'unknown users are named')
  ok((await tool('share_folder', { folder: 'Filmabend', with: ['Admin'] })).data.sharedWith.join() === 'admin', 'share_folder')
  const [folder] = (await call('GET', '/BurrowCinema/folders', undefined, admin)).data
  ok(folder.items.length === 2 && folder.items[1].poster.includes('/w342/') && folder.items[1].rating === 7.5, 'the other user sees the folder in the app')
  const folders = (await tool('list_folders')).data
  ok(folders.length === 1 && folders[0].sharedWith[0] === 'admin' && folders[0].titles.length === 2, 'list_folders')

  // Draws
  const draw = await tool('create_draw', { title: 'Abend', genre: 'Science Fiction', invite: ['admin'], duration_hours: 2 })
  ok(draw.data?.titles === 2 && draw.data.participants.length === 2 && draw.data.status === 'running', `create_draw (${draw.text})`)
  await call('PUT', `/BurrowCinema/draws/${draw.data.id}/swipes/jellyfin:${dune.id}`, { like: true }, admin)
  ok((await tool('draw_results', { id: draw.data.id })).data.note, 'draw_results hides votes while running')
  await tool('end_draw', { id: draw.data.id })
  ok((await tool('draw_results', { id: draw.data.id })).data.winner.title === 'Dune' && (await tool('draw_stats')).data.top.some((t) => t.title === 'Dune'), 'draw_results and draw_stats')
  const later = await tool('create_draw', { title: 'Später', source: 'folder', folder: 'Filmabend', starts_at: new Date(Date.now() + 3600_000).toISOString() })
  ok(later.data?.status === 'scheduled' && later.data.titles === 2 && (await tool('start_draw', { id: later.data.id })).data.status === 'running', 'a planned draw from a folder')
  ok((await tool('delete_draw', { id: later.data.id })).data.deleted && !(await tool('list_draws')).data.some((d) => d.id === later.data.id), 'delete_draw')

  // Radarr and Sonarr
  await call('PUT', '/BurrowCinema/Arr/sonarr', { url: `${FAKE}/sonarr`, apiKey: KEY }, admin)
  const downloads = await tool('downloads')
  ok(downloads.data?.[0].title === 'Loading' && downloads.data[0].progressPercent === 42 && downloads.data[1].error, `downloads (${downloads.text})`)
  ok((await tool('search_requestable', { query: 'show', type: 'series' })).data[0].id === '5', 'search_requestable')
  const known = await tool('request_title', { id: '1', type: 'movie' })
  ok(known.data?.alreadyRequested && known.data.profiles.join() === 'HD,UHD', `request_title of a known title (${known.text})`)
  const changed = await tool('request_title', { id: '1', type: 'movie', quality_profile: 'uhd', download: true })
  const put = seen.findLast((r) => r.method === 'PUT')
  ok(changed.data?.qualityProfile === 'UHD' && put.body.qualityProfileId === 5 && put.body.tags.join() === '9' && seen.at(-1).body.name === 'MoviesSearch', 'another profile and a new search')
  ok((await tool('request_title', { id: '77', type: 'movie' })).data?.requested && seen.at(-1).body.addOptions.searchForMovie && seen.at(-1).body.rootFolderPath === '/movies', 'request_title of a new movie')
  const onlySecond = await tool('request_title', { id: '5', type: 'series', season: 2 })
  const series2 = seen.findLast((r) => r.method === 'POST' && r.path === 'series')
  ok(onlySecond.data?.season === 2 && series2.body.seasons.map((s) => s.monitored).join() === 'false,true' && seen.at(-1).body.name === 'SeasonSearch', 'request_title of one season')
  ok(/1, 2/.test((await tool('request_title', { id: '5', type: 'series', season: 9 })).text), 'an unknown season lists the known ones')

  // Wrong passwords, and the end of the connection
  const guesses = []
  const guess = (await openLogin()).request_id
  for (let i = 0; i < 11; i++) guesses.push((await signIn(guess, 'nope')).status)
  ok(guesses.includes(401) && guesses.at(-1) === 429, `guessing passwords is stopped (${guesses.join()})`)
  const devices = (await call('GET', '/Devices', undefined, admin)).data.Items.filter((d) => d.AppName === 'Burrow Cinema MCP')
  for (const device of devices) await call('DELETE', `/Devices?id=${encodeURIComponent(device.Id)}`, undefined, admin)
  ok(devices.length === 1 && (await tool('next_up')).error && (await send({ jsonrpc: '2.0', id: 1, method: 'ping' })).status === 401, 'removing the device in Jellyfin ends the connection')
}

/** Three movies and a series, described by nfo files; online sources are off, they would find real titles. */
async function addLibrary({ call, docker, name, admin }) {
  const movie = (title, year, genre) =>
    `mkdir -p "/media/movies/${title} (${year})" && cd "/media/movies/${title} (${year})" && echo x > "${title} (${year}).mkv" && echo "<movie><title>${title}</title><year>${year}</year><genre>${genre}</genre></movie>" > movie.nfo`
  const episode = (number) => `echo x > "/media/shows/Show/Season 01/Show S01E0${number}.mkv"`
  docker('exec', name, 'sh', '-c', [
    movie('Dune', 2021, 'Science Fiction'), movie('Arrival', 2016, 'Science Fiction'), movie('Paddington', 2014, 'Comedy'),
    'mkdir -p "/media/shows/Show/Season 01"', episode(1), episode(2),
  ].join(' && '))
  const TypeOptions = ['Movie', 'Series', 'Season', 'Episode'].map((Type) => ({ Type, MetadataFetchers: [], ImageFetchers: [] }))
  const options = { LibraryOptions: { TypeOptions } }
  await call('POST', '/Library/VirtualFolders?name=Movies&collectionType=movies&paths=/media/movies&refreshLibrary=false', options, admin)
  await call('POST', '/Library/VirtualFolders?name=Shows&collectionType=tvshows&paths=/media/shows&refreshLibrary=true', options, admin)
  for (let i = 0; i < 120; i++) {
    const { data } = await call('GET', '/Items?recursive=true&includeItemTypes=Movie,Episode&genres=', undefined, admin)
    const tasks = (await call('GET', '/ScheduledTasks', undefined, admin)).data
    if (data.TotalRecordCount === 5 && tasks.find((t) => t.Key === 'RefreshLibrary')?.State === 'Idle') return
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  throw new Error('The library was not scanned')
}
