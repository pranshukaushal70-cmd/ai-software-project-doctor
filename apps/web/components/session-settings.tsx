"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/api-client";
import { formatDate } from "@/lib/utils";
import { Button } from "./ui/button";
import { Card, CardContent } from "./ui/card";
import { FormError } from "./ui/form";

type Session = { id: string; createdAt: string; expiresAt: string; userAgent: string | null; current: boolean };
export function SessionSettings() {
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  async function load() { setSessions((await api<{ sessions: Session[] }>("/api/auth/sessions")).sessions); }
  useEffect(() => { let disposed = false;
    void api<{ sessions: Session[] }>("/api/auth/sessions").then((data) => { if (!disposed) setSessions(data.sessions); }).catch((err: unknown) => { if (!disposed) setError(err instanceof Error ? err.message : "Could not load sessions"); });
    return () => { disposed = true; };
  }, []);
  async function revoke() {
    setPending(true); setError(null); setNotice(null);
    try { const result = await api<{ revoked: number }>("/api/auth/sessions", { method: "DELETE" }); await load(); setNotice(`Signed out ${result.revoked} other session(s).`); }
    catch (err) { setError(err instanceof Error ? err.message : "Could not revoke sessions"); }
    finally { setPending(false); }
  }
  return <Card><CardContent className="space-y-4 pt-5">
    <h2 className="text-lg font-semibold">Signed-in sessions</h2>
    <p className="text-sm text-muted-foreground">Sign out other browsers if you no longer recognize or use them. This browser stays signed in.</p>
    <div aria-live="polite"><FormError message={error} />{notice && <p className="text-sm">{notice}</p>}</div>
    {!sessions && !error && <p role="status">Loading sessions…</p>}
    {sessions && <ul className="divide-y">{sessions.map((session) => <li key={session.id} className="space-y-1 py-3 text-sm">
      <p className="break-words font-medium">{session.current ? "This browser" : "Other browser"}</p>
      <p className="break-all text-muted-foreground">{session.userAgent || "Browser details unavailable"}</p>
      <p className="text-xs text-muted-foreground">Signed in {formatDate(session.createdAt)} · Expires {formatDate(session.expiresAt)}</p>
    </li>)}</ul>}
    <Button variant="outline" disabled={pending || !sessions?.some((s) => !s.current)} onClick={() => void revoke()}>{pending ? "Signing out…" : "Sign out other sessions"}</Button>
    {error && <Button variant="ghost" disabled={pending} onClick={() => { setError(null); void load().catch((err: unknown) => setError(err instanceof Error ? err.message : "Could not load sessions")); }}>Try again</Button>}
  </CardContent></Card>;
}
