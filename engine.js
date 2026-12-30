export const carriers = {
  UPS: "ups.com",
  FedEx: "fedex.com",
  USPS: "usps.com",
  "DHL Express": "dhl.com",
  Delhivery: "delhivery.com",
  "Canada Post": "canadapost-postescanada.ca",
  "Australia Post": "auspost.com.au",
  "Royal Mail": "royalmail.com",
};
export function parse(csv, Papa) {
  const { data, errors } = Papa.parse(csv.replace(/^\uFEFF/, ""), {
    delimiter: ",",
    skipEmptyLines: "greedy",
  });
  if (errors.length) throw Error("Check CSV quotes and separators.");
  let headers = (data.shift() || []).map((x) => x.trim().toLowerCase());
  const required = [
    "orderid",
    "trackingnumber",
    "carrier-name",
    "notify_customer",
  ];
  if (
    new Set(headers).size !== headers.length ||
    required.some((k) => !headers.includes(k)) ||
    headers.some((k) => ![...required, "tags", "trackingurl"].includes(k))
  )
    throw Error(
      "Use the sample headers. Only trackingurl and tags are optional.",
    );
  if (
    !data.length ||
    data.length > 100 ||
    data.some((r) => r.length !== headers.length)
  )
    throw Error("Use 1–100 complete rows with the same number of fields.");
  let rows = data.map((r) => {
    const get = (k) => (r[headers.indexOf(k)] || "").trim();
    const raw = get("orderid"),
      name = /^\d+$/.test(raw) ? "#" + raw : raw;
    const number = get("trackingnumber"),
      url = get("trackingurl"),
      flag = get("notify_customer").toLowerCase();
    const company = Object.keys(carriers).find(
      (c) => c.toLowerCase() === get("carrier-name").toLowerCase(),
    );
    let error = "";
    if (!/^#?[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/.test(name))
      error = "Invalid order name";
    else if (
      !/^[a-zA-Z0-9][a-zA-Z0-9-]{4,49}$/.test(number) ||
      /^\d+e[-+]?\d+$/i.test(number)
    )
      error = "Check tracking number";
    else if (!company) error = "Unsupported carrier";
    else if (get("tags")) error = "Leave tags blank";
    else if (!["yes", "no"].includes(flag)) error = "Enter yes or no";
    else if (url) {
      try {
        const u = new URL(url),
          d = carriers[company];
        if (
          u.protocol !== "https:" ||
          u.username ||
          u.password ||
          u.port ||
          ![d, "www." + d].includes(u.hostname) ||
          !url.includes(number) ||
          url.length > 512
        )
          throw Error();
      } catch {
        error = "Check carrier URL or leave blank";
      }
    }
    return { name, number, url, company, notify: flag === "yes", error };
  });
  for (const r of rows)
    if (
      rows.some(
        (s) =>
          s !== r &&
          (s.name === r.name ||
            s.number.toUpperCase() === r.number.toUpperCase()),
      )
    )
      r.error = "Duplicate order or waybill";
  return rows;
}
export const query = `query Find($q:String!){
 shop{plan{partnerDevelopment}} orders(first:2,query:$q){pageInfo{hasNextPage} nodes{id name test cancelledAt displayFulfillmentStatus displayFinancialStatus
 fulfillmentOrders(first:3){pageInfo{hasNextPage} nodes{id status supportedActions{action}
 lineItems(first:50){pageInfo{hasNextPage} nodes{id remainingQuantity lineItem{currentQuantity requiresShipping}}}}}}}}`;
export const mutation = `mutation Ship($input:FulfillmentInput!){fulfillmentCreate(fulfillment:$input){
 fulfillment{id status trackingInfo{number}} userErrors{message}}}`;
export async function inspect(row, api) {
  if (row.error) throw Error(row.error);
  const { orders, shop } = await api(query, {
    q: 'name:"' + row.name.replace(/^#/, "") + '"',
  });
  if (shop?.plan?.partnerDevelopment !== true)
    throw Error("Development stores only");
  if (orders.pageInfo?.hasNextPage) throw Error("Too many order matches");
  const matches = orders.nodes.filter((o) => o.name === row.name);
  if (matches.length !== 1) throw Error("No unique exact match");
  const o = matches[0];
  if (o.test !== true) throw Error("Shopify test orders only");
  if (o.cancelledAt) throw Error("Cancelled");
  if (["REFUNDED", "VOIDED", "EXPIRED"].includes(o.displayFinancialStatus))
    throw Error("Check payment status");
  if (o.displayFulfillmentStatus !== "UNFULFILLED")
    throw Error("Already processed or unavailable");
  const group = o.fulfillmentOrders;
  const open = group.nodes.filter(
    (f) => !["CLOSED", "CANCELLED"].includes(f.status),
  );
  if (group.pageInfo.hasNextPage || open.length !== 1)
    throw Error("Split or unavailable shipment");
  const [f] = open;
  if (
    f.status !== "OPEN" ||
    !f.supportedActions.some((a) => a.action === "CREATE_FULFILLMENT")
  )
    throw Error("On hold or unavailable");
  if (f.lineItems.pageInfo.hasNextPage) throw Error("Over 50 items");
  const lines = [];
  for (const item of f.lineItems.nodes) {
    const q = item.remainingQuantity,
      l = item.lineItem;
    if (!q || l?.currentQuantity === 0) continue;
    if (!l?.requiresShipping || q > l.currentQuantity)
      throw Error("Review non-shipping items or quantities");
    lines.push({ id: item.id, quantity: q });
  }
  if (!lines.length) throw Error("No shippable items");
  return {
    id: o.id,
    payment: o.displayFinancialStatus,
    shipment: { fulfillmentOrderId: f.id, fulfillmentOrderLineItems: lines },
  };
}
export async function submit(row, api, allowNotify) {
  const plan = await inspect(row, api);
  if (JSON.stringify(plan) !== JSON.stringify(row.plan))
    throw Error("Order changed. Upload again.");
  const notifyCustomer = allowNotify && row.notify;
  const { number, company, url } = row;
  const input = {
    notifyCustomer,
    trackingInfo: { number, company, ...(url ? { url } : {}) },
    lineItemsByFulfillmentOrder: [plan.shipment],
  };
  const { fulfillmentCreate: result } = await api(mutation, { input });
  if (result.userErrors.length) throw Error(result.userErrors[0].message);
  const f = result.fulfillment;
  if (
    !f?.id ||
    f.status !== "SUCCESS" ||
    !f.trackingInfo.some((t) => t.number === number)
  )
    throw Error("Unconfirmed. Check Shopify before retrying.");
  return notifyCustomer;
}
export function demo() {
  const sent = new Set();
  return async (doc, { q, input }) => {
    if (doc === mutation) {
      let id = input.lineItemsByFulfillmentOrder[0].fulfillmentOrderId;
      sent.add(id);
      return {
        fulfillmentCreate: {
          userErrors: [],
          fulfillment: {
            id,
            status: "SUCCESS",
            trackingInfo: [input.trackingInfo],
          },
        },
      };
    }
    const name = "#" + q.split('"')[1];
    if (!/^#100[1-5]$/.test(name))
      return {
        shop: { plan: { partnerDevelopment: true } },
        orders: { nodes: [] },
      };
    const items = [
      {
        id: "book",
        remainingQuantity: 1,
        lineItem: { currentQuantity: 1, requiresShipping: true },
      },
    ];
    if (name === "#1002")
      items.push({
        id: "removed",
        remainingQuantity: 0,
        lineItem: { currentQuantity: 0, requiresShipping: false },
      });
    const pageInfo = { hasNextPage: false };
    return {
      shop: { plan: { partnerDevelopment: true } },
      orders: {
        nodes: [
          {
            id: name,
            test: true,
            name,
            cancelledAt: name === "#1004",
            displayFinancialStatus:
              name === "#1002" ? "PARTIALLY_PAID" : "PAID",
            displayFulfillmentStatus:
              sent.has(name) || name === "#1003" ? "FULFILLED" : "UNFULFILLED",
            fulfillmentOrders: {
              pageInfo,
              nodes: [
                {
                  id: name,
                  status: name === "#1005" ? "ON_HOLD" : "OPEN",
                  supportedActions: [{ action: "CREATE_FULFILLMENT" }],
                  lineItems: { pageInfo, nodes: items },
                },
              ],
            },
          },
        ],
      },
    };
  };
}
