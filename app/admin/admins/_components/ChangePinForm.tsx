"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { newPinProblem } from "@/lib/auth/pinRules";

export function ChangePinForm({ disabled }: { disabled: boolean }) {
  const [oldPin, setOldPin] = useState("");
  const [newPin, setNewPin] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pinProblem = newPin ? newPinProblem(newPin) : null;
  // Typed blind, so a typo here would lock the admin out of their own
  // account on the next login — hence the second entry.
  const mismatch = again !== "" && again !== newPin;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/change-pin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ old_pin: oldPin, new_pin: newPin }),
      });
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(j.error ?? `HTTP ${res.status}`);
      toast.success("PIN 已更新，下次登入請用新的 PIN");
      setOldPin("");
      setNewPin("");
      setAgain("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <Input
        type="password"
        inputMode="numeric"
        autoComplete="current-password"
        value={oldPin}
        onChange={(e) => setOldPin(e.target.value)}
        placeholder="目前的 PIN"
        disabled={disabled || busy}
      />
      <Input
        type="password"
        inputMode="numeric"
        autoComplete="new-password"
        value={newPin}
        onChange={(e) => setNewPin(e.target.value)}
        placeholder="新的 PIN（至少 6 位數字）"
        disabled={disabled || busy}
      />
      {pinProblem && <p className="text-xs text-amber-400">{pinProblem}</p>}
      <Input
        type="password"
        inputMode="numeric"
        autoComplete="new-password"
        value={again}
        onChange={(e) => setAgain(e.target.value)}
        placeholder="再輸入一次新的 PIN"
        disabled={disabled || busy}
      />
      {mismatch && <p className="text-xs text-amber-400">兩次輸入的新 PIN 不一樣</p>}
      {error && <p className="text-sm text-red-400">{error}</p>}
      <Button
        type="submit"
        variant="outline"
        disabled={
          disabled || busy || !oldPin || !newPin || !!pinProblem || again !== newPin
        }
      >
        {busy ? "更新中…" : "更新 PIN"}
      </Button>
    </form>
  );
}
