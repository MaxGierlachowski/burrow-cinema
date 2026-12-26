import { CheckCircle2, Loader2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ARR_LABEL, canSetUpArr, connectArr, disconnectArr, getArrForm, getArrSettings, type ArrKind } from '@shared/arr'
import { isMixedContent, normalizeUrl } from '@shared/storage'
import { getArrPlugin } from '@shared/userSettings'

export function ARR_HINT(kind: ArrKind) {
  const label = ARR_LABEL[kind]
  if (canSetUpArr()) return `Den API Key findest du in ${label} unter Settings, General, Security.`
  return getArrSettings()[kind]
    ? `${label} ist für alle Benutzer dieses Jellyfin Servers eingerichtet.`
    : `${label} ist noch nicht eingerichtet. Das macht der Admin deines Jellyfin Servers einmal für alle.`
}

type FormProps = { kind: ArrKind; onChange?: (connected: boolean) => void }

/** URL and API key form that tests the connection before saving it. */
export function ArrForm({ kind, onChange }: FormProps) {
  const saved = getArrSettings()[kind]
  const form = getArrForm(kind)
  const [url, setUrl] = useState(form.url)
  const [apiKey, setApiKey] = useState(form.apiKey)
  const [testing, setTesting] = useState(false)
  const label = ARR_LABEL[kind]

  const connect = async (e: React.FormEvent) => {
    e.preventDefault()
    // The plugin calls Radarr and Sonarr from the server, only direct calls need https in the browser.
    if (!getArrPlugin() && isMixedContent(normalizeUrl(url))) return toast.error(`${label} muss per https:// erreichbar sein`)
    setTesting(true)
    try {
      const version = await connectArr(kind, { url, apiKey })
      setUrl(normalizeUrl(url))
      toast.success(`${label} ${version} verbunden`)
      onChange?.(true)
    } catch (err) {
      toast.error(`${label}: ${err instanceof TypeError ? 'nicht erreichbar' : (err as Error).message}`)
    } finally {
      setTesting(false)
    }
  }

  const disconnect = async () => {
    try {
      await disconnectArr(kind)
      setUrl('')
      setApiKey('')
      onChange?.(false)
    } catch (err) {
      toast.error(`${label}: ${(err as Error).message}`)
    }
  }

  return (
    <form onSubmit={connect} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor={`${kind}-url`}>Adresse</Label>
        <Input id={`${kind}-url`} inputMode="url" autoCapitalize="none" placeholder={`${kind}.example.com`} value={url} onChange={(e) => setUrl(e.target.value)} required className="h-10" />
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${kind}-key`}>API Key</Label>
        <Input id={`${kind}-key`} type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} required={!form.keyStored} placeholder={form.keyStored ? 'Gespeichert, nur zum Ändern eingeben' : undefined} className="h-10" />
      </div>
      <div className="flex gap-2">
        <Button type="submit" size="lg" disabled={testing}>
          {testing && <Loader2 className="animate-spin" />}
          {saved ? 'Erneut testen' : 'Verbinden'}
        </Button>
        {saved && <Button type="button" size="lg" variant="ghost" onClick={disconnect}>Trennen</Button>}
      </div>
    </form>
  )
}

export function ConnectedIcon() {
  return <CheckCircle2 className="size-4 text-emerald-400" />
}

/** Wraps any trigger so tapping it opens the connection form in a popup. */
export function ArrDialog({ kind, children, onChange }: FormProps & { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {ARR_LABEL[kind]} {canSetUpArr() && 'verbinden'}
            {getArrSettings()[kind] && <ConnectedIcon />}
          </DialogTitle>
          <DialogDescription>{ARR_HINT(kind)}</DialogDescription>
        </DialogHeader>
        {canSetUpArr() && (
          <ArrForm
            kind={kind}
            onChange={(connected) => {
              setOpen(false)
              onChange?.(connected)
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
