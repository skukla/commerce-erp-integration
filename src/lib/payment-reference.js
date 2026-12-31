export const CARD_KEPT =
  "The card payment was captured at checkout, so Commerce keeps the order: the card payment is refunded in the web shop, with a credit memo from its invoice";

const ON_ACCOUNT = "companycredit";

const BRANDS = Object.freeze({
  AE: "American Express",
  DI: "Discover",
  DN: "Diners Club",
  JCB: "JCB",
  MC: "Mastercard",
  VI: "Visa",
});

const LAST_FOUR = /^\d{4}$/u;
const BRAND = /^[A-Za-z][A-Za-z -]{0,29}$/u;

const cents = (value) => Math.round(value * 100) / 100;

const text = (value) =>
  typeof value === "string" || typeof value === "number"
    ? String(value).trim()
    : "";

function brandOf(ccType) {
  const code = text(ccType);
  const name = BRANDS[code.toUpperCase()] ?? code;
  return BRAND.test(name) ? name : null;
}

function lastFourOf(ccLast4) {
  const digits = text(ccLast4);
  return LAST_FOUR.test(digits) ? digits : null;
}

function capturedOf(payment) {
  return Number(payment.base_amount_paid ?? payment.amount_paid ?? 0) || 0;
}

export function paymentReferenceOf(payment, share) {
  if (
    !payment ||
    typeof payment !== "object" ||
    payment.method === ON_ACCOUNT
  ) {
    return null;
  }
  const reference = text(payment.last_trans_id);
  const captured = capturedOf(payment);
  const amount = cents(
    share === undefined ? captured : Math.min(share, captured),
  );
  if (!(reference && amount > 0)) {
    return null;
  }
  const cardBrand = brandOf(payment.cc_type);
  const cardLastFour = lastFourOf(payment.cc_last4);
  return {
    amount,
    ...(cardBrand ? { cardBrand } : {}),
    ...(cardLastFour ? { cardLastFour } : {}),
    method: text(payment.method),
    reference,
  };
}
