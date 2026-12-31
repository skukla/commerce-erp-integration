import { StatusLight } from "@react-spectrum/s2/StatusLight";

const VARIANT = {
  bad: "negative",
  neutral: "neutral",
  ok: "positive",
  warn: "notice",
};

export function AdminStatus({ children, tone }) {
  return (
    <StatusLight
      size="S"
      UNSAFE_className={`adm-status adm-status-${tone}`}
      variant={VARIANT[tone] ?? "neutral"}>
      {children}
    </StatusLight>
  );
}
