import { useCallback, useEffect, useRef, useState } from "react";
import { Layers, Shield, Shirt, UserRound, X } from "lucide-react";
import { ConfirmDeleteModal } from "./components/ConfirmDeleteModal";
import { ConsentSheet } from "./components/ConsentSheet";
import { PrivacyView } from "./components/PrivacyView";
import { TryOnStudio } from "./components/TryOnStudio";
import { WardrobeView } from "./components/WardrobeView";
import {
  ClientApiError,
  checkPhotoApi,
  generateMixTryOnApi,
  generateTryOnApi,
  getGarmentInfoApi,
  getStyleCritiqueApi,
  getWardrobeMixesApi,
} from "./lib/api";
import { compositeOriginalFaceAndHair } from "./lib/faceHairComposite";
import {
  compressDataUrl,
  readAndNormalizeFile,
  urlToImageAsset,
} from "./lib/imageUtils";
import { EDITORIAL_MODEL_SAMPLE } from "./lib/samples";
import {
  clearSavedBasePhoto,
  deleteAllUserData,
  deleteWardrobeItem,
  getConsent,
  getSavedBasePhoto,
  listWardrobeItems,
  saveBasePhoto,
  saveConsent,
  saveWardrobeItem,
} from "./lib/storage";
import { categoryToFitArea } from "./types";
import type {
  ActiveTab,
  ConsentRecord,
  GarmentCategory,
  GarmentFitArea,
  GarmentMetadata,
  GarmentPhotoType,
  ImageAsset,
  OutfitMixSuggestion,
  PhotoCheckResult,
  ServiceErrorCode,
  StudioGarmentSample,
  TryOnResultState,
  TryOnStage,
  WardrobeItem,
} from "./types";

