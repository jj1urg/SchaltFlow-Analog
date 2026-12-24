import React, { useEffect, useRef, useState } from 'react';
import { parseNumericDraft } from '../core/plotUtils';

export interface NumericDraftInputProps {
  value: number;
  onCommit: (next: number) => void;
  className?: string;
  placeholder?: string;
  ariaLabel?: string;
  title?: string;
  min?: number;
  max?: number;
  allowEngineering?: boolean;
  /** Optional custom formatter when not actively editing (defaults to String(value)) */
  formatValue?: (v: number) => string;
}

/**
 * Controlled numeric input that preserves the user's live text draft while editing,
 * allowing empty strings or partial typing without snapping back to `0` or `1`.
 * Empty or out-of-range states show a subtle warning border until a valid number is entered.
 */
export const NumericDraftInput: React.FC<NumericDraftInputProps> = ({
  value,
  onCommit,
  className = 'text-input',
  placeholder,
  ariaLabel,
  title,
  min,
  max,
  allowEngineering = false,
  formatValue,
}) => {
  const format = (v: number) => (formatValue ? formatValue(v) : String(v));
  const [draft, setDraft] = useState<string>(() => format(value));
  const [focused, setFocused] = useState(false);
  const lastCommittedRef = useRef<number>(value);

  useEffect(() => {
    if (!focused || value !== lastCommittedRef.current) {
      setDraft(format(value));
      lastCommittedRef.current = value;
    }
  }, [value, focused]);

  const parsed = parseNumericDraft(draft, { allowEngineering, min, max });
  const isInvalid = !parsed.valid;

  return (
    <input
      type="text"
      inputMode={allowEngineering ? 'text' : 'decimal'}
      className={`${className}${isInvalid ? ' input-invalid' : ''}`}
      value={draft}
      placeholder={placeholder}
      aria-label={ariaLabel}
      aria-invalid={isInvalid}
      title={title}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false);
        const check = parseNumericDraft(draft, { allowEngineering, min, max });
        if (check.valid && check.value !== null) {
          lastCommittedRef.current = check.value;
          onCommit(check.value);
          setDraft(format(check.value));
        }
      }}
      onChange={(e) => {
        const nextText = e.target.value;
        setDraft(nextText);
        const check = parseNumericDraft(nextText, { allowEngineering, min, max });
        if (check.valid && check.value !== null) {
          lastCommittedRef.current = check.value;
          onCommit(check.value);
        }
      }}
    />
  );
};
