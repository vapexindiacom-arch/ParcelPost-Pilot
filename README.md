# ParcelPost Pilot · private Shopify test build

This ZIP contains a Node web app and Shopify configuration. Extract it before deployment. Shopify does not host this server from a ZIP. This build is for a Shopify Partner development store with test orders only. The app checks shop.plan.partnerDevelopment and order.test at preview and again before submission. These client-side checks do not limit Shopify's installed permissions. Install only on a development store.

## Manual deployment

1. Create a separate development app in Shopify Dev Dashboard and a development store. Do not publish an App Store listing. Use a test gateway and inboxes controlled by you.
2. Deploy the extracted directory to a Node 22 or 24 HTTPS web host. Build with npm ci and start with npm start. A Dockerfile is also included. Set SHOPIFY_API_KEY to the app client ID and SHOPIFY_API_SECRET to its secret using private environment variables. Use the host's PORT or 8787. Without the key the server runs a local simulation. Keep request bodies and query strings out of logs.
3. Replace the client ID and both example.com URLs in shopify.app.toml with the app client ID and hosted HTTPS origin. With Shopify CLI in the extracted directory, link the app if necessary, retaining the supplied access scopes, online App Bridge Direct API mode, embedded setting and compliance subscriptions. Validate with shopify app config validate and release the configuration with shopify app deploy. This command does not host the web server or list the app publicly. Configure order data access as required in the dashboard.
4. Install on the development store from the Dev Dashboard. Launch from Shopify Admin with fulfillment permissions. Verify “Development store · Test orders only” appears. Local demo mode never sends notifications. Run npm test for mock tests.

## Fulfillment and email checks

1. Place two test orders through a test payment gateway for physical products at a single merchant-managed location. Use your own controlled inbox. Both orders must be unfulfilled with no holds. Disable unrelated notification automations for this isolated test. For the edited case, remove an extra test item from the second order, leaving one active item.
2. Edit pilot.csv. Replace #1001 and #1002 with the two actual Shopify order names and use unique test tracking references. The sample numbers are fictional and do not test carrier scans. Keep no for the first row and yes for the second.
3. Upload the CSV in the embedded app. Check both matches. Turn on “Request Shopify notifications for yes rows” (off by default). Confirm the dialog reports two orders and one notification. Stop if counts differ.
4. After confirmation, open each Shopify timeline. Verify Fulfilled, carrier, tracking reference, quantities, unchanged payment balance and no removed items included. Verify the first order has no new shipping confirmation and the second has one. Check the controlled inbox and spam folder. A notification request does not prove delivery. Shopify can restrict development-store email. Check timeline and email settings before diagnosing a missing email.
5. Export the report. Upload the same CSV again. Expect zero ready orders and no further notification. Repeat with new test orders to check global notifications off, a cancelled order, a hold and duplicate rows. If a response times out, verify the timeline before retrying. Keep the tab open during imports.

No live Shopify verification has been performed. All automated API tests use fixtures. No Shopify credentials or merchant data are included.
