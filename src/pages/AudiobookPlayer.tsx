import { ChevronDown, ListOrdered, Loader2, Moon, Pause, Play, RotateCcw, RotateCw, SkipBack, SkipForward } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { Page } from '@/components/AppShell'
import { ChapterList } from '@/components/audiobooks/ChapterList'
import { Cover } from '@/components/audiobooks/parts'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useListen } from '@/lib/listen'
import { chapterAt, clock, seekRange } from '@shared/audiobooks'
import { RATES, SLEEP_MINUTES, type ListenState } from '@shared/listen'

/** The clock for the sleep timer's minutes left, ticking while one runs. */
function useNow(running: boolean) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(timer)
  }, [running])
  return now
}

function sleepLabel(sleep: ListenState['sleep'], now: number) {
  if (!sleep) return 'Schlaf-Timer'
  if (sleep.kind === 'chapter') return 'Kapitelende'
  return `${Math.min(sleep.minutes, Math.max(1, Math.ceil((sleep.endsAt - now) / 60_000)))} Min.`
}

/** The audiobook that plays: chapters, seeking, speed and sleep timer. */
export default function AudiobookPlayer() {
  const { listener, state } = useListen()
  const navigate = useNavigate()
  const [wholeBook, setWholeBook] = useState(false)
  const [chaptersOpen, setChaptersOpen] = useState(false)
  const now = useNow(state.sleep?.kind === 'minutes')
  const book = state.book

  if (!listener || !book) {
    return (
      <Page className="grid min-h-[60dvh] place-items-center text-center">
        <div className="space-y-4">
          <p className="text-muted-foreground">Gerade läuft kein Hörbuch.</p>
          <Button variant="secondary" asChild>
            <Link to="/audiobooks">Zu den Hörbüchern</Link>
          </Button>
        </div>
      </Page>
    )
  }

  const index = chapterAt(book.chapters, state.position)
  const chapter = book.chapters[index]
  const range = seekRange(book.chapters, state.position, book.duration, wholeBook)
  const inRange = Math.max(0, state.position - range.start)
  const length = range.end - range.start
  const busy = state.phase === 'loading' || state.buffering
  const sleepValue = state.sleep ? (state.sleep.kind === 'chapter' ? 'chapter' : String(state.sleep.minutes)) : 'off'

  return (
    <Page className="max-w-xl">
      <div className="mb-2 flex items-center justify-between">
        <Button variant="ghost" size="icon-lg" aria-label="Player verkleinern" onClick={() => (history.length > 1 ? navigate(-1) : navigate('/audiobooks'))}>
          <ChevronDown />
        </Button>
        <p className="truncate text-sm font-medium text-muted-foreground">{book.author}</p>
        <span className="size-9" />
      </div>

      <Cover src={book.cover} title={book.title} className="mx-auto w-full max-w-80 rounded-2xl shadow-2xl" />

      <div className="mt-6 space-y-1">
        <h1 className="text-xl font-bold">{book.title}</h1>
        {chapter && (
          <button
            type="button"
            data-testid="player-chapter"
            aria-label={`Aktuelles Kapitel: ${chapter.title}. Kapitel anzeigen`}
            onClick={() => setChaptersOpen(true)}
            className="block max-w-full truncate text-left text-primary hover:underline"
          >
            Kapitel {index + 1}: {chapter.title}
          </button>
        )}
        {state.phase === 'error' && (
          <p role="alert" className="text-sm text-destructive">
            {state.error}
          </p>
        )}
      </div>

      <div className="mt-5 space-y-2">
        <input
          type="range"
          aria-label="Position"
          aria-valuetext={`${clock(inRange)} von ${clock(length)}`}
          min={0}
          max={Math.max(1, length)}
          step={1}
          value={Math.min(inRange, length)}
          onChange={(e) => listener.seekTo(range.start + Number(e.target.value))}
          className="w-full accent-primary"
        />
        <div className="flex justify-between text-xs text-muted-foreground tabular-nums">
          <span>{clock(inRange)}</span>
          <span>-{clock(Math.max(0, length - inRange) / state.rate)}</span>
        </div>
        {book.chapters.length > 0 && (
          <Tabs value={wholeBook ? 'book' : 'chapter'} onValueChange={(v) => setWholeBook(v === 'book')}>
            <TabsList className="w-full" aria-label="Zeitleiste">
              <TabsTrigger value="chapter">Kapitel</TabsTrigger>
              <TabsTrigger value="book">Ganzes Buch</TabsTrigger>
            </TabsList>
          </Tabs>
        )}
      </div>

      <div className="mt-5 flex items-center justify-between">
        <Button variant="ghost" size="icon-lg" aria-label="Vorheriges Kapitel" disabled={!book.chapters.length} onClick={() => listener.previousChapter()}>
          <SkipBack />
        </Button>
        <Button variant="ghost" size="icon-lg" aria-label="30 Sekunden zurück" onClick={() => listener.skip(-30)}>
          <RotateCcw />
        </Button>
        <Button className="size-16 rounded-full" aria-label={state.playing ? 'Pause' : 'Abspielen'} disabled={state.phase !== 'ready'} onClick={listener.toggle}>
          {busy ? <Loader2 className="size-7 animate-spin" /> : state.playing ? <Pause className="size-7" /> : <Play className="size-7" />}
        </Button>
        <Button variant="ghost" size="icon-lg" aria-label="30 Sekunden vor" onClick={() => listener.skip(30)}>
          <RotateCw />
        </Button>
        <Button variant="ghost" size="icon-lg" aria-label="Nächstes Kapitel" disabled={index >= book.chapters.length - 1} onClick={() => listener.nextChapter()}>
          <SkipForward />
        </Button>
      </div>

      <div className="mt-5 flex flex-wrap justify-center gap-2">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="secondary" aria-label={`Tempo ${state.rate}x`}>
              {state.rate}x
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuRadioGroup value={String(state.rate)} onValueChange={(v) => listener.setRate(Number(v))}>
              {RATES.map((rate) => (
                <DropdownMenuRadioItem key={rate} value={String(rate)}>
                  {rate}x
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="secondary">
              <Moon /> {sleepLabel(state.sleep, now)}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuRadioGroup
              value={sleepValue}
              onValueChange={(v) => listener.setSleep(v === 'off' ? null : v === 'chapter' ? 'chapter' : Number(v))}
            >
              <DropdownMenuRadioItem value="off">Aus</DropdownMenuRadioItem>
              {SLEEP_MINUTES.map((m) => (
                <DropdownMenuRadioItem key={m} value={String(m)}>
                  {m} Minuten
                </DropdownMenuRadioItem>
              ))}
              {book.chapters.length > 0 && <DropdownMenuRadioItem value="chapter">Am Ende des Kapitels</DropdownMenuRadioItem>}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        {book.chapters.length > 0 && (
          <Button variant="secondary" onClick={() => setChaptersOpen(true)}>
            <ListOrdered /> Kapitel
          </Button>
        )}
      </div>

      <Dialog open={chaptersOpen} onOpenChange={setChaptersOpen}>
        <DialogContent className="flex max-h-[85dvh] flex-col">
          <DialogHeader>
            <DialogTitle>Kapitel ({book.chapters.length})</DialogTitle>
          </DialogHeader>
          <div className="-mx-2 min-h-0 flex-1 overflow-y-auto px-2">
            <ChapterList
              chapters={book.chapters}
              position={state.position}
              scrollToCurrent
              onPress={(i) => {
                listener.jumpToChapter(i)
                if (!state.playing) void listener.play()
                setChaptersOpen(false)
              }}
            />
          </div>
        </DialogContent>
      </Dialog>
    </Page>
  )
}
