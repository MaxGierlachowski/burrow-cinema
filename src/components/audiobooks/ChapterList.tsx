import { Check } from 'lucide-react'
import { memo, useEffect, useRef } from 'react'
import { chapterAt, chapterState, clock, type Chapter, type ChapterState } from '@shared/audiobooks'
import { cn } from '@/lib/utils'

const STATE_LABEL: Record<ChapterState, string> = { done: 'gehört', current: 'aktuell', open: 'offen' }

type RowProps = { chapter: Chapter; index: number; state: ChapterState; progress: number; onPress: (index: number) => void }

const Row = memo(function Row({ chapter, index, state, progress, onPress }: RowProps) {
  const current = state === 'current'
  const length = clock(chapter.end - chapter.start)
  return (
    <li className="[content-visibility:auto] [contain-intrinsic-size:auto_52px]">
      <button
        type="button"
        data-current={current || undefined}
        aria-current={current ? 'true' : undefined}
        aria-label={`Kapitel ${index + 1}: ${chapter.title}, ${length}, ${STATE_LABEL[state]}`}
        title="Spielt ab dem Anfang des Kapitels"
        onClick={() => onPress(index)}
        className={cn(
          'w-full space-y-2 rounded-xl px-3 py-3 text-left transition-colors hover:bg-accent',
          current && 'border border-primary/50 bg-primary/10',
        )}
      >
        <span className="flex items-center gap-3">
          <span className={cn('w-8 text-sm tabular-nums', current ? 'font-semibold text-primary' : 'text-muted-foreground')}>{index + 1}</span>
          <span className={cn('line-clamp-2 flex-1', current && 'font-semibold', state === 'done' && 'text-muted-foreground')}>{chapter.title}</span>
          <span className="text-xs tabular-nums text-muted-foreground">{length}</span>
          <span className="w-5">{state === 'done' && <Check className="ml-auto size-4 text-muted-foreground" />}</span>
        </span>
        {current && (
          <span className="ml-11 block h-1 overflow-hidden rounded-full bg-muted">
            <span className="block h-full bg-primary" style={{ width: `${progress * 100}%` }} />
          </span>
        )}
      </button>
    </li>
  )
})

/**
 * Every chapter of a book with its state: heard, current (with its progress) or open. The details page and the player
 * both use it; a tap plays from the chapter's start. Rows off screen are skipped by the browser (content-visibility),
 * so books with hundreds of chapters scroll smoothly.
 */
export function ChapterList({ chapters, position, onPress, scrollToCurrent }: { chapters: Chapter[]; position: number; onPress: (index: number) => void; scrollToCurrent?: boolean }) {
  const current = chapterAt(chapters, position)
  const list = useRef<HTMLOListElement>(null)
  useEffect(() => {
    if (scrollToCurrent) list.current?.querySelector('[data-current]')?.scrollIntoView({ block: 'center' })
    // Only when the list opens; later it follows without moving under the user's finger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollToCurrent])
  return (
    <ol ref={list} aria-label="Kapitel" className="space-y-1">
      {chapters.map((chapter, index) => {
        const { state, progress } = chapterState(chapter, index, current, position)
        return <Row key={index} chapter={chapter} index={index} state={state} progress={state === 'current' ? Math.round(progress * 50) / 50 : 0} onPress={onPress} />
      })}
    </ol>
  )
}
