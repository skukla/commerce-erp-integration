import AlertTriangle from "@react-spectrum/s2/icons/AlertTriangle";
import CheckmarkCircle from "@react-spectrum/s2/icons/CheckmarkCircle";
import CloseCircle from "@react-spectrum/s2/icons/CloseCircle";
import InfoCircle from "@react-spectrum/s2/icons/InfoCircle";

const ICONS = {
  error: CloseCircle,
  notice: InfoCircle,
  success: CheckmarkCircle,
  warning: AlertTriangle,
};

export function AdminNotice({ children, tone = "notice" }) {
  const Icon = ICONS[tone] ?? InfoCircle;
  return (
    <div
      className={`adm-notice adm-notice-${tone}`}
      role={tone === "error" ? "alert" : "status"}>
      <span aria-hidden="true" className="adm-notice-icon">
        <Icon />
      </span>
      <div>{children}</div>
    </div>
  );
}
