import type { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { db } from './db.ts'

const TABLES = ['draws', 'participants', 'items', 'swipes', 'folders', 'folder_members', 'folder_items', 'taste_swipes', 'taste_texts']

/** Everything the Burrow Cinema plugin of Jellyfin takes over from this server, for Jellyfin administrators only. */
export function mountExport(app: Hono<any>, jellyfinUrl: string) {
  app.get('/api/export', async (c) => {
    const me = await fetch(`${jellyfinUrl}/Users/Me`, { headers: { Authorization: c.req.header('Authorization') ?? '' } })
    const { Policy } = (await me.json()) as { Policy?: { IsAdministrator?: boolean } }
    if (!Policy?.IsAdministrator) throw new HTTPException(403, { message: 'Das darf nur ein Jellyfin Admin' })
    return c.json(Object.fromEntries(TABLES.map((table) => [table, db.prepare(`SELECT * FROM ${table}`).all()])))
  })
}
