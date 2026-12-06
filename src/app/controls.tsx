/** Small controlled form components for the Tune panel. React only, no other framework. */
import type { ReactNode } from "react";

export interface SliderRowProps {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (value: number) => void;
  format?: (value: number) => string;
}

export function SliderRow({ label, min, max, step, value, onChange, format }: SliderRowProps) {
  return (
    <label className="control-row">
      <span className="control-label">
        {label}
        <output>{format ? format(value) : String(value)}</output>
      </span>
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </label>
  );
}

export interface SelectOption {
  value: string;
  label: string;
}

export interface SelectRowProps {
  label: string;
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
}

export function SelectRow({ label, value, options, onChange }: SelectRowProps) {
  return (
    <label className="control-row">
      <span className="control-label">{label}</span>
      <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export interface CheckRowProps {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

export function CheckRow({ label, checked, onChange }: CheckRowProps) {
  return (
    <label className="control-row control-row-check">
      <span className="control-label">{label}</span>
      <input
        type="checkbox"
        aria-label={label}
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
    </label>
  );
}

export interface ColorRowProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
}

export function ColorRow({ label, value, onChange }: ColorRowProps) {
  return (
    <label className="control-row control-row-check">
      <span className="control-label">
        {label}
        <output>{value}</output>
      </span>
      <input
        type="color"
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

export interface SectionProps {
  title: string;
  children: ReactNode;
}

export function Section({ title, children }: SectionProps) {
  return (
    <section className="tune-section">
      <h3>{title}</h3>
      <div className="tune-section-body">{children}</div>
    </section>
  );
}
