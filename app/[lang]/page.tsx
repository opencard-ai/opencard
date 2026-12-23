// FORCE_UPDATE_KEY = "7214affe-c79d-4e23-921e-0d93a53a227e"
import { Suspense } from "react";
import { Star } from "lucide-react";
import HeroButtons from "@/app/components/HeroButtons";
import { getOpenCards, getAllIssuers, getAllTags } from "@/lib/cards";
import CardGrid, { DefaultCardGrid } from "@/app/components/CardGrid";
import NewsFeed from "@/app/components/NewsFeed";
import { t, locales } from "@/lib/i18n";
import { getLocalizedGuides } from "@/lib/guides";
import { toBrowseCard } from "@/lib/client-card-fields";

// Homepage prerenders at build time; the default tier list supplies crawlable
// card links while query-dependent browsing hydrates on the client.

import type { Metadata } from "next";
import { localizedAlternates } from "@/lib/seo";

type Props = {
  params: Promise<{ lang: string }>;
};

export async function generateStaticParams() {
  return locales.map((lang) => ({ lang }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang } = await params;
  return { alternates: localizedAlternates(lang, "") };
}

export default async function HomePage({ params }: Props) {
  const { lang } = await params;
  const cards = getOpenCards().map(toBrowseCard); // closed-to-new-applicant cards stay reachable by URL / My Cards, not in browse
  const issuers = getAllIssuers();
  const tags = getAllTags();
  const locale = lang as any;
  const guides = getLocalizedGuides(lang).slice(0, 4);

  return (
    <div className="max-w-5xl mx-auto px-4 py-6">
      {/* Page Header */}
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-900 mb-1">{t("home.title", lang as any)}</h1>
        <p className="text-slate-500 text-sm">{t("home.subtitle", lang as any, { count: cards.length })}</p>
        <p className="text-xs text-slate-500 mt-1">
          {lang === "zh" ? "📌 本站僅涵蓋美國信用卡，優惠資訊以美國居民為主" : lang === "zh-cn" ? "📌 本站仅涵盖美国信用卡，优惠信息以美国居民为主" : lang === "es" ? "📌 Este sitio cubre solo tarjetas de crédito de EE.UU." : "📌 This site covers US credit cards only"}
        </p>
      </div>

      {/* Hero AI Section */}
      <div className="mb-6 space-y-3">
        <p className="text-slate-600 text-sm">{t("site.subtitle", locale)}</p>
        <HeroButtons lang={lang} />
        <div className="flex flex-wrap gap-2 pt-1">
          {[
            t("home.heroChip1", lang as any),
            t("home.heroChip2", lang as any),
            t("home.heroChip3", lang as any),
            t("home.heroChip4", lang as any),
          ].map((chip, i) => (
            <a
              key={i}
              href={`/${lang}?ask=${encodeURIComponent(chip)}`}
              className="text-xs px-3 py-1.5 rounded-full border border-blue-200 text-blue-600 bg-blue-50 hover:bg-blue-100 hover:border-blue-300 transition-colors"
            >
              {chip}
            </a>
          ))}
        </div>
      </div>

      <section aria-labelledby="benefit-reminder-title" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-3 dark:border-slate-700 dark:bg-slate-900">
        <div>
          <h2 id="benefit-reminder-title" className="text-sm font-bold text-slate-900 dark:text-slate-100">{t("home.reminderTitle", locale)}</h2>
          <p className="mt-1 text-sm text-slate-700 dark:text-slate-300">{t("home.reminderDescription", locale)}</p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{t("home.reminderReassurance", locale)}</p>
        </div>
        <a href={`/${lang}/my-cards`} className="text-sm font-semibold text-blue-700 hover:underline dark:text-blue-300">{t("home.reminderCta", locale)} →</a>
      </section>

      {/* Elevated Offers Banner */}
      <div className="mb-4">
        <a
          href={`/${lang}/elevated-offers`}
          className="flex items-center justify-between bg-gradient-to-r from-amber-50 to-yellow-50 dark:from-amber-950/40 dark:to-yellow-950/40 border border-amber-200 dark:border-amber-800 rounded-xl px-5 py-3.5 hover:from-amber-100 hover:to-yellow-100 dark:hover:from-amber-900/50 dark:hover:to-yellow-900/50 transition-all group"
        >
          <div className="flex items-center gap-3">
            <Star className="w-6 h-6 text-amber-500" />
            <div>
              <div className="font-semibold text-slate-800 dark:text-slate-100 text-sm group-hover:text-amber-700 dark:group-hover:text-amber-300 transition-colors">
                {lang === "zh" ? "高額開卡禮" : lang === "zh-cn" ? "高额开卡奖励" : lang === "es" ? "Mejores bonos de bienvenida" : "Top welcome offers"}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {lang === "zh" ? "目前市場最高價值的開卡獎勵，按估值排序" : lang === "zh-cn" ? "目前市场最高价值的开卡奖励，按估值排序" : lang === "es" ? "Los bonos de inscripción de mayor valor disponibles ahora" : "Highest-value sign-up bonuses right now, ranked by estimated value"}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-amber-600 dark:text-amber-400 font-medium group-hover:translate-x-0.5 transition-transform">
              {lang === "zh" ? "查看" : lang === "zh-cn" ? "查看" : lang === "es" ? "Ver" : "View"}
            </span>
            <span className="text-amber-400 group-hover:translate-x-1 transition-transform">→</span>
          </div>
        </a>
      </div>

      {/* Divider */}
      <div className="flex items-center gap-4 mb-6 mt-2">
        <div className="flex-1 h-px bg-slate-200" />
        <span className="text-sm text-slate-500 font-medium">{t("home.cardsAvailable", lang as any, { count: cards.length })}</span>
        <div className="flex-1 h-px bg-slate-200" />
      </div>

      {/* Card Grid Header */}

      <Suspense
        fallback={
          <DefaultCardGrid cards={cards} tags={tags} locale={locale} />
        }
      >
        <CardGrid cards={cards} issuers={issuers} tags={tags} locale={locale} />
      </Suspense>

      {/* News and guides — after core card tasks */}
      <Suspense fallback={null}>
        <NewsFeed lang={lang} />
      </Suspense>


      {/* Guides / Learning Center */}
      <section className="mb-6 rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:bg-slate-950 dark:border-slate-800">
        <div className="flex items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              {lang === "zh" ? "信用卡指南" : lang === "zh-cn" ? "信用卡指南" : lang === "es" ? "Guías de tarjetas" : "Credit card guides"}
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              {lang === "zh" ? "用長篇策略文章理解年費、點數、開卡禮與福利到期。" : lang === "zh-cn" ? "用长篇策略文章理解年费、点数、开卡奖励与权益到期。" : lang === "es" ? "Guías largas sobre cuotas, puntos, bonos y vencimientos de beneficios." : "Long-form strategy guides on annual fees, points, welcome offers, and benefit expiration."}
            </p>
          </div>
          <a href={`/${lang}/guides`} className="text-sm font-semibold text-blue-600 hover:text-blue-700 whitespace-nowrap">
            {lang === "zh" ? "全部指南" : lang === "zh-cn" ? "全部指南" : lang === "es" ? "Ver todas" : "View all"} →
          </a>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {guides.map((guide) => (
            <a key={guide.slug} href={`/${lang}/guides/${guide.slug}`} className="rounded-lg border border-slate-200 p-3 hover:border-amber-300 hover:bg-amber-50 transition-colors dark:border-slate-800 dark:hover:bg-amber-950/20">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white line-clamp-2">{guide.title}</h3>
              <p className="text-xs text-slate-500 mt-1 line-clamp-2">{guide.summary}</p>
              <div className="text-[11px] text-slate-500 mt-2">
                {lang === "zh" ? "已更新" : lang === "zh-cn" ? "已更新" : lang === "es" ? "Actualizado" : "Updated"} {guide.updated} · {guide.word_count.toLocaleString()} {lang === "es" ? "palabras" : "words"}
              </div>
            </a>
          ))}
        </div>
      </section>

      <section id="about" className="mt-12 bg-white rounded-xl border border-slate-200 p-6" style={{ scrollMarginTop: "73px" }}>
        <h2 className="text-lg font-bold text-slate-900 mb-3">
          {t("about.title", locale)}
        </h2>
        <p className="text-sm text-slate-600 leading-relaxed">
          {t("about.text", locale)}
        </p>
      </section>

    </div>
  );
}
