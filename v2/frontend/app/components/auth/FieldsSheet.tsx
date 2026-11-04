"use client";

import { useState } from "react";
import { Field, LinkButton, Notice, PrimaryButton, Sheet } from "./ui";

export interface SheetField {
  key: string;
  label: string;
  type?: "text" | "email" | "password";
  autoComplete?: string;
  hint?: string;
  placeholder?: string;
}

export interface FieldsSheetProps {
  title: string;
  intro?: string;
  fields: SheetField[];
  submit: string;
  /** Returns an error text to show, or nothing to go on. */
  validate?: (values: Record<string, string>) => string | undefined;
  onSubmit: (values: Record<string, string>) => void;
  onCancel?: () => void;
  busy?: boolean;
  error?: string;
  overlay?: string;
}

/** A small form in a sheet: new password, change email, "enter your password" for Confirm it's you. */
export function FieldsSheet(p: FieldsSheetProps) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [local, setLocal] = useState<string | undefined>();
  const filled = p.fields.every((f) => (values[f.key] ?? "") !== "");
  return (
    <Sheet title={p.title} overlay={p.overlay} onDismiss={p.onCancel}>
      {p.intro && <p className="text-sm text-gray-600">{p.intro}</p>}
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          const problem = p.validate?.(values);
          setLocal(problem);
          if (!problem) p.onSubmit(values);
        }}
      >
        {p.fields.map((f, i) => (
          <Field
            key={f.key}
            label={f.label}
            type={f.type ?? "text"}
            autoComplete={f.autoComplete}
            hint={f.hint}
            placeholder={f.placeholder}
            autoFocus={i === 0}
            value={values[f.key] ?? ""}
            onChange={(e) => { setLocal(undefined); setValues({ ...values, [f.key]: e.target.value }); }}
          />
        ))}
        {(local ?? p.error) && <Notice tone="error">{local ?? p.error}</Notice>}
        <PrimaryButton type="submit" disabled={p.busy || !filled}>{p.submit}</PrimaryButton>
      </form>
      <LinkButton onClick={p.onCancel}>Cancel</LinkButton>
    </Sheet>
  );
}
