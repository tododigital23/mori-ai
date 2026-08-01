import Database from "@tauri-apps/plugin-sql";
import type { ChatMessage, MemoryItem } from "../types";
import { createEmbedding } from "../ai/client";
import type { MoriConfig } from "../types";

let dbPromise: Promise<Database> | null = null;

export async function getDb(): Promise<Database> {
  if (!dbPromise) {
    dbPromise = Database.load("sqlite:mori.db");
  }
  return dbPromise;
}

export async function saveMessage(message: ChatMessage): Promise<void> {
  const db = await getDb();
  await db.execute(
    "INSERT INTO messages (role, content, mode, created_at) VALUES ($1, $2, $3, $4)",
    [message.role, message.content, message.mode || "conversation", message.createdAt],
  );
}

export async function loadRecentMessages(limit = 40): Promise<ChatMessage[]> {
  const db = await getDb();
  const rows = await db.select<
    { id: number; role: string; content: string; mode: string; created_at: string }[]
  >(
    "SELECT id, role, content, mode, created_at FROM messages ORDER BY id DESC LIMIT $1",
    [limit],
  );
  return rows
    .reverse()
    .map((r) => ({
      id: String(r.id),
      role: r.role as ChatMessage["role"],
      content: r.content,
      mode: (r.mode as ChatMessage["mode"]) || "conversation",
      createdAt: r.created_at,
    }));
}

function cosine(a: number[], b: number[]): number {
  if (!a.length || !b.length || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (!na || !nb) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

export async function addMemory(
  config: MoriConfig,
  content: string,
  category = "general",
  importance = 0.7,
): Promise<void> {
  const db = await getDb();
  let embeddingJson: string | null = null;
  try {
    const emb = await createEmbedding(config, content);
    embeddingJson = JSON.stringify(emb);
  } catch {
    embeddingJson = null;
  }
  await db.execute(
    "INSERT INTO memories (content, category, embedding, importance) VALUES ($1, $2, $3, $4)",
    [content, category, embeddingJson, importance],
  );
}

export async function forgetMemory(query: string): Promise<number> {
  const db = await getDb();
  const rows = await db.select<{ id: number; content: string }[]>(
    "SELECT id, content FROM memories",
  );
  const q = query.toLowerCase();
  const matches = rows.filter((r) => r.content.toLowerCase().includes(q));
  for (const m of matches) {
    await db.execute("DELETE FROM memories WHERE id = $1", [m.id]);
  }
  return matches.length;
}

export async function recallMemories(
  config: MoriConfig,
  query: string,
  topK = 5,
): Promise<MemoryItem[]> {
  const db = await getDb();
  const rows = await db.select<
    {
      id: number;
      content: string;
      category: string;
      embedding: string | null;
      importance: number;
      created_at: string;
    }[]
  >("SELECT id, content, category, embedding, importance, created_at FROM memories");

  if (!rows.length) return [];

  let queryEmb: number[] = [];
  try {
    queryEmb = await createEmbedding(config, query);
  } catch {
    // fallback to recency + keyword
    return rows
      .filter((r) => r.content.toLowerCase().includes(query.toLowerCase().slice(0, 24)))
      .slice(0, topK)
      .map((r) => ({
        id: r.id,
        content: r.content,
        category: r.category,
        embedding: null,
        importance: r.importance,
        created_at: r.created_at,
      }));
  }

  const ranked = rows
    .map((r) => {
      const emb = r.embedding ? (JSON.parse(r.embedding) as number[]) : [];
      const score = cosine(queryEmb, emb) + r.importance * 0.1;
      return { r, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
    .map(({ r }) => ({
      id: r.id,
      content: r.content,
      category: r.category,
      embedding: null,
      importance: r.importance,
      created_at: r.created_at,
    }));

  return ranked;
}

export async function buildMemoryContext(
  config: MoriConfig,
  query: string,
): Promise<string> {
  const memories = await recallMemories(config, query, 6);
  if (!memories.length) return "";
  return memories.map((m, i) => `${i + 1}. [${m.category}] ${m.content}`).join("\n");
}

export async function extractAndStoreMemories(
  config: MoriConfig,
  userText: string,
  assistantText: string,
): Promise<void> {
  const rememberMatch = userText.match(/recuerda que\s+(.+)/i);
  if (rememberMatch?.[1]) {
    await addMemory(config, rememberMatch[1].trim(), "explicit", 0.9);
    return;
  }

  // Lightweight heuristic: store short preference-like statements
  if (/prefiero|me gusta|siempre|nunca|mi nombre|mi stack/i.test(userText) && userText.length < 280) {
    await addMemory(config, userText.trim(), "preference", 0.6);
  }

  // Store compact project goals if assistant confirms
  if (/objetivo|meta|prioridad/i.test(userText) && assistantText.length > 40) {
    await addMemory(config, `Objetivo discutido: ${userText.slice(0, 220)}`, "project", 0.55);
  }
}

export async function setPreference(key: string, value: string): Promise<void> {
  const db = await getDb();
  await db.execute(
    "INSERT INTO preferences (key, value) VALUES ($1, $2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    [key, value],
  );
}

export async function getPreference(key: string): Promise<string | null> {
  const db = await getDb();
  const rows = await db.select<{ value: string }[]>(
    "SELECT value FROM preferences WHERE key = $1",
    [key],
  );
  return rows[0]?.value ?? null;
}
