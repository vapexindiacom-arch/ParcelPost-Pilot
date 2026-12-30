import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHmac } from "node:crypto";
import Papa from "papaparse";
import { demo, inspect, submit, parse, mutation } from "./public/engine.js";
import { server } from "./server.js";
const sample = readFileSync("public/sample.csv", "utf8");
const rows = () => parse(sample, Papa);
test("edited order skips removed fee", async () => {
  const p = await inspect(rows()[1], demo());
  assert.deepEqual(p.shipment.fulfillmentOrderLineItems, [
    { id: "book", quantity: 1 },
  ]);
});
test("duplicates skipped on both rows", () =>
  assert.equal(
    parse(sample.replace("TEST100202", "TEST100101"), Papa).filter(
      (r) => r.error,
    ).length,
    2,
  ));
test("reject untrusted tracking links and malformed input", () => {
  assert.ok(
    parse(
      sample.replace(",,UPS", ",https://ups.com.invalid/TEST100101,UPS"),
      Papa,
    )[0].error,
  );
  assert.throws(() => parse("x,y", Papa));
});
test("blocks cancelled, held and fulfilled orders", async () => {
  for (const r of rows().slice(2)) await assert.rejects(inspect(r, demo()));
});
test("separate sessions and repeat submission", async () => {
  const api = demo(),
    r = rows()[0];
  r.plan = await inspect(r, api);
  assert.equal(await submit(r, api, true), true);
  await assert.rejects(submit(r, api, true));
  await inspect(r, demo());
});
test("both row and global notification permission required", async () => {
  for (const [index, allow] of [
    [0, false],
    [1, true],
  ]) {
    const api = demo(),
      r = rows()[index];
    r.plan = await inspect(r, api);
    assert.equal(await submit(r, api, allow), false);
  }
});
test("changed order never submitted", async () => {
  const api = demo(),
    r = rows()[0];
  r.plan = await inspect(r, api);
  r.plan.payment = "PENDING";
  await assert.rejects(submit(r, api, true), /changed/);
  await inspect(r, api);
});
test("API rejection not reported as success", async () => {
  const api = demo(),
    r = rows()[0];
  r.plan = await inspect(r, api);
  await assert.rejects(
    submit(
      r,
      (d, v) =>
        d === mutation
          ? { fulfillmentCreate: { userErrors: [{ message: "Declined" }] } }
          : api(d, v),
      true,
    ),
    /Declined/,
  );
});
test("webhook authentication and isolation of server secret", async (t) => {
  const s = server({ key: "samplekey", secret: "private_value" });
  await new Promise((resolve) => s.listen(0, "127.0.0.1", resolve));
  t.after(() => s.close());
  const base = "http://127.0.0.1:" + s.address().port;
  const body = "{}";
  const post = (sig) =>
    fetch(base + "/privacy", {
      method: "POST",
      body,
      headers: { "X-Shopify-Hmac-Sha256": sig },
    });
  assert.equal((await post("wrong")).status, 401);
  assert.equal(
    (
      await post(
        createHmac("sha256", "private_value").update(body).digest("base64"),
      )
    ).status,
    200,
  );
  const html = await (await fetch(base)).text();
  assert.match(html, /app-bridge.js/);
  assert.doesNotMatch(html, /private_value/);
});
for (const [label, alter] of [
  ["live store", (x) => (x.shop.plan.partnerDevelopment = false)],
  ["real order", (x) => (x.orders.nodes[0].test = false)],
  ["missing plan", (x) => delete x.shop],
  ["missing test indicator", (x) => delete x.orders.nodes[0].test],
  ["ambiguous orders", (x) => (x.orders.pageInfo = { hasNextPage: true })],
  [
    "split orders",
    (x) => (x.orders.nodes[0].fulfillmentOrders.pageInfo.hasNextPage = true),
  ],
]) {
  test("Recheck blocks " + label + " before mutation", async () => {
    const r = rows()[0],
      api = demo();
    r.plan = await inspect(r, api);
    let writes = 0;
    await assert.rejects(
      submit(
        r,
        async (doc, v) => {
          if (doc === mutation) writes++;
          const result = await api(doc, v);
          alter(result);
          return result;
        },
        true,
      ),
    );
    assert.equal(writes, 0);
  });
}
test("pilot CSV sends the right Shopify flags and skips the removed line", async () => {
  const api = demo(),
    flags = [];
  for (const row of parse(readFileSync("pilot.csv", "utf8"), Papa)) {
    row.plan = await inspect(row, api);
    await submit(
      row,
      async (doc, v) => {
        if (doc === mutation) {
          flags.push(v.input.notifyCustomer);
          assert.equal(
            v.input.lineItemsByFulfillmentOrder[0].fulfillmentOrderLineItems
              .length,
            1,
          );
        }
        return api(doc, v);
      },
      true,
    );
  }
  assert.deepEqual(flags, [false, true]);
});
