"use client";

import { useState, useEffect, useCallback } from "react";
import { CreditCard, X, Cloud } from "lucide-react";
import { trackCardAdded, trackEvent } from "@/lib/analytics";
import { normalizeCardInstances, cardProductIds, selectCardProducts } from "@/lib/card-instances";

const STORAGE_KEY = "opencard_existing_cards";
const SUBSCRIBED_EMAIL_KEY = "opencard_subscribed_email";

const MESSAGES = {
  en: {
    title: "My Cards",
    trigger: "My Cards",
    hint: "Select cards you already own. AI will avoid recommending these.",
    searchPlaceholder: "Search cards...",
    clearAll: "Clear all",
    selected: "selected",
    noResults: "No cards found",
    empty: "No cards match",
  },
  zh: {
    title: "我的卡片",
    trigger: "我的卡片",
    hint: "勾選你已有的卡片。AI 會避免推薦重複項目。",
    searchPlaceholder: "搜尋卡片...",
    clearAll: "清除全部",
    selected: "已選擇",
    noResults: "找不到卡片",
    empty: "沒有符合的卡片",
  },
  "zh-cn": {
    title: "我的卡片",
    trigger: "我的卡片",
    hint: "勾选你已有的卡片。AI 会避免推荐重复项目。",
    searchPlaceholder: "搜索卡片...",
    clearAll: "清除全部",
    selected: "已选择",
    noResults: "找不到卡片",
    empty: "没有符合的卡片",
  },
  es: {
    title: "Mis Tarjetas",
    trigger: "Mis Tarjetas",
    hint: "Selecciona las tarjetas que ya tienes.",
    searchPlaceholder: "Buscar tarjetas...",
    clearAll: "Borrar todo",
    selected: "seleccionadas",
    noResults: "No se encontraron tarjetas",
    empty: "No hay tarjetas",
  },
};

interface CardInfo {
  card_id: string;
  name: string;
  annual_fee: number;
}

interface IssuerGroup {
  issuer: string;
  cards: CardInfo[];
}

