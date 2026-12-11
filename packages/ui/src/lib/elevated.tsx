'use client'

import type { ComponentPropsWithoutRef, ReactNode, Ref } from 'react'
import { cn } from './cn'
import { surfaceClasses } from './surface-classes'
import { SurfaceProvider, useSurface } from './surface-context'

interface ElevatedProps extends ComponentPropsWithoutRef<'div'> {
  /**
   * Steps above the current substrate.
   *
   * The component's own surface level becomes `min(substrate + offset, 8)`
   * and is re-provided to descendants via SurfaceProvider, so further
   * nesting walks up the ladder automatically.
   *
   * Conventional offsets:
   *   2 — dropdown / popover / select menu
   *   4 — dialog / modal
   */
  offset: number
  /**
   * Override for the shadow level. Defaults to the computed surface level.
   *
   * Pass a fixed value when the component should keep a constant shadow
   * weight regardless of how deeply it's nested — e.g. a dropdown always
   * reads `shadow-surface-3` whether it opens on the page or inside a
   * dialog, even though its background tracks the substrate.
   */
  shadowLevel?: number
  children?: ReactNode
}

const Elevated = ({
  offset,
  shadowLevel,
  className,
  children,
  ref,
  ...props
}: ElevatedProps & { ref?: Ref<HTMLDivElement> }) => {
  const substrate = useSurface()
  const level = Math.min(substrate + offset, 8)
  return (
    <SurfaceProvider value={level}>
      <div
        className={cn(surfaceClasses(level, shadowLevel ?? level), className)}
        ref={ref}
        {...props}
      >
        {children}
      </div>
    </SurfaceProvider>
  )
}
Elevated.displayName = 'Elevated'

export { Elevated }
