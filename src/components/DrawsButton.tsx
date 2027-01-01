import { useQuery } from '@tanstack/react-query'
import { Dices } from 'lucide-react'
import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import { DRAW_FRESH, dataServer, listDraws, openDraws } from '@shared/draws'
import { useSession } from '@shared/hooks/useAuth'

/**
 * Entdecken: the way to the Auslosung, which has no tab since Hörbücher took its place. The number counts running
 * draws with titles left to swipe, like a badge on the old tab would.
 */
export function DrawsButton() {
  const session = useSession()
  const { data: draws = [] } = useQuery({ queryKey: ['draws'], queryFn: () => listDraws(session), enabled: !!dataServer(), ...DRAW_FRESH, refetchInterval: 60_000 })
  const open = openDraws(draws, session.userId)
  return (
    <Button variant="secondary" className="h-12 rounded-xl px-4" asChild>
      <Link to="/draws" aria-label={open ? `Auslosung, ${open} offen` : 'Auslosung'}>
        <Dices className="size-5" />
        Auslosung
        {open > 0 && <span className="min-w-5 rounded-full bg-primary px-1.5 text-center text-xs font-bold text-primary-foreground">{open}</span>}
      </Link>
    </Button>
  )
}
