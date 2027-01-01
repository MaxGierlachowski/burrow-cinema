import { useQueryClient } from '@tanstack/react-query'
import { ChevronRight, Headphones, Search as SearchIcon, SearchX } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Page, PageHeader } from '@/components/AppShell'
import { BookCard, Cover, StatusBadge, requestLink } from '@/components/audiobooks/parts'
import { EmptyState } from '@/components/EmptyState'
import { PluginGuide } from '@/components/PluginGuide'
import { LoadMore } from '@/components/PosterCard'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'
import { foundState, hitFacts, languageName, type AudiobookResult, type AudiobookSort } from '@shared/audiobooks'
import { useSession } from '@shared/hooks/useAuth'
import { useAudiobookLibrary, useAudiobookSearch, useAudiobooksSetUp, useContinueListening, useMyRequests } from '@shared/hooks/useAudiobooks'
import { PLUGIN_HINT } from '@shared/plugin'

const SORTS: { value: AudiobookSort; label: string }[] = [
  { value: 'added', label: 'Neu' },
  { value: 'title', label: 'Titel' },
  { value: 'author', label: 'Autor' },
  { value: 'published', label: 'Jahr' },
]

const BOOK_GRID = 'grid grid-cols-3 gap-x-3 gap-y-5 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6'

function useDebounced(value: string, delay = 400) {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return debounced
}

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-8">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  )
}

function Failed({ error, retry }: { error: Error; retry: () => void }) {
  return (
    <EmptyState icon={SearchX} title="Server nicht erreichbar" text={error.message}>
      <Button variant="secondary" onClick={retry}>
        Erneut versuchen
      </Button>
    </EmptyState>
  )
}

function RowSkeleton() {
  return (
    <div className={BOOK_GRID}>
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="aspect-square rounded-lg" />
      ))}
    </div>
  )
}

function ContinueRow() {
  const query = useContinueListening(useSession())
  if (query.isSuccess && !query.data.length) return null
  return (
    <Section title="Weiterhören">
      {query.isLoading && <RowSkeleton />}
      {query.isError && <Failed error={query.error} retry={() => query.refetch()} />}
      <div className="flex gap-3 overflow-x-auto pb-2">
        {query.data?.map((book) => (
          <div key={book.id} className="w-32 shrink-0">
            <BookCard book={book} />
          </div>
        ))}
      </div>
    </Section>
  )
}

function RequestsSection() {
  const query = useMyRequests(useSession())
  const requests = (query.data ?? []).filter((r) => r.status !== 'cancelled')
  if (query.isSuccess && !requests.length) return null
  return (
    <Section title="Meine Anfragen">
      {query.isLoading && <Skeleton className="h-20 rounded-xl" />}
      {query.isError && <Failed error={query.error} retry={() => query.refetch()} />}
      <div className="grid gap-2 md:grid-cols-2">
        {requests.map((request) => (
          <Link
            key={request.id}
            to={requestLink(request.id)}
            className="flex items-center gap-3 rounded-xl border bg-card p-2.5 transition-colors hover:border-primary/50"
          >
            <Cover src={request.cover} title={request.title} className="size-14 shrink-0 rounded-md" />
            <span className="min-w-0 flex-1 space-y-1">
              <span className="block truncate font-medium">{request.title}</span>
              <span className="block truncate text-xs text-muted-foreground">{[request.author, languageName(request.language)].filter(Boolean).join(' · ')}</span>
              <StatusBadge request={request} />
            </span>
            <ChevronRight className="size-4 text-muted-foreground" />
          </Link>
        ))}
      </div>
    </Section>
  )
}

function ResultRow({ result, term }: { result: AudiobookResult; term: string }) {
  const client = useQueryClient()
  const { notes } = foundState(result)
  const facts = hitFacts(result)
  return (
    <Link
      to={`/audiobooks/work/${encodeURIComponent(result.workId)}?q=${encodeURIComponent(term)}`}
      // The details page shows what the search found; opened later it searches the title again.
      onClick={() => client.setQueryData(['audiobooks', 'work', result.workId], result)}
      className="flex items-center gap-3 rounded-xl border bg-card p-2.5 transition-colors hover:border-primary/50"
    >
      <Cover src={result.cover} title={result.title} className="size-16 shrink-0 rounded-md" />
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="line-clamp-2 font-medium">{result.title}</span>
        <span className={cn('block truncate text-xs text-muted-foreground', !result.author && 'italic')}>{facts.byline}</span>
        {facts.details && <span className="block truncate text-xs text-muted-foreground">{facts.details}</span>}
        {notes.map((note) => (
          <span key={note} className="block truncate text-xs font-medium text-primary">
            {note}
          </span>
        ))}
      </span>
      <ChevronRight className="size-4 text-muted-foreground" />
    </Link>
  )
}

