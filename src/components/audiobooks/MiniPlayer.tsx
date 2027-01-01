import { Loader2, Pause, Play, X } from 'lucide-react'
import { Link, useLocation } from 'react-router'
import { Button } from '@/components/ui/button'
import { useListen } from '@/lib/listen'
import { Cover, ProgressLine } from './parts'

/**
 * The book that plays, above the tab bar on phones and at the bottom corner on wide screens, on every page but the
 * player itself. Tapping it opens the player.
 */
export function MiniPlayer() {
  const { listener, state } = useListen()
  const { pathname } = useLocation()
  const book = state.book
  if (!listener || !book || pathname === '/audiobooks/player') return null
  const busy = state.phase === 'loading' || state.buffering
  return (
    <div
      data-testid="mini-player"
      className="fixed inset-x-2 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-40 overflow-hidden rounded-xl border bg-card/95 shadow-xl backdrop-blur-xl md:inset-x-auto md:right-6 md:bottom-6 md:w-96"
    >
      <div className="flex items-center gap-3 p-2">
        <Link to="/audiobooks/player" aria-label={`${book.title}, Player öffnen`} className="flex min-w-0 flex-1 items-center gap-3">
          <Cover src={book.cover} title={book.title} className="size-11 shrink-0 rounded-md" />
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium">{book.title}</span>
            <span className={state.error ? 'block truncate text-xs text-destructive' : 'block truncate text-xs text-muted-foreground'}>
              {state.error ?? book.author}
            </span>
          </span>
        </Link>
        <Button
          size="icon-lg"
          variant="ghost"
          aria-label={state.playing ? 'Pause' : 'Abspielen'}
          disabled={state.phase !== 'ready'}
          onClick={listener.toggle}
        >
          {busy ? <Loader2 className="animate-spin" /> : state.playing ? <Pause /> : <Play />}
        </Button>
        <Button size="icon-lg" variant="ghost" aria-label="Hörbuch schließen" onClick={() => void listener.stop()}>
          <X />
        </Button>
      </div>
      <ProgressLine value={book.duration ? state.position / book.duration : 0} className="rounded-none" />
    </div>
  )
}
