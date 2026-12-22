"use client";

import { useRef, useState } from "react";
import { FileUp, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { loadArchive, type Archive } from "@/lib/archive/load";
import { ArchiveView } from "./ArchiveView";

type State =
  | { kind: "empty" }
  | { kind: "error"; file: string; message: string }
  | { kind: "loaded"; file: string; archive: Archive };

/**
 * Picks a backup file and reads it locally. loadArchive() strips phone, email
 * and birthday before anything else touches the content; only its result is
 * kept in state, never the file's text.
 */
export function ArchiveViewer() {
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<State>({ kind: "empty" });

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    // Reset so picking the same file again still fires change.
    e.target.value = "";
    if (!file) return;
    let text: string;
    try {
      text = await file.text();
    } catch {
      setState({ kind: "error", file: file.name, message: "讀不到這個檔案，請再選一次。" });
      return;
    }
    const r = loadArchive(text);
    setState(
      r.ok
        ? { kind: "loaded", file: file.name, archive: r.archive }
        : { kind: "error", file: file.name, message: r.error },
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <input
        ref={input}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={onFile}
      />
      <Button
        variant={state.kind === "loaded" ? "outline" : "default"}
        onClick={() => input.current?.click()}
        className="self-start"
      >
        <FileUp className="size-4" aria-hidden />
        {state.kind === "loaded" ? "換一個備份檔" : "選擇備份檔（.json）"}
      </Button>

      {state.kind === "error" && (
        <div className="rounded-lg border border-red-500/40 bg-red-500/5 p-3 text-sm" role="alert">
          <p className="flex items-center gap-1.5 font-medium text-red-300">
            <AlertTriangle className="size-4" aria-hidden />
            打不開「{state.file}」
          </p>
          <p className="mt-1 text-muted-foreground">{state.message}</p>
        </div>
      )}

      {state.kind === "loaded" && <ArchiveView archive={state.archive} file={state.file} />}
    </div>
  );
}
