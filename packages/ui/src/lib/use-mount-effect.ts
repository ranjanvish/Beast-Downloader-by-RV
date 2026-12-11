import { type EffectCallback, useEffect } from 'react'

/**
 * Run setup code once on mount and clean it up on unmount.
 *
 * @param effect The mount-time setup logic.
 */
export const useMountEffect = (effect: EffectCallback): void => {
  // biome-ignore lint/correctness/useExhaustiveDependencies: This hook intentionally captures mount-time setup and cleanup.
  useEffect(effect, [])
}
