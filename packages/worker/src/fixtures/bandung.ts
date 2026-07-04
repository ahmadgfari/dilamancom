import type { BusinessProfile } from "@dilaman/shared";

export interface FakeBiz {
  placeId: string;
  name: string;
  category: string;
  locality: string;
  phone: string;
  gmbUrl: string;
  hasWebsite: boolean;
  rating: number;
  reviewCount: number;
  photo: string;
  address: string;
  hours: Record<string, string>;
  lat: number;
  lng: number;
  /** when true, details() nulls phone/photo/address to force a low quality score */
  detailsNulls?: boolean;
}

const HOURS = { senin_sabtu: "08.00–21.00", minggu: "09.00–20.00" };
const PHOTO = "https://lh5.googleusercontent.com/fake-photo";

export const FAKE_HUMAN_REVIEW_PLACE_ID = "fake-place-warung-sepi";

// 6 good (proceed) + 1 human_review + 1 active-website (scouter drops) + 1 low-rating (scouter drops)
export const FAKE_BUSINESSES: FakeBiz[] = [
  { placeId: "fixture-place-id-bu-imas", name: "Warung Nasi Bu Imas", category: "restaurant", locality: "bandung-dago", phone: "+6281234567890", gmbUrl: "https://maps.google.com/?cid=1", hasWebsite: false, rating: 4.6, reviewCount: 214, photo: PHOTO, address: "Jl. Ir. H. Juanda No. 123, Dago, Bandung", hours: HOURS, lat: -6.885, lng: 107.613 },
  { placeId: "fake-place-kopi-arjuna", name: "Kopi Arjuna", category: "cafe", locality: "bandung-dago", phone: "+6282111222333", gmbUrl: "https://maps.google.com/?cid=2", hasWebsite: false, rating: 4.4, reviewCount: 88, photo: PHOTO, address: "Jl. Ir. H. Juanda No. 45, Dago, Bandung", hours: HOURS, lat: -6.883, lng: 107.614 },
  { placeId: "fake-place-bengkel-jaya", name: "Bengkel Jaya Motor", category: "automotive", locality: "bandung-dago", phone: "+6285600011122", gmbUrl: "https://maps.google.com/?cid=3", hasWebsite: false, rating: 4.1, reviewCount: 42, photo: PHOTO, address: "Jl. Siliwangi No. 7, Bandung", hours: HOURS, lat: -6.881, lng: 107.610 },
  { placeId: "fake-place-laundry-kilat", name: "Laundry Kilat Dago", category: "services", locality: "bandung-dago", phone: "+6281300044455", gmbUrl: "https://maps.google.com/?cid=4", hasWebsite: false, rating: 4.7, reviewCount: 130, photo: PHOTO, address: "Jl. Dipati Ukur No. 12, Bandung", hours: HOURS, lat: -6.889, lng: 107.616 },
  { placeId: "fake-place-toko-roti-manis", name: "Toko Roti Manis", category: "retail", locality: "bandung-dago", phone: "+6282277788899", gmbUrl: "https://maps.google.com/?cid=5", hasWebsite: false, rating: 4.5, reviewCount: 61, photo: PHOTO, address: "Jl. Cikapayang No. 3, Bandung", hours: HOURS, lat: -6.887, lng: 107.612 },
  { placeId: "fake-place-salon-ayu", name: "Salon Ayu Bandung", category: "services", locality: "bandung-dago", phone: "+6285900022211", gmbUrl: "https://maps.google.com/?cid=6", hasWebsite: false, rating: 4.3, reviewCount: 39, photo: PHOTO, address: "Jl. Teuku Umar No. 9, Bandung", hours: HOURS, lat: -6.884, lng: 107.611 },
  // human_review: survives scouter (rating>3, reviews>5, no website) but details() nulls contact → quality 0.30
  { placeId: FAKE_HUMAN_REVIEW_PLACE_ID, name: "Warung Sepi", category: "restaurant", locality: "bandung-dago", phone: "+6288000111000", gmbUrl: "https://maps.google.com/?cid=7", hasWebsite: false, rating: 3.5, reviewCount: 8, photo: PHOTO, address: "Jl. Sepi No. 1, Bandung", hours: HOURS, lat: -6.890, lng: 107.618, detailsNulls: true },
  // active website: scouter drops
  { placeId: "fake-place-hotel-grand", name: "Grand Hotel Dago", category: "hotel", locality: "bandung-dago", phone: "+6282200334455", gmbUrl: "https://maps.google.com/?cid=8", hasWebsite: true, rating: 4.5, reviewCount: 500, photo: PHOTO, address: "Jl. Dago Atas No. 100, Bandung", hours: HOURS, lat: -6.860, lng: 107.620 },
  // low rating + few reviews: scouter drops
  { placeId: "fake-place-toko-lama", name: "Toko Lama", category: "retail", locality: "bandung-dago", phone: "+6289000222000", gmbUrl: "https://maps.google.com/?cid=9", hasWebsite: false, rating: 2.5, reviewCount: 3, photo: PHOTO, address: "Jl. Lama No. 2, Bandung", hours: HOURS, lat: -6.882, lng: 107.609 },
];

// The 7 records a correct scouter keeps (6 proceed + 1 human_review). Used by FakeLlmClient.
export const FAKE_KEEP_PLACE_IDS: string[] = FAKE_BUSINESSES
  .filter((b) => !b.hasWebsite && b.rating > 3.0 && b.reviewCount > 5)
  .map((b) => b.placeId);

export const FAKE_PROFILE: BusinessProfile = {
  descriptionDraft:
    "Usaha lokal tepercaya di kawasan Dago, Bandung, yang melayani pelanggan dengan ramah sejak lama.",
  inferredServices: ["layanan utama", "pesan antar", "konsultasi"],
  socialLinks: { instagram: "https://instagram.com/contoh" },
  tone: "friendly_local",
  language: "id",
};

export const FAKE_ORCHESTRATOR_DESCRIPTION =
  "Nikmati pelayanan terbaik dari usaha lokal kesayangan warga Dago, Bandung. Hubungi kami sekarang!";
