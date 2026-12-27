import { useCallback, useEffect, useState, type ComponentType } from 'react'
import { useReducedMotion } from 'react-native-reanimated'
import { isChristmasSeason, isNewYearSeason } from '@shared/season'
import { ChristmasSleigh } from '@/components/ChristmasSleigh'
import { Fireworks } from '@/components/Fireworks'

const FIRST_MS = Number(process.env.EXPO_PUBLIC_SHOW_DELAY ?? 90) * 1000
const nextGap = () => (10 + Math.random() * 5) * 60_000

type Show = ComponentType<{ onDone: () => void }>
const currentShow = (): Show | null => (isChristmasSeason() ? ChristmasSleigh : isNewYearSeason() ? Fireworks : null)

/**
 * Easter egg for the holidays: every 10 to 15 minutes a sleigh or fireworks, above everything, also during playback.
 * Transform and opacity only, mounted just for the few seconds of a show.
 */
export function SeasonalShow() {
  const [Show, setShow] = useState<Show | null>(null)
  // With reduced motion the system skips animations, a show would only leave a frozen picture.
  const reducedMotion = useReducedMotion()
  useEffect(() => {
    if (reducedMotion) return
    let timer: ReturnType<typeof setTimeout>
    const schedule = (delay: number) => {
      timer = setTimeout(() => {
        const show = currentShow()
        if (show) console.log('Burrow Cinema: seasonal show starts') // the TV smoke test waits for this line
        setShow(() => show)
        schedule(nextGap())
      }, delay)
    }
    schedule(FIRST_MS)
    return () => clearTimeout(timer)
  }, [reducedMotion])
  const done = useCallback(() => setShow(null), [])
  return Show && <Show onDone={done} />
}
