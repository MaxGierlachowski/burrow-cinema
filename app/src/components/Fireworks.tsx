import { useEffect, useState } from 'react'
import { StyleSheet, useWindowDimensions, View } from 'react-native'
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated'
import { tvScale } from '@/lib/tv'

const ROCKETS = 5
const GAP_MS = 1100 // between two launches
const RISE_MS = 1400
const BURST_MS = 2400
const SHOW_MS = (ROCKETS - 1) * GAP_MS + RISE_MS + BURST_MS

const ROCKET = require('../../assets/images/fireworks/rocket.webp')
const ROCKET_SIZE = { width: 30 * tvScale, height: 144 * tvScale }
const BURSTS = [
  require('../../assets/images/fireworks/burst-gold.webp'),
  require('../../assets/images/fireworks/burst-red.webp'),
  require('../../assets/images/fireworks/burst-blue.webp'),
  require('../../assets/images/fireworks/burst-violet.webp'),
]

const between = (min: number, max: number) => min + Math.random() * (max - min)
const shuffled = <T,>(items: T[]) =>
  items.map((item) => ({ item, order: Math.random() })).sort((a, b) => a.order - b.order).map(({ item }) => item)

/** Where each rocket bursts: every one in its own fifth of the screen, in random order and height. */
function planShow(width: number, height: number) {
  const colors = shuffled(BURSTS)
  return shuffled(Array.from({ length: ROCKETS }, (_, i) => i)).map((lane, i) => ({
    launch: i * GAP_MS,
    x: (width * (lane + between(0.3, 0.7))) / ROCKETS,
    y: height * between(0.18, 0.45),
    size: Math.min(width, height) * between(0.5, 0.75),
    burst: colors[i % colors.length],
  }))
}

type RocketPlan = ReturnType<typeof planShow>[number]

/** Rises from the bottom edge, slowing down, then opens into a burst that sinks a little and fades. */
function Rocket({ plan, clock, height }: { plan: RocketPlan; clock: SharedValue<number>; height: number }) {
  const { launch, x, y, size, burst } = plan
  const rocket = useAnimatedStyle(() => {
    const t = (clock.value - launch) / RISE_MS
    if (t < 0 || t >= 1) return { opacity: 0 }
    return { opacity: 1, transform: [{ translateY: y + (height - y) * (1 - t) ** 2 }] }
  })
  const explosion = useAnimatedStyle(() => {
    const t = (clock.value - launch - RISE_MS) / BURST_MS
    if (t < 0 || t >= 1) return { opacity: 0 }
    return {
      opacity: Math.min(1, (1 - t) * 1.8),
      transform: [{ translateY: size * 0.12 * t * t }, { scale: 1 - 0.95 * (1 - t) ** 5 }],
    }
  })
  return (
    <>
      <Animated.Image
        source={ROCKET}
        fadeDuration={0}
        style={[styles.item, ROCKET_SIZE, { left: x - ROCKET_SIZE.width / 2 }, rocket]}
      />
      <Animated.Image
        source={burst}
        fadeDuration={0}
        style={[styles.item, { left: x - size / 2, top: y - size / 2, width: size, height: size }, explosion]}
      />
    </>
  )
}

/** New Year: five rockets rise from the bottom edge and burst across the screen. */
export function Fireworks({ onDone }: { onDone: () => void }) {
  const { width, height } = useWindowDimensions()
  const [rockets] = useState(() => planShow(width, height))
  const clock = useSharedValue(0)
  useEffect(() => {
    clock.value = withTiming(SHOW_MS, { duration: SHOW_MS, easing: Easing.linear })
    const timer = setTimeout(onDone, SHOW_MS + 500)
    return () => clearTimeout(timer)
  }, [clock, onDone])
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {rockets.map((plan) => (
        <Rocket key={plan.launch} plan={plan} clock={clock} height={height} />
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  item: { position: 'absolute', top: 0, opacity: 0 },
})
