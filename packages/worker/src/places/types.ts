import type { PlaceLead, PlaceDetails } from "@dilaman/shared";

export interface PlacesProvider {
  search(locality: string, category?: string): Promise<PlaceLead[]>;
  details(placeId: string): Promise<PlaceDetails>;
}
