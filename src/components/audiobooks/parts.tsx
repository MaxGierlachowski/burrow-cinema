import { Headphones } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { MISSING_LABEL, STATUS_LABEL, type Audiobook, type AudiobookRequest } from '@shared/audiobooks'
import { cn } from '@/lib/utils'

export const bookLink = (id: string) => `/audiobooks/${encodeURIComponent(id)}`
export const requestLink = (id: number) => `/audiobooks/request/${id}`

export function Cover({ src, title, className }: { src?: string | null; title: string; className?: string }) {
  const [failed, setFailed] = useState(false)
  return (
    <div className={cn('aspect-square overflow-hidden rounded-lg bg-muted', className)}>
      {src && !failed ? (
        <img src={src} alt={title} loading="lazy" onError={() => setFailed(true)} className="size-full object-cover" />
      ) : (
        <div className="grid size-full place-items-center text-muted-foreground">
          <Headphones className="size-7" />
        </div>
      )}
    </div>
  )
}

export function ProgressLine({ value, className }: { value: number; className?: string }) {
  return (
    <div className={cn('h-1 overflow-hidden rounded-full bg-muted', className)}>
      <div className="h-full bg-primary" style={{ width: `${Math.min(1, Math.max(0, value)) * 100}%` }} />
    </div>
  )
}

/** A book in a grid or row: cover, title, author and how far the user got; marked when its files are gone. */
export function BookCard({ book }: { book: Audiobook }) {
  const progress = book.progress?.isFinished ? 1 : (book.progress?.progress ?? 0)
  return (
    <Link to={bookLink(book.id)} className="group block space-y-1.5">
      <Cover
        src={book.cover}
        title={book.title}
        className={cn('shadow-md ring-1 ring-white/5 transition group-hover:ring-primary/60', book.missing && 'opacity-40')}
      />
      {progress > 0 && <ProgressLine value={progress} />}
      <p className="line-clamp-2 text-sm font-medium">{book.title}</p>
      {book.author && <p className="truncate text-xs text-muted-foreground">{book.author}</p>}
      {book.missing && <p className="text-xs font-medium text-destructive">{MISSING_LABEL}</p>}
    </Link>
  )
}

const TONE: Partial<Record<AudiobookRequest['status'], string>> = {
  completed: 'bg-emerald-500/20 text-emerald-300',
  failed: 'bg-destructive/20 text-destructive',
  not_found: 'bg-destructive/20 text-destructive',
  cancelled: 'bg-muted text-muted-foreground',
}

/** The state of a request; Shelfarr waiting for the user wins over the state. */
export function StatusBadge({ request }: { request: Pick<AudiobookRequest, 'status' | 'attention'> }) {
  return (
    <span
      aria-live="polite"
      className={cn(
        'inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium',
        request.attention ? 'bg-primary text-primary-foreground' : (TONE[request.status] ?? 'bg-secondary text-secondary-foreground'),
      )}
    >
      {request.attention ? 'Wartet auf dich' : STATUS_LABEL[request.status]}
    </span>
  )
}
