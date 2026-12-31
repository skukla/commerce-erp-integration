export function AdminTotals({ items, label }) {
  return (
    <ul aria-label={label} className="adm-totals">
      {items.map((item) => (
        <li className="adm-totals-item" key={item.label}>
          <span className="adm-totals-label">{item.label}</span>
          <span
            className={
              item.tone === "bad"
                ? "adm-totals-value adm-totals-bad"
                : "adm-totals-value"
            }>
            {item.value}
          </span>
          {item.foot && <span className="adm-totals-foot">{item.foot}</span>}
        </li>
      ))}
    </ul>
  );
}
