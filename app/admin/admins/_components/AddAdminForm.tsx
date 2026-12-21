"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { newPinProblem } from "@/lib/auth/pinRules";

export function AddAdminForm({ disabled }: { disabled: boolean }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  // Only once something's typed, so an empty form isn't already red.
  const pinProblem = pin ? newPinProblem(pin) : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/admins", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, pin, confirm_pin: confirmPin }),
      });
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(j.error ?? `HTTP ${res.status}`);
      toast.success(`已新增 ${name.trim()}，請把 PIN 私下告訴對方`);
      setName("");
      setPin("");
      setConfirmPin("");
      startTransition(() => router.refresh());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <Input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="名稱（例如 Lulu）"
        maxLength={40}
        disabled={disabled || busy}
      />
      <Input
        // Visible on purpose: the admin is choosing it for someone else and
        // has to read it back to them.
        type="text"
        inputMode="numeric"
        autoComplete="off"
        value={pin}
        onChange={(e) => setPin(e.target.value)}
        placeholder="新管理員的 PIN（至少 6 位數字）"
        disabled={disabled || busy}
      />
      {pinProblem && <p className="text-xs text-amber-400">{pinProblem}</p>}
      <Input
        type="password"
        inputMode="numeric"
        autoComplete="off"
        value={confirmPin}
        onChange={(e) => setConfirmPin(e.target.value)}
        placeholder="輸入你自己的 PIN 以確認"
        disabled={disabled || busy}
      />
      {error && <p className="text-sm text-red-400">{error}</p>}
      <Button
        type="submit"
        disabled={disabled || busy || !name.trim() || !pin || !!pinProblem || !confirmPin}
      >
        {busy ? "新增中…" : "新增管理員"}
      </Button>
    </form>
  );
}
