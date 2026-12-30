import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { createHmac, timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
const read = (file) => readFileSync(new URL(file, import.meta.url), "utf8");
const files = {
  "/": ["html", read("public/index.html")],
  "/style.css": ["css", read("public/style.css")],
  "/app.js": ["javascript", read("public/app.js")],
  "/engine.js": ["javascript", read("public/engine.js")],
  "/csv.js": ["javascript", read("node_modules/papaparse/papaparse.min.js")],
  "/sample.csv": ["csv", read("public/sample.csv")],
};
export function server({ key, secret } = {}) {
  if (key && (!/^[A-Za-z0-9_-]+$/.test(key) || !secret))
    throw Error("Set both Shopify app credentials securely");
  return createServer(async (req, res) => {
    function end(code, data = "") {
      res.writeHead(code);
      res.end(data);
    }
    try {
      const u = new URL(req.url, "https://localhost");
      if (req.method === "POST" && u.pathname === "/privacy") {
        if (!secret) return end(401);
        const h = createHmac("sha256", secret);
        let count = 0;
        for await (const chunk of req) {
          count += chunk.length;
          if (count > 2000000) return end(413);
          h.update(chunk);
        }
        const a = Buffer.from(
            req.headers["x-shopify-hmac-sha256"] || "",
            "base64",
          ),
          b = h.digest();
        if (a.length !== b.length || !timingSafeEqual(a, b)) return end(401);
        // No merchant records, access tokens, uploaded files or customer data are persisted.
        return end(200);
      }
      if (req.method !== "GET" || !Object.hasOwn(files, u.pathname))
        return end(404);
      let [type, data] = files[u.pathname];
      const shop = u.searchParams.get("shop") || "";
      const frame =
        key && /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shop)
          ? "https://" + shop + " https://admin.shopify.com"
          : key
            ? "https://admin.shopify.com"
            : "'none'";
      res.setHeader(
        "Content-Security-Policy",
        `default-src 'self'; script-src 'self' https://cdn.shopify.com; connect-src 'self' shopify: https://*.shopify.com https://*.myshopify.com; frame-ancestors ${frame}; base-uri 'none'; object-src 'none'`,
      );
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Referrer-Policy", "no-referrer");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Type", "text/" + type + "; charset=utf-8");
      if (type === "html")
        data = data.replace(
          "<!--BRIDGE-->",
          key
            ? `<meta name="shopify-api-key" content="${key}"><script src="https://cdn.shopify.com/shopifycloud/app-bridge.js"></script>`
            : "",
        );
      end(200, data);
    } catch {
      end(400);
    }
  });
}
if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const {
    SHOPIFY_API_KEY: key,
    SHOPIFY_API_SECRET: secret,
    PORT = 8787,
  } = process.env;
  server({ key, secret }).listen(+PORT, key ? "0.0.0.0" : "127.0.0.1", () =>
    console.log(key ? "Embedded mode" : "Demo at http://127.0.0.1:" + PORT),
  );
}
