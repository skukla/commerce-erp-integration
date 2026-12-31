import { AdminConfigGroup } from "#web/components/admin/admin-config.jsx";
import { AdminFacts } from "#web/components/admin/admin-facts.jsx";
import { ErpName } from "#web/components/controls.jsx";
import { SettingRow } from "#web/components/setting-row.jsx";
import {
  connectionFacts,
  ownsOptions,
  systemValueOf,
} from "#web/settings-copy.js";
import { groupNames, scheduleNames, settingScope } from "#web/settings-view.js";

function Rows({ names, row }) {
  return names.map((name) => row(name)).filter(Boolean);
}

export function OrdersGroup({ row }) {
  return (
    <AdminConfigGroup title="Orders">
      <Rows names={groupNames("orders")} row={row} />
    </AdminConfigGroup>
  );
}

export function SalesOrgGroup({ row, several }) {
  return (
    <AdminConfigGroup
      note={several ? "The default for every ERP." : undefined}
      title="Sales organization">
      <Rows names={groupNames("salesOrg")} row={row} />
    </AdminConfigGroup>
  );
}

export function SchedulesGroup({ fields, row }) {
  return (
    <AdminConfigGroup note="Checked every 5 minutes." title="Schedules">
      <Rows names={scheduleNames(fields)} row={row} />
    </AdminConfigGroup>
  );
}

function ConnectionFacts({ entry }) {
  const facts = connectionFacts(entry);
  const rows = [
    ["Name", facts.name],
    ["ID", <code key="id">{facts.id}</code>],
    ["Kind", facts.kind],
    ["Address", facts.address],
    ["Credential", facts.credential],
  ].map(([label, value]) => ({ label, values: [value] }));
  return (
    <>
      <h4 className="adm-config-subtitle">Connection</h4>
      <p className="adm-config-note">Set by Demo Builder.</p>
      <AdminFacts label={`${facts.name} connection`} rows={rows} />
    </>
  );
}

export function ErpGroup({ atDefault, colors, entry, erp, names, row }) {
  return (
    <AdminConfigGroup
      note={
        atDefault
          ? undefined
          : "Its products and order numbers are set at Default Config."
      }
      title={<ErpName colors={colors} erp={erp} />}>
      <Rows names={names} row={row} />
      {entry && <ConnectionFacts entry={entry} />}
    </AdminConfigGroup>
  );
}

export function rowMaker({
  erp,
  fields,
  notSet,
  onChange,
  onUseDefault,
  problemFor,
  statuses,
  useDefaultFor,
  websiteName,
  websites,
}) {
  return (name) => {
    const field = fields.get(name);
    if (!field || (name === "structure_sales_org_name" && !websiteName)) {
      return null;
    }
    return (
      <SettingRow
        erp={erp}
        field={field}
        key={name}
        onChange={onChange}
        onUseDefault={onUseDefault}
        options={
          name === "structure_owns"
            ? ownsOptions(notSet ? erp : null)
            : field.options
        }
        problem={problemFor?.(name)}
        scope={settingScope(name)}
        statuses={statuses}
        systemValue={systemValueOf(name, { erp, websiteName })}
        useDefault={useDefaultFor(name)}
        websites={websites}
      />
    );
  };
}
