/** TMDB, draws, shared folders, swipe answers and the import from the old server. */
export async function checkData({ call, ok, admin, user, userId, seen, FAKE, oldData, plugin }) {
  const api = (method, path, body, token = user) => call(method, `/BurrowCinema/${path}`, body, token)
  const adminId = (await call('GET', '/Users/Me', undefined, admin)).data.Id

  // TMDB: the address of the fake goes into the configuration, there is no field for it.
  const config = (await call('GET', `/Plugins/${plugin.Id}/Configuration`, undefined, admin)).data
  await call('POST', `/Plugins/${plugin.Id}/Configuration`, { ...config, TmdbUrl: `${FAKE}/tmdb/3` }, admin)
  ok((await api('GET', 'tmdb/trending/movie/week')).status === 503 && (await api('GET', 'Arr')).data.tmdb === false, 'TMDB is not set up yet')
  ok((await api('PUT', 'tmdb', { token: 'tmdb-key' })).status === 403, 'a user cannot store the TMDB token')
  ok((await api('PUT', 'tmdb', { token: 'wrong' }, admin)).status === 502, 'a wrong TMDB token is refused')
  ok((await api('PUT', 'tmdb', { token: 'tmdb-key' }, admin)).status === 204 && (await api('GET', 'Arr')).data.tmdb === true, 'the admin connects TMDB')
  const trending = await api('GET', 'tmdb/trending/movie/week?page=2&language=de')
  ok(trending.data.results?.[0].title === 'Trend' && seen.at(-1).query === '?language=de&page=2&api_key=tmdb-key', `every user asks TMDB (${seen.at(-1).query})`)
  const asked = seen.length
  await api('GET', 'tmdb/trending/movie/week?language=de&page=2')
  ok(seen.length === asked, 'the same question is answered from the cache')
  ok((await api('GET', 'tmdb/account/1')).status === 404 && (await api('GET', 'tmdb/movie/..%2Faccount')).status === 404 && seen.length === asked, 'other parts of TMDB stay closed')
  await api('PUT', 'tmdb', { token: 'tmdb.v4.token' }, admin)
  await api('GET', 'tmdb/movie/5')
  ok(seen.at(-1).authorization === 'Bearer tmdb.v4.token' && !seen.at(-1).query, 'a v4 token goes into the header')

  // Draws
  const items = [
    { key: 'jellyfin:a', source: 'jellyfin', id: 'a', type: 'movie', title: 'A', year: 2001, rating: 7.5, poster: 'http://x/Items/a/Images/Primary' },
    { key: 'radarr:2', source: 'radarr', id: '2', type: 'movie', title: 'B' },
  ]
  const draw = { title: ' Abend ', itemType: 'Movie', sourceLabel: 'Test', startsAt: Date.now() - 1000, endsAt: Date.now() + 60_000, invitees: [{ id: adminId, name: 'admin' }], items }
  ok((await api('GET', 'draws', undefined, 'none')).status === 401, 'no draws without a login')
  const created = await api('POST', 'draws', draw)
  const { id } = created.data
  ok(created.status === 201 && created.data.title === 'Abend' && created.data.isOwner && created.data.participants.length === 2 && created.data.status === 'running', `a draw starts (${created.text.slice(0, 90)})`)
  const noItems = await api('POST', 'draws', { ...draw, items: [] })
  ok(noItems.status === 400 && noItems.data.message === 'Keine Titel ausgewählt', 'an empty draw is refused')
  await api('PUT', `draws/${id}/swipes/${encodeURIComponent('jellyfin:a')}`, { like: true })
  await api('PUT', `draws/${id}/swipes/${encodeURIComponent('jellyfin:a')}`, { like: true }, admin)
  await api('PUT', `draws/${id}/swipes/${encodeURIComponent('radarr:2')}`, { like: false }, admin)
  const running = (await api('GET', `draws/${id}`)).data
  ok(running.mySwipes['jellyfin:a'] === true && !running.results && running.items.length === 2 && running.items[0].title === 'A', 'votes stay hidden while it runs')
  ok((await api('POST', `draws/${id}/end`, undefined, admin)).status === 403, 'only the creator ends it')
  ok((await api('POST', `draws/${id}/end`)).status === 204 && (await api('PUT', `draws/${id}/swipes/radarr:2`, { like: true })).status === 409, 'no votes after the end')
  const ended = (await api('GET', `draws/${id}`, undefined, admin)).data
  ok(ended.status === 'ended' && ended.results.find((r) => r.key === 'jellyfin:a').likes === 2 && ended.results.length === 2, 'the results')
  const stats = (await api('GET', 'stats')).data
  ok(stats[0].likes + stats[1].likes === 2 && stats.find((s) => s.key === 'jellyfin:a').votes === 2, 'the statistics')
  const own = (await api('POST', 'draws', { ...draw, invitees: [] })).data
  ok((await api('GET', `draws/${own.id}`, undefined, admin)).status === 404 && (await api('GET', 'draws', undefined, admin)).data.length === 1, 'others do not see a draw, not even admins')
  ok((await api('DELETE', `draws/${own.id}`)).status === 204 && (await api('GET', 'draws')).data.length === 1, 'the creator deletes it')

  // Shared folders
  const folder = { id: 'folder-1', name: 'Watchlist', createdAt: 5, items }
  const shared = await api('PUT', 'folders/folder-1', { ...folder, members: [{ id: adminId, name: 'admin' }] })
  ok(shared.data.shared.owner.id === userId && shared.data.shared.members.length === 2 && shared.data.items[0].key === 'jellyfin:a' && !('poster' in shared.data.items[1]), 'a folder is shared')
  ok((await api('PUT', 'folders/folder-1', { ...folder, members: [] }, admin)).status === 403, 'only its owner decides with whom')
  await api('PUT', 'folders/folder-1/items/sonarr:3', { source: 'sonarr', id: '3', type: 'series', title: 'C' }, admin)
  await api('DELETE', 'folders/folder-1/items/radarr:2', undefined, admin)
  await api('PUT', 'folders/folder-1/name', { name: 'Zusammen' }, admin)
  const [seenByUser] = (await api('GET', 'folders')).data
  ok(seenByUser.name === 'Zusammen' && seenByUser.items.map((i) => i.title).join() === 'A,C', 'members add, remove and rename')
  await api('DELETE', 'folders/folder-1', undefined, admin)
  ok((await api('GET', 'folders', undefined, admin)).data.length === 0 && (await api('GET', 'folders')).data.length === 1, 'a member only leaves the folder')
  await api('DELETE', 'folders/folder-1')
  ok((await api('GET', 'folders')).data.length === 0, 'the owner deletes it')

  // Swipe answers
  await api('PUT', 'taste/swipes/movie:9001', { title: 'Salzwiesen', year: 2025, genres: [18], answer: 'like' })
  await api('PUT', 'taste/swipes/movie:9001', { title: 'Salzwiesen', year: 2025, genres: [18], answer: 'later' })
  await api('PUT', 'taste/text', { text: 'Mag Dramen.', textSwipes: 2 })
  const taste = (await api('GET', 'taste')).data
  ok(taste.swipes.length === 1 && taste.swipes[0].answer === 'later' && taste.swipes[0].genres[0] === 18 && taste.text === 'Mag Dramen.' && taste.textSwipes === 2, 'swipe answers')
  ok((await api('PUT', 'taste/swipes/movie:1', { title: 'x', answer: 'maybe' })).status === 400 && (await api('PUT', 'taste/swipes/x', { title: 'x', answer: 'like' })).status === 400, 'odd answers are refused')
  ok((await api('GET', 'taste', undefined, admin)).data.swipes.length === 0, 'everyone has their own')

  // From the old server
  Object.assign(oldData, {
    draws: [{ id: 'old', title: "Alt's", owner_id: adminId, owner_name: 'admin', item_type: 'Movie', source_label: 'x', starts_at: 1, ends_at: 2, ended_at: null, created_at: 1 }],
    participants: [{ draw_id: 'old', user_id: adminId, user_name: 'admin' }],
    items: [{ draw_id: 'old', item_key: 'radarr:1', source: 'radarr', item_id: '1', type: 'movie', title: 'Ä', year: null, rating: 6.5, poster: null }],
    swipes: [{ draw_id: 'old', user_id: adminId, item_key: 'radarr:1', liked: 1, swiped_at: 1 }],
    taste_swipes: [
      { user_id: adminId, title_key: 'tv:4', title: 'D', year: 2000, poster: null, genres: '[1,2]', answer: 'good', swiped_at: 3 },
      { user_id: userId, title_key: 'movie:9001', title: 'Salzwiesen', year: 2025, poster: null, genres: '[18]', answer: 'nope', swiped_at: 3 },
    ],
    oauth_tokens: [{ hash: 'x' }],
  })
  ok((await api('POST', 'import', { url: `${FAKE}/old` })).status === 403, 'a user cannot import')
  ok((await api('POST', 'import', { url: FAKE }, admin)).status === 502, 'an address without the old server is refused')
  const imported = await api('POST', 'import', { url: `${FAKE}/old/` }, admin)
  ok(imported.data.draws === 1 && imported.data.swipes === 1 && imported.data.folders === 0, `the data moves over (${imported.text})`)
  ok(seen.at(-1).authorization === `MediaBrowser Token="${admin}"`, 'the old server learns who asks')
  const old = (await api('GET', 'draws/old', undefined, admin)).data
  ok(old.title === "Alt's" && old.items[0].title === 'Ä' && old.items[0].rating === 6.5 && !('year' in old.items[0]) && old.results[0].likes === 1, 'with votes and details')
  ok((await api('GET', 'taste', undefined, admin)).data.swipes[0].genres.join() === '1,2', 'and swipe answers')
  ok((await api('GET', 'taste')).data.swipes[0].answer === 'later', 'newer answers stay')
  ok((await api('POST', 'import', { url: `${FAKE}/old` }, admin)).data.draws === 0, 'a second import changes nothing')
}
