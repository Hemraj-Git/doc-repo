import Image from "next/image"
import { cn } from "@/lib/utils"

type Props = {
  src: string
  alt: string
  /** Sets the box the logo fits in, e.g. "h-11 w-full". */
  className?: string
  /** "contain" shows the whole logo; "cover-left" fills a square with its left edge (the emblem). */
  fit?: "contain" | "cover-left"
  /** Largest width the logo is shown at, in CSS pixels, so the optimiser picks a small file. */
  width: number
  priority?: boolean
}

/** An institute logo from the branding bucket, resized and cached by the image optimiser. */
export function InstituteLogo({ src, alt, className, fit = "contain", width, priority }: Props) {
  return (
    <span className={cn("relative block shrink-0", className)}>
      <Image
        src={src}
        alt={alt}
        fill
        sizes={`${width}px`}
        priority={priority}
        className={fit === "contain" ? "object-contain object-left" : "object-cover object-left"}
      />
    </span>
  )
}
