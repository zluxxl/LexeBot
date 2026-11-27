// LexeBot: changed from the original.
import type { ReactNode } from "react";

import { cn } from "@/lib/cn";
import type { ReplyBlock } from "@/lib/formatted-reply";
import { joinedCorners, SIMPLE_BOT_BUBBLE, type BubbleJoin } from "./chat-bubble";

/** Simple mode's reply with tables: one bubble holding the prose and each table in order. The bubble may grow to the
 * message's card width so a table's columns show, and its prose runs to the same edge. The hover tray sits beside it. */
export function ReplyBlocks({ blocks, join, citation, tray, render, phone = false }: {
  blocks: readonly ReplyBlock[];
  join?: BubbleJoin;
  citation: { messageId: string; ownerType: "bot" | "group"; ownerId: string; threadId: string };
  tray?: ReactNode;
  render: (text: string) => ReactNode;
  phone?: boolean;
}) {
  return (
    <div
      data-reply-blocks
      className={cn("flex w-full gap-1.5", phone ? "flex-col items-start" : "items-center")}
      data-citation-source={citation.messageId}
      data-citation-owner-type={citation.ownerType}
      data-citation-owner={citation.ownerId}
      data-citation-thread={citation.threadId}
    >
      <div data-chat-bubble="simple" data-reply-bubble className={cn("flex min-w-0 flex-col gap-3", phone ? "w-full max-w-full rounded-[20px]" : "w-fit max-w-[var(--chat-card-pct)]", SIMPLE_BOT_BUBBLE,
        joinedCorners("start", { above: Boolean(join?.above), below: Boolean(join?.below) }))}>
        {blocks.map((block, index) => block.kind === "table"
          ? <div key={index} data-reply-table className="min-w-0">{render(block.text)}</div>
          : <div key={index} data-reply-prose className={cn("min-w-full", !phone && "max-w-[var(--chat-bubble-max)]")}>{render(block.text)}</div>)}
      </div>
      {tray}
    </div>
  );
}
