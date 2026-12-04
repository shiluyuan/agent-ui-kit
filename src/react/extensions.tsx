"use client";
import {
  extensionControls,
  type ExtensionListProps,
} from "../core/extensions.js";
export type { ExtensionListProps } from "../core/extensions.js";

export function ExtensionList(props: ExtensionListProps) {
  const { items, register, missing } = extensionControls(props);
  return (
    <div className="auk-extensions" aria-busy={props.busy}>
      {register.map((action, i) => (
        <button
          key={i}
          type="button"
          disabled={props.busy}
          onClick={action.run}
        >
          {action.label}
        </button>
      ))}
      {missing.map(({ id, label, remove }) => (
        <div key={id}>
          {remove
            ? <button type="button" disabled={props.busy} onClick={remove}>{label} · {id}</button>
            : id}
        </div>
      ))}
      {items.map(({ item, reason, switches, actions, fields }) => (
        <fieldset key={item.id}>
          <legend>
            {item.id} · {item.kind}
          </legend>
          <div>{item.description}</div>
          {reason && <small>{reason}</small>}
          {switches.map((s, i) => (
            <label key={i}>
              <input
                type="checkbox"
                checked={s.checked}
                disabled={s.disabled}
                onChange={(e) => s.change(e.currentTarget.checked)}
              />
              {s.label}
            </label>
          ))}
          {fields.map((field) => (
            <label key={field.name}>
              {field.name}
              <input
                value={field.value}
                disabled={field.disabled}
                onChange={(e) => field.change(e.currentTarget.value)}
              />
            </label>
          ))}
          {actions.map((a, i) => (
            <button key={i} type="button" disabled={props.busy} onClick={a.run}>
              {a.label}
            </button>
          ))}
        </fieldset>
      ))}
    </div>
  );
}
