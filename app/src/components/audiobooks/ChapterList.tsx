import { FlashList } from '@shopify/flash-list'
import { Check } from 'lucide-react-native'
import { memo, type ReactElement } from 'react'
import { Pressable, View, type StyleProp, type ViewStyle } from 'react-native'
import { chapterAt, chapterState, clock, type Chapter, type ChapterState } from '@shared/audiobooks'
import { colors } from '@shared/theme'
import { Text } from '@/components/ui/text'
import { haptic } from '@/lib/haptics'
import { cn } from '@/lib/utils'
import { t } from '@shared/i18n'

const STATE_LABEL: Record<ChapterState, string> = { done: t('gehört'), current: t('aktuell'), open: t('offen') }

type RowProps = { chapter: Chapter; index: number; state: ChapterState; progress: number; onPress: (index: number) => void }

const Row = memo(function Row({ chapter, index, state, progress, onPress }: RowProps) {
  const current = state === 'current'
  const length = clock(chapter.end - chapter.start)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t`Kapitel ${index + 1}: ${chapter.title}, ${length}, ${STATE_LABEL[state]}`}
      accessibilityHint={t('Spielt ab dem Anfang des Kapitels')}
      accessibilityState={{ selected: current }}
      onPress={() => {
        haptic.tap()
        onPress(index)
      }}
      className={cn('mb-1 gap-2 rounded-xl px-3 py-3 active:bg-accent', current && 'border border-primary/50 bg-primary/10')}
    >
      <View className="flex-row items-center gap-3">
        <Text className={cn('w-8 text-sm tabular-nums', current ? 'font-semibold text-primary' : 'text-muted-foreground')}>
          {index + 1}
        </Text>
        <Text className={cn('flex-1', current && 'font-semibold', state === 'done' && 'text-muted-foreground')} numberOfLines={2}>
          {chapter.title}
        </Text>
        <Text className="text-xs tabular-nums text-muted-foreground">{length}</Text>
        <View className="w-5 items-end">{state === 'done' && <Check size={16} color={colors.mutedForeground} />}</View>
      </View>
      {current && (
        <View className="ml-11 h-1 overflow-hidden rounded-full bg-muted">
          <View className="h-full bg-primary" style={{ width: `${progress * 100}%` }} />
        </View>
      )}
    </Pressable>
  )
})

type Props = {
  chapters: Chapter[]
  /** Where the book stands: the playing position, or the saved one. */
  position: number
  onPress: (index: number) => void
  header?: ReactElement
  footer?: ReactElement
  /** Opens scrolled to the current chapter (the player's list). */
  scrollToCurrent?: boolean
  contentContainerStyle?: StyleProp<ViewStyle>
}

/**
 * Every chapter of a book with its number, title, length and state, the current one highlighted with its progress.
 * Virtualised, so books with hundreds of chapters scroll smoothly; the details page and the player use it alike.
 */
export function ChapterList({ chapters, position, onPress, header, footer, scrollToCurrent, contentContainerStyle }: Props) {
  const current = chapterAt(chapters, position)
  return (
    <FlashList
      data={chapters}
      keyExtractor={(chapter, index) => `${index}-${chapter.start}`}
      extraData={position}
      initialScrollIndex={scrollToCurrent && current > 0 ? current : undefined}
      renderItem={({ item, index }) => {
        const { state, progress } = chapterState(item, index, current, position)
        return <Row chapter={item} index={index} state={state} progress={progress} onPress={onPress} />
      }}
      ListHeaderComponent={header}
      ListFooterComponent={footer}
      contentContainerStyle={contentContainerStyle as object}
    />
  )
}
