const HASH = /^#/u;
const ORDER_NUMBER = /^(?:0\d+|\d{7,})$/u;
const COMPANY_ID = /^(?:company\s+)?(\d{1,6})$/iu;

export function searchTarget(typed) {
  const text = String(typed ?? "").trim();
  if (!text) {
    return null;
  }
  const bare = text.replace(HASH, "");
  if (ORDER_NUMBER.test(bare)) {
    return { kind: "order", ref: bare };
  }
  const company = COMPANY_ID.exec(bare);
  if (company) {
    return { id: company[1], kind: "company" };
  }
  return { kind: "text", text };
}
