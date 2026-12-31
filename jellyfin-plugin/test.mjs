// End to end check of the plugin in a real Jellyfin: installs it from a repository like an admin does, then calls it as
// an admin and as a normal user. Radarr and Shelfarr are small fakes that record what reaches them, Audiobookshelf runs
// for real (test/audiobooks.mjs). Needs Docker and dotnet.
// Usage: node test.mjs 12.4
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { networkInterfaces, tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkData } from './test/data.mjs'
import { checkMcp } from './test/mcp.mjs'
import { checkAudiobooks } from './test/audiobooks.mjs'

const version = process.argv[2] ?? '12.4'
const name = `burrow-plugin-test-${version}`
const HOST = networkInterfaces().docker0?.find((a) => a.family === 'IPv4')?.address ?? '172.17.0.1'
const KEY = 'radarr-secret'
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim()
const ok = (cond, msg) => {
  console.log(cond ? 'ok  ' : 'FAIL', msg)
  if (!cond) process.exitCode = 1
}

// The fake Radarr and the plugin repository share one server.
const seen = []
const dist = join(tmpdir(), `burrow-plugin-${version}`)
const day = 24 * 3600_000
const movies = {
  1: { id: 1, title: 'Old', path: '/movies/old', hasFile: true, added: new Date(Date.now() - 30 * day), tags: [], monitored: false, qualityProfileId: 1 },
  2: { id: 2, title: 'Fresh', path: '/movies/fresh', hasFile: false, added: new Date(), tags: [] },
  3: { id: 3, title: 'Wanted for long', path: '/movies/wanted', hasFile: false, added: new Date(Date.now() - 30 * day), tags: [] },
}
/** What /api/export of the old Burrow Cinema server answers; filled in by test/data.mjs. */
const oldData = {}
const fake = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://fake')
  let body = ''
  for await (const chunk of req) body += chunk
  const send = (data, status = 200) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data))
  if (url.pathname.startsWith('/repo/')) return res.end(readFileSync(join(dist, url.pathname.slice(6))))
  if (url.pathname.startsWith('/tmdb/')) {
    seen.push({ path: url.pathname, query: url.search, authorization: req.headers.authorization })
    const allowed = url.searchParams.get('api_key') === 'tmdb-key' || req.headers.authorization === 'Bearer tmdb.v4.token'
    return allowed ? send({ results: [{ id: 1, title: 'Trend' }] }) : send({ status_message: 'Invalid API key' }, 401)
  }
  if (url.pathname === '/old/api/export') {
    seen.push({ path: 'export', authorization: req.headers.authorization })
    return send(oldData)
  }
  if (req.headers['x-api-key'] !== KEY) return send({ message: 'Unauthorized' }, 401)
  const isSonarr = url.pathname.startsWith('/sonarr/')
  const path = url.pathname.replace(/^(\/sonarr)?\/api\/v3\//, '')
  seen.push({ method: req.method, path, query: url.search, body: body && JSON.parse(body) })
  if (path === 'system/status') return send({ appName: isSonarr ? 'Sonarr' : 'Radarr', version: '6.0.0' })
  if (path === 'release') return send([{ guid: 'g', title: 'Release', downloadUrl: 'http://indexer/?apikey=secret' }])
  if (path === 'qualityprofile') return send([{ id: 4, name: 'HD' }, { id: 5, name: 'UHD' }])
  if (path === 'rootfolder') return send([{ path: '/movies' }])
  if (path === 'tag') return send(req.method === 'POST' ? { id: 9, label: 'download' } : [])
  if (path === 'queue/details') return isSonarr ? send({ message: 'Down' }, 500) : send([{ title: 'x', status: 'downloading', size: 100, sizeleft: 58, movie: { title: 'Loading' } }])
  if (path === 'movie/lookup/tmdb') return send({ title: 'Wish', year: 2030, tmdbId: 77, images: [{ coverType: 'poster', remoteUrl: 'https://image.tmdb.org/t/p/original/a.jpg' }], ratings: { tmdb: { value: 7.5 } } })
  if (path === 'movie' && url.searchParams.get('tmdbId') === '1') return send([movies[1]])
  if (path === 'series/lookup') return send([{ title: 'Show', year: 2020, tvdbId: 5, seasons: [{ seasonNumber: 1, monitored: true }, { seasonNumber: 2, monitored: true }] }])
  if (path === 'series' && req.method === 'POST') return send({ ...JSON.parse(body), id: 12 })
  if (path === 'movie' && req.method === 'POST' && JSON.parse(body).tmdbId === 77) return send({ ...JSON.parse(body), id: 13 })
  if (path === 'movie' && req.method === 'POST') return send([{ errorMessage: 'This movie has already been added' }], 400)
  if (path.startsWith('movie/')) return send(movies[path.split('/')[1]])
  return send([])
}).listen(0, '0.0.0.0')
await new Promise((resolve) => fake.once('listening', resolve))
const FAKE = `http://${HOST}:${fake.address().port}`
execFileSync(new URL('pack.sh', import.meta.url).pathname, [dist, `${FAKE}/repo`])

