// LexeBot: this file is new, not part of OpenMausBot.
// On a phone every popover menu (SidebarPopoverMenu) opens as a sheet from the bottom instead: rows big enough for a
// thumb, its submenus as a second page with a way back, and a tap on the dimmed page closes it.
import { forwardRef, useEffect, useState } from "react";
import { Check, ChevronLeft, ChevronRight, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { SidebarMenuItem } from "../SidebarPopoverMenu";

export const PhoneMenuSheet = forwardRef<HTMLDivElement, { title: string; items: SidebarMenuItem[]; onClose: () => void }>(
  function PhoneMenuSheet({ title, items, onClose }, ref) {
    const [sub, setSub] = useState<SidebarMenuItem | null>(null);
    useEffect(() => {
      const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); onClose(); } };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    }, [onClose]);
    const shown = sub?.submenu ?? items;
    const choose = (item: SidebarMenuItem) => {
      if (item.disabled) return;
      if (item.submenu) { setSub(item); return; }
      item.onSelect();
      if (!item.keepOpen) onClose();
    };
    return (
      <div ref={ref} data-phone-menu-sheet="" className="fixed inset-0 z-[70] flex flex-col justify-end">
        <div aria-hidden="true" className="absolute inset-0 animate-[phone-fade-in_150ms_ease-out] bg-black/50 backdrop-blur-[2px]" onClick={onClose} />
        <div role="menu" aria-label={sub?.label ?? title}
          className="relative max-h-[85dvh] overflow-y-auto overscroll-contain rounded-t-[24px] border-t border-hairline/80 bg-panel pb-[max(env(safe-area-inset-bottom),14px)] shadow-[0_-16px_48px_rgba(0,0,0,.45)] animate-[phone-sheet-in_220ms_cubic-bezier(.2,.8,.2,1)]">
          <div aria-hidden="true" className="mx-auto mb-1 mt-2.5 h-1 w-9 rounded-full bg-ink/25" />
          <div className="flex items-center gap-2 px-4 pb-2 pt-1">
            {sub ? (
              <button type="button" onClick={() => setSub(null)} className="-ms-1.5 flex min-w-0 flex-1 items-center gap-1.5 rounded-xl px-1.5 py-1.5 text-left text-[15.5px] font-semibold text-ink active:bg-ink/[0.06]">
                <ChevronLeft size={20} aria-hidden="true" className="shrink-0" />
                <span className="truncate">{sub.label}</span>
                <span className="sr-only">{t("lexePhone.back")}</span>
              </button>
            ) : (
              <div className="min-w-0 flex-1 truncate px-1 text-[15.5px] font-semibold text-ink">{title}</div>
            )}
            <button type="button" onClick={onClose} aria-label={t("common.close")}
              className="flex size-8 shrink-0 items-center justify-center rounded-full bg-ink/[0.08] text-ink-secondary active:bg-ink/[0.14] active:text-ink">
              <X size={16} aria-hidden="true" />
            </button>
          </div>
          <div className="px-2">
          {shown.map((item, index) => (
            <div key={item.key}>
              {(item.heading || (item.separatorBefore && index > 0)) && <div className={cn("mx-3 border-t border-hairline/80", item.heading ? "mt-2.5 pt-2.5" : "my-1.5")}>
                {item.heading && <span className="block pb-1 text-[11.5px] font-semibold uppercase tracking-[0.05em] text-ink-tertiary">{item.heading}</span>}
              </div>}
              <button type="button" role={item.checked === undefined ? "menuitem" : "menuitemradio"} aria-checked={item.checked} disabled={item.disabled}
                data-menu-key={item.key} title={item.title} onClick={() => choose(item)}
                className={cn("flex min-h-12 w-full items-center gap-3.5 rounded-2xl px-3.5 py-2.5 text-left text-[15px] text-ink transition-colors active:bg-ink/[0.07] disabled:opacity-40",
                  item.active && "bg-ink/[0.05] text-accent-text")}>
                {item.icon && <span aria-hidden="true" className={cn("flex size-8 shrink-0 items-center justify-center rounded-xl bg-ink/[0.06] [&_svg]:size-[17px]", item.active ? "bg-accent/15 text-accent-text" : "text-ink-secondary")}>{item.icon}</span>}
                <span className="min-w-0 flex-1">
                  <span className={cn("block leading-5", item.wrap ? "" : "truncate")}>{item.label}</span>
                  {(item.subtitle || item.note) && <span className="mt-0.5 block text-[12.5px] leading-4 text-ink-secondary">{item.subtitle ?? item.note}</span>}
                </span>
                {item.value && <span className="max-w-[38%] shrink-0 truncate text-[13px] text-ink-tertiary">{item.value}</span>}
                {item.trailing && <span className="flex shrink-0 items-center">{item.trailing}</span>}
                {item.attention && <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", item.attentionTone === "accent" ? "bg-accent" : "bg-danger")} />}
                {item.checked && <Check size={17} aria-hidden="true" className="shrink-0 text-accent-text" />}
                {item.submenu && <ChevronRight size={17} aria-hidden="true" className="shrink-0 text-ink-tertiary" />}
              </button>
            </div>
          ))}
          </div>
        </div>
      </div>
    );
  },
);