/** One search, two clearly separated answers: books in the library and books to request. */
function SearchResults({ term }: { term: string }) {
  const { library, requests, setUp } = useAudiobookSearch(useSession(), term)
  return (
    <>
      {setUp.library && (
        <Section title="In deiner Bibliothek">
          {library.isLoading && <RowSkeleton />}
          {library.isError && <Failed error={library.error} retry={() => library.refetch()} />}
          {library.isSuccess && !library.data.length && <p className="text-sm text-muted-foreground">Nichts gefunden.</p>}
          <div className={BOOK_GRID}>
            {library.data?.map((book) => (
              <BookCard key={book.id} book={book} />
            ))}
          </div>
        </Section>
      )}
      {setUp.requests && (
        <Section title="Zum Anfragen">
          {requests.isLoading && <Skeleton className="h-20 rounded-xl" />}
          {requests.isError && <Failed error={requests.error} retry={() => requests.refetch()} />}
          {requests.isSuccess && !requests.data.length && <p className="text-sm text-muted-foreground">Shelfarr hat nichts gefunden.</p>}
          <div className="grid gap-2 md:grid-cols-2">
            {requests.data?.map((result) => (
              <ResultRow key={result.workId} result={result} term={term} />
            ))}
          </div>
        </Section>
      )}
    </>
  )
}

function LibrarySection() {
  const [sort, setSort] = useState<AudiobookSort>('added')
  const library = useAudiobookLibrary(useSession(), sort)
  const books = library.data?.pages.flatMap((p) => p.items) ?? []
  return (
    <Section
      title="Bibliothek"
      action={
        <Tabs value={sort} onValueChange={(v) => setSort(v as AudiobookSort)}>
          <TabsList aria-label="Sortierung">
            {SORTS.map((s) => (
              <TabsTrigger key={s.value} value={s.value}>
                {s.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      }
    >
      {library.isLoading && <RowSkeleton />}
      {library.isError && <Failed error={library.error} retry={() => library.refetch()} />}
      {library.isSuccess && !books.length && <EmptyState icon={Headphones} title="Noch keine Hörbücher" text="Die Bibliothek in Audiobookshelf ist leer." />}
      <div className={BOOK_GRID}>
        {books.map((book) => (
          <BookCard key={book.id} book={book} />
        ))}
      </div>
      <LoadMore enabled={!!library.hasNextPage && !library.isFetchingNextPage} onVisible={() => void library.fetchNextPage()} />
    </Section>
  )
}

/**
 * Hörbücher: one search for the library and for requests, then Weiterhören, the user's requests with their live state
 * and the library with sorting and paging. Shows only what is set up (Audiobookshelf, Shelfarr).
 */
export default function Audiobooks() {
  const setUp = useAudiobooksSetUp()
  const [params, setParams] = useSearchParams()
  const [input, setInput] = useState(params.get('q') ?? '')
  const term = useDebounced(input.trim())
  const searching = term.length >= 2
  useEffect(() => setParams(term ? { q: term } : {}, { replace: true }), [term, setParams])

  if (!setUp.library && !setUp.requests) {
    return (
      <Page>
        <PageHeader title="Hörbücher" />
        <EmptyState icon={Headphones} title="Hörbücher sind nicht eingerichtet" text={`Mit Audiobookshelf hörst du Hörbücher hier, mit Shelfarr fragst du neue an. ${PLUGIN_HINT}`}>
          <PluginGuide />
        </EmptyState>
      </Page>
    )
  }

  return (
    <Page>
      <PageHeader title="Hörbücher" subtitle={setUp.library ? 'Hören, weiterhören und anfragen' : 'Neue Hörbücher anfragen'} />
      <div className="relative">
        <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          type="search"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={setUp.library ? 'Hörbücher suchen' : 'Hörbücher zum Anfragen suchen'}
          aria-label="Hörbücher suchen"
          className="h-11 pl-9"
        />
      </div>
      {searching && <SearchResults term={term} />}
      {!searching && setUp.library && <ContinueRow />}
      {!searching && setUp.requests && <RequestsSection />}
      {!searching && !setUp.library && (
        <div className="mt-8">
          <EmptyState icon={Headphones} title="Was möchtest du hören?" text="Such nach Titel oder Autor und frag das Hörbuch in deiner Sprache an." />
        </div>
      )}
      {!searching && setUp.library && <LibrarySection />}
    </Page>
  )
}
