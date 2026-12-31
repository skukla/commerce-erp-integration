export function AdminSection({ actions, children, title }) {
  return (
    <section className="adm-section">
      <div className="adm-section-head">
        <h2 className="adm-section-title">{title}</h2>
        {actions && <div className="adm-section-actions">{actions}</div>}
      </div>
      {children}
    </section>
  );
}
