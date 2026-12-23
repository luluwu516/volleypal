"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { isHttpUrl, parseOptions, serializeOptions, type Option } from "@/lib/optionList";

interface Props {
  value: string; // raw "Name | URL\nName\n..." serialized form (what DB stores)
  onChange: (raw: string) => void;
  namePlaceholder?: string;
  urlPlaceholder?: string;
}

// DB stays as the same "Name | URL" multiline text so VenueOptionList and
// existing rows keep working. This component just gives the admin a
// structured two-field UI instead of forcing them to type the pipe syntax.
export function OptionListEditor({
  value,
  onChange,
  namePlaceholder = "名稱",
  urlPlaceholder = "https://…（選填）",
}: Props) {
  const [items, setItems] = useState<Option[]>(() => parseOptions(value));
  const [draftName, setDraftName] = useState("");
  const [draftUrl, setDraftUrl] = useState("");

  // A typed-in option counts even before 加入 is pressed: organizers fill
  // in the fields and hit 儲存, and that option used to be dropped silently.
  // So the value reported up is the list plus the draft.
  function report(list: Option[], name: string, url: string) {
    const n = name.trim();
    onChange(serializeOptions(n ? [...list, { name: n, url: url.trim() }] : list));
  }

  function setDraft(name: string, url: string) {
    setDraftName(name);
    setDraftUrl(url);
    report(items, name, url);
  }

  function add() {
    const name = draftName.trim();
    if (!name) return;
    const next = [...items, { name, url: draftUrl.trim() }];
    setItems(next);
    setDraftName("");
    setDraftUrl("");
    report(next, "", "");
  }

  function remove(idx: number) {
    const next = items.filter((_, i) => i !== idx);
    setItems(next);
    report(next, draftName, draftUrl);
  }

  return (
    <div className="flex flex-col gap-2">
      {items.length > 0 && (
        <ul className="flex flex-col gap-1 rounded-md border border-input divide-y divide-border/40">
          {items.map((it, i) => (
            <li
              key={i}
              className="flex items-center gap-2 px-2 py-1.5 text-sm"
            >
              <div className="min-w-0 flex-1 flex flex-col">
                <span className="truncate">{it.name}</span>
                {it.url && (
                  <span className="text-[11px] text-muted-foreground truncate">
                    {it.url}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => remove(i)}
                className="shrink-0 size-6 grid place-items-center rounded hover:bg-white/10 text-muted-foreground"
                aria-label={`移除 ${it.name}`}
              >
                <X className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-col gap-1.5 rounded-md border border-dashed border-border/60 p-2">
        <div className="flex gap-1.5">
          <Input
            placeholder={namePlaceholder}
            value={draftName}
            onChange={(e) => setDraft(e.target.value, draftUrl)}
            className="flex-1"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                add();
              }
            }}
          />
        </div>
        <div className="flex gap-1.5">
          <Input
            placeholder={urlPlaceholder}
            value={draftUrl}
            onChange={(e) => setDraft(draftName, e.target.value)}
            className="flex-1"
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                add();
              }
            }}
          />
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={add}
            disabled={!draftName.trim()}
          >
            加入
          </Button>
        </div>
        {draftName.trim() && (
          <p className="text-[11px] text-amber-300">
            還沒按「加入」：按下方「儲存」時，這一筆也會一起存入。
          </p>
        )}
        {draftUrl.trim() && !isHttpUrl(draftUrl.trim()) && (
          <p className="text-[11px] text-amber-300">
            網址要以 http:// 或 https:// 開頭，否則首頁只會顯示文字、不會變成連結。
          </p>
        )}
      </div>
    </div>
  );
}
