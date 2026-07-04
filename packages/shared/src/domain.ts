import { z } from "zod";

export const JOB_STATUSES = [
  "queued", "discovering", "scouting", "researching", "scraping", "designing",
  "building", "qa_review", "sales_outreach", "completed", "failed",
  "human_review",
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const BusinessLeadSchema = z.object({
  name: z.string().min(1),
  placeId: z.string().min(1),
  gmbUrl: z.string().url(),
  phone: z.string().min(5),
  category: z.string().min(1),
  hasWebsite: z.boolean().nullable(),
  locality: z.string().min(1),
});
export type BusinessLead = z.infer<typeof BusinessLeadSchema>;

export const PlaceLeadSchema = z.object({
  name: z.string().min(1),
  placeId: z.string().min(1),
  gmbUrl: z.string(),
  phone: z.string().nullable(),
  category: z.string().min(1),
  hasWebsite: z.boolean().nullable(),
  rating: z.number().nullable(),
  reviewCount: z.number().nullable(),
  locality: z.string().min(1),
});
export type PlaceLead = z.infer<typeof PlaceLeadSchema>;

export const PlaceDetailsSchema = z.object({
  placeId: z.string().min(1),
  name: z.string().min(1),
  phone: z.string().nullable(),
  website: z.string().nullable(),
  mainPhotoUrl: z.string().nullable(),
  photoRef: z.string().nullable(),
  hours: z.record(z.string(), z.string()).nullable(),
  rating: z.number().nullable(),
  reviewCount: z.number().nullable(),
  lat: z.number().nullable(),
  lng: z.number().nullable(),
  address: z.string().nullable(),
});
export type PlaceDetails = z.infer<typeof PlaceDetailsSchema>;

export const BusinessProfileSchema = z.object({
  descriptionDraft: z.string().min(1),
  inferredServices: z.array(z.string()),
  socialLinks: z.record(z.string(), z.string()),
  tone: z.enum(["friendly_local", "professional", "casual"]),
  language: z.string(),
});
export type BusinessProfile = z.infer<typeof BusinessProfileSchema>;

export const ScrapedDataSchema = z.object({
  name: z.string().min(1),
  phone: z.string().nullable(),
  websiteStatus: z.enum(["none", "invalid", "active"]),
  mainPhotoUrl: z.string().nullable(),
  photoRef: z.string().nullable(),
  hours: z.record(z.string(), z.string()).nullable(),
  rating: z.number().nullable(),
  reviewCount: z.number().nullable(),
  lat: z.number().nullable(),
  lng: z.number().nullable(),
  address: z.string().nullable(),
});
export type ScrapedData = z.infer<typeof ScrapedDataSchema>;

export const DesignTokenSchema = z.object({
  templateType: z.enum(["restaurant", "automotive", "retail", "services", "generic"]),
  primaryColor: z.string(),
  secondaryColor: z.string(),
  accentColor: z.string(),
  backgroundColor: z.string(),
  textColor: z.string(),
  fontHeading: z.string(),
  fontBody: z.string(),
  layoutVariant: z.string(),
  heroStyle: z.string(),
});
export type DesignToken = z.infer<typeof DesignTokenSchema>;

export const BusinessBundleSchema = z.object({
  lead: BusinessLeadSchema,
  profile: BusinessProfileSchema,
  scraped: ScrapedDataSchema,
  slug: z.string().min(1).max(40),
  qualityScore: z.number().min(0).max(1),
});
export type BusinessBundle = z.infer<typeof BusinessBundleSchema>;
