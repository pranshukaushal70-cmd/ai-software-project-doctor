"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "./ui/button";
import { FormError } from "./ui/form";
import { StatusBadge } from "./status-badge";
import { api } from "@/lib/api-client";
import { formatDate } from "@/lib/utils";

interface History {
  items: { id: string; status: "QUEUED" | "RUNNING" | "COMPLETED" | "FAILED"; createdAt: string; healthScore: number | null; error: string | null }[];
  total: number;
  page: number;
  pageSize: number;
}

export function RepositoryActions({ repositoryId, failedAnalysisId }: { repositoryId: string; failedAnalysisId?: string }) {
  const router = useRouter();
  const [history, setHistory] = useState<History | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function perform(action: () => Promise<void>) {
    setPending(true);
    setError(null);
    try { await action(); }
    catch (err) { setError(err instanceof Error ? err.message : "Request failed"); }
    finally { setPending(false); }
  }
  const loadHistory = (page: number) => perform(async () => {
    setHistory(await api<History>(`/api/repositories/${repositoryId}/analyses?page=${page}&pageSize=10`));
  });

  return <div className="border-t px-5 py-3">
    <div className="flex flex-wrap gap-2" aria-busy={pending}>
      <Button size="sm" variant="outline" disabled={pending} onClick={() => history ? setHistory(null) : void loadHistory(1)}>{history ? "Hide history" : "Analysis history"}</Button>
      {failedAnalysisId && <Button size="sm" variant="outline" disabled={pending} onClick={() => void perform(async () => {
        const result = await api<{ analysisId: string }>(`/api/analysis/${failedAnalysisId}/retry`, { method: "POST" });
        router.push(`/analysis/${result.analysisId}`);
      })}>Retry failed analysis</Button>}
      <Button size="sm" variant="ghost" disabled={pending} onClick={() => setConfirmDelete(true)}>Delete repository</Button>
    </div>
    {confirmDelete && <div role="alert" className="mt-3 rounded-md border border-sev-critical/40 p-3 text-sm">
      <p>Delete this repository and all its analyses, plans, patches and reports? This cannot be undone.</p>
      <div className="mt-2 flex gap-2">
        <Button size="sm" disabled={pending} onClick={() => void perform(async () => {
          await api(`/api/repositories/${repositoryId}`, { method: "DELETE" });
          router.refresh();
        })}>Confirm deletion</Button>
        <Button size="sm" variant="outline" disabled={pending} onClick={() => setConfirmDelete(false)}>Keep repository</Button>
      </div>
    </div>}
    <div aria-live="polite">{pending && <p className="mt-2 text-sm text-muted-foreground">Working…</p>}{error && <FormError message={error} />}</div>
    {history && <div className="mt-3">
      {history.items.length === 0 ? <p className="text-sm text-muted-foreground">No analyses yet.</p> : <ul className="divide-y">
        {history.items.map((item) => <li key={item.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
          <Link href={`/analysis/${item.id}`} className="text-primary underline">{formatDate(item.createdAt)}</Link>
          <StatusBadge status={item.status} />
          {item.status === "COMPLETED" && item.healthScore !== null && <span>Health: {item.healthScore}/100</span>}
          {item.error && <span className="text-muted-foreground">{item.error}</span>}
        </li>)}
      </ul>}
      <div className="mt-2 flex items-center gap-3">
        <Button size="sm" variant="outline" disabled={pending || history.page <= 1} onClick={() => void loadHistory(history.page - 1)}>Previous</Button>
        <span className="text-xs">Page {history.page} · {history.total} analyses</span>
        <Button size="sm" variant="outline" disabled={pending || history.page * history.pageSize >= history.total} onClick={() => void loadHistory(history.page + 1)}>Next</Button>
      </div>
    </div>}
  </div>;
}
