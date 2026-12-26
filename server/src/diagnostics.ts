import { Limiter } from '@mxgi/app-kit/server'
import type { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { HTTPException } from 'hono/http-exception'
import * as z from 'zod'
import { addressOf } from './address.ts'

const MAX_LOG = 300_000
const reports = new Limiter(5, 60 * 60_000)
const reportSchema = z.object({ device: z.string().max(200), log: z.string() })

/**
 * The app's Android log, sent by hand from its settings after a crash without a report. It only goes to the server log.
 * Like the support chat it needs no login, so it has to be mounted before the Jellyfin login check.
 */
export function mountDiagnostics(app: Hono<any>) {
  app.post('/api/diagnostics', bodyLimit({ maxSize: 4 * 1024 * 1024 }), async (c) => {
    const address = addressOf(c)
    if (reports.retryAfter(address)) throw new HTTPException(429, { message: 'Zu viele Anfragen' })
    const report = reportSchema.safeParse(await c.req.json().catch(() => null))
    if (!report.success) throw new HTTPException(400, { message: 'Ungültiges Protokoll' })
    reports.hit(address)
    console.log(`[diagnostics] ${JSON.stringify(report.data.device)}\n${report.data.log.slice(-MAX_LOG)}\n[diagnostics end]`)
    return c.body(null, 204)
  })
}
