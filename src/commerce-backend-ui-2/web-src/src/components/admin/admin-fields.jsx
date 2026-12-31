import { parseDate } from "@internationalized/date";
import { Checkbox } from "@react-spectrum/s2/Checkbox";
import { DatePicker } from "@react-spectrum/s2/DatePicker";
import { Picker, PickerItem } from "@react-spectrum/s2/Picker";
import { SearchField } from "@react-spectrum/s2/SearchField";
import { Switch } from "@react-spectrum/s2/Switch";
import { TextField } from "@react-spectrum/s2/TextField";
import { useCallback } from "react";

export function AdminPicker({
  isDisabled = false,
  label,
  labelHidden = false,
  onChange,
  options,
  value,
}) {
  return (
    <Picker
      aria-label={labelHidden ? label : undefined}
      isDisabled={isDisabled}
      items={options}
      label={labelHidden ? undefined : label}
      onSelectionChange={onChange}
      selectedKey={value}
      UNSAFE_className="adm-field adm-picker">
      {(option) => <PickerItem id={option.id}>{option.label}</PickerItem>}
    </Picker>
  );
}

export function AdminTextField({
  isDisabled = false,
  label,
  onChange,
  placeholder,
  value,
}) {
  return (
    <TextField
      aria-label={label}
      isDisabled={isDisabled}
      onChange={onChange}
      placeholder={placeholder}
      UNSAFE_className="adm-field adm-text"
      value={value}
    />
  );
}

export function AdminCheckbox({ children, isSelected, onChange }) {
  return (
    <Checkbox
      isSelected={isSelected}
      onChange={onChange}
      UNSAFE_className="adm-checkbox">
      {children}
    </Checkbox>
  );
}

const MULTISELECT_MAX_ROWS = 10;

export function AdminMultiselect({
  isDisabled = false,
  label,
  onChange,
  options,
  value,
}) {
  const change = useCallback(
    (event) =>
      onChange([...event.target.selectedOptions].map((option) => option.value)),
    [onChange],
  );
  return (
    <select
      aria-label={label}
      className="adm-field adm-multiselect"
      disabled={isDisabled}
      multiple
      onChange={change}
      size={Math.min(Math.max(options.length, 2), MULTISELECT_MAX_ROWS)}
      value={value}>
      {options.map((option) => (
        <option key={option.id} value={option.id}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

export function AdminSearch({ label, onChange, onSubmit, placeholder, value }) {
  return (
    <SearchField
      aria-label={label}
      onChange={onChange}
      onSubmit={onSubmit}
      placeholder={placeholder}
      UNSAFE_className="adm-field adm-search"
      value={value}
    />
  );
}

function RangeEnd({ label, legend, onChange, value }) {
  const change = useCallback(
    (day) => onChange(day ? day.toString() : ""),
    [onChange],
  );
  return (
    <div className="adm-range-end">
      <span aria-hidden="true" className="adm-range-label">
        {label}
      </span>
      <DatePicker
        aria-label={`${legend} ${label}`}
        onChange={change}
        UNSAFE_className="adm-field adm-date"
        value={value ? parseDate(value) : null}
      />
    </div>
  );
}

export function AdminDateRange({ from, onChange, to }) {
  const onFrom = useCallback((day) => onChange(day, to), [onChange, to]);
  const onTo = useCallback((day) => onChange(from, day), [from, onChange]);
  return (
    <fieldset className="adm-range">
      <legend>Date</legend>
      <RangeEnd label="from" legend="Date" onChange={onFrom} value={from} />
      <RangeEnd label="to" legend="Date" onChange={onTo} value={to} />
    </fieldset>
  );
}

export function AdminSwitch({ children, isSelected, onChange }) {
  return (
    <Switch
      isSelected={isSelected}
      onChange={onChange}
      UNSAFE_className="adm-switch">
      {children}
    </Switch>
  );
}
