import { Image } from 'expo-image'
import { router } from 'expo-router'
import { Headphones } from 'lucide-react-native'
import { useState } from 'react'
import { Pressable, View } from 'react-native'
import { MISSING_LABEL, STATUS_LABEL, type Audiobook, type AudiobookRequest } from '@shared/audiobooks'
import { colors } from '@shared/theme'
import { Text } from '@/components/ui/text'
import { haptic } from '@/lib/haptics'
import { cn } from '@/lib/utils'
import { t } from '@shared/i18n'

/** A square cover, or a headphone symbol without one. */
export function Cover({ src, title, className }: { src?: string | null; title: string; className?: string }) {
  const [failed, setFailed] = useState(false)
  return (
    <View className={cn('aspect-square overflow-hidden rounded-lg bg-muted', className)}>
      {src && !failed ? (
        <Image
          source={src}
          recyclingKey={src}
          cachePolicy="memory-disk"
          transition={150}
          contentFit="cover"
          onError={() => setFailed(true)}
          style={{ width: '100%', height: '100%' }}
          accessibilityLabel={title}
        />
      ) : (
        <View className="flex-1 items-center justify-center">
          <Headphones size={28} color={colors.mutedForeground} />
        </View>
      )}
    </View>
  )
}

export function ProgressLine({ value, className }: { value: number; className?: string }) {
  return (
    <View className={cn('h-1 overflow-hidden rounded-full bg-muted', className)}>
      <View className="h-full bg-primary" style={{ width: `${Math.min(1, Math.max(0, value)) * 100}%` }} />
    </View>
  )
}

export const bookHref = (id: string) => `/audiobooks/${encodeURIComponent(id)}` as const

/** A book in a grid or row: cover, title, author and how far the user got; marked when its files are gone. */
export function BookCard({ book, width }: { book: Audiobook; width?: number }) {
  const progress = book.progress?.isFinished ? 1 : (book.progress?.progress ?? 0)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[book.title, book.author, book.missing && MISSING_LABEL].filter(Boolean).join(', ')}
      onPress={() => {
        haptic.tap()
        router.push(bookHref(book.id))
      }}
      className="gap-1.5 active:opacity-80"
      style={width ? { width } : { flex: 1 }}
    >
      <Cover src={book.cover} title={book.title} className={book.missing ? 'opacity-40' : undefined} />
      {progress > 0 && <ProgressLine value={progress} />}
      <Text className="text-sm font-medium" numberOfLines={2}>
        {book.title}
      </Text>
      {!!book.author && (
        <Text className="text-xs text-muted-foreground" numberOfLines={1}>
          {book.author}
        </Text>
      )}
      {book.missing && <Text className="text-xs font-medium text-destructive">{MISSING_LABEL}</Text>}
    </Pressable>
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
  const label = request.attention ? t('Wartet auf dich') : STATUS_LABEL[request.status]
  const tone = request.attention ? 'bg-primary text-primary-foreground' : (TONE[request.status] ?? 'bg-secondary text-secondary-foreground')
  const [bg, fg] = tone.split(' ')
  return (
    <View className={cn('self-start rounded-full px-2.5 py-0.5', bg)}>
      <Text accessibilityLiveRegion="polite" className={cn('text-xs font-medium', fg)}>
        {label}
      </Text>
    </View>
  )
}
