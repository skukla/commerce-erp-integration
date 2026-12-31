import Refresh from "@react-spectrum/s2/icons/Refresh";
import { Text } from "@react-spectrum/s2/Text";

import { AdminButton } from "#web/components/admin/admin-button.jsx";

export function AdminRefresh({ busy, disabled = false, onRefresh, updated }) {
  return (
    <span className="adm-refresh">
      <span className="adm-muted">Updated {updated}</span>
      <AdminButton isDisabled={busy || disabled} onPress={onRefresh}>
        <Refresh />
        <Text>{busy ? "Refreshing" : "Refresh"}</Text>
      </AdminButton>
    </span>
  );
}
