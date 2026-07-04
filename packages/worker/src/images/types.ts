export interface ImageSource {
  /** Fetch raw image bytes for a photo reference. */
  fetch(photoRef: string): Promise<Buffer>;
}
