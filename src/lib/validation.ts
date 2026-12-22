import { z } from "zod";

export const providerId = z.number().int().min(1).max(8);
export const serviceId = z.number().int().min(1).max(3);
export const mobileNumber = z.string().trim().max(24)
  .transform((value) => value.replace(/[ ()-]/g, "").replace(/^(?:\+91|91)(?=[6-9]\d{9}$)/, ""))
  .pipe(z.string().regex(/^[6-9]\d{9}$/, "Enter a valid 10-digit Indian mobile number."));
export const enquiry = z.strictObject({
  customerName: z.string().trim().min(2, "Enter your name.").max(80),
  mobileNumber,
  city: z.string().trim().min(2, "Enter your city.").max(80),
  serviceId: serviceId.nullable().optional(),
  description: z.string().trim().min(5, "Describe your requirement in at least 5 characters.").max(1200),
});
export type Enquiry = z.output<typeof enquiry>;
export const paymentEvent = z.strictObject({
  eventId: z.string().trim().min(1).max(100).regex(/^[a-zA-Z0-9_.:-]+$/),
  paymentId: z.uuid(),
  status: z.enum(["SUCCESS", "FAILED"]),
});
export type PaymentEvent = z.output<typeof paymentEvent>;
export const retrySelection = z.strictObject({ id: z.uuid().optional() });
