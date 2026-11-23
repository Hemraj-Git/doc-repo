"use client"

import NextLink from "next/link"
import { useState, type ComponentProps } from "react"

type Props = ComponentProps<typeof NextLink>

/**
 * next/link that prefetches only on intent (hover, keyboard focus or touch), not as soon as the
 * link scrolls into view. Every page here is dynamic, so each prefetch renders the app layout on
 * the server with its database queries; prefetching every visible sidebar item and document link
 * made pages compete with dozens of background renders. An explicit `prefetch` is respected.
 */
export default function IntentLink({ prefetch, onMouseEnter, onFocus, onTouchStart, ...props }: Props) {
  const [intent, setIntent] = useState(false)
  if (prefetch !== undefined && prefetch !== null && prefetch !== "auto") {
    return <NextLink prefetch={prefetch} onMouseEnter={onMouseEnter} onFocus={onFocus} onTouchStart={onTouchStart} {...props} />
  }
  return (
    <NextLink
      {...props}
      prefetch={intent ? null : false}
      onMouseEnter={(e) => {
        setIntent(true)
        onMouseEnter?.(e)
      }}
      onFocus={(e) => {
        setIntent(true)
        onFocus?.(e)
      }}
      onTouchStart={(e) => {
        setIntent(true)
        onTouchStart?.(e)
      }}
    />
  )
}