const DEFAULT_GARMENT_META: GarmentMetadata = {
  garment_type: "Other",
  color: "Neutral",
  label: "Saved piece",
  fit_area: "tops",
  photo_type: "flat-lay",
};

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>("studio");
  const [consent, setConsent] = useState<ConsentRecord | null>(() => getConsent());
  const [consentOpen, setConsentOpen] = useState(false);
  const pendingConsentActionRef = useRef<(() => void) | null>(null);

  // Studio media & dynamic garment options
  const [personPhoto, setPersonPhoto] = useState<ImageAsset | null>(null);
  const [savedBasePhoto, setSavedBasePhoto] = useState<ImageAsset | null>(null);
  const [garmentPhoto, setGarmentPhoto] = useState<ImageAsset | null>(null);
  const [selectedSample, setSelectedSample] = useState<StudioGarmentSample | null>(null);
  const [garmentPresetMeta, setGarmentPresetMeta] = useState<GarmentMetadata | null>(null);
  const [fitArea, setFitArea] = useState<GarmentFitArea>("tops");
  const [photoType, setPhotoType] = useState<GarmentPhotoType>("flat-lay");
  const [classifyingGarment, setClassifyingGarment] = useState(false);
  const [occasion, setOccasion] = useState<string>("Everyday");
  const [customOccasion, setCustomOccasion] = useState<string>("");

  const [checkingPhoto, setCheckingPhoto] = useState(false);
  const [photoCheck, setPhotoCheck] = useState<PhotoCheckResult | null>(null);
  const [photoCheckError, setPhotoCheckError] = useState<string | null>(null);
  const photoCheckTokenRef = useRef(0);
  const garmentClassifyTokenRef = useRef(0);

  // Try-on pipeline state
  const [stage, setStage] = useState<TryOnStage>("idle");
  const [liveStatus, setLiveStatus] = useState<string | null>(null);
  const [studioError, setStudioError] = useState<string | null>(null);
  const [studioErrorCode, setStudioErrorCode] = useState<ServiceErrorCode | null>(null);
  const [result, setResult] = useState<TryOnResultState | null>(null);
  const [refreshingCritique, setRefreshingCritique] = useState(false);
  const [critiqueError, setCritiqueError] = useState<string | null>(null);
  const [savingLook, setSavingLook] = useState(false);
  const tryOnAbortRef = useRef<AbortController | null>(null);

  // Wardrobe & Mix state
  const [wardrobe, setWardrobe] = useState<WardrobeItem[]>([]);
  const [mixOccasion, setMixOccasion] = useState<string>("Any occasion");
  const [mixLoading, setMixLoading] = useState(false);
  const [mixError, setMixError] = useState<string | null>(null);
  const [mixSuggestions, setMixSuggestions] = useState<OutfitMixSuggestion[]>([]);
  const [mixSearched, setMixSearched] = useState(false);
  const [pendingMix, setPendingMix] = useState<OutfitMixSuggestion | null>(null);

  // Delete confirmation & transient notice
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deletingAll, setDeletingAll] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, 3800);
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      const [storedLooks, storedPhoto] = await Promise.all([
        listWardrobeItems(),
        getSavedBasePhoto(),
      ]);
      if (!active) return;
      setWardrobe(storedLooks);
      if (storedPhoto?.asset) {
        setSavedBasePhoto(storedPhoto.asset);
        setPersonPhoto(storedPhoto.asset);
        setPhotoCheck(storedPhoto.check);
      }
    })();
    return () => {
      active = false;
      tryOnAbortRef.current?.abort();
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const requestConsent = useCallback(
    (afterAccept: () => void) => {
      if (consent?.accepted) {
        afterAccept();
        return;
      }
      pendingConsentActionRef.current = afterAccept;
      setConsentOpen(true);
    },
    [consent],
  );

  const handleAcceptConsent = useCallback(() => {
    const record = saveConsent(true);
    setConsent(record);
    setConsentOpen(false);
    const nextAction = pendingConsentActionRef.current;
    pendingConsentActionRef.current = null;
    if (nextAction) {
      nextAction();
    }
  }, []);

  const handleCancelConsent = useCallback(() => {
    pendingConsentActionRef.current = null;
    setConsentOpen(false);
  }, []);

  const runPhotoValidation = useCallback(
    async (asset: ImageAsset): Promise<PhotoCheckResult | null> => {
      const token = ++photoCheckTokenRef.current;
      setCheckingPhoto(true);
      setPhotoCheck(null);
      setPhotoCheckError(null);
      try {
        const verdict = await checkPhotoApi(asset.dataUrl);
        if (token !== photoCheckTokenRef.current) return null;
        setPhotoCheck(verdict);
        if (verdict.approved) {
          setSavedBasePhoto(asset);
          saveBasePhoto(asset, verdict).catch(() => {
            // Keep working in memory when browser storage quota is constrained
          });
        }
        return verdict;
      } catch (err) {
        if (token !== photoCheckTokenRef.current) return null;
        setPhotoCheckError(
          err instanceof Error
            ? err.message
            : "Could not inspect your photo right now.",
        );
        return null;
      } finally {
        if (token === photoCheckTokenRef.current) {
          setCheckingPhoto(false);
        }
      }
    },
    [],
  );

  const runGarmentClassification = useCallback(async (asset: ImageAsset) => {
    const token = ++garmentClassifyTokenRef.current;
    setClassifyingGarment(true);
    try {
      const info = await getGarmentInfoApi(asset.dataUrl);
      if (token !== garmentClassifyTokenRef.current) return;
      setGarmentPresetMeta(info);
      setFitArea(info.fit_area ?? categoryToFitArea(info.garment_type));
      if (info.photo_type === "model" || info.photo_type === "flat-lay") {
        setPhotoType(info.photo_type);
      }
    } catch {
      // Non-blocking: user can pick garment area and photo style manually
    } finally {
      if (token === garmentClassifyTokenRef.current) {
        setClassifyingGarment(false);
      }
    }
  }, []);

  const applyPersonAsset = useCallback(
    async (asset: ImageAsset) => {
      setStudioError(null);
      setStudioErrorCode(null);
      setResult(null);
      setPersonPhoto(asset);
      await runPhotoValidation(asset);
    },
    [runPhotoValidation],
  );

  const handleSelectPersonFile = useCallback(
    async (file: File) => {
      setStudioError(null);
      setStudioErrorCode(null);
      try {
        const asset = await readAndNormalizeFile(file, 1024, 0.88);
        await applyPersonAsset(asset);
      } catch (err) {
        setStudioError(
          err instanceof Error ? err.message : "Could not read that photo.",
        );
        setStudioErrorCode("INVALID_IMAGE");
      }
    },
    [applyPersonAsset],
  );

  const handleUseStudioModel = useCallback(async () => {
    setStudioError(null);
    setStudioErrorCode(null);
    try {
      const asset = await urlToImageAsset(
        EDITORIAL_MODEL_SAMPLE.imageUrl,
        "Studio reference photo",
        1024,
        0.88,
      );
      await applyPersonAsset(asset);
    } catch (err) {
      setStudioError(
        err instanceof Error ? err.message : "Could not load studio photo.",
      );
      setStudioErrorCode("SERVICE_UNAVAILABLE");
    }
  }, [applyPersonAsset]);

  const handleClearPersonPhoto = useCallback(() => {
    photoCheckTokenRef.current++;
    setPersonPhoto(null);
    setPhotoCheck(null);
    setPhotoCheckError(null);
    setCheckingPhoto(false);
    setResult(null);
    setStudioError(null);
    setStudioErrorCode(null);
  }, []);

  const applyGarmentAsset = useCallback(
    async (asset: ImageAsset) => {
      setStudioError(null);
      setStudioErrorCode(null);
      setResult(null);
      setSelectedSample(null);
      setGarmentPresetMeta(null);
      setPendingMix(null);
      setGarmentPhoto(asset);
      await runGarmentClassification(asset);
    },
    [runGarmentClassification],
  );

  const handleSelectGarmentFile = useCallback(
    async (file: File) => {
      setStudioError(null);
      setStudioErrorCode(null);
      try {
        const asset = await readAndNormalizeFile(file, 960, 0.88);
        await applyGarmentAsset(asset);
      } catch (err) {
        setStudioError(
          err instanceof Error ? err.message : "Could not read that garment image.",
        );
        setStudioErrorCode("INVALID_IMAGE");
      }
    },
    [applyGarmentAsset],
  );

  const handleUseSampleGarment = useCallback(async (sample: StudioGarmentSample) => {
    garmentClassifyTokenRef.current++;
    setClassifyingGarment(false);
    setStudioError(null);
    setStudioErrorCode(null);
    setResult(null);
    setPendingMix(null);
    try {
      const asset = await urlToImageAsset(sample.imageUrl, sample.title, 960, 0.88);
      setGarmentPhoto(asset);
      setSelectedSample(sample);
      setFitArea(sample.fitArea);
      setPhotoType(sample.photoType);
      setGarmentPresetMeta({
        garment_type: sample.garmentType,
        color: sample.color,
        label: sample.title,
        fit_area: sample.fitArea,
        photo_type: sample.photoType,
      });
    } catch (err) {
      setStudioError(
        err instanceof Error ? err.message : "Could not load sample garment.",
      );
      setStudioErrorCode("SERVICE_UNAVAILABLE");
    }
  }, []);

  const handleClearGarmentPhoto = useCallback(() => {
    garmentClassifyTokenRef.current++;
    setClassifyingGarment(false);
    setGarmentPhoto(null);
    setSelectedSample(null);
    setGarmentPresetMeta(null);
    setResult(null);
    setStudioError(null);
    setStudioErrorCode(null);
  }, []);

  const handleCancelTryOn = useCallback(() => {
    tryOnAbortRef.current?.abort();
    tryOnAbortRef.current = null;
    setStage("idle");
    setLiveStatus(null);
    showToast("Try-on cancelled.");
  }, [showToast]);

  const resolvedOccasion =
    occasion === "Custom" ? customOccasion.trim() || "Everyday" : occasion;

  const handleRunTryOn = useCallback(async () => {
    if (!personPhoto || !garmentPhoto) return;
    tryOnAbortRef.current?.abort();
    const controller = new AbortController();
    tryOnAbortRef.current = controller;

    setStudioError(null);
    setStudioErrorCode(null);
    setCritiqueError(null);
    setLiveStatus(null);
    setResult(null);
    setPendingMix(null);

    try {
      let currentCheck = photoCheck;
      if (!currentCheck) {
        setStage("checking");
        currentCheck = await runPhotoValidation(personPhoto);
        if (controller.signal.aborted || !currentCheck) {
          return;
        }
      }
      if (!currentCheck.approved) {
        return;
      }

      setStage("generating");
      const metaPromise: Promise<GarmentMetadata> = garmentPresetMeta
        ? Promise.resolve(garmentPresetMeta)
        : getGarmentInfoApi(garmentPhoto.dataUrl, controller.signal).catch(
            () => DEFAULT_GARMENT_META,
          );

      const vtonPromise = generateTryOnApi(
        {
          personImage: personPhoto.dataUrl,
          garmentImage: garmentPhoto.dataUrl,
          category: fitArea,
          photoType,
          description:
            garmentPresetMeta?.label ||
            garmentPhoto.name?.replace(/\.[^.]+$/, "") ||
            "clothing item",
        },
        (message) => {
          if (!controller.signal.aborted) setLiveStatus(message);
        },
        controller.signal,
      );

      const [vtonOutput, garmentMeta] = await Promise.all([
        vtonPromise,
        metaPromise,
      ]);

      if (controller.signal.aborted) return;

      setStage("compositing");
      setLiveStatus("Segmenting face and hair locally for seamless alignment...");
      const composite = await compositeOriginalFaceAndHair(
        personPhoto.dataUrl,
        vtonOutput.resultImage,
      );

      if (controller.signal.aborted) return;

      setStage("styling");
      setLiveStatus("Reviewing the outfit silhouette and color balance...");
      let critique = {
        vibe_tag: `${resolvedOccasion} look`,
        what_works: "",
        tip: "",
      };
      let pendingCritiqueError: string | null = null;
      try {
        critique = await getStyleCritiqueApi(
          composite.dataUrl,
          resolvedOccasion,
          controller.signal,
        );
      } catch (critErr) {
        if (critErr instanceof ClientApiError && critErr.code === "CANCELLED") {
          return;
        }
        pendingCritiqueError =
          critErr instanceof Error
            ? critErr.message
            : "Styling notes could not load right now.";
      }

      if (controller.signal.aborted) return;
      setCritiqueError(pendingCritiqueError);
      setResult({
        originalPhotoUrl: personPhoto.dataUrl,
        garmentPreviewUrl: garmentPhoto.dataUrl,
        garmentPreviewUrls: [garmentPhoto.dataUrl],
        rawResultUrl: vtonOutput.resultImage,
        compositedResultUrl: composite.dataUrl,
        faceCompositeApplied: composite.applied,
        compositeMethod: composite.method,
        vtonModel: vtonOutput.modelName,
        occasion: resolvedOccasion,
        critique,
        garmentMeta,
        isMix: false,
      });
    } catch (err) {
      if (
        controller.signal.aborted ||
        (err instanceof ClientApiError && err.code === "CANCELLED")
      ) {
        return;
      }
      setStudioError(
        err instanceof Error
          ? err.message
          : "Try-on generation failed. Please try again.",
      );
      setStudioErrorCode(
        err instanceof ClientApiError ? err.code : "SERVICE_UNAVAILABLE",
      );
    } finally {
      if (tryOnAbortRef.current === controller) {
        tryOnAbortRef.current = null;
      }
      setStage("idle");
      setLiveStatus(null);
    }
  }, [
    personPhoto,
    garmentPhoto,
    photoCheck,
    garmentPresetMeta,
    fitArea,
    photoType,
    resolvedOccasion,
    runPhotoValidation,
  ]);

  const handleRefreshCritique = useCallback(
    async (nextOccasion: string) => {
      if (!result || refreshingCritique) return;
      setRefreshingCritique(true);
      setCritiqueError(null);
      try {
        const targetImage = result.faceCompositeApplied
          ? result.compositedResultUrl
          : result.rawResultUrl;
        const fresh = await getStyleCritiqueApi(targetImage, nextOccasion);
        setResult((prev) =>
          prev ? { ...prev, occasion: nextOccasion, critique: fresh } : prev,
        );
        setOccasion(nextOccasion);
      } catch (err) {
        setCritiqueError(
          err instanceof Error
            ? err.message
            : "Could not refresh styling notes right now.",
        );
      } finally {
        setRefreshingCritique(false);
      }
    },
    [result, refreshingCritique],
  );

  const executeMixTryOn = useCallback(
    async (suggestion: OutfitMixSuggestion, activePerson: ImageAsset) => {
      const matchedItems = suggestion.itemIds
        .map((id) => wardrobe.find((item) => item.id === id))
        .filter((item): item is WardrobeItem => Boolean(item));

      if (matchedItems.length < 2) {
        setMixError("One or more items from this combination were removed.");
        return;
      }

      tryOnAbortRef.current?.abort();
      const controller = new AbortController();
      tryOnAbortRef.current = controller;

      setActiveTab("studio");
      setPersonPhoto(activePerson);
      setGarmentPhoto({
        dataUrl: matchedItems[0].garmentImage,
        width: 720,
        height: 960,
        name: suggestion.title,
      });
      setSelectedSample(null);
      setStudioError(null);
      setStudioErrorCode(null);
      setCritiqueError(null);
      setLiveStatus(null);
      setResult(null);
      setPendingMix(null);

      try {
        setStage("generating");
        const vtonOutput = await generateMixTryOnApi(
          {
            personImage: activePerson.dataUrl,
            garments: matchedItems.map((item) => ({
              image: item.garmentImage,
              garmentType: item.garmentType,
              label: item.label,
              category: categoryToFitArea(item.garmentType),
              photoType: "flat-lay",
            })),
          },
          (message) => {
            if (!controller.signal.aborted) setLiveStatus(message);
          },
          controller.signal,
        );

        if (controller.signal.aborted) return;

        setStage("compositing");
        setLiveStatus("Blending original face and hair seamlessly back...");
        const composite = await compositeOriginalFaceAndHair(
          activePerson.dataUrl,
          vtonOutput.resultImage,
        );

        if (controller.signal.aborted) return;

        const targetOccasion =
          suggestion.occasion && suggestion.occasion !== "Any occasion"
            ? suggestion.occasion
            : "Everyday";

        setStage("styling");
        setLiveStatus("Reviewing the combined outfit for the occasion...");
        let critique = {
          vibe_tag: suggestion.title,
          what_works: "",
          tip: "",
        };
        let pendingCritiqueError: string | null = null;
        try {
          critique = await getStyleCritiqueApi(
            composite.dataUrl,
            targetOccasion,
            controller.signal,
          );
        } catch (critErr) {
          if (critErr instanceof ClientApiError && critErr.code === "CANCELLED") {
            return;
          }
          pendingCritiqueError =
            critErr instanceof Error
              ? critErr.message
              : "Styling notes could not load right now.";
        }

        if (controller.signal.aborted) return;

        const colorSummary = Array.from(
          new Set(matchedItems.map((item) => item.color).filter(Boolean)),
        )
          .slice(0, 2)
          .join(" & ");

        setCritiqueError(pendingCritiqueError);
        setResult({
          originalPhotoUrl: activePerson.dataUrl,
          garmentPreviewUrl: matchedItems[0].garmentImage,
          garmentPreviewUrls: matchedItems.map((item) => item.garmentImage),
          rawResultUrl: vtonOutput.resultImage,
          compositedResultUrl: composite.dataUrl,
          faceCompositeApplied: composite.applied,
          compositeMethod: composite.method,
          vtonModel: vtonOutput.modelName,
          occasion: targetOccasion,
          critique,
          garmentMeta: {
            garment_type: "Set",
            color: colorSummary || "Mixed",
            label: suggestion.title,
          },
          isMix: true,
          mixTitle: suggestion.title,
          sourceItemIds: matchedItems.map((item) => item.id),
        });
      } catch (err) {
        if (
          controller.signal.aborted ||
          (err instanceof ClientApiError && err.code === "CANCELLED")
        ) {
          return;
        }
        setStudioError(
          err instanceof Error
            ? err.message
            : "Could not generate that wardrobe combination.",
        );
        setStudioErrorCode(
          err instanceof ClientApiError ? err.code : "SERVICE_UNAVAILABLE",
        );
      } finally {
        if (tryOnAbortRef.current === controller) {
          tryOnAbortRef.current = null;
        }
        setStage("idle");
        setLiveStatus(null);
      }
    },
    [wardrobe],
  );

  const handleTryMix = useCallback(
    (suggestion: OutfitMixSuggestion) => {
      const candidatePhoto =
        personPhoto && photoCheck?.approved ? personPhoto : savedBasePhoto;
      if (!candidatePhoto) {
        setPendingMix(suggestion);
        setActiveTab("studio");
        showToast("Upload a full-body photo first to try on that pairing.");
        return;
      }
      requestConsent(() => {
        void executeMixTryOn(suggestion, candidatePhoto);
      });
    },
    [personPhoto, photoCheck, savedBasePhoto, requestConsent, executeMixTryOn, showToast],
  );

  const handleGenerateMixes = useCallback(async () => {
    const singleItems = wardrobe.filter((item) => !item.isMix);
    const pool = singleItems.length >= 2 ? singleItems : wardrobe;
    if (pool.length < 2) return;

    setMixLoading(true);
    setMixError(null);
    setMixSearched(true);

    try {
      const compactItems = await Promise.all(
        pool.slice(0, 12).map(async (item) => ({
          id: item.id,
          label: item.label,
          garmentType: item.garmentType,
          color: item.color,
          occasion: item.occasion,
          garmentImage: await compressDataUrl(item.garmentImage, 360, 0.72),
        })),
      );
      const { combinations } = await getWardrobeMixesApi(compactItems, mixOccasion);
      const validIds = new Set(pool.map((item) => item.id));
      const sanitized = combinations
        .map((combo) => ({
          ...combo,
          itemIds: combo.itemIds.filter((id) => validIds.has(id)),
        }))
        .filter((combo) => combo.itemIds.length >= 2)
        .slice(0, 2);
      setMixSuggestions(sanitized);
    } catch (err) {
      setMixError(
        err instanceof Error
          ? err.message
          : "Could not build wardrobe combinations right now.",
      );
    } finally {
      setMixLoading(false);
    }
  }, [wardrobe, mixOccasion]);

  const handleSaveLook = useCallback(
    async (details: {
      label: string;
      garmentType: GarmentCategory;
      color: string;
    }) => {
      if (!result || savingLook) return;
      setSavingLook(true);
      try {
        const finalVisual = result.faceCompositeApplied
          ? result.compositedResultUrl
          : result.rawResultUrl;
        const [compactGarment, compactResult] = await Promise.all([
          compressDataUrl(result.garmentPreviewUrl, 720, 0.8),
          compressDataUrl(finalVisual, 820, 0.82),
        ]);
        const newId =
          typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
            ? crypto.randomUUID()
            : `look-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

        const entry: WardrobeItem = {
          id: newId,
          createdAt: Date.now(),
          label: details.label,
          garmentType: details.garmentType,
          color: details.color,
          occasion: result.occasion,
          garmentImage: compactGarment,
          resultImage: compactResult,
          vibeTag: result.critique.vibe_tag,
          whatWorks: result.critique.what_works,
          tip: result.critique.tip,
          vtonModel: result.vtonModel,
          isMix: result.isMix,
          sourceItemIds: result.sourceItemIds,
        };

        await saveWardrobeItem(entry);
        setWardrobe((prev) => [entry, ...prev]);
        setResult((prev) => (prev ? { ...prev, savedId: newId } : prev));
        setMixSearched(false);
        showToast("Saved to your virtual wardrobe.");
      } catch {
        setStudioError(
          "Could not save this look to browser storage. Try removing an older item to free space.",
        );
        setStudioErrorCode("UNKNOWN");
      } finally {
        setSavingLook(false);
      }
    },
    [result, savingLook, showToast],
  );

  const handleDeleteWardrobeItem = useCallback(
    async (id: string) => {
      await deleteWardrobeItem(id);
      setWardrobe((prev) => prev.filter((item) => item.id !== id));
      setMixSuggestions((prev) =>
        prev.filter((combo) => !combo.itemIds.includes(id)),
      );
      showToast("Removed from wardrobe.");
    },
    [showToast],
  );

  const handleWearAgain = useCallback((item: WardrobeItem) => {
    const derivedArea = categoryToFitArea(item.garmentType);
    setGarmentPhoto({
      dataUrl: item.garmentImage,
      width: 720,
      height: 960,
      name: item.label,
    });
    setSelectedSample(null);
    setFitArea(derivedArea);
    setPhotoType("flat-lay");
    setGarmentPresetMeta({
      garment_type: item.garmentType,
      color: item.color,
      label: item.label,
      fit_area: derivedArea,
      photo_type: "flat-lay",
    });
    setResult(null);
    setStudioError(null);
    setStudioErrorCode(null);
    setActiveTab("studio");
  }, []);

  const handleRevokeConsent = useCallback(() => {
    saveConsent(false);
    setConsent(null);
    showToast("Upload consent revoked.");
  }, [showToast]);

  const handleRemoveBasePhoto = useCallback(async () => {
    await clearSavedBasePhoto();
    setSavedBasePhoto(null);
    handleClearPersonPhoto();
    showToast("Reference photo removed.");
  }, [handleClearPersonPhoto, showToast]);

  const handleConfirmDeleteAll = useCallback(async () => {
    setDeletingAll(true);
    try {
      tryOnAbortRef.current?.abort();
      await deleteAllUserData();
      photoCheckTokenRef.current++;
      garmentClassifyTokenRef.current++;
      setConsent(null);
      setWardrobe([]);
      setSavedBasePhoto(null);
      setPersonPhoto(null);
      setGarmentPhoto(null);
      setSelectedSample(null);
      setGarmentPresetMeta(null);
      setClassifyingGarment(false);
      setFitArea("tops");
      setPhotoType("flat-lay");
      setPhotoCheck(null);
      setPhotoCheckError(null);
      setCheckingPhoto(false);
      setStage("idle");
      setLiveStatus(null);
      setResult(null);
      setCritiqueError(null);
      setStudioError(null);
      setStudioErrorCode(null);
      setMixSuggestions([]);
      setMixSearched(false);
      setMixError(null);
      setPendingMix(null);
      setDeleteModalOpen(false);
      setActiveTab("studio");
      showToast("All your photos, saved looks, and consent settings have been deleted.");
    } finally {
      setDeletingAll(false);
    }
  }, [showToast]);

  const navItems: Array<{
    id: ActiveTab;
    label: string;
    mobileLabel: string;
    icon: typeof UserRound;
  }> = [
    { id: "studio", label: "Try on", mobileLabel: "Try on", icon: UserRound },
    {
      id: "wardrobe",
      label: wardrobe.length > 0 ? `Wardrobe (${wardrobe.length})` : "Wardrobe",
      mobileLabel: wardrobe.length > 0 ? `Closet · ${wardrobe.length}` : "Wardrobe",
      icon: Shirt,
    },
    { id: "mix", label: "Mix it", mobileLabel: "Mix it", icon: Layers },
    { id: "privacy", label: "Privacy", mobileLabel: "Privacy", icon: Shield },
  ];

  const handleHeaderAction = () => {
    if (activeTab === "studio") {
      setActiveTab("wardrobe");
    } else {
      setResult(null);
      setStudioError(null);
      setStudioErrorCode(null);
      setActiveTab("studio");
    }
  };

  return (
    <div className="flex min-h-[100dvh] flex-col bg-[#F8F8F7] text-[#111113] pb-[72px] md:pb-0">
      {/* Desktop/tablet: 3-zone sticky top bar; Mobile: static compact bar keeping fixed chrome <= 8% height */}
      <header className="border-b border-[rgba(17,17,19,0.09)] bg-[#F8F8F7] pt-safe md:sticky md:top-0 md:z-30 md:bg-[#F8F8F7]/95 md:backdrop-blur-md">
        <div className="veste-container flex h-14 items-center justify-between gap-8 md:h-16">
          <button
            type="button"
            onClick={() => setActiveTab("studio")}
            className="font-editorial text-[26px] leading-none font-semibold tracking-[-0.02em] text-[#111113] whitespace-nowrap shrink-0"
          >
            Veste
          </button>

          <nav
            aria-label="Primary navigation"
            className="hidden items-center gap-6 md:flex lg:gap-8"
          >
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => setActiveTab(item.id)}
                  className={`relative min-h-[40px] text-sm transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? "font-medium text-[#111113]"
                      : "text-[#4A4A50] hover:text-[#111113]"
                  }`}
                >
                  <span className="tabular-nums">{item.label}</span>
                  {active && (
                    <span
                      className="absolute inset-x-0 -bottom-[13px] h-[1.5px] bg-[#111113]"
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={handleHeaderAction}
              className="hidden min-h-[40px] bg-[#111113] px-4 py-2 text-[13px] font-medium text-[#FFFFFF] transition-colors hover:bg-[#27272A] md:inline-flex md:items-center whitespace-nowrap shrink-0"
            >
              {activeTab === "studio" ? "Open wardrobe" : "New try-on"}
            </button>

            <button
              type="button"
              onClick={() => setDeleteModalOpen(true)}
              className="min-h-[44px] px-1 text-xs font-medium text-[#8C2D2D] underline-offset-4 hover:underline md:hidden whitespace-nowrap shrink-0"
            >
              Delete my data
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {activeTab === "studio" && (
          <TryOnStudio
            consent={consent}
            personPhoto={personPhoto}
            garmentPhoto={garmentPhoto}
            selectedSampleId={selectedSample?.id ?? null}
            fitArea={fitArea}
            photoType={photoType}
            classifyingGarment={classifyingGarment}
            occasion={occasion}
            customOccasion={customOccasion}
            checkingPhoto={checkingPhoto}
            photoCheck={photoCheck}
            photoCheckError={photoCheckError}
            stage={stage}
            liveStatus={liveStatus}
            error={studioError}
            errorCode={studioErrorCode}
            result={result}
            refreshingCritique={refreshingCritique}
            critiqueError={critiqueError}
            savingLook={savingLook}
            pendingMixTitle={pendingMix?.title ?? null}
            onRequestConsent={requestConsent}
            onSelectPersonFile={(file) => void handleSelectPersonFile(file)}
            onCapturePersonAsset={(asset) => void applyPersonAsset(asset)}
            onClearPersonPhoto={handleClearPersonPhoto}
            onRetryPhotoCheck={() => {
              if (personPhoto) void runPhotoValidation(personPhoto);
            }}
            onUseStudioModel={() => void handleUseStudioModel()}
            onSelectGarmentFile={(file) => void handleSelectGarmentFile(file)}
            onCaptureGarmentAsset={(asset) => void applyGarmentAsset(asset)}
            onClearGarmentPhoto={handleClearGarmentPhoto}
            onUseSampleGarment={(sample) => void handleUseSampleGarment(sample)}
            onFitAreaChange={setFitArea}
            onPhotoTypeChange={setPhotoType}
            onOccasionChange={setOccasion}
            onCustomOccasionChange={setCustomOccasion}
            onRunTryOn={() => void handleRunTryOn()}
            onCancelTryOn={handleCancelTryOn}
            onRefreshCritique={(next) => void handleRefreshCritique(next)}
            onSaveLook={(details) => void handleSaveLook(details)}
            onTryAnotherGarment={() => {
              setResult(null);
              setCritiqueError(null);
              setGarmentPhoto(null);
              setSelectedSample(null);
              setGarmentPresetMeta(null);
              setStudioError(null);
              setStudioErrorCode(null);
            }}
            onResetSession={() => {
              setResult(null);
              setCritiqueError(null);
              setGarmentPhoto(null);
              setSelectedSample(null);
              setGarmentPresetMeta(null);
              setStudioError(null);
              setStudioErrorCode(null);
              handleClearPersonPhoto();
            }}
            onOpenWardrobe={() => setActiveTab("wardrobe")}
            onOpenPrivacy={() => setActiveTab("privacy")}
            onDismissError={() => {
              setStudioError(null);
              setStudioErrorCode(null);
            }}
            onResumePendingMix={() => {
              if (pendingMix && personPhoto && photoCheck?.approved) {
                void executeMixTryOn(pendingMix, personPhoto);
              }
            }}
          />
        )}

        {(activeTab === "wardrobe" || activeTab === "mix") && (
          <WardrobeView
            items={wardrobe}
            mixModeFocused={activeTab === "mix"}
            mixOccasion={mixOccasion}
            mixLoading={mixLoading}
            mixError={mixError}
            mixSuggestions={mixSuggestions}
            mixSearched={mixSearched}
            hasBasePhoto={Boolean(
              (personPhoto && photoCheck?.approved) || savedBasePhoto,
            )}
            onMixOccasionChange={setMixOccasion}
            onGenerateMixes={() => void handleGenerateMixes()}
            onTryMix={handleTryMix}
            onDeleteItem={(id) => void handleDeleteWardrobeItem(id)}
            onWearAgain={handleWearAgain}
            onStartTryOn={() => setActiveTab("studio")}
          />
        )}

        {activeTab === "privacy" && (
          <PrivacyView
            consent={consent}
            savedCount={wardrobe.length}
            basePhoto={savedBasePhoto}
            onOpenConsent={() => setConsentOpen(true)}
            onRevokeConsent={handleRevokeConsent}
            onRemoveBasePhoto={() => void handleRemoveBasePhoto()}
            onRequestDeleteAll={() => setDeleteModalOpen(true)}
          />
        )}
      </main>

      <footer className="border-t border-[rgba(17,17,19,0.08)]">
        <div className="veste-container flex flex-col gap-3 py-6 text-xs text-[#66666D] sm:flex-row sm:items-center sm:justify-between">
          <p>Photos are processed per request via free open-source try-on models and saved only in this browser.</p>
          <div className="flex items-center gap-5 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab("privacy")}
              className="min-h-[40px] text-[#4A4A50] transition-colors hover:text-[#111113] whitespace-nowrap"
            >
              Privacy
            </button>
            <button
              type="button"
              onClick={() => setDeleteModalOpen(true)}
              className="min-h-[40px] font-medium text-[#8C2D2D] transition-opacity hover:opacity-75 whitespace-nowrap"
            >
              Delete my data
            </button>
          </div>
        </div>
      </footer>

      {/* Mobile fixed bottom navigation bar */}
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-[rgba(17,17,19,0.1)] bg-[#FFFFFF]/96 backdrop-blur-md md:hidden pb-safe"
      >
        <div className="grid h-14 grid-cols-4 items-center">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => setActiveTab(item.id)}
                className={`flex min-h-[48px] min-w-0 flex-col items-center justify-center gap-0.5 px-1 transition-colors ${
                  active ? "text-[#111113]" : "text-[#66666D]"
                }`}
              >
                <Icon
                  className={`h-[20px] w-[20px] shrink-0 ${active ? "stroke-[2]" : "stroke-[1.5]"}`}
                  aria-hidden="true"
                />
                <span
                  className={`max-w-full truncate text-[11px] leading-none ${
                    active ? "font-semibold" : "font-medium"
                  }`}
                >
                  {item.mobileLabel}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      <ConsentSheet
        open={consentOpen}
        onAccept={handleAcceptConsent}
        onCancel={handleCancelConsent}
      />

      <ConfirmDeleteModal
        open={deleteModalOpen}
        savedCount={wardrobe.length}
        hasBasePhoto={Boolean(savedBasePhoto || personPhoto)}
        deleting={deletingAll}
        onConfirm={() => void handleConfirmDeleteAll()}
        onCancel={() => setDeleteModalOpen(false)}
      />

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed right-4 bottom-20 left-4 z-50 mx-auto flex max-w-md items-center justify-between gap-3 bg-[#111113] px-4 py-3 text-[13px] text-[#FFFFFF] shadow-lg md:bottom-6 md:left-auto"
        >
          <span>{toast}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Dismiss notification"
            className="flex h-8 w-8 shrink-0 items-center justify-center text-white/75 hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}
