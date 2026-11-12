"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import Script from "next/script"

type TurnstileApi = {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string
  reset: (id?: string) => void
}
const api = () => (window as unknown as { turnstile?: TurnstileApi }).turnstile

/**
 * Cloudflare Turnstile check for a plain <form>: renders the widget and puts its token in a
 * hidden input (default name "captchaToken"). Change `resetKey` after each submit — tokens
 * are single-use — to get a fresh one.
 */
export function TurnstileField({ siteKey, name = "captchaToken", resetKey }: { siteKey: string; name?: string; resetKey?: unknown }) {
  const box = useRef<HTMLDivElement>(null)
  const widget = useRef<string | null>(null)
  const [token, setToken] = useState("")

  const render = useCallback(() => {
    const t = api()
    if (!t || !box.current || widget.current) return
    widget.current = t.render(box.current, {
      sitekey: siteKey,
      callback: (value: string) => setToken(value),
      "expired-callback": () => setToken(""),
      "error-callback": () => setToken(""),
    })
  }, [siteKey])
  useEffect(render, [render])

  useEffect(() => {
    if (resetKey === undefined || !widget.current) return
    setToken("")
    api()?.reset(widget.current)
  }, [resetKey])

  return (
    <>
      <Script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit" strategy="afterInteractive" onReady={render} />
      <div ref={box} className="min-h-[65px]" />
      <input type="hidden" name={name} value={token} />
    </>
  )
}
