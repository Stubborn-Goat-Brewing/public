"use client"

import { SiteHeader } from "@/components/site-header"
import { SiteFooter } from "@/components/site-footer"
import menuDataJson from "@/data/menu.json"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Baby } from "lucide-react"
import { slugify } from "@/lib/admin/slug"
import { cn } from "@/lib/utils"

type MenuTag = "vegetarian" | "ngi" | "new" | "happyHour" | "kennett"

interface MenuItem {
  name: string
  description: string
  price?: number
  tags?: MenuTag[]
  note?: string
}

type DisplayedTag = Exclude<MenuTag, "new">

const TAG_BADGES: Record<DisplayedTag, { label: string; title: string; className: string; description: string }> = {
  vegetarian: {
    label: "V",
    title: "Vegetarian",
    className: "border-promo/40 text-promo",
    description: "Vegetarian",
  },
  ngi: {
    label: "NGI",
    title: "No gluten-containing ingredients",
    className: "border-foreground/30 text-foreground/80",
    description:
      "No gluten-containing ingredients. Base recipe only. Shared kitchen/fryers: cross-contact possible; not guaranteed gluten-free.",
  },
  happyHour: {
    label: "Happy Hour $6",
    title: "Happy hour price: $6",
    className: "border-primary bg-primary text-primary-foreground",
    description: "Marked shareables are $6 each during happy hour.",
  },
  kennett: {
    label: "KSQ Feature",
    title: "Kennett Square feature",
    className: "border-promo bg-promo text-promo-foreground",
    description:
      "Kennett Square feature. Coming soon to Kennett Square! Stay tuned to our social media for announcements and our opening date.",
  },
}

const BADGE_ORDER: DisplayedTag[] = ["vegetarian", "ngi", "happyHour", "kennett"]

function Badge({ tag }: { tag: DisplayedTag }) {
  const badge = TAG_BADGES[tag]
  return (
    <span
      title={badge.title}
      className={cn(
        "inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-xs font-semibold leading-none",
        badge.className,
      )}
    >
      <span aria-hidden="true">{badge.label}</span>
      <span className="sr-only">{badge.title}</span>
    </span>
  )
}

function ItemBadges({ tags }: { tags?: MenuTag[] }) {
  const badges = BADGE_ORDER.filter((tag) => tags?.includes(tag))
  return badges.map((tag) => <Badge key={tag} tag={tag} />)
}

function BadgeLegend() {
  return (
    <section aria-labelledby="menu-key" className="container py-8 md:py-12">
      <div className="mx-auto max-w-5xl">
        <h2 id="menu-key" className="mb-4 text-xl font-bold">
          Menu Key
        </h2>
        <dl className="grid gap-3 text-sm leading-relaxed text-muted-foreground sm:grid-cols-2">
          {BADGE_ORDER.map((tag) => (
            <div key={tag} className="flex items-start gap-2">
              <dt
                className={cn(
                  "shrink-0 rounded-full border px-2 py-0.5 text-xs font-semibold",
                  TAG_BADGES[tag].className,
                )}
              >
                {TAG_BADGES[tag].label}
              </dt>
              <dd>{TAG_BADGES[tag].description}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  )
}

interface MenuCategory {
  category: string
  description?: string
  items: MenuItem[]
}

interface KidsMenu {
  title: string
  description: string
  price: number
  items: { name: string }[]
}

interface MenuData {
  food: MenuCategory[]
  kids: KidsMenu
  sauces: string[]
}

// Static content read from the bundled JSON; no runtime fetch.
const menuData = menuDataJson as MenuData

export function FoodClient() {
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader />

      <main className="flex-1">
        <div className="container pt-8 md:pt-10 pb-4">
          <div className="text-center">
            <h1 className="text-4xl font-bold tracking-tight sm:text-5xl mb-3">Food</h1>
            <p className="text-muted-foreground max-w-2xl mx-auto">
              Fresh, made-to-order shareables, smash burgers, cheesesteaks, and more to pair with our craft beer.
            </p>
          </div>
        </div>

        <div className="pb-8 md:pb-12">
          {menuData.food.map((section, idx) => (
            <section
              key={idx}
              id={slugify(section.category)}
              className={`scroll-mt-24 py-8 md:py-12 ${idx % 2 === 1 ? "bg-primary/5" : ""}`}
            >
              <div className="container">
                <h2 className="text-3xl font-bold tracking-tighter sm:text-4xl md:text-5xl mb-3 text-center text-balance">
                  {section.category}
                </h2>
                {section.description && (
                  <p className="text-muted-foreground max-w-2xl mx-auto text-center mb-8">{section.description}</p>
                )}
                {!section.description && <div className="mb-8" />}

                <div className="grid gap-6 md:grid-cols-2 max-w-5xl mx-auto">
                  {section.items.map((item, itemIdx) => (
                    <Card
                      key={itemIdx}
                      className={cn("bg-card", item.tags?.includes("kennett") && "border-promo/40 bg-promo/5")}
                    >
                      <CardHeader>
                        <div className="flex items-start justify-between gap-4">
                          <div className="flex flex-wrap items-center gap-2">
                            <CardTitle className="text-lg">{item.name}</CardTitle>
                            <ItemBadges tags={item.tags} />
                          </div>
                          {item.price && <span className="text-lg font-bold text-primary">${item.price}</span>}
                        </div>
                      </CardHeader>
                      <CardContent className="flex flex-col gap-2">
                        <CardDescription className="text-base">{item.description}</CardDescription>
                        {item.note && <p className="text-sm font-semibold italic leading-relaxed">{item.note}</p>}
                      </CardContent>
                    </Card>
                  ))}
                </div>

                {section.category === "Wings" && (
                  <div className="mt-8 p-6 bg-card rounded-lg border max-w-5xl mx-auto">
                    <h3 className="text-xl font-bold mb-4 text-center">Available Wing Sauces</h3>
                    <div className="flex flex-wrap justify-center gap-3">
                      {menuData.sauces.map((sauce, sauceIdx) => (
                        <span key={sauceIdx} className="px-4 py-2 bg-primary/10 rounded-full text-sm font-medium">
                          {sauce}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </section>
          ))}

          {/* Little Goats (Kids) */}
          {menuData.kids && (
            <section id="little-goats" className="scroll-mt-24 py-8 md:py-12 bg-primary/5">
              <div className="container">
                <div className="text-center mb-8">
                  <Baby className="h-12 w-12 mx-auto mb-4 text-primary" />
                  <h2 className="text-3xl font-bold tracking-tighter sm:text-4xl md:text-5xl mb-4">
                    {menuData.kids.title}
                  </h2>
                  <p className="text-muted-foreground max-w-2xl mx-auto">
                    {menuData.kids.description} ${menuData.kids.price} per meal.
                  </p>
                </div>

                <div className="grid gap-6 sm:grid-cols-2 max-w-3xl mx-auto">
                  {menuData.kids.items.map((item, itemIdx) => (
                    <Card key={itemIdx} className="bg-card">
                      <CardHeader>
                        <div className="flex items-start justify-between gap-4">
                          <CardTitle className="text-lg">{item.name}</CardTitle>
                          <span className="text-lg font-bold text-primary">${menuData.kids.price}</span>
                        </div>
                      </CardHeader>
                    </Card>
                  ))}
                </div>
              </div>
            </section>
          )}

          <BadgeLegend />
        </div>
      </main>

      <SiteFooter />
    </div>
  )
}
