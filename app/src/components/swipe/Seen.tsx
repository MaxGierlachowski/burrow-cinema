import { Check, Eye, ThumbsDown, ThumbsUp } from 'lucide-react-native'
import { useState } from 'react'
import { View } from 'react-native'
import { toast } from 'sonner-native'
import type { FolderItem } from '@shared/folders'
import { useAnswers, useTaste } from '@shared/hooks/useTaste'
import { t } from '@shared/i18n'
import { findSwipe, isSeen, type Answer } from '@shared/swipe/learn'
import { Button } from '@/components/ui/button'
import { Sheet } from '@/components/ui/sheet'

const SEEN_ANSWERS: { answer: Answer; label: string; icon: typeof Eye }[] = [
  { answer: 'good', label: t('Gut'), icon: ThumbsUp },
  { answer: 'bad', label: t('Nicht gut'), icon: ThumbsDown },
  { answer: 'seen', label: t('Weiß nicht mehr'), icon: Eye },
]

type SheetProps = { title?: string; open: boolean; onClose: () => void; onAnswer: (answer: Answer) => void }

/** "Wie fandest du …?" for a title the user has seen. */
export function SeenSheet({ title = '', open, onClose, onAnswer }: SheetProps) {
  return (
    <Sheet open={open} onOpenChange={onClose} title={t`Wie fandest du „${title}“?`}>
      <View className="gap-2">
        {SEEN_ANSWERS.map(({ answer, label, icon }) => (
          <Button
            key={answer}
            size="lg"
            variant="secondary"
            icon={icon}
            preferredFocus={answer === 'good'}
            onPress={() => {
              onClose()
              onAnswer(answer)
            }}
          >
            {label}
          </Button>
        ))}
      </View>
    </Sheet>
  )
}

/** Saves the answer to a title from a folder or title page and offers the way back. */
export function useMarkSeen() {
  const { answerItem } = useAnswers()
  return (item: FolderItem, answer: Answer, tmdbId?: number) =>
    answerItem(item, answer, tmdbId).then(
      (undo) => toast(t('Als gesehen markiert'), { description: item.title, duration: 8000, action: { label: t('Rückgängig'), onClick: undo } }),
      (error: Error) => toast.error(error.message),
    )
}

/** Schon gesehen on the page of a title that is not in Jellyfin; the answer teaches the model. */
export function SeenButton({ item, tmdbId, onSeen }: { item: FolderItem; tmdbId?: number; onSeen?: () => void }) {
  const [asking, setAsking] = useState(false)
  const markSeen = useMarkSeen()
  const swipe = findSwipe(useTaste().data?.swipes ?? [], item, tmdbId)
  const seen = !!swipe && isSeen(swipe)
  return (
    <>
      <Button size="lg" variant="secondary" icon={seen ? Check : Eye} onPress={() => setAsking(true)}>
        {seen ? t('Gesehen') : t('Schon gesehen')}
      </Button>
      <SeenSheet
        title={item.title}
        open={asking}
        onClose={() => setAsking(false)}
        onAnswer={(answer) => {
          void markSeen(item, answer, tmdbId)
          onSeen?.()
        }}
      />
    </>
  )
}
