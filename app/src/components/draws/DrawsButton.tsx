import { useQuery } from '@tanstack/react-query'
import { router } from 'expo-router'
import { Dices } from 'lucide-react-native'
import { View } from 'react-native'
import { DRAW_FRESH, dataServer, listDraws } from '@shared/draws'
import { useSession } from '@shared/hooks/useAuth'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { t } from '@shared/i18n'

/**
 * Entdecken on phones: the way to the Auslosung, which has no tab since Hörbücher took its place. The number counts
 * running draws with titles left to swipe, like a badge on the old tab would.
 */
export function DrawsButton() {
  const session = useSession()
  const { data: draws = [] } = useQuery({
    queryKey: ['draws'],
    queryFn: () => listDraws(session),
    enabled: !!dataServer(),
    ...DRAW_FRESH,
    refetchInterval: 60_000,
  })
  const open = draws.filter(
    (d) => d.status === 'running' && (d.participants.find((p) => p.id === session.userId)?.swiped ?? 0) < d.itemCount,
  ).length
  return (
    <Button
      variant="secondary"
      icon={Dices}
      accessibilityLabel={open ? t`Auslosung, ${open} offen` : t('Auslosung')}
      onPress={() => router.push('/draws')}
    >
      <Text className="font-medium">{t('Auslosung')}</Text>
      {open > 0 && (
        <View className="min-w-5 items-center rounded-full bg-primary px-1.5">
          <Text className="text-xs font-bold text-primary-foreground">{open}</Text>
        </View>
      )}
    </Button>
  )
}
