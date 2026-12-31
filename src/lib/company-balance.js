import { commerceClient } from "#lib/commerce";

const REIMBURSED = 4;

function bodyOf({ value, currency, comment, orderIncrement, purchaseOrder }) {
  return {
    comment,
    currency,
    operationType: REIMBURSED,
    options: { order_increment: orderIncrement, purchase_order: purchaseOrder },
    value,
  };
}

async function moveBalance(params, creditId, direction, move) {
  const client = await commerceClient(params);
  return client
    .post(`companyCredits/${creditId}/${direction}`, { json: bodyOf(move) })
    .json();
}

export function increaseCompanyBalance(params, creditId, move) {
  return moveBalance(params, creditId, "increaseBalance", move);
}

export function decreaseCompanyBalance(params, creditId, move) {
  return moveBalance(params, creditId, "decreaseBalance", move);
}
