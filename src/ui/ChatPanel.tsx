import { useEffect, useRef } from "react";
import type { ChatMessage } from "../core/types";

type Props = {
  messages: ChatMessage[];
  streaming?: string;
  input: string;
  onInput: (v: string) => void;
  onSend: () => void;
  disabled?: boolean;
};

export function ChatPanel({
  messages,
  streaming,
  input,
  onInput,
  onSend,
  disabled,
}: Props) {
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, streaming]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-1 py-2">
        {messages.length === 0 && (
          <div
            className="rounded-xl p-5 text-sm"
            style={{
              border: "1px dashed var(--mori-border)",
              color: "var(--mori-muted)",
              animation: "mori-fade-up 0.5s ease",
            }}
          >
            Soy MORI. Habla conmigo, pídeme ayuda con tu código o usa el dictado
            inteligente para escribir en Cursor sin tocar el teclado.
          </div>
        )}
        {messages.map((m) => (
          <MessageBubble key={m.id} role={m.role} content={m.content} />
        ))}
        {streaming ? (
          <MessageBubble role="assistant" content={streaming} streaming />
        ) : null}
        <div ref={endRef} />
      </div>

      <form
        className="mt-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          onSend();
        }}
      >
        <input
          className="mori-input"
          placeholder="Habla con MORI…"
          value={input}
          disabled={disabled}
          onChange={(e) => onInput(e.target.value)}
        />
        <button className="mori-btn mori-btn-primary" type="submit" disabled={disabled}>
          Enviar
        </button>
      </form>
    </div>
  );
}

function MessageBubble({
  role,
  content,
  streaming,
}: {
  role: string;
  content: string;
  streaming?: boolean;
}) {
  const isUser = role === "user";
  return (
    <div
      className="max-w-[92%] rounded-2xl px-4 py-3 text-sm leading-relaxed"
      style={{
        marginLeft: isUser ? "auto" : 0,
        marginRight: isUser ? 0 : "auto",
        background: isUser
          ? "linear-gradient(135deg, rgba(79,209,255,0.2), rgba(61,255,197,0.08))"
          : "rgba(8,16,28,0.85)",
        border: `1px solid ${isUser ? "rgba(79,209,255,0.35)" : "var(--mori-border)"}`,
        animation: "mori-fade-up 0.25s ease",
        whiteSpace: "pre-wrap",
        fontFamily: "var(--mori-font-body)",
      }}
    >
      <div
        className="mb-1 text-[10px] uppercase tracking-[0.14em]"
        style={{ color: "var(--mori-muted)" }}
      >
        {isUser ? "Tú" : "MORI"}
        {streaming ? " · …" : ""}
      </div>
      {content}
    </div>
  );
}
