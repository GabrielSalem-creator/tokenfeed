import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { MessageSquare, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getChatMessages, postChatMessage } from "@/lib/api/chat.functions";

type Msg = { id: string; name: string; text: string; createdAt: string; isAdmin?: boolean };

export function ChatPopup({ chatEnabled }: { chatEnabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const refresh = useServerFn(getChatMessages);
  const send = useServerFn(postChatMessage);

  const load = async () => {
    const r = await refresh();
    if (r && r.messages) setMessages(r.messages);
  };

  useEffect(() => {
    if (!chatEnabled) return;
    let alive = true;
    void (async () => {
      try {
        const r = await refresh();
        if (alive && r?.sticky) setOpen(true);
      } catch { /* ignore */ }
    })();
    return () => { alive = false; };
  }, [chatEnabled, refresh]);

  useEffect(() => {
    if (!chatEnabled || !open) return;
    let alive = true;
    const poll = async () => {
      try {
        const r = await refresh();
        if (alive && r?.messages) setMessages(r.messages);
      } catch (e) {
        console.error("chat poll error", e);
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), 3000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [chatEnabled, open, refresh]);

  const handleSend = async () => {
    if (!input.trim()) return;
    const r = await send({ data: { text: input } });
    if (r.ok) {
      setInput("");
      try {
        await load();
      } catch { /* ignore */ }
    }
  };

  if (!chatEnabled) return null;

  return (
    <div className="fixed bottom-6 right-6 z-50 w-[360px]">
      {!open && (
        <Button variant="hero" size="icon" onClick={() => setOpen(true)} aria-label="Open live chat" className="h-10 w-10 rounded-full shadow-card">
          <MessageSquare className="h-4 w-4" />
        </Button>
      )}
      {open && (
        <div className="flex h-[520px] w-full flex-col overflow-hidden rounded-[4px] border border-border bg-card shadow-card">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.16em] text-primary">
              <MessageSquare className="h-4 w-4" /> Live Chat
            </div>
            <Button variant="ghost" size="icon" onClick={() => setOpen(false)} aria-label="Close live chat" className="h-6 w-6">
              <X className="h-4 w-4" />
            </Button>
          </div>
          <div className="flex-1 space-y-2 overflow-y-auto bg-background p-3">
            {messages.length === 0 && <p className="pt-6 text-center text-sm text-muted-foreground">No messages yet.</p>}
            {messages.map((m) => (
              <div key={m.id} className={`rounded-[4px] border p-2 text-sm ${m.isAdmin ? "ml-8 border-primary/40 bg-primary/10" : "mr-8 bg-secondary/50"}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-primary">{m.name}</span>
                  <span className="font-mono text-[9px] text-muted-foreground">{m.createdAt ? new Date(m.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : ""}</span>
                </div>
                <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-snug">{m.text}</p>
              </div>
            ))}
          </div>
          <div className="flex gap-2 border-t border-border p-3">
            <Input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Type a message…" onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void handleSend(); } }} className="flex-1 rounded-[4px]" />
            <Button variant="hero" size="sm" onClick={() => void handleSend()} disabled={!input.trim()}>Send</Button>
          </div>
        </div>
      )}
    </div>
  );
}
