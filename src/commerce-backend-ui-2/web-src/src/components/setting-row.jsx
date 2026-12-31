import { useCallback } from "react";

import { AdminConfigRow } from "#web/components/admin/admin-config.jsx";
import {
  AdminCheckbox,
  AdminMultiselect,
  AdminPicker,
  AdminTextField,
} from "#web/components/admin/admin-fields.jsx";
import { confirmStatusOptions, settingText } from "#web/settings-copy.js";

const idOf = (value) => `v:${value ?? ""}`;
const valueFrom = (id) => String(id).slice(2);

const YES_NO = [
  { id: "yes", label: "Yes" },
  { id: "no", label: "No" },
];

function Choice({ disabled, label, onChange, options, value }) {
  const items = options.map((o) => ({ id: idOf(o.value), label: o.label }));
  const change = useCallback((id) => onChange(valueFrom(id)), [onChange]);
  return (
    <AdminPicker
      isDisabled={disabled}
      label={label}
      labelHidden
      onChange={change}
      options={items}
      value={idOf(value)}
    />
  );
}

function YesNo({ disabled, label, onChange, value }) {
  const change = useCallback((id) => onChange(id === "yes"), [onChange]);
  return (
    <AdminPicker
      isDisabled={disabled}
      label={label}
      labelHidden
      onChange={change}
      options={YES_NO}
      value={value ? "yes" : "no"}
    />
  );
}

const codesIn = (text) =>
  String(text ?? "")
    .split(",")
    .map((code) => code.trim())
    .filter(Boolean);

function Websites({ disabled, label, onChange, value, websites }) {
  const options = websites.map((w) => ({ id: w.code, label: w.label }));
  const change = useCallback((ids) => onChange(ids.join(", ")), [onChange]);
  return (
    <AdminMultiselect
      isDisabled={disabled}
      label={label}
      onChange={change}
      options={options}
      value={codesIn(value)}
    />
  );
}

function Control({
  disabled,
  field,
  onChange,
  options,
  statuses,
  text,
  websites,
}) {
  const common = { disabled, label: text.label, onChange };
  if (field.name === "structure_owns_websites" && websites?.length) {
    return (
      <Websites
        disabled={disabled}
        label={text.label}
        onChange={onChange}
        value={field.value}
        websites={websites}
      />
    );
  }
  if (field.name === "orders_confirm_status") {
    const pending = confirmStatusOptions(statuses, field.value);
    if (pending) {
      return <Choice {...common} options={pending} value={field.value} />;
    }
  }
  if (options) {
    return <Choice {...common} options={options} value={field.value} />;
  }
  if (field.type === "boolean") {
    return <YesNo {...common} value={field.value} />;
  }
  return (
    <AdminTextField
      isDisabled={disabled}
      label={text.label}
      onChange={onChange}
      placeholder={text.placeholder}
      value={field.value ?? ""}
    />
  );
}

function commentOf(field, statuses, text, websites) {
  if (field.name === "structure_owns_websites" && !websites?.length) {
    return "Website codes, comma-separated.";
  }
  const unread =
    field.name === "orders_confirm_status" &&
    !confirmStatusOptions(statuses, field.value);
  return unread ? "Enter a status code." : text.help;
}

function useBox({ field, onChange, onUseDefault, systemValue, useDefault }) {
  const blank =
    field.value === "" || field.value === null || field.value === undefined;
  const ownBox = !useDefault && systemValue !== undefined;
  const toggleDefault = useCallback(
    (ticked) =>
      ticked
        ? onUseDefault(field.name)
        : onChange(field.name, field.value || systemValue || field.value),
    [field.name, field.value, onChange, onUseDefault, systemValue],
  );
  const toggleSystem = useCallback(
    (ticked) => onChange(field.name, ticked ? "" : systemValue),
    [field.name, onChange, systemValue],
  );
  const off = ownBox ? blank : Boolean(useDefault) && field.inherited;
  const shown =
    off && blank && systemValue ? { ...field, value: systemValue } : field;
  let box = null;
  if (ownBox) {
    box = (
      <AdminCheckbox isSelected={blank} onChange={toggleSystem}>
        Use system value
      </AdminCheckbox>
    );
  } else if (useDefault) {
    box = (
      <AdminCheckbox isSelected={field.inherited} onChange={toggleDefault}>
        {useDefault}
      </AdminCheckbox>
    );
  }
  return { box, off, shown };
}

export function SettingRow(props) {
  const { erp, field, onChange, options, problem, scope, statuses, websites } =
    props;
  const text = settingText(field.name, erp);
  const change = useCallback(
    (value) => onChange(field.name, value),
    [field.name, onChange],
  );
  const { box, off, shown } = useBox(props);
  return (
    <AdminConfigRow
      comment={commentOf(field, statuses, text, websites)}
      label={text.label}
      more={text.more}
      problem={problem}
      scope={scope}
      useDefault={box}>
      <Control
        disabled={off}
        field={shown}
        onChange={change}
        options={options}
        statuses={statuses}
        text={text}
        websites={websites}
      />
    </AdminConfigRow>
  );
}
