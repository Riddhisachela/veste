import type { StudioGarmentSample } from "../types";

export const EDITORIAL_MODEL_SAMPLE = {
  title: "Studio reference photo",
  caption: "Head-to-toe · Clear daylight",
  imageUrl: "/src/assets/images/editorial_studio_model_1796990958515.jpg",
};

export const STUDIO_GARMENT_SAMPLES: StudioGarmentSample[] = [
  {
    id: "sample-espresso-blazer",
    title: "Espresso wool blazer",
    garmentType: "Outerwear",
    fitArea: "tops",
    photoType: "flat-lay",
    color: "Espresso",
    imageUrl: "/src/assets/images/garment_espresso_blazer_1796990957233.jpg",
  },
  {
    id: "sample-slate-dress",
    title: "Slate silk midi dress",
    garmentType: "Dress",
    fitArea: "one-pieces",
    photoType: "flat-lay",
    color: "Slate blue",
    imageUrl: "/src/assets/images/garment_slate_dress_1796990959012.jpg",
  },
  {
    id: "sample-ivory-trench",
    title: "Ivory belted trench",
    garmentType: "Outerwear",
    fitArea: "tops",
    photoType: "flat-lay",
    color: "Ivory",
    imageUrl: "/src/assets/images/garment_ivory_trench_1796990959836.jpg",
  },
];
