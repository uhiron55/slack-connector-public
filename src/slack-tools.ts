import { applyMentions } from "./format.js";

export interface SlackLike {
  chat: { postMessage(args: Record<string, unknown>): Promise<{ ts?: string; channel?: string }> };
  users: {
    list(args: Record<string, unknown>): Promise<{
      members?: Array<{
        id?: string;
        name?: string;
        real_name?: string;
        deleted?: boolean;
        profile?: { display_name?: string; real_name?: string; email?: string };
      }>;
      response_metadata?: { next_cursor?: string };
    }>;
    lookupByEmail(args: { email: string }): Promise<{
      user?: { id?: string; name?: string; real_name?: string };
    }>;
  };
}

export interface PostArgs {
  channel: string;
  thread_ts?: string;
  text: string;
  mention_users?: string[];
}

export async function slackPost(client: SlackLike, a: PostArgs, dryRun = false) {
  const text = applyMentions(a.text, a.mention_users);
  const args = { channel: a.channel, text, ...(a.thread_ts ? { thread_ts: a.thread_ts } : {}) };
  if (dryRun) return { dry_run: true, would_post: args };
  const r = await client.chat.postMessage(args);
  return { ok: true, channel: r.channel, ts: r.ts };
}

export interface FoundUser {
  id: string;
  name: string;
  real_name: string;
  display_name: string;
  email?: string;
}

export async function slackFindUser(client: SlackLike, query: string): Promise<FoundUser[]> {
  const q = query.trim();
  if (!q) return [];
  if (q.includes("@") && !q.startsWith("@")) {
    try {
      const r = await client.users.lookupByEmail({ email: q });
      if (r.user?.id) {
        return [
          { id: r.user.id, name: r.user.name ?? "", real_name: r.user.real_name ?? "", display_name: "", email: q },
        ];
      }
    } catch {
      /* 見つからない場合は空配列 */
    }
    return [];
  }
  const needle = q.replace(/^@/, "").toLowerCase();
  const out: FoundUser[] = [];
  let cursor: string | undefined;
  do {
    const r = await client.users.list({ limit: 200, ...(cursor ? { cursor } : {}) });
    for (const m of r.members ?? []) {
      if (!m.id || m.deleted) continue;
      const hay = [m.name, m.real_name, m.profile?.display_name, m.profile?.real_name]
        .filter((s): s is string => !!s)
        .map((s) => s.toLowerCase());
      if (hay.some((h) => h.includes(needle))) {
        out.push({
          id: m.id,
          name: m.name ?? "",
          real_name: m.real_name ?? m.profile?.real_name ?? "",
          display_name: m.profile?.display_name ?? "",
          email: m.profile?.email,
        });
      }
    }
    cursor = r.response_metadata?.next_cursor || undefined;
  } while (cursor && out.length < 20);
  return out.slice(0, 20);
}