try {
  docker('run', '-d', '--name', name, '-p', '127.0.0.1::8096', `jellyfin/jellyfin:${version}`)
  let base
  const waitForJellyfin = async () => {
    base = `http://${docker('port', name, '8096').split('\n')[0]}`
    for (let i = 0; i < 120; i++) {
      const health = await fetch(`${base}/health`).then((res) => res.text()).catch(() => '')
      if (health === 'Healthy') return
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
    throw new Error(`Jellyfin did not start\n${docker('logs', '--tail', '40', name)}`)
  }
  const call = async (method, path, body, token) => {
    const auth = `MediaBrowser Client="Test", Device="Test", DeviceId="test-${token ?? 0}", Version="1"${token ? `, Token="${token}"` : ''}`
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Authorization: auth }, body: body && JSON.stringify(body) })
    const text = await res.text()
    let data
    try { data = JSON.parse(text) } catch { data = text }
    return { status: res.status, data, text }
  }
  const login = async (user) => (await call('POST', '/Users/AuthenticateByName', { Username: user, Pw: `${user}-pw` })).data

  await waitForJellyfin()
  await call('POST', '/Startup/Configuration', { UICulture: 'en-US', MetadataCountryCode: 'US', PreferredMetadataLanguage: 'en' })
  await call('GET', '/Startup/User')
  await call('POST', '/Startup/User', { Name: 'admin', Password: 'admin-pw' })
  await call('POST', '/Startup/Complete')
  let admin = (await login('admin')).AccessToken
  await call('POST', '/Users/New', { Name: 'user', Password: 'user-pw' }, admin)

  // Install from the repository, like in the dashboard.
  await call('POST', '/Repositories', [{ Name: 'Burrow Cinema', Url: `${FAKE}/repo/manifest.json`, Enabled: true }], admin)
  const install = await call('POST', '/Packages/Installed/Burrow%20Cinema', undefined, admin)
  ok(install.status === 204, `plugin installs from the repository (${install.status})`)
  const installed = async () => {
    const { data, status, text } = await call('GET', '/Plugins', undefined, admin)
    if (!Array.isArray(data)) throw new Error(`/Plugins: ${status} ${text} ${docker('logs', '--tail', '25', name)}`)
    return data.find((p) => p.Name === 'Burrow Cinema')
  }
  for (let i = 0; i < 40 && !(await installed()); i++) await new Promise((resolve) => setTimeout(resolve, 250))
  docker('restart', name)
  await waitForJellyfin()
  const plugin = await installed()
  ok(plugin?.Status === 'Active' && plugin.Version.endsWith(version.startsWith('12') ? '.12' : '.11'), `plugin runs (${plugin?.Status} ${plugin?.Version})`)

  const signedIn = await login('user')
  const user = signedIn.AccessToken
  const ARR = '/BurrowCinema/Arr'
  const api = (method, path, body, token = user) => call(method, `${ARR}/radarr/api/${path}`, body, token)

  ok((await call('GET', ARR)).status === 401, 'nothing without a Jellyfin login')
  ok((await api('GET', 'movie')).status === 503, 'not set up yet')
  ok((await call('PUT', `${ARR}/radarr`, { url: FAKE, apiKey: KEY }, user)).status === 403, 'a user cannot store keys')
  const wrong = await call('PUT', `${ARR}/radarr`, { url: FAKE, apiKey: 'wrong' }, admin)
  ok(wrong.status === 502 && /key/.test(wrong.data.message), `a wrong key is refused (${wrong.text})`)
  ok((await call('PUT', `${ARR}/sonarr`, { url: FAKE, apiKey: KEY }, admin)).status === 400, 'Radarr is not taken for Sonarr')
  ok((await call('PUT', `${ARR}/radarr`, { url: 'http://127.0.0.1:9', apiKey: KEY }, admin)).status === 502, 'an unreachable address is refused')
  const connected = await call('PUT', `${ARR}/radarr`, { url: `${FAKE}/`, apiKey: KEY }, admin)
  ok(connected.data.version === '6.0.0', `the admin connects Radarr (${connected.text})`)
  ok((await call('PUT', `${ARR}/radarr`, { url: FAKE, apiKey: '' }, admin)).status === 200, 'an empty key keeps the stored one')
  ok((await call('PUT', `${ARR}/radarr`, { url: `${FAKE}/other`, apiKey: '' }, admin)).status === 400, 'but not for another address')

  const forUser = await call('GET', ARR, undefined, user)
  ok(forUser.data.radarr && !forUser.data.radarr.url && !forUser.data.sonarr && !forUser.data.isAdmin && !forUser.data.canDelete, `status for a user (${forUser.text})`)
  const forAdmin = await call('GET', ARR, undefined, admin)
  ok(forAdmin.data.radarr.url === FAKE && forAdmin.data.isAdmin && forAdmin.data.canDelete, 'status for the admin')
  ok(!(forUser.text + forAdmin.text).includes(KEY), 'the key is never sent')
  ok((await call('GET', `/Plugins/${plugin.Id}/Configuration`, undefined, user)).status === 403, 'a user cannot read the plugin configuration')
  const page = await call('GET', '/web/ConfigurationPage?name=BurrowCinema', undefined, admin)
  ok(page.text.includes('BurrowCinemaConfigPage'), 'settings page')

  const release = await api('GET', 'release?movieId=1')
  ok(release.data[0]?.guid === 'g' && !release.text.includes('secret'), 'releases come without indexer keys')
  ok(seen.at(-1).query === '?movieId=1', 'the query is passed on')
  const conflict = await api('POST', 'movie', { title: 'x' })
  ok(conflict.status === 400 && conflict.data[0].errorMessage.includes('already'), 'errors of Radarr come through')

  const before = seen.length
  const closed = [['GET', 'config/host'], ['GET', 'system/status'], ['GET', 'indexer'], ['GET', 'notification'], ['PUT', 'movie/editor'], ['DELETE', 'movie/bulk'],
    ['DELETE', 'tag/1'], ['GET', 'movie/..%2Fconfig%2Fhost'], ['GET', 'movie%2F..%2Fconfig/host'], ['GET', 'movie/1%0A'], ['GET', 'Config/Host'], ['GET', 'movie%3Fx/../config/host']]
  for (const [method, path] of closed) {
    const res = await api(method, path, method === 'PUT' ? {} : undefined)
    ok(res.status >= 400, `closed: ${method} ${path} (${res.status})`)
  }
  ok((await api('POST', 'command', { name: 'Backup' })).status === 403, 'closed: other commands')
  ok(seen.length === before, 'nothing of that reached Radarr')
  ok((await api('POST', 'command', { name: 'MoviesSearch', movieIds: [1] })).status === 200, 'a search may start')

  await api('PUT', 'movie/1?moveFiles=true', { id: 1, path: '/etc', qualityProfileId: 5, monitored: true, tags: [3] })
  const update = seen.at(-1)
  ok(update.method === 'PUT' && update.body.qualityProfileId === 5 && update.body.tags[0] === 3 && update.body.monitored === true, 'profile, tags and monitoring change')
  ok(update.body.path === '/movies/old' && !update.query, 'the folder of a title does not')

  const deletes = () => seen.filter((r) => r.method === 'DELETE').map((r) => r.path + r.query).join()
  ok((await api('DELETE', 'moviefile/1')).status === 403, 'a user cannot delete files')
  ok((await api('DELETE', 'movie/1?deleteFiles=true')).status === 403, 'nor a title with files')
  ok((await api('DELETE', 'movie/3?deleteFiles=true')).status === 403, 'nor what others have been waiting for')
  ok(deletes() === '', 'no delete reached Radarr')
  ok((await api('DELETE', 'queue/4?removeFromClient=true&blocklist=false')).status === 200, 'a download can be cancelled')
  ok((await api('DELETE', 'movie/2?deleteFiles=true')).status === 200 && deletes().endsWith('movie/2?deleteFiles=false'), 'a fresh request can be taken back')

  const { Policy } = (await call('GET', `/Users/${signedIn.User.Id}`, undefined, admin)).data
  await call('POST', `/Users/${signedIn.User.Id}/Policy`, { ...Policy, EnableContentDeletion: true }, admin)
  ok((await call('GET', ARR, undefined, user)).data.canDelete, 'the right to delete in Jellyfin counts right away')
  ok((await api('DELETE', 'moviefile/1')).status === 200, 'now files can be deleted')

  const context = { base: () => base, call, ok, docker, name, admin, user, userId: signedIn.User.Id, seen, FAKE, KEY, oldData, plugin, HOST }
  await checkData(context)
  await checkMcp(context)
  await checkAudiobooks(context)

  docker('restart', name)
  await waitForJellyfin()
  ok((await call('GET', '/BurrowCinema/taste', undefined, user)).data.swipes.length === 1, 'the data survives a restart')
  ok((await api('GET', 'movie/1')).data.title === 'Old', 'the connection survives a restart')
  ok((await call('DELETE', `${ARR}/radarr`, undefined, user)).status === 403, 'a user cannot disconnect')
  ok((await call('DELETE', `${ARR}/radarr`, undefined, admin)).status === 204 && !(await call('GET', ARR, undefined, admin)).data.radarr, 'the admin can')
} catch (error) {
  ok(false, error.stack)
} finally {
  docker('rm', '-f', '-v', name)
  fake.close()
}
