import { z } from "zod";

const configSchema = z.object({
  PIMS_WHATSAPP_ACCESS_TOKEN: z.string().trim().min(1),
  PIMS_WHATSAPP_PHONE_NUMBER_ID: z.string().regex(/^\d+$/),
  PIMS_WHATSAPP_GRAPH_VERSION: z.string().regex(/^v\d+\.\d+$/),
  PIMS_WHATSAPP_TEMPLATE_NAME: z.string().regex(/^[a-z0-9_]+$/),
  PIMS_WHATSAPP_TEMPLATE_LANGUAGE: z.string().regex(/^[a-z]{2,3}(?:_[A-Z]{2})?$/),
});

export function readPimsWhatsAppConfig(env = process.env) {
  const result = configSchema.safeParse(env);
  return result.success ? result.data : null;
}

// Prepared for a future approved dispatcher. Creating this request performs no I/O.
export function buildPimsWhatsAppRequest(
  config: NonNullable<ReturnType<typeof readPimsWhatsAppConfig>>,
  reminder: { recipientPhone: string; employeeName: string; expiryDate: string; remainingDays: number },
) {
  const expiry = reminder.expiryDate.split("-").reverse().join("/");
  const parameters = [reminder.employeeName, expiry, String(reminder.remainingDays)]
    .map(text => ({ type: "text", text }));
  return new Request(
    `https://graph.facebook.com/${config.PIMS_WHATSAPP_GRAPH_VERSION}/${config.PIMS_WHATSAPP_PHONE_NUMBER_ID}/messages`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${config.PIMS_WHATSAPP_ACCESS_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: reminder.recipientPhone.replace(/^\+/, ""),
        type: "template",
        template: {
          name: config.PIMS_WHATSAPP_TEMPLATE_NAME,
          language: { code: config.PIMS_WHATSAPP_TEMPLATE_LANGUAGE },
          components: [{ type: "body", parameters }],
        },
      }),
    },
  );
}
