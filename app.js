import { parse, inspect, submit, demo, carriers } from "./engine.js";
const el = (id) => document.getElementById(id);
const live = !!document.querySelector('meta[name="shopify-api-key"]');
const api = live
  ? async (query, variables) => {
      if (!window.shopify || window === window.top)
        throw Error("Open in Shopify admin");
      const res = await fetch("shopify:admin/api/2026-10/graphql.json", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(25000),
      });
      if (!res.ok) throw Error("Shopify response " + res.status);
      const json = await res.json();
      if (json.errors?.length) throw Error(json.errors[0].message);
      return json.data;
    }
  : demo();
el("mode").textContent = live
  ? "Development store · Test orders only"
  : "Demo mode";
el("help").textContent = live
  ? "Use test orders and inboxes you control. Confirming writes test fulfillments."
  : "Fictional orders only. No messages sent.";
el("example").hidden = live;
el("carriers").textContent = Object.keys(carriers).join(" · ");
el("notify").checked = false;
let rows = [],
  busy = false;
const ready = () => rows.filter((r) => r.status === "Ready");
const count = () =>
  ready().filter((r) => r.notify && el("notify").checked).length;
const fields = (r) => [
  r.name,
  [r.company, r.number].join(" "),
  r.plan?.payment || "—",
  r.actual ?? (r.notify && el("notify").checked ? "Yes" : "No"),
  r.status,
];
function render() {
  el("panel").hidden = !rows.length;
  el("list").replaceChildren();
  for (const row of rows) {
    const tr = el("list").insertRow();
    if (["Ready", "Simulated", "Fulfilled"].includes(row.status))
      tr.className = "good";
    for (const item of fields(row)) tr.insertCell().textContent = item;
  }
  const completed = rows.filter((r) =>
    ["Simulated", "Fulfilled"].includes(r.status),
  ).length;
  el("summary").textContent =
    rows.length +
    " orders · " +
    ready().length +
    " ready · " +
    completed +
    (live ? " fulfilled" : " simulated");
  el("actions").hidden = busy || !ready().length;
  el("export").disabled = busy;
  el("send").textContent = "Review " + ready().length + " orders";
}
function lock(b) {
  busy = b;
  for (const k of ["file", "example", "notify", "send"]) el(k).disabled = b;
}
async function preview(file) {
  if (!file || busy) return;
  lock(true);
  rows = [];
  render();
  try {
    if (file.size > 200000) throw Error("Choose a CSV under 200 KB.");
    rows = parse(
      new TextDecoder("utf-8", { fatal: true }).decode(
        await file.arrayBuffer(),
      ),
      window.Papa,
    );
    for (const [i, row] of rows.entries()) {
      el("msg").textContent = "Checking " + (i + 1) + " of " + rows.length;
      try {
        row.plan = await inspect(row, api);
        row.status = "Ready";
      } catch (e) {
        row.status = "Review · " + e.message;
        row.actual = "—";
      }
    }
    el("msg").textContent =
      file.name + " · " + (rows.length - ready().length) + " skipped";
  } catch (e) {
    el("msg").textContent = e.message;
  } finally {
    lock(false);
    render();
    el("file").value = "";
  }
}
el("file").onchange = (e) => preview(e.target.files[0]);
el("zone").ondragover = (e) => e.preventDefault();
el("zone").ondrop = (e) => {
  e.preventDefault();
  preview(e.dataTransfer.files[0]);
};
el("example").onclick = async () =>
  preview(new File([await (await fetch("/sample.csv")).blob()], "sample.csv"));
el("notify").onchange = render;
const dialog = document.querySelector("dialog");
el("send").onclick = () => {
  el("title").textContent =
    (live ? "Fulfill " : "Simulate ") + ready().length + " orders?";
  el("question").textContent =
    ready().filter((r) => r.plan.payment !== "PAID").length +
    " orders are not marked paid. All eligible remaining shippable items will be included. " +
    (live
      ? "Shopify will be asked to notify " +
        count() +
        " customers. Sent messages cannot be recalled."
      : "This demo sends no messages.");
  dialog.showModal();
};
el("back").onclick = () => dialog.close();
el("confirm").onclick = async () => {
  if (busy) return;
  dialog.close();
  lock(true);
  const queue = ready();
  for (const [i, row] of queue.entries()) {
    el("msg").textContent = "Processing " + (i + 1) + " of " + queue.length;
    try {
      const notify = await submit(row, api, el("notify").checked);
      row.status = live ? "Fulfilled" : "Simulated";
      row.actual = live ? (notify ? "Requested" : "Off") : "Demo";
    } catch (e) {
      row.status = "Verify · " + e.message;
      row.actual = "Check";
    }
    render();
  }
  lock(false);
  render();
  el("msg").textContent = live
    ? "Finished. Check any uncertain results in Shopify before retrying."
    : "Demo finished. No orders changed or messages sent.";
};
el("export").onclick = () => {
  const data = Papa.unparse(
    [["Order", "Tracking", "Payment", "Notify", "Result"], ...rows.map(fields)],
    { escapeFormulae: /^[\s]*[=+@\-\t\r]/ },
  );
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob(["\uFEFF" + data], { type: "text/csv" }),
  );
  a.download = "parcelpost-report.csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
};
