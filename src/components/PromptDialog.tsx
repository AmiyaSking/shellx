import { useEffect, useId, useState, type FormEvent } from "react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

interface Props {
  title: string;
  description?: string;
  label: string;
  defaultValue?: string;
  placeholder?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: (value: string) => void;
  onCancel: () => void;
}

/**
 * In-app text prompt. Native `window.prompt` ignores the app theme on WebView2,
 * so file operations collect names through the same quiet modal as confirms.
 */
export default function PromptDialog({
  title,
  description,
  label,
  defaultValue = "",
  placeholder,
  confirmLabel = "确定",
  cancelLabel = "取消",
  onConfirm,
  onCancel,
}: Props) {
  const [value, setValue] = useState(defaultValue);
  const inputId = useId();

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onCancel]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!value) return;
    onConfirm(value);
  };

  return (
    <div className="modal-backdrop" role="presentation" onClick={onCancel}>
      <form
        className="modal confirm-modal prompt-modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(event) => event.stopPropagation()}
        onSubmit={submit}
      >
        <div className="modal-head">
          <div>
            <h2>{title}</h2>
            {description && <p className="muted">{description}</p>}
          </div>
        </div>
        <div className="prompt-body">
          <label htmlFor={inputId}>{label}</label>
          <Input
            id={inputId}
            autoFocus
            value={value}
            placeholder={placeholder}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setValue(event.target.value)}
          />
        </div>
        <div className="modal-foot">
          <div className="modal-foot-right">
            <Button type="button" variant="outline" onClick={onCancel}>
              {cancelLabel}
            </Button>
            <Button type="submit" disabled={!value}>
              {confirmLabel}
            </Button>
          </div>
        </div>
      </form>
    </div>
  );
}
