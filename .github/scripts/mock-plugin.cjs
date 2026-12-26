// What the Burrow Cinema plugin (jellyfin-plugin/) stores, kept in memory for the mock Jellyfin: draws, shared
// folders and swipe answers. The rules themselves are tested against a real Jellyfin in jellyfin-plugin/test.mjs.
const max = { id: 'u1', name: 'Max' }
const diana = { id: 'u2', name: 'Diana' }

/** Diana's draw is running and waits for Max. */
function firstDraw(movies) {
  const items = movies.slice(0, 2).map((m) => ({ key: `jellyfin:${m.Id}`, source: 'jellyfin', id: m.Id, type: 'movie', title: m.Name, year: m.ProductionYear }))
  return { id: 'draw-1', title: 'Kinoabend', owner: diana, people: [diana, max], itemType: 'Movie', sourceLabel: 'Bibliothek', startsAt: Date.now() - 60_000, endsAt: Date.now() + 6 * 3_600_000, items, mySwipes: {} }
}

module.exports = function createPluginData(movies) {
  const draws = [firstDraw(movies)]
  const folders = []
  const taste = { swipes: [], text: '', textSwipes: 0 }

  const summary = ({ items, mySwipes, people, ...draw }) => ({
    ...draw,
    isOwner: draw.owner.id === max.id,
    status: Date.now() >= draw.endsAt ? 'ended' : Date.now() < draw.startsAt ? 'scheduled' : 'running',
    itemCount: items.length,
    posters: [],
    participants: people.map((p) => ({ ...p, swiped: p === max ? Object.keys(mySwipes).length : 0 })),
  })
  const votes = (draw) => Object.entries(draw.mySwipes).map(([key, like]) => ({ key, likes: like ? 1 : 0, votes: 1 }))
  const detail = (draw) => ({ ...summary(draw), items: draw.items, mySwipes: draw.mySwipes, ...(summary(draw).status === 'ended' && { results: votes(draw) }) })
  const drop = (list, match) => list.splice(0, list.length, ...list.filter((entry) => !match(entry)))

  /** Answers a call below /BurrowCinema/ with { status, body }, or undefined for an unknown path. */
  return function answer(method, path, body) {
    const [area, id, part, key] = path.split('/').map(decodeURIComponent)
    const input = body ? JSON.parse(body) : {}
    const done = { status: 204 }

    if (area === 'taste') {
      if (method === 'GET') return { status: 200, body: taste }
      if (id === 'text') Object.assign(taste, input)
      if (id === 'swipes') {
        drop(taste.swipes, (s) => s.key === part)
        if (method === 'PUT') taste.swipes.unshift({ ...input, key: part, at: Date.now() })
      }
      if (!id) Object.assign(taste, { swipes: [], text: '', textSwipes: 0 })
      return done
    }

    if (area === 'folders') {
      if (!id) return { status: 200, body: folders }
      const folder = folders.find((f) => f.id === id)
      if (method === 'PUT' && !part) {
        const shared = { ...input, members: undefined, shared: { owner: max, members: [max, ...input.members] } }
        drop(folders, (f) => f.id === id)
        folders.push(shared)
        return { status: 200, body: shared }
      }
      if (!folder) return { status: 404, body: { message: 'Ordner nicht gefunden' } }
      if (part === 'name') folder.name = input.name
      if (part === 'items') {
        drop(folder.items, (i) => i.key === key)
        if (method === 'PUT') folder.items.push(input)
      }
      if (!part) drop(folders, (f) => f.id === id)
      return done
    }

    if (area === 'stats') return { status: 200, body: [] }
    if (area === 'draws') {
      if (!id && method === 'GET') return { status: 200, body: draws.map(summary) }
      if (!id) {
        const draw = { ...input, id: `draw-${draws.length + 1}`, owner: max, people: [max, ...input.invitees], mySwipes: {} }
        draws.push(draw)
        return { status: 201, body: summary(draw) }
      }
      const draw = draws.find((d) => d.id === id)
      if (!draw) return { status: 404, body: { message: 'Auslosung nicht gefunden' } }
      if (method === 'GET') return { status: 200, body: detail(draw) }
      if (part === 'swipes' && method === 'PUT') draw.mySwipes[key] = input.like
      if (part === 'swipes' && method === 'DELETE') delete draw.mySwipes[key]
      if (part === 'end') draw.endsAt = Date.now()
      if (!part) drop(draws, (d) => d.id === id)
      return done
    }
  }
}
