import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, BookPlus, ExternalLink, SearchX } from 'lucide-react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { Page } from '@/components/AppShell'
import { Cover, bookLink, requestLink } from '@/components/audiobooks/parts'
import { EmptyState } from '@/components/EmptyState'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import {
  foundState,
  hitFacts,
  hours,
  LANGUAGES,
  requestable,
  searchAudiobooks,
  type AudiobookResult,
  type Recording,
} from '@shared/audiobooks'
import { useSession } from '@shared/hooks/useAuth'
import { useAudiobookActions, useKnownRecordings, useRequestLanguage } from '@shared/hooks/useAudiobooks'
import { cn } from '@/lib/utils'

/** Recordings Audible knows for the work in the chosen language. Shown only when title and author match. */
function Recordings({ work, language }: { work: AudiobookResult; language: string }) {
  const recordings = useKnownRecordings(useSession(), work, language)
  if (!recordings.data?.length) return null
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-lg font-semibold">Bekannte Hörbuchfassungen</h2>
        <p className="text-xs text-muted-foreground">
          Eine Anfrage gilt dem Werk, nicht einer bestimmten Aufnahme. Shelfarr kann eine andere Fassung laden als diese.
        </p>
      </div>
      {recordings.data.map((r, i) => (
        <RecordingCard key={i} recording={r} />
      ))}
    </section>
  )
}

function RecordingCard({ recording: r }: { recording: Recording }) {
  const facts = [
    r.narrator && `Gelesen von ${r.narrator}`,
    r.duration && hours(r.duration),
    r.abridged && 'gekürzt',
    [r.publisher, r.year].filter(Boolean).join(' '),
  ]
  return (
    <div className="flex gap-3 rounded-xl border bg-card p-3">
      <Cover src={r.cover} title={r.title} className="size-20 shrink-0 rounded-md" />
      <div className="min-w-0 space-y-1">
        <p className="font-medium">{r.subtitle ? `${r.title}: ${r.subtitle}` : r.title}</p>
        <p className="text-xs text-muted-foreground">{facts.filter(Boolean).join(' · ')}</p>
        {r.description && <p className="line-clamp-3 text-sm text-muted-foreground">{r.description}</p>}
      </div>
    </div>
  )
}

function Request({ work }: { work: AudiobookResult }) {
  const navigate = useNavigate()
  const { request } = useAudiobookActions(useSession())
  const [language, setLanguage] = useRequestLanguage(navigator.language)
  const { notes, libraryId, myRequest } = foundState(work)
  const open = requestable(work, language)

  const send = () =>
    request.mutate(
      { workId: work.workId, title: work.title, author: work.author, year: work.year, cover: work.cover, series: work.series, seriesPosition: work.seriesPosition, language },
      {
        onSuccess: (created) => {
          toast.success('Angefragt')
          navigate(requestLink(created.id), { replace: true })
        },
        onError: (error) => toast.error(error.message),
      },
    )

  return (
    <div className="space-y-5">
      {notes.length > 0 && (
        <div className="space-y-1 rounded-xl border bg-card p-3">
          {notes.map((note) => (
            <p key={note} className="text-sm font-medium text-primary">
              {note}
            </p>
          ))}
          <div className="flex flex-wrap gap-2 pt-1">
            {libraryId && (
              <Button size="sm" variant="secondary" asChild>
                <Link to={bookLink(libraryId)}>Zum Hörbuch</Link>
              </Button>
            )}
            {myRequest !== undefined && (
              <Button size="sm" variant="secondary" asChild>
                <Link to={requestLink(myRequest)}>Zur Anfrage</Link>
              </Button>
            )}
          </div>
        </div>
      )}
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Sprache</legend>
        <p className="text-xs text-muted-foreground">Shelfarr sucht das Hörbuch in dieser Sprache.</p>
        <div role="radiogroup" aria-label="Sprache" className="flex flex-wrap gap-2">
          {LANGUAGES.map((l) => (
            <button
              key={l.code}
              type="button"
              role="radio"
              aria-checked={l.code === language}
              onClick={() => setLanguage(l.code)}
              className={cn(
                'rounded-full border px-3 py-1.5 text-sm transition-colors',
                l.code === language ? 'border-primary bg-primary text-primary-foreground' : 'hover:border-primary/50',
              )}
            >
              {l.name}
            </button>
          ))}
        </div>
      </fieldset>
      <Button size="lg" disabled={!open || request.isPending} onClick={send}>
        <BookPlus /> {open ? 'Anfragen' : 'In dieser Sprache schon da'}
      </Button>
      <Recordings work={work} language={language} />
    </div>
  )
}

/** A book Shelfarr found: what is known about it, the language and the request. */
export default function AudiobookWork() {
  const { workId = '' } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const session = useSession()
  const q = params.get('q')
  // The search hit from the cache; opened from a link, the title is searched again.
  const query = useQuery({
    queryKey: ['audiobooks', 'work', workId],
    queryFn: async () => (await searchAudiobooks(session, q ?? '')).find((r) => r.workId === workId) ?? null,
    enabled: !!q,
    staleTime: Infinity,
  })
  const work = query.data

  return (
    <Page className="max-w-3xl">
      <Button variant="ghost" size="sm" className="-ml-2 mb-4" onClick={() => (history.length > 1 ? navigate(-1) : navigate('/audiobooks'))}>
        <ArrowLeft /> Zurück
      </Button>
      {query.isLoading && <Skeleton className="aspect-square w-40 rounded-xl" />}
      {!query.isLoading && !work && <EmptyState icon={SearchX} title="Nicht mehr gefunden" text={query.error?.message ?? 'Bitte suche das Hörbuch noch einmal.'} />}
      {work && (
        <div className="space-y-6">
          <div className="flex gap-5">
            <Cover src={work.cover} title={work.title} className="w-32 shrink-0 rounded-xl md:w-40" />
            <div className="min-w-0 space-y-1">
              <h1 className="text-2xl font-bold tracking-tight">{work.title}</h1>
              <p className={cn('text-muted-foreground', !work.author && 'italic')}>{work.author || 'Autor unbekannt'}</p>
              {work.series && (
                <p className="text-sm text-muted-foreground">
                  {work.seriesPosition ? `${work.series} #${work.seriesPosition}` : work.series}
                </p>
              )}
              {work.year && <p className="text-sm text-muted-foreground">{work.year}</p>}
              {!!work.publishers?.length && <p className="text-sm text-muted-foreground">Verlag: {work.publishers.join(', ')}</p>}
              {!!work.twins && <p className="text-xs text-muted-foreground">{hitFacts(work).twins}</p>}
              <div className="flex flex-wrap gap-x-3">
                {work.sources?.map((source) =>
                  source.url ? (
                    <a
                      key={source.name}
                      href={source.url}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="inline-flex items-center gap-1 text-sm text-primary hover:underline"
                    >
                      Quelle: {source.name} <ExternalLink className="size-3.5" />
                    </a>
                  ) : (
                    <p key={source.name} className="text-sm text-muted-foreground">
                      Quelle: {source.name}
                    </p>
                  ),
                )}
              </div>
            </div>
          </div>
          <Request work={work} />
        </div>
      )}
    </Page>
  )
}
