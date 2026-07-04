import type { BusinessBundle, DesignToken } from "./domain.js";

export const FIXTURE_BUNDLE: BusinessBundle = {
  lead: {
    name: "Warung Nasi Bu Imas",
    placeId: "fixture-place-id-bu-imas",
    gmbUrl: "https://maps.google.com/?cid=fixture",
    phone: "+6281234567890",
    category: "restaurant",
    hasWebsite: false,
    locality: "bandung-dago",
  },
  profile: {
    descriptionDraft:
      "Warung Nasi Bu Imas menyajikan masakan Sunda autentik di kawasan Dago, Bandung. Nasi timbel, ayam goreng, dan sambal dadak jadi favorit pelanggan sejak 1995.",
    inferredServices: ["nasi timbel", "ayam goreng", "sambal dadak", "pesan antar"],
    socialLinks: { instagram: "https://instagram.com/warungbuimas" },
    tone: "friendly_local",
    language: "id",
  },
  scraped: {
    name: "Warung Nasi Bu Imas",
    phone: "+6281234567890",
    websiteStatus: "none",
    mainPhotoUrl: null,
    photoRef: "fake-photo",
    hours: { senin_sabtu: "08.00–21.00", minggu: "09.00–20.00" },
    rating: 4.6,
    reviewCount: 214,
    lat: -6.885,
    lng: 107.613,
    address: "Jl. Ir. H. Juanda No. 123, Dago, Bandung",
  },
  slug: "warung-nasi-bu-imas",
  qualityScore: 0.85,
};

export const FIXTURE_DESIGN_TOKEN: DesignToken = {
  templateType: "restaurant",
  primaryColor: "#8c3b1b",
  secondaryColor: "#c47a2a",
  accentColor: "#e8a84c",
  backgroundColor: "#fdf8f0",
  textColor: "#2a1a10",
  fontHeading: "playfair",
  fontBody: "inter",
  layoutVariant: "hero-top",
  heroStyle: "photo-overlay",
};
