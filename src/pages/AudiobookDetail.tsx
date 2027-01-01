import { ArrowLeft, Check, Headphones, Pause, Play, RotateCcw } from 'lucide-react'
import { useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { toast } from 'sonner'
import { Page } from '@/components/AppShell'
import { ChapterList } from '@/components/audiobooks/ChapterList'
import { Cover, ProgressLine } from '@/components/audiobooks/parts'
import { EmptyState } from '@/components/EmptyState'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useListen } from '@/lib/listen'
import { bookChapters, bookLanguage, hours, listenBook, type AudiobookDetail as Detail } from '@shared/audiobooks'
import { useSession } from '@shared/hooks/useAuth'
import { useAudiobook, useAudiobookActions } from '@shared/hooks/useAudiobooks'

function Back() {
  const navigate = useNavigate()
  return (
    <Button variant="ghost" size="sm" className="-ml-2 mb-4" onClick={() => (history.length > 1 ? navigate(-1) : navigate('/audiobooks'))}>
      <ArrowLeft /> Zurück
    </Button>
  )
}

function Facts({ book }: { book: Detail }) {
  const series = book.series.map((s) => (s.sequence ? `${s.name} #${s.sequence}` : s.name))
  const facts: [string, string | undefined][] = [
    ['Autor', book.authors.join(', ') || book.author],
    ['Gelesen von', book.narrators.join(', ') || book.narrator],
    ['Reihe', series.join(', ')],
    ['Länge', book.duration ? hours(book.duration) : undefined],
    ['Sprache', bookLanguage(book.language)],
    ['Erschienen', book.year],
  ]
  return (
    <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1.5 text-sm">
      {facts
        .filter(([, value]) => !!value)
        .map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
    </dl>
  )
}

function Description({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div>
      <p className={open ? 'leading-relaxed whitespace-pre-line text-muted-foreground' : 'line-clamp-5 leading-relaxed text-muted-foreground'}>{text}</p>
      <Button variant="link" size="sm" className="px-0" onClick={() => setOpen(!open)}>
        {open ? 'Weniger' : 'Mehr'}
      </Button>
    </div>
  )
}

/** A book of the library: everything about it, every chapter on the page, listen and mark as heard. */
export default function AudiobookDetail() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const session = useSession()
  const query = useAudiobook(session, id)
  const { finished } = useAudiobookActions(session)
  const { listener, state } = useListen()

  if (query.isLoading) {
    return (
      <Page>
        <Back />
        <div className="flex flex-col gap-6 md:flex-row">
          <Skeleton className="aspect-square w-56 rounded-xl" />
          <div className="flex-1 space-y-3">
            <Skeleton className="h-8 w-2/3" />
            <Skeleton className="h-4 w-1/2" />
          </div>
        </div>
      </Page>
    )
  }
  if (query.isError || !query.data) {
    return (
      <Page>
        <Back />
        <EmptyState icon={Headphones} title="Hörbuch nicht verfügbar" text={query.error?.message}>
          <Button variant="secondary" onClick={() => query.refetch()}>
            Erneut versuchen
          </Button>
        </EmptyState>
      </Page>
    )
  }

  const book = query.data
  const current = state.book?.id === book.id ? state : null
  const chapters = current?.book?.chapters ?? bookChapters(book.chapters, book.tracks)
  const position = current ? current.position : (book.progress?.currentTime ?? 0)
  const heard = book.progress?.isFinished ? 1 : book.duration ? position / book.duration : 0
  const started = !!book.progress && !book.progress.isFinished && book.progress.currentTime > 0

  const listen = async (at?: number) => {
    if (!listener) return
    await listener.open(listenBook(book), { play: true, at })
  }
  const playButton = () => {
    if (current?.playing) return listener?.pause()
    if (current) void listener?.play()
    else void listen()
    navigate('/audiobooks/player')
  }
  const playChapter = (index: number) => {
    if (current) {
      listener?.jumpToChapter(index)
      if (!current.playing) void listener?.play()
    } else void listen(chapters[index].start)
  }

  return (
    <Page>
      <Back />
      <div className="flex flex-col gap-6 md:flex-row md:gap-8">
        <Cover src={book.cover} title={book.title} className="w-56 shrink-0 self-center rounded-xl shadow-xl md:self-start" />
        <div className="min-w-0 flex-1 space-y-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight md:text-3xl">{book.title}</h1>
            {book.subtitle && <p className="text-muted-foreground">{book.subtitle}</p>}
          </div>
          <Facts book={book} />
          {heard > 0 && (
            <div className="space-y-1">
              <ProgressLine value={heard} />
              <p className="text-xs text-muted-foreground">{book.progress?.isFinished ? 'Fertig gehört' : `${Math.round(heard * 100)} % gehört`}</p>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {listener && (
              <Button size="lg" onClick={playButton}>
                {current?.playing ? <Pause /> : <Play />}
                {current?.playing ? 'Pause' : started || current ? 'Weiterhören' : 'Anhören'}
              </Button>
            )}
            <Button
              size="lg"
              variant="secondary"
              disabled={finished.isPending}
              onClick={() =>
                finished.mutate(
                  { id: book.id, finished: !book.progress?.isFinished },
                  { onError: (e) => toast.error(e.message) },
                )
              }
            >
              {book.progress?.isFinished ? <RotateCcw /> : <Check />}
              {book.progress?.isFinished ? 'Als ungehört markieren' : 'Als gehört markieren'}
            </Button>
          </div>
          {book.description && <Description text={book.description} />}
        </div>
      </div>
      {chapters.length > 0 && (
        <section className="mt-8">
          <h2 className="mb-3 text-lg font-semibold">Kapitel ({chapters.length})</h2>
          <ChapterList chapters={chapters} position={position} onPress={playChapter} />
        </section>
      )}
    </Page>
  )
}
