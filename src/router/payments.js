import { customerCompanyId, getCompanyCredit } from "#lib/commerce";
import { increaseCompanyBalance } from "#lib/company-balance";
import { loadErps } from "#lib/erps";
import { recordPaymentWrite } from "#lib/ledger";
import { lockOrder, unlockOrder } from "#lib/order-parts";
import { readOrderCredits, writeOrderCredits } from "#lib/order-returns";
import { senderOf } from "#router/return-items";
import { addComment, getOrder } from "#src/order/commerce-order-api-client";

const ON_ACCOUNT = "companycredit";

function eventProblem(data) {
  if (!data?.paymentNumber) {
    return "the payment has no number";
  }
  const amount = Number(data.amount);
  if (!(Number.isFinite(amount) && amount > 0)) {
    return `the payment amount ${data.amount} is not more than 0`;
  }
  return null;
}

async function chargedCompany(params, order, deps) {
  if (order.payment?.method !== ON_ACCOUNT) {
    return null;
  }
  const onOrder =
    order.extension_attributes?.company_order_attributes?.company_id;
  if (onOrder !== undefined && onOrder !== null) {
    return String(onOrder);
  }
  if (order.customer_id === undefined || order.customer_id === null) {
    return null;
  }
  return await (deps.companyIdOf ?? customerCompanyId)(
    params,
    order.customer_id,
  );
}

async function reimburse(params, pay, companyId, deps) {
  const { data, erp } = pay;
  const credit = await (deps.getCompanyCredit ?? getCompanyCredit)(
    params,
    companyId,
  );
  const amount = Number(data.amount);
  const currency = data.currency ?? credit.currency_code;
  await (deps.increaseCompanyBalance ?? increaseCompanyBalance)(
    params,
    credit.id,
    {
      comment: `Paid in ${erp.name} (payment ${data.paymentNumber}, invoice ${data.invoiceNumber})`,
      currency,
      orderIncrement: String(data.incrementId),
      purchaseOrder: String(data.paymentNumber),
      value: amount,
    },
  );
  const done = { amount, companyId, creditId: credit.id, currency };
  await pay.record({ ...done, reimbursed: true });
  await (deps.recordPaymentWrite ?? recordPaymentWrite)({
    ...done,
    erpId: erp.id,
    incrementId: data.incrementId,
    paymentNumber: data.paymentNumber,
  });
  return `${erp.name} payment ${data.paymentNumber}: company ${companyId}'s credit reimbursed ${amount} ${currency}`;
}

async function applyUnderLock(params, order, pay, deps) {
  const { data, erp } = pay;
  const incrementId = String(data.incrementId);
  const credits = await readOrderCredits(incrementId);
  const key = `${erp.id}/${data.paymentNumber}`;
  const words = `Paid in ${erp.name} (payment ${data.paymentNumber})`;
  if (credits.payments?.[key]) {
    return {
      already: true,
      erpId: erp.id,
      matched: true,
      message: `${words}: already applied`,
    };
  }
  const record = (entry) => {
    const payments = { ...credits.payments, [key]: { at: now(), ...entry } };
    return writeOrderCredits(incrementId, { ...credits, payments });
  };
  const companyId = await chargedCompany(params, order, deps);
  let message;
  if (companyId) {
    message = await reimburse(params, { ...pay, record }, companyId, deps);
  } else {
    await record({ amount: Number(data.amount), reimbursed: false });
    message = `${words}: paid by ${order.payment?.method}, no credit changed`;
  }
  await (deps.addComment ?? addComment)(params, pay.orderId, {
    statusHistory: {
      comment: words,
      is_customer_notified: 0,
      is_visible_on_front: 0,
    },
  });
  return { erpId: erp.id, matched: true, message };
}

const now = () => new Date().toISOString();

export async function paymentFromErp(params, orderId, data, deps = {}) {
  const label = `order ${data?.incrementId}`;
  const problem = eventProblem(data);
  if (problem) {
    return { matched: false, reason: `${label}: ${problem}` };
  }
  const erps = deps.erps ?? (await loadErps(params));
  const sender = await senderOf(erps, data);
  if (!sender.matched) {
    return sender;
  }
  const order = await (deps.getOrder ?? getOrder)(params, orderId);
  const token = await lockOrder(data.incrementId, {
    attempts: deps.attempts,
    wait: deps.wait,
  });
  if (!token) {
    return {
      busy: true,
      reason: `${label}: another write to the order is running; try again`,
    };
  }
  try {
    return await applyUnderLock(
      params,
      order,
      { data, erp: sender.erp, orderId },
      deps,
    );
  } finally {
    await unlockOrder(data.incrementId, token);
  }
}
