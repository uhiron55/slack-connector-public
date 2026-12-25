export interface SlackMessageEvent {
  channel: string;
  ts: string;
  thread_ts?: string;
  user?: string;
  text?: string;
}

export interface BridgePayload {
  channel: string;
  thread_ts: string;
  ts: string;
  user: string;
  user_name: string;
  text: string;
  permalink: string;
}

/** 本文中のボット自身へのメンション (<@Uxxxx>) を取り除き、空白を整える。 */
export function cleanText(text: string | undefined, botUserId?: string): string {
  let t = text ?? "";
  if (botUserId) {
    t = t.replace(new RegExp(`<@${botUserId}(\\|[^>]*)?>`, "g"), "");
  }
  return t.replace(/[ \t]+/g, " ").trim();
}

/** Slack イベントを Orca Webhook 用の JSON に整形する。thread_ts が無ければ ts を使う。 */
export function buildPayload(
  event: SlackMessageEvent,
  opts: { userName: string; permalink: string; botUserId?: string },
): BridgePayload {
  return {
    channel: event.channel,
    thread_ts: event.thread_ts ?? event.ts,
    ts: event.ts,
    user: event.user ?? "",
    user_name: opts.userName,
    text: cleanText(event.text, opts.botUserId),
    permalink: opts.permalink,
  };
}

const USER_ID_RE = /^[UW][A-Z0-9]+$/;

/** mention_users を <@ID> として本文先頭に付ける。重複と不正な ID は除く。 */
export function applyMentions(text: string, mentionUsers?: string[]): string {
  const ids = [...new Set((mentionUsers ?? []).map((s) => s.trim()))].filter((id) =>
    USER_ID_RE.test(id),
  );
  if (ids.length === 0) return text;
  const prefix = ids.map((id) => `<@${id}>`).join(" ");
  return text ? `${prefix} ${text}` : prefix;
}
