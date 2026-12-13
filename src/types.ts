export type ActiveTab = "studio" | "wardrobe" | "mix" | "privacy";

export type GarmentCategory =
  | "Top"
  | "Bottom"
  | "Dress"
  | "Outerwear"
  | "Knitwear"
  | "Jumpsuit"
  | "Skirt"
  | "Suiting"
  | "Set"
  | "Other";

export type GarmentFitArea = "tops" | "bottoms" | "one-pieces";

export type GarmentPhotoType = "flat-lay" | "model";

export const GARMENT_CATEGORIES: GarmentCategory[] = [
  "Top",
  "Bottom",
  "Dress",
  "Outerwear",
  "Knitwear",
  "Jumpsuit",
  "Skirt",
  "Suiting",
  "Set",
  "Other",
];

export const FIT_AREA_OPTIONS: Array<{ value: GarmentFitArea; label: string }> = [
  { value: "tops", label: "Top / outerwear" },
  { value: "bottoms", label: "Bottoms" },
  { value: "one-pieces", label: "Dress / one-piece" },
];

export const PHOTO_TYPE_OPTIONS: Array<{ value: GarmentPhotoType; label: string }> = [
  { value: "flat-lay", label: "Product / flat-lay" },
  { value: "model", label: "Worn on model" },
];

export const OCCASION_OPTIONS = [
  "Everyday",
  "Work",
  "Date night",
  "Wedding guest",
  "Dinner out",
  "Travel",
  "Cocktail",
] as const;

export function categoryToFitArea(category: GarmentCategory): GarmentFitArea {
  if (category === "Bottom" || category === "Skirt") return "bottoms";
  if (category === "Dress" || category === "Jumpsuit" || category === "Set") {
    return "one-pieces";
  }
  return "tops";
}

export interface PhotoChecks {
  singlePerson: boolean;
  appearsAdult: boolean;
  fullBodyVisible: boolean;
  clearQuality: boolean;
}

export interface PhotoCheckResult {
  approved: boolean;
  checks: PhotoChecks;
  summary: string;
  fixes: string[];
}

export interface StyleCritique {
  vibe_tag: string;
  what_works: string;
  tip: string;
}

export interface GarmentMetadata {
  garment_type: GarmentCategory;
  color: string;
  label: string;
  fit_area?: GarmentFitArea;
  photo_type?: GarmentPhotoType;
}

export interface ImageAsset {
  dataUrl: string;
  width: number;
  height: number;
  name?: string;
}

export interface HeadRegionData {
  detected: boolean;
  faceBox: [number, number, number, number];
  leftEye: [number, number];
  rightEye: [number, number];
  polygon: Array<[number, number]>;
}

export interface HeadContourResponse {
  original: HeadRegionData;
  generated: HeadRegionData;
}

export type CompositeMethod = "multiclass" | "contour" | "none";

export interface CompositeOutput {
  dataUrl: string;
  applied: boolean;
  method: CompositeMethod;
}

export type ServiceErrorCode =
  | "QUOTA_LIMIT"
  | "AUTH_ERROR"
  | "RATE_LIMITED"
  | "QUEUE_TIMEOUT"
  | "SERVICE_UNAVAILABLE"
  | "INVALID_IMAGE"
  | "CANCELLED"
  | "UNKNOWN";

export interface TryOnResultState {
  originalPhotoUrl: string;
  garmentPreviewUrl: string;
  garmentPreviewUrls: string[];
  rawResultUrl: string;
  compositedResultUrl: string;
  faceCompositeApplied: boolean;
  compositeMethod: CompositeMethod;
  vtonModel: string;
  occasion: string;
  critique: StyleCritique;
  garmentMeta: GarmentMetadata;
  isMix: boolean;
  mixTitle?: string;
  sourceItemIds?: string[];
  savedId?: string;
}

export interface WardrobeItem {
  id: string;
  createdAt: number;
  label: string;
  garmentType: GarmentCategory;
  color: string;
  occasion: string;
  garmentImage: string;
  resultImage: string;
  vibeTag: string;
  whatWorks: string;
  tip: string;
  vtonModel?: string;
  isMix?: boolean;
  sourceItemIds?: string[];
}

export interface OutfitMixSuggestion {
  id: string;
  title: string;
  itemIds: string[];
  rationale: string;
  stylingNote: string;
  occasion: string;
}

export interface ConsentRecord {
  accepted: boolean;
  acceptedAt: string;
}

export type TryOnStage =
  | "idle"
  | "checking"
  | "generating"
  | "compositing"
  | "styling";

export interface StudioGarmentSample {
  id: string;
  title: string;
  garmentType: GarmentCategory;
  fitArea: GarmentFitArea;
  photoType: GarmentPhotoType;
  color: string;
  imageUrl: string;
}
