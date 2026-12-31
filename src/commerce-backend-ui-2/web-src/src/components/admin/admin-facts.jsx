export function AdminFacts({ label, rows, sides }) {
  return (
    <table aria-label={label} className="adm-facts">
      {sides && (
        <thead>
          <tr>
            <td />
            {sides.map((side, index) => (
              <th key={index} scope="col">
                {side}
              </th>
            ))}
          </tr>
        </thead>
      )}
      <tbody>
        {rows.map((row) => (
          <tr key={row.key ?? row.label}>
            <th scope="row">{row.label}</th>
            {row.values.map((value, index) => (
              <td key={index}>{value}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
