// LexeBot: changed from the original.
import { cn } from "@/lib/cn";
import { useCallback, useLayoutEffect, useRef, useState, type RefObject, type TextareaHTMLAttributes } from "react";
import { type MentionPeer } from "@/lib/mentions";
import { MentionText } from "./MentionText";

const TEXT_LAYOUT = ["font-family", "font-size", "font-weight", "font-style", "font-stretch", "font-feature-settings", "font-variation-settings",
  "letter-spacing", "word-spacing", "line-height", "text-indent", "tab-size", "padding-top", "padding-right", "padding-bottom", "padding-left"] as const;

export function MentionTextarea({ inputRef, peers, everyone = false, wrapperClassName, ghostText, ghostHint, onAcceptGhost, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & {
  wrapperClassName?: string;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  peers: readonly MentionPeer[];
  everyone?: boolean;
  /** Inline ghost reply suggestion shown while the textarea is empty; pressing Tab (or clicking) inserts it. */
  ghostText?: string | null;
  ghostHint?: string;
  onAcceptGhost?: () => void;
}) {
  const [composing, setComposing] = useState(false);
  const mirrorRef = useRef<HTMLDivElement>(null);
  const syncScroll = useCallback(() => {
    const input = inputRef.current;
    const mirror = mirrorRef.current;
    if (!input || !mirror) return;
    mirror.scrollTop = input.scrollTop;
    mirror.scrollLeft = input.scrollLeft;
  }, [inputRef]);
  const syncLayout = useCallback(() => {
    const input = inputRef.current;
    const mirror = mirrorRef.current;
    if (!input || !mirror) return;
    const style = getComputedStyle(input);
    for (const property of TEXT_LAYOUT) mirror.style.setProperty(property, style.getPropertyValue(property));
    mirror.style.width = `${input.clientWidth}px`;
    syncScroll();
  }, [inputRef, syncScroll]);
  const resize = useCallback(() => {
    const input = inputRef.current;
    if (!input) return;
    const scrollTop = input.scrollTop;
    const line = parseFloat(getComputedStyle(input).lineHeight) || 24;
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, line * 6)}px`;
    input.scrollTop = scrollTop;
    syncLayout();
  }, [inputRef, syncLayout]);
  useLayoutEffect(resize, [props.value, props.className, resize]);
  useLayoutEffect(() => {
    let width = inputRef.current?.clientWidth;
    const observer = new ResizeObserver(() => {
      // Observe width only, so setting the measured height cannot create a resize loop.
      const nextWidth = inputRef.current?.clientWidth;
      if (nextWidth !== width) { width = nextWidth; resize(); }
      else syncLayout();
    });
    if (inputRef.current) observer.observe(inputRef.current);
    return () => observer.disconnect();
  }, [inputRef, resize, syncLayout]);
  const showGhost = Boolean(ghostText && !String(props.value ?? "") && !composing);
  return <div data-composing={composing || undefined} className={cn("mention-editor relative min-w-0 flex-1 self-center", wrapperClassName)}>
    <div ref={mirrorRef} dir={props.dir} aria-hidden="true" className="mention-editor-mirror pointer-events-none absolute inset-0 overflow-hidden">
      <MentionText text={String(props.value ?? "")} peers={peers} everyone={everyone} />{"\n"}
    </div>
    {showGhost && (
      <div
        data-ghost-suggestion=""
        className="pointer-events-none absolute inset-0 flex items-center gap-2 overflow-hidden px-0.5 text-ink-tertiary"
      >
        <span className="min-w-0 truncate text-[14px] leading-5 max-md:text-[15.5px] max-md:leading-6">{ghostText}</span>
        {onAcceptGhost && (
          <button
            type="button"
            tabIndex={-1}
            onMouseDown={(event) => { event.preventDefault(); }}
            onClick={(event) => { event.preventDefault(); onAcceptGhost(); }}
            aria-label={ghostHint ?? "Tab"}
            className="pointer-events-auto shrink-0 rounded-md border border-hairline/60 bg-inset/80 px-1.5 py-0.5 font-mono text-[11px] leading-none text-ink-secondary transition-colors hover:bg-raised hover:text-ink"
          >
            Tab
          </button>
        )}
      </div>
    )}
    <textarea {...props} ref={inputRef}
      onCompositionStart={(event) => { setComposing(true); props.onCompositionStart?.(event); }}
      onCompositionEnd={(event) => { setComposing(false); props.onCompositionEnd?.(event); }}
      onBlur={(event) => { setComposing(false); props.onBlur?.(event); }}
      onScroll={(event) => { syncScroll(); props.onScroll?.(event); }} />
  </div>;
}
