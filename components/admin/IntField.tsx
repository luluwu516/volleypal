import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { intInputIssue } from "@/lib/intInput";

export interface IntFieldProps {
  id: string;
  label: string;
  /** The raw text of the input, not a number (see lib/intInput). */
  value: string;
  onChange: (raw: string) => void;
  min: number;
  max?: number;
}

/** A labelled whole-number input that says so when it's blank. */
export function IntField({ id, label, value, onChange, min, max }: IntFieldProps) {
  const issue = intInputIssue(label, value);
  return (
    <>
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="number"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={issue !== null}
        aria-describedby={issue ? `${id}-issue` : undefined}
      />
      {issue && (
        <p id={`${id}-issue`} className="mt-1 text-xs text-red-400">
          {issue}
        </p>
      )}
    </>
  );
}
