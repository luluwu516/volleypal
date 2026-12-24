"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { downloadFrom } from "@/lib/downloadFrom";

/**
 * Downloads the full-tournament dump from /api/admin/export. Throws on
 * failure, so start new season (D17) only unlocks once the file was produced.
 * Returns the filename.
 */
export function downloadBackup(): Promise<string> {
  return downloadFrom("/api/admin/export", "volleypal-export.json");
}

// Kept as a small standalone client component so the (mostly
// server-rendered) settings page doesn't need to go client.
export function ExportButton() {
  const [busy, setBusy] = useState(false);

  async function run() {
    setBusy(true);
    try {
      await downloadBackup();
      toast.success("已下載");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button variant="outline" onClick={run} disabled={busy} className="w-full">
      <Download className="size-4" />
      {busy ? "匯出中…" : "下載賽事資料 (JSON)"}
    </Button>
  );
}
