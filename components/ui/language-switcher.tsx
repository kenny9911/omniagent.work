"use client";

import { Check, ChevronDown, Languages } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { localeAccessibilityLabels, localeLabels, locales, type Locale } from "@/lib/i18n/config";

export function LanguageSwitcher({ locale, compact = false }: { locale: Locale; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const menuId = useId();
  const pathname = usePathname();
  const router = useRouter();
  const accessibility = localeAccessibilityLabels[locale];

  useEffect(() => {
    const close = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  useEffect(() => {
    if (!open) return;
    optionRefs.current[locales.indexOf(locale)]?.focus();
  }, [locale, open]);

  function select(nextLocale: Locale) {
    const segments = pathname.split("/");
    if (segments[1] && locales.includes(segments[1] as Locale)) segments[1] = nextLocale;
    else segments.splice(1, 0, nextLocale);
    setOpen(false);
    const suffix = `${window.location.search}${window.location.hash}`;
    router.push(`${segments.join("/") || `/${nextLocale}`}${suffix}`);
  }

  function handleMenuKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const currentIndex = optionRefs.current.findIndex((item) => item === document.activeElement);
    if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const nextIndex = event.key === "Home"
      ? 0
      : event.key === "End"
        ? locales.length - 1
        : event.key === "ArrowDown"
          ? (currentIndex + 1 + locales.length) % locales.length
          : (currentIndex - 1 + locales.length) % locales.length;
    optionRefs.current[nextIndex]?.focus();
  }

  return (
    <div className="language-switcher" ref={rootRef} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
      <button
        type="button"
        className="language-trigger"
        ref={triggerRef}
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-controls={open ? menuId : undefined}
        aria-label={compact ? `${accessibility.changeLanguage}: ${localeLabels[locale]}` : undefined}
      >
        <Languages size={16} strokeWidth={1.8} aria-hidden="true" />
        {compact ? null : <span>{localeLabels[locale]}</span>}
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open ? (
        <div
          className="language-menu"
          id={menuId}
          role="menu"
          aria-label={accessibility.languageMenu}
          onKeyDown={handleMenuKeyDown}
        >
          {locales.map((item, index) => (
            <button
              type="button"
              role="menuitemradio"
              aria-checked={item === locale}
              ref={(node) => { optionRefs.current[index] = node; }}
              key={item}
              onClick={() => select(item)}
            >
              <span>{localeLabels[item]}</span>
              {item === locale ? <Check size={15} aria-hidden="true" /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
