import { ActionButton } from "@react-spectrum/s2/ActionButton";

export function AdminButton({
  children,
  isDisabled = false,
  label,
  onPress,
  variant = "default",
  ...aria
}) {
  return (
    <ActionButton
      {...aria}
      aria-label={label}
      isDisabled={isDisabled}
      isQuiet={variant === "tertiary"}
      onPress={onPress}
      UNSAFE_className={`adm-btn adm-btn-${variant}`}>
      {children}
    </ActionButton>
  );
}
