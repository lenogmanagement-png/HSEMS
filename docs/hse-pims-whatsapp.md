# PIMS WhatsApp reminders

In HSE MS, open **Manpower Plant Entry Monitoring** and select **PIMS reminders**. Approved HSE Super Admins and Super Admins can manage the register's reminder preference and recipients. Enter a Malaysian international number such as `+60123456789`. Record consent only after the recipient has opted in for PIMS reminders on that number. Clear the consent checkbox when the recipient withdraws it.

Sending is disabled. The enable checkbox saves the organisation's preference and controls the pending preview. The preview shows eligible reminders in the next 30 days on the Malaysia calendar, including today. Each active employee's current effective expiry determines the 30-, 14-, 7- and 0-day milestones. Renewal removes the old date from the preview. Successful and failed history uses saved employee and recipient snapshots.

## Meta setup before activation

1. Use the organisation's Meta Business Portfolio with a Meta app enabled for WhatsApp, a WhatsApp Business Account and a registered business sender. In WhatsApp Manager, complete any business verification and billing steps required for that account. Keep the account ID for account and template administration, and find the sender's Phone Number ID for Cloud API requests. [Meta Cloud API setup](https://www.postman.com/meta/whatsapp-business-platform/documentation/wlk6lh4/whatsapp-cloud-api)
2. Assign the sender asset to an authorised system user and generate a token with `whatsapp_business_messaging`. Account and template administration may also require `whatsapp_business_management`. Keep the token in deployment secrets. [Meta Cloud API permissions](https://www.postman.com/meta/whatsapp-business-platform/documentation/wlk6lh4/whatsapp-cloud-api)
3. Obtain Meta approval for a template with body parameters in this order: employee name, PIMS expiry date in `DD/MM/YYYY`, and days remaining as a number. Use wording that reads correctly for 0 on the expiry date. Confirm each recipient is authorised to receive employee expiry information and has opted in. [WhatsApp Business Messaging Policy](https://business.whatsapp.com/policy)
4. Configure the following server variables. The UI shows **Not Configured** while any required value is missing or invalid. **Configured** means the variables are present and well formed.

   | Variable | Value |
   | --- | --- |
   | `PIMS_WHATSAPP_ACCESS_TOKEN` | System-user token |
   | `PIMS_WHATSAPP_PHONE_NUMBER_ID` | Meta business sender's Phone Number ID |
   | `PIMS_WHATSAPP_GRAPH_VERSION` | Supported Graph API version in `vNN.N` format |
   | `PIMS_WHATSAPP_TEMPLATE_NAME` | Approved template name |
   | `PIMS_WHATSAPP_TEMPLATE_LANGUAGE` | Exact approved language code, such as `en` |

## Activation work after approval

The server can construct a template request. Before wiring it to a dispatcher, obtain explicit approval for test or production sends. The dispatcher should check the organisation preference, exact Malaysia milestone, current employee expiry and archive status, and current recipient number, preference and consent immediately before submission. Claim the unique employee, expiry, recipient and milestone row before sending. Reconcile ambiguous provider outcomes before any retry. To record actual delivery, subscribe to message-status webhooks, verify Meta's signatures with the app secret, and reconcile status using the provider message ID. Deployment requires additive migration `024_hse_pims_reminders.sql` through the existing startup migration runner.
