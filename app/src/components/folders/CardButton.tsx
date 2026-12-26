import type { LucideIcon } from 'lucide-react-native'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { haptic } from '@/lib/haptics'

/** Small round button on a poster in a folder, e.g. to take the title out. */
export function CardButton({ icon, label, onPress }: { icon: LucideIcon; label: string; onPress: () => void }) {
  return (
    <Button
      size="icon-sm"
      variant="secondary"
      haptics={false}
      accessibilityLabel={label}
      hitSlop={8}
      className="size-7 rounded-full bg-black/60"
      onPress={() => {
        haptic.select()
        onPress()
      }}
    >
      <Icon as={icon} size={16} />
    </Button>
  )
}
