import { Content } from "@react-spectrum/s2/Content";
import { ContextualHelp } from "@react-spectrum/s2/ContextualHelp";
import { Picker, PickerItem } from "@react-spectrum/s2/Picker";

export function AdminSwitcher({ hint, label, onChange, options, value }) {
  const chosen = options.find((option) => option.id === value);
  return (
    <div className="adm-switcher">
      <span className="adm-switcher-label">{label}:</span>
      {options.length > 1 ? (
        <Picker
          aria-label={label}
          isQuiet
          items={options}
          onSelectionChange={onChange}
          selectedKey={value}
          UNSAFE_className="adm-switcher-picker">
          {(option) => <PickerItem id={option.id}>{option.label}</PickerItem>}
        </Picker>
      ) : (
        <span className="adm-switcher-value">{chosen?.label}</span>
      )}
      {hint && (
        <ContextualHelp aria-label={`About ${label.toLowerCase()}`}>
          <Content>{hint}</Content>
        </ContextualHelp>
      )}
    </div>
  );
}