export default function MyCardsWidget({ lang = "en", expanded = true }: { lang?: string; expanded?: boolean }) {
  const [isOpen, setIsOpen] = useState(false);
  const [selectedCards, setSelectedCards] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [expandedIssuers, setExpandedIssuers] = useState<Set<string>>(new Set());
  const [issuers, setIssuers] = useState<IssuerGroup[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [subscribedEmail, setSubscribedEmail] = useState<string | null>(null);
  const m = MESSAGES[lang as keyof typeof MESSAGES] || MESSAGES.en;

  // Track My Cards opened event
  useEffect(() => {
    if (isOpen) {
      trackEvent("my_cards_picker_opened");
    }
  }, [isOpen]);

  // Check subscription status — localStorage is an external store
  // unavailable during SSR, so reading + syncing in an effect is the
  // standard idiom.
  useEffect(() => {
    const email = localStorage.getItem(SUBSCRIBED_EMAIL_KEY);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSubscribedEmail(email);
  }, []);

  // Fetch all cards grouped by issuer
  useEffect(() => {
    if (!loaded) {
      fetch("/api/cards")
        .then((r) => r.json())
        .then((data: IssuerGroup[]) => {
          setIssuers(data);
          setLoaded(true);
        })
        .catch(() => setLoaded(true));
    }
  }, [loaded]);

  // Load saved cards: cloud-first if subscribed, then localStorage fallback
  useEffect(() => {
    const loadSavedCards = async () => {
      const email = localStorage.getItem(SUBSCRIBED_EMAIL_KEY);

      if (email) {
        try {
          const res = await fetch(`/api/my-cards`);
          if (res.status === 401) { localStorage.removeItem(SUBSCRIBED_EMAIL_KEY); setSubscribedEmail(null); }
          if (res.ok) {
            const data = await res.json();
            const cloudCards = normalizeCardInstances(data.card_instances, data.cards);
            setSelectedCards(cardProductIds(cloudCards));
            localStorage.setItem(STORAGE_KEY, JSON.stringify(cloudCards));
            setSubscribedEmail(email);
            return;
          }
        } catch {}
      }

      // Fallback: localStorage
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) {
        try {
          const parsed = JSON.parse(stored);
          const instances = normalizeCardInstances(parsed);
          localStorage.setItem(STORAGE_KEY, JSON.stringify(instances));
          setSelectedCards(cardProductIds(instances));
        } catch {}
      }
    };

    loadSavedCards();
  }, []);

  // Listen for external open event
  useEffect(() => {
    const handleOpen = () => setIsOpen(true);
    window.addEventListener("opencard_open_mycards", handleOpen);
    return () => window.removeEventListener("opencard_open_mycards", handleOpen);
  }, []);

  // Listen for external save events (from CardGrid save buttons)
  useEffect(() => {
    const handler = (e: CustomEvent<string[]>) => {
      setSelectedCards(cardProductIds(e.detail));
    };
    window.addEventListener("opencard_cards_updated", handler as EventListener);
    return () => window.removeEventListener("opencard_cards_updated", handler as EventListener);
  }, []);

  // Sync to cloud when subscribed, always update localStorage
  const syncCards = useCallback(async (next: string[]) => {
    let previous: unknown = [];
    try {
      previous = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
      const previousIds = Array.isArray(previous) ? previous.map(item => typeof item === "string" ? item : item?.card_id) : [];
      for (const id of next) if (!previousIds.includes(id)) trackCardAdded(id);
    } catch { /* Corrupt saved data must not block the picker. */ }
    const instances = selectCardProducts(previous, next);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(instances));
    window.dispatchEvent(new CustomEvent("opencard_cards_updated", { detail: instances }));

    const email = localStorage.getItem(SUBSCRIBED_EMAIL_KEY);
    if (email) {
      try {
        // Update cloud with full card list
        await fetch("/api/my-cards/subscribe", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, cards: next, card_instances: instances }),
        });
      } catch {
        // Cloud failed — localStorage is already saved
      }
    }
  }, []);

  const toggleCard = useCallback((cardId: string) => {
    setSelectedCards((prev) => {
      const next = prev.includes(cardId) ? prev.filter((id) => id !== cardId) : [...prev, cardId];
      syncCards(next);
      return next;
    });
  }, [syncCards]);

  const clearAll = useCallback(() => {
    setSelectedCards([]);
    syncCards([]);
  }, [syncCards]);

  const toggleIssuer = (issuer: string) => {
    setExpandedIssuers((prev) => {
      const next = new Set(prev);
      if (next.has(issuer)) next.delete(issuer);
      else next.add(issuer);
      return next;
    });
  };

  // Filter issuers and cards by search
  const filteredIssuers = issuers
    .map(({ issuer, cards }) => ({
      issuer,
      cards: search.trim()
        ? cards.filter((c) => c.name.toLowerCase().includes(search.toLowerCase()))
        : cards,
    }))
    .filter(({ cards }) => cards.length > 0);

  const toggleAll = (issuer: string, cards: CardInfo[]) => {
    const allSelected = cards.every((c) => selectedCards.includes(c.card_id));
    if (allSelected) {
      const ids = new Set(cards.map((c) => c.card_id));
      const next = selectedCards.filter((id) => !ids.has(id));
      setSelectedCards(next);
      syncCards(next);
    } else {
      const next = [...new Set([...selectedCards, ...cards.map((c) => c.card_id)])];
      setSelectedCards(next);
      syncCards(next);
    }
  };

  const issuerSelectedCount = (cards: CardInfo[]) =>
    cards.filter((c) => selectedCards.includes(c.card_id)).length;

  return (
    <div className="flex flex-col items-end gap-3">
      {isOpen && (
        <div className="w-80 bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col animate-in fade-in slide-in-from-bottom-4 duration-200">
          {/* Header */}
          <div className="bg-slate-900 px-4 py-3 flex items-center justify-between shrink-0">
            <h3 className="text-white font-bold text-sm flex items-center gap-1.5"><CreditCard className="w-4 h-4" /> {m.title}</h3>
            <button onClick={() => setIsOpen(false)} className="text-white/70 hover:text-white transition-colors" aria-label="Close"><X className="w-4 h-4" /></button>
          </div>

          {/* Body */}
          <div className="p-4 flex flex-col overflow-hidden max-h-[70vh]">
            {subscribedEmail && (
              <div className="text-xs text-emerald-600 bg-emerald-50 border border-emerald-200 rounded px-2 py-1.5 mb-3 flex items-center gap-1.5">
                <Cloud className="w-3.5 h-3.5" /> Synced to cloud
              </div>
            )}
            <p className="text-xs text-slate-500 mb-3 leading-relaxed">{m.hint}</p>

            <input
              type="text"
              placeholder={m.searchPlaceholder}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full bg-slate-100 border-none rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-slate-900 mb-3 shrink-0"
            />

            <div className="flex-1 overflow-y-auto pr-1 space-y-1">
              {!loaded ? (
                <div className="text-center py-8 text-slate-500 text-sm">Loading...</div>
              ) : filteredIssuers.length === 0 ? (
                <div className="text-center py-8 text-slate-500 text-sm">
                  {search ? m.empty : m.noResults}
                </div>
              ) : (
                filteredIssuers.map(({ issuer, cards }) => {
                  const isExpanded = expandedIssuers.has(issuer);
                  const selCount = issuerSelectedCount(cards);
                  const allSelected = selCount === cards.length;

                  return (
                    <div key={issuer} className="border border-slate-100 rounded-lg overflow-hidden">
                      {/* Issuer header */}
                      <button
                        onClick={() => toggleIssuer(issuer)}
                        className={`w-full flex items-center justify-between px-3 py-2.5 text-sm transition-colors ${
                          allSelected
                            ? "bg-slate-900 text-white"
                            : selCount > 0
                            ? "bg-slate-100 text-slate-800"
                            : "bg-slate-50 text-slate-600 hover:bg-slate-100"
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <span className="text-[10px]">{isExpanded ? "▼" : "▶"}</span>
                          <span className="font-semibold text-xs">{issuer}</span>
                          {selCount > 0 && (
                            <span className={`text-[10px] px-1.5 py-0.5 rounded-full ${allSelected ? "bg-white/20" : "bg-blue-600 text-white"}`}>
                              {selCount}{selCount === cards.length ? "/" + cards.length : ""}
                            </span>
                          )}
                        </div>
                        {cards.length > 1 && (
                          <span
                            onClick={(e) => { e.stopPropagation(); toggleAll(issuer, cards); }}
                            className="text-[10px] underline opacity-60 hover:opacity-100 transition-opacity"
                          >
                            {allSelected ? "deselect all" : "select all"}
                          </span>
                        )}
                      </button>

                      {/* Cards — collapsible */}
                      {isExpanded && (
                        <div className="divide-y divide-slate-100">
                          {cards.map((card) => {
                            const isSelected = selectedCards.includes(card.card_id);
                            return (
                              <label
                                key={card.card_id}
                                className={`flex items-start justify-between gap-2 px-3 py-2 cursor-pointer transition-colors ${
                                  isSelected ? "bg-slate-900 text-white" : "hover:bg-slate-50 text-slate-700"
                                }`}
                              >
                                <div className="flex items-start gap-2 min-w-0 flex-1">
                                  <input type="checkbox" checked={isSelected} onChange={() => toggleCard(card.card_id)} className="hidden" />
                                  <span className="text-xs leading-snug whitespace-normal break-words">{card.name}</span>
                                </div>
                                {card.annual_fee > 0 && (
                                  <span className={`text-[10px] ml-2 shrink-0 ${isSelected ? "text-white/60" : "text-slate-500"}`}>
                                    ${card.annual_fee}
                                  </span>
                                )}
                              </label>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {selectedCards.length > 0 && (
              <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between shrink-0">
                <div className="text-xs text-slate-500">
                  {selectedCards.length} {m.selected}
                </div>
                <button onClick={clearAll} className="text-xs text-red-500 font-medium hover:text-red-600 transition-colors">
                  {m.clearAll}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      <button
        onClick={() => setIsOpen(!isOpen)}
        aria-label={m.trigger}
        title={m.trigger}
        className={`h-12 rounded-full shadow-lg flex items-center gap-2 transition-[width,padding] duration-200 hover:scale-105 active:scale-95 justify-center overflow-hidden relative ${
          isOpen || expanded ? "w-[160px] px-5" : "w-12 px-0"
        } ${
          isOpen
            ? "bg-slate-800 text-white shadow-xl"
            : "bg-white text-slate-700 border-2 border-slate-200 shadow-md hover:shadow-lg hover:border-slate-300"
        }`}
      >
        <CreditCard className="w-5 h-5 shrink-0" />
        {(isOpen || expanded) && <span className="font-bold text-sm whitespace-nowrap">{m.trigger}</span>}
        {selectedCards.length > 0 && (
          <span
            className={`bg-blue-600 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
              !isOpen && !expanded ? "absolute top-0 right-0 -translate-y-1 translate-x-1" : ""
            }`}
          >
            {selectedCards.length}
          </span>
        )}
      </button>
    </div>
  );
}
