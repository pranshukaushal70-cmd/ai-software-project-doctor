"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { FileArchive, FolderGit2, Loader2, Lock, UploadCloud } from "lucide-react";
import { Button } from "./ui/button";
import { Card, CardContent } from "./ui/card";
import { FormError, Input, Label } from "./ui/form";
import { api } from "@/lib/api-client";
import { cn, formatBytes } from "@/lib/utils";

type Tab = "url" | "zip";

export function NewAnalysisForm({ maxUploadMb, zipUploadsEnabled }: { maxUploadMb: number; zipUploadsEnabled: boolean }) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("url");
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [dragging, setDragging] = useState(false);

  const select = (id: Tab) => {
    setTab(id);
    setError(null);
  };
  // Arrow keys move between the two tabs (WAI-ARIA tabs pattern); focus follows the selection.
  const onTabKey = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const next: Tab = tab === "url" ? "zip" : "url";
    select(next);
    document.getElementById(`source-tab-${next}`)?.focus();
  };

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    let init: RequestInit;
    if (tab === "url") {
      const values = new FormData(e.currentTarget);
      const url = String(values.get("url") ?? "");
      const branch = String(values.get("branch") ?? "").trim() || undefined;
      const commitSha = String(values.get("commitSha") ?? "").trim() || undefined;
      init = { method: "POST", body: JSON.stringify({ url, branch, commitSha, mode: "LOCAL_ONLY" }) };
    } else {
      if (!file) return setError("Choose a .zip file to upload");
      if (file.size > maxUploadMb * 1024 * 1024) return setError(`Archives are limited to ${maxUploadMb} MB`);
      const form = new FormData();
      form.set("file", file);
      form.set("mode", "LOCAL_ONLY");
      init = { method: "POST", body: form };
    }
    setPending(true);
    try {
      const { analysisId } = await api<{ analysisId: string }>("/api/analysis", init);
      router.push(`/analysis/${analysisId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start the analysis");
      setPending(false);
    }
  }

  return (
    <Card className="mt-6">
      {/* With uploads turned off the URL is the only source, so there is nothing to switch between. */}
      {zipUploadsEnabled && (
        <div role="tablist" aria-label="Repository source" className="flex border-b">
          {(
            [
              ["url", FolderGit2, "Repository URL"],
              ["zip", FileArchive, "Upload ZIP"],
            ] as const
          ).map(([id, Icon, label]) => (
            <button
              key={id}
              id={`source-tab-${id}`}
              role="tab"
              type="button"
              aria-selected={tab === id}
              aria-controls="source-panel"
              tabIndex={tab === id ? 0 : -1}
              onClick={() => select(id)}
              onKeyDown={onTabKey}
              className={cn(
                "flex flex-1 items-center justify-center gap-2 border-b-2 border-transparent px-4 py-3 text-sm text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground",
                tab === id && "border-primary bg-primary/5 text-foreground",
              )}
            >
              <Icon className="size-4" /> {label}
            </button>
          ))}
        </div>
      )}

      <CardContent
        id="source-panel"
        {...(zipUploadsEnabled && { role: "tabpanel", "aria-labelledby": `source-tab-${tab}` })}
        className="pt-5"
      >
        <form onSubmit={submit} className="flex flex-col gap-5">
          {tab === "url" ? (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="url">Public GitHub or GitLab URL</Label>
              <Input id="url" name="url" type="url" required placeholder="https://github.com/owner/repository" className="font-mono" />
              <p className="text-xs text-muted-foreground">
                Add <code className="font-mono">/tree/&lt;branch&gt;</code> to analyse a specific branch.
              </p>
              <details className="mt-2">
                <summary className="cursor-pointer text-sm text-muted-foreground">Branch or exact commit</summary>
                <div className="mt-3 grid gap-3">
                  <Label htmlFor="branch">Branch (optional)</Label>
                  <Input id="branch" name="branch" maxLength={200} placeholder="Default branch" className="font-mono" />
                  <Label htmlFor="commitSha">Commit SHA (optional)</Label>
                  <Input id="commitSha" name="commitSha" minLength={40} maxLength={64} pattern="([0-9a-f]{40}|[0-9a-f]{64})" placeholder="Full commit SHA" className="font-mono" />
                  <p className="text-xs text-muted-foreground">An exact commit takes precedence over the branch. The host must still make that commit available.</p>
                </div>
              </details>
            </div>
          ) : (
            <div>
              <input
                type="file"
                accept=".zip,application/zip"
                className="peer sr-only"
                id="zip"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
              <label
                htmlFor="zip"
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={(e) => {
                  // Moving over the icon or text inside fires dragleave too; only leaving the zone counts.
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  setFile(e.dataTransfer.files[0] ?? null);
                }}
                className={cn(
                  // The file input itself is visually hidden; its keyboard focus shows on this drop zone.
                  "flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed px-6 py-10 text-center transition-colors hover:border-primary/40 hover:bg-muted/50 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring",
                  (dragging || file) && "border-primary/50 bg-primary/5",
                )}
              >
                <UploadCloud className={cn("size-6 text-muted-foreground transition-colors", (dragging || file) && "text-primary")} aria-hidden />
                {file ? (
                  <span className="text-sm">
                    <span className="font-medium">{file.name}</span>{" "}
                    <span className="text-muted-foreground">({formatBytes(file.size)})</span>
                  </span>
                ) : (
                  <span className="text-sm text-muted-foreground">Drop a .zip here or click to browse (max {maxUploadMb} MB)</span>
                )}
              </label>
            </div>
          )}

          <fieldset className="rounded-lg border bg-muted/20 p-4">
            <legend className="px-1 text-sm font-medium">Analysis mode</legend>
            <div className="flex items-start gap-3">
              <Lock className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
              <div className="text-sm">
                <div className="font-medium">Local-only</div>
                <p className="text-muted-foreground">
                  All analysis runs on this server; no code is sent to any AI provider. AI-assisted mode becomes available once
                  the reasoning engine is enabled. In that mode, redacted findings and selected snippets may be processed by the
                  configured provider; detected secrets are never sent.
                </p>
              </div>
            </div>
          </fieldset>

          <FormError message={error} />
          <Button type="submit" disabled={pending} className="self-start">
            {pending && <Loader2 className="animate-spin" />}
            Start analysis
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
