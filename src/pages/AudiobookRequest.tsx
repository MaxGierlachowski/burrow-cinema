import { ArrowLeft, Headphones, SearchX, X } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { toast } from 'sonner'
import { Page } from '@/components/AppShell'
import { Cover, StatusBadge, bookLink } from '@/components/audiobooks/parts'
import { EmptyState } from '@/components/EmptyState'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { formatSize } from '@shared/arr'
import { languageName, releaseFacts, requestCancellable } from '@shared/audiobooks'
import { useSession } from '@shared/hooks/useAuth'
import { useAudiobookActions, useAudiobookRequest, useReleases } from '@shared/hooks/useAudiobooks'

/** One of the user's requests: its state live, cancel, and the choice of a release when Shelfarr waits for one. */
export default function AudiobookRequest() {
  const { id } = useParams()
  const requestId = Number(id)
  const navigate = useNavigate()
  const session = useSession()
  const query = useAudiobookRequest(session, requestId)
  const request = query.data
  const releases = useReleases(session, requestId, !!request?.attention)
  const { cancel, grab } = useAudiobookActions(session)
  const [confirm, setConfirm] = useState(false)

  return (
    <Page className="max-w-3xl">
      <Button variant="ghost" size="sm" className="-ml-2 mb-4" onClick={() => (history.length > 1 ? navigate(-1) : navigate('/audiobooks'))}>
        <ArrowLeft /> Zurück
      </Button>
      {query.isLoading && <Skeleton className="h-32 rounded-xl" />}
      {query.isError && (
        <EmptyState icon={SearchX} title="Anfrage nicht gefunden" text={query.error.message}>
          <Button variant="secondary" onClick={() => query.refetch()}>
            Erneut versuchen
          </Button>
        </EmptyState>
      )}
      {request && (
        <div className="space-y-6">
          <div className="flex gap-5">
            <Cover src={request.cover} title={request.title} className="w-28 shrink-0 rounded-xl" />
            <div className="min-w-0 space-y-1.5">
              <h1 className="text-2xl font-bold tracking-tight">{request.title}</h1>
              <p className="text-sm text-muted-foreground">{[request.author, languageName(request.language)].filter(Boolean).join(' · ')}</p>
              <StatusBadge request={request} />
              {request.issue && <p className="text-sm text-muted-foreground">{request.issue}</p>}
            </div>
          </div>

          {request.itemId && (
            <Button size="lg" asChild>
              <Link to={bookLink(request.itemId)} replace>
                <Headphones /> Zum Hörbuch
              </Link>
            </Button>
          )}

          {request.attention && (
            <section className="space-y-2">
              <h2 className="text-lg font-semibold">Release wählen</h2>
              <p className="text-sm text-muted-foreground">Shelfarr hat mehrere Releases gefunden und wartet auf deine Wahl.</p>
              {releases.isLoading && <Skeleton className="h-16 rounded-xl" />}
              {releases.isError && <p className="text-sm text-destructive">{releases.error.message}</p>}
              {releases.isSuccess && !releases.data.length && <p className="text-sm text-muted-foreground">Keine Releases gefunden.</p>}
              {releases.data?.map((release) => {
                const named = releaseFacts(release.title)
                const facts = [
                  release.language && languageName(release.language),
                  named.format,
                  named.abridged === undefined ? undefined : named.abridged ? 'gekürzt' : 'ungekürzt',
                  named.narrator && `gelesen von ${named.narrator}`,
                  formatSize(release.size),
                  release.seeders !== undefined && `${release.seeders} Seeder`,
                  release.indexer,
                ]
                  .filter(Boolean)
                  .join(' · ')
                return (
                  <button
                    key={release.id}
                    type="button"
                    title="Diesen Release laden"
                    disabled={release.downloadable === false || release.blocklisted || grab.isPending}
                    onClick={() =>
                      grab.mutate(
                        { id: requestId, releaseId: release.id },
                        { onSuccess: () => toast.success('Release wird geladen'), onError: (e) => toast.error(e.message) },
                      )
                    }
                    className="block w-full space-y-1 rounded-xl border bg-card p-3 text-left transition-colors hover:border-primary/50 disabled:opacity-50"
                  >
                    <span className="line-clamp-2 block text-sm font-medium">{release.title}</span>
                    <span className="block text-xs text-muted-foreground">{facts}</span>
                  </button>
                )
              })}
            </section>
          )}

          {requestCancellable(request.status) && (
            <Button variant="outline" disabled={cancel.isPending} onClick={() => setConfirm(true)}>
              <X /> Anfrage abbrechen
            </Button>
          )}
        </div>
      )}

      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Anfrage abbrechen?</DialogTitle>
            <DialogDescription>Shelfarr hört auf, das Hörbuch zu suchen.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setConfirm(false)}>
              Behalten
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setConfirm(false)
                cancel.mutate(requestId, { onSuccess: () => toast.success('Anfrage abgebrochen'), onError: (e) => toast.error(e.message) })
              }}
            >
              Abbrechen
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Page>
  )
}
