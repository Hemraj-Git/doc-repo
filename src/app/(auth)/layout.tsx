import Image from "next/image"
import { BarChart3, FileClock, GitBranch, ShieldCheck } from "lucide-react"
import { PRODUCT_FULL_NAME, PRODUCT_NAME } from "@/lib/product"
import { publicInstitute } from "@/lib/verification/site"

const HIGHLIGHTS = [
  { icon: FileClock, text: "Every version kept, with owner and timestamp" },
  { icon: GitBranch, text: "Access follows your department hierarchy" },
  { icon: ShieldCheck, text: "Review and approval before documents go live" },
  { icon: BarChart3, text: "KPIs tracked with evidence, scoring and sign-off" },
]

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  const institute = await publicInstitute()

  return (
    <div className="grid min-h-svh lg:grid-cols-2">
      <aside className="relative hidden flex-col overflow-hidden bg-[#044aed] p-10 text-primary-foreground lg:flex">
        {/* Background: plain blue at the top (behind the text), illustration at the bottom. */}
        <Image src="/brand/login-bg.jpg" alt="" fill sizes="50vw" className="object-cover object-bottom" />
        {/* Keeps the text area plain blue on short screens, where the illustration reaches higher. */}
        <div aria-hidden className="absolute inset-x-0 top-0 h-[60%] bg-linear-to-b from-[#044aed] from-55% to-transparent" />
        <div className="relative space-y-2">
          <Image
            src="/brand/cgmatrix-white.svg"
            alt={PRODUCT_NAME}
            width={750}
            height={142}
            unoptimized
            priority
            className="h-10 w-auto"
          />
          <p className="text-sm text-primary-foreground/75">{PRODUCT_FULL_NAME}</p>
        </div>
        <div className="relative mt-[7vh] max-w-md space-y-6 [@media(min-height:850px)]:mt-[12vh]">
          <h2 className="text-3xl font-semibold leading-tight">
            Compliance and governance in one place — traceable from first draft to approval.
          </h2>
          <ul className="space-y-3 text-primary-foreground/85">
            {HIGHLIGHTS.map(({ icon: Icon, text }) => (
              <li key={text} className="flex items-center gap-3">
                <Icon className="size-5 shrink-0" />
                {text}
              </li>
            ))}
          </ul>
        </div>
        <p className="relative mt-auto pt-10 text-sm text-primary-foreground/80 [text-shadow:0_1px_2px_rgb(0_0_0/0.35)]">A product of PMV · Powered by HMS Digital Solutions</p>
      </aside>
      <main className="flex items-center justify-center bg-card p-6 sm:p-10">
        <div className="w-full max-w-sm">
          {/* Small screens: the product logo (the blue panel is hidden) */}
          <Image
            src="/brand/cgmatrix.svg"
            alt={PRODUCT_NAME}
            width={750}
            height={142}
            unoptimized
            priority
            className="mb-8 h-7 w-auto lg:hidden"
          />
          {/* The client organisation, from Institute settings */}
          {institute.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- logo from the public branding bucket
            <img src={institute.logoUrl} alt={institute.name} className="mb-8 h-14 w-auto max-w-full object-contain object-left" />
          ) : (
            <p className="mb-8 text-lg font-semibold">{institute.name}</p>
          )}
          {children}
        </div>
      </main>
    </div>
  )
}
