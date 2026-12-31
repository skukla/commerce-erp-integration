import { Content } from "@react-spectrum/s2/Content";
import { ContextualHelp } from "@react-spectrum/s2/ContextualHelp";
import {
  Disclosure,
  DisclosurePanel,
  DisclosureTitle,
} from "@react-spectrum/s2/Disclosure";

export function AdminConfigGroup({ children, closed = false, note, title }) {
  return (
    <Disclosure
      defaultExpanded={!closed}
      isQuiet
      UNSAFE_className="adm-config-group">
      <DisclosureTitle>{title}</DisclosureTitle>
      <DisclosurePanel>
        {note && <p className="adm-config-note">{note}</p>}
        <div className="adm-config-rows">{children}</div>
      </DisclosurePanel>
    </Disclosure>
  );
}

export function AdminConfigRow({
  children,
  comment,
  label,
  more,
  problem,
  scope,
  useDefault,
}) {
  return (
    <div className="adm-config-row">
      <div className="adm-config-label">{label}</div>
      <div className="adm-config-value">
        <div className="adm-config-field">
          {children}
          <span className="adm-config-help">
            {more && (
              <ContextualHelp aria-label={`More about ${label.toLowerCase()}`}>
                <Content>{more}</Content>
              </ContextualHelp>
            )}
          </span>
        </div>
        {problem ? (
          <p className="adm-config-problem" role="alert">
            {problem}
          </p>
        ) : (
          comment && <p className="adm-config-comment">{comment}</p>
        )}
      </div>
      <div className="adm-config-default">{useDefault}</div>
      <div className="adm-config-scope">{scope && `[${scope}]`}</div>
    </div>
  );
}
