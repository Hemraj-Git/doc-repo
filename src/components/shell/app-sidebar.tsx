"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { Anchor } from "lucide-react"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from "@/components/ui/sidebar"
import type { AccessContext } from "@/lib/auth/permissions"
import { visibleNav, type NavItem } from "@/lib/nav/config"
import { ProductInfo } from "./product-info"

type Props = {
  institute: { name: string; logoUrl: string | null; shortLogoUrl: string | null }
  version: string
  access: AccessContext
  badges: Partial<Record<NonNullable<NavItem["badge"]>, number>>
}

export function AppSidebar({ institute, version, access, badges }: Props) {
  const pathname = usePathname()
  const groups = visibleNav(access)
  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`)

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        {institute.logoUrl ? (
          <>
            {/* Expanded: the client's full logo (it carries the name) */}
            <Link
              href="/dashboard"
              aria-label={`${institute.name} – Dashboard`}
              className="flex h-12 items-center rounded-md px-1 outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring group-data-[collapsible=icon]:hidden"
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- logo from the public branding bucket */}
              <img src={institute.logoUrl} alt={institute.name} className="h-11 w-auto max-w-full object-contain object-left" />
            </Link>
            {/* Collapsed: the short logo, else the left (emblem) part of the main logo */}
            <SidebarMenu className="hidden group-data-[collapsible=icon]:flex">
              <SidebarMenuItem>
                <SidebarMenuButton size="lg" render={<Link href="/dashboard" />} tooltip={institute.name}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- logo from the public branding bucket */}
                  <img
                    src={institute.shortLogoUrl ?? institute.logoUrl}
                    alt=""
                    className={`size-8 shrink-0 ${institute.shortLogoUrl ? "object-contain" : "object-cover object-left"}`}
                  />
                  <span className="sr-only">{institute.name}</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </>
        ) : (
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton size="lg" render={<Link href="/dashboard" />} tooltip={institute.name}>
                {institute.shortLogoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- logo from the public branding bucket
                  <img src={institute.shortLogoUrl} alt="" className="size-8 shrink-0 object-contain" />
                ) : (
                  <span className="flex aspect-square size-8 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
                    <Anchor className="size-4" />
                  </span>
                )}
                <span className="truncate font-semibold">{institute.name}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        )}
      </SidebarHeader>

      <SidebarContent>
        {groups.map((group) => (
          <SidebarGroup key={group.label}>
            <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {group.items.map((item) => {
                  const count = item.badge ? (badges[item.badge] ?? 0) : 0
                  return (
                    <SidebarMenuItem key={item.href}>
                      <SidebarMenuButton
                        render={<Link href={item.href} />}
                        isActive={isActive(item.href)}
                        tooltip={item.title}
                      >
                        <item.icon />
                        <span>{item.title}</span>
                      </SidebarMenuButton>
                      {count > 0 && (
                        <SidebarMenuBadge className="bg-primary text-primary-foreground peer-hover/menu-button:text-primary-foreground peer-data-active/menu-button:text-primary-foreground">
                          {count}
                        </SidebarMenuBadge>
                      )}
                    </SidebarMenuItem>
                  )
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>

      <SidebarFooter>
        <ProductInfo version={version} licensedTo={institute.name} />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}
