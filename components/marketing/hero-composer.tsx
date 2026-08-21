"use client";

import { ArrowUpRight, LockKeyhole } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import type { Locale } from "@/lib/i18n/config";
import { compactExampleLabel, stripLocalizedExamplePrefix } from "@/lib/i18n/text";

export function HeroComposer({
  locale,
  dictionary,
  compact = false,
}: {
  locale: Locale;
  dictionary: Dictionary;
  compact?: boolean;
}) {
  const router = useRouter();
  const [goal, setGoal] = useState("");
  const examples = [
    dictionary.marketing.useCases.salesBody,
    dictionary.marketing.useCases.supportBody,
    dictionary.marketing.useCases.operationsBody,
  ];

  function start(value = goal) {
    const nextGoal = (value.trim() || stripLocalizedExamplePrefix(dictionary.marketing.hero.composerPlaceholder)).slice(0, 2_000);
    try {
      window.localStorage.setItem("omniagent.pendingGoal", nextGoal);
      window.localStorage.setItem("omniagent.pendingGoalAt", String(Date.now()));
    } catch {
      // The query string remains a fallback when storage is unavailable.
    }
    router.push(`/${locale}/app/build?goal=${encodeURIComponent(nextGoal)}`);
  }

  if (compact) {
    return (
      <div className="dashboard-composer">
        <input
          value={goal}
          maxLength={2_000}
          onChange={(event) => setGoal(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) start(); }}
          placeholder={dictionary.dashboard.composer.placeholder}
          aria-label={dictionary.dashboard.composer.label}
        />
        <button type="button" className="button button-acid button-small" onClick={() => start()}>
          <span>{dictionary.dashboard.composer.submit}</span>
          <ArrowUpRight size={15} aria-hidden="true" />
        </button>
      </div>
    );
  }

  return (
    <>
      <div className="outcome-composer">
        <label className="outcome-composer-label" htmlFor="hero-outcome">
          {dictionary.marketing.hero.composerLabel}
        </label>
        <textarea
          id="hero-outcome"
          value={goal}
          maxLength={2_000}
          onChange={(event) => setGoal(event.target.value)}
          placeholder={dictionary.marketing.hero.composerPlaceholder}
          rows={4}
        />
        <div className="composer-footer">
          <span className="composer-privacy"><LockKeyhole size={13} aria-hidden="true" />{dictionary.marketing.hero.confidential}</span>
          <button type="button" className="button button-acid" onClick={() => start()}>
            {dictionary.marketing.hero.primaryCta}
            <ArrowUpRight size={17} aria-hidden="true" />
          </button>
        </div>
      </div>
      <div className="hero-examples" aria-label={dictionary.dashboard.composer.example}>
        {examples.map((example, index) => (
          <button type="button" className="example-chip" key={example} onClick={() => { setGoal(example); start(example); }}>
            0{index + 1} · {compactExampleLabel(example)}
          </button>
        ))}
      </div>
    </>
  );
}
