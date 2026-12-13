import type {
  ConsentRecord,
  ImageAsset,
  PhotoCheckResult,
  WardrobeItem,
} from "../types";

const DB_NAME = "veste_wardrobe_v1";
const DB_VERSION = 1;
const STORE_LOOKS = "looks";
const STORE_PROFILE = "profile";
const BASE_PHOTO_KEY = "reference_photo";
const CONSENT_STORAGE_KEY = "veste_upload_consent_v1";

export interface StoredBasePhoto {
  key: string;
  asset: ImageAsset;
  check: PhotoCheckResult;
  updatedAt: number;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("Local browser storage is unavailable."));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_LOOKS)) {
        db.createObjectStore(STORE_LOOKS, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_PROFILE)) {
        db.createObjectStore(STORE_PROFILE, { keyPath: "key" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("Failed to open local wardrobe storage."));
  });
}

function runTx<T>(
  storeName: string,
  mode: IDBTransactionMode,
  executor: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDatabase().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const request = executor(store);
        let result: T;
        request.onsuccess = () => {
          result = request.result;
        };
        tx.oncomplete = () => {
          db.close();
          resolve(result);
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error ?? new Error("Storage request failed."));
        };
        tx.onabort = () => {
          db.close();
          reject(tx.error ?? new Error("Storage request was aborted."));
        };
      }),
  );
}

export function getConsent(): ConsentRecord | null {
  try {
    const raw = window.localStorage.getItem(CONSENT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ConsentRecord>;
    if (parsed.accepted === true && typeof parsed.acceptedAt === "string") {
      return { accepted: true, acceptedAt: parsed.acceptedAt };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveConsent(accepted: boolean): ConsentRecord | null {
  try {
    if (!accepted) {
      window.localStorage.removeItem(CONSENT_STORAGE_KEY);
      return null;
    }
    const record: ConsentRecord = {
      accepted: true,
      acceptedAt: new Date().toISOString(),
    };
    window.localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(record));
    return record;
  } catch {
    return accepted ? { accepted: true, acceptedAt: new Date().toISOString() } : null;
  }
}

export async function listWardrobeItems(): Promise<WardrobeItem[]> {
  try {
    const items = await runTx<WardrobeItem[]>(STORE_LOOKS, "readonly", (store) =>
      store.getAll(),
    );
    return (items ?? []).sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

export async function saveWardrobeItem(item: WardrobeItem): Promise<void> {
  await runTx(STORE_LOOKS, "readwrite", (store) => store.put(item));
}

export async function deleteWardrobeItem(id: string): Promise<void> {
  await runTx(STORE_LOOKS, "readwrite", (store) => store.delete(id));
}

export async function getSavedBasePhoto(): Promise<StoredBasePhoto | null> {
  try {
    const record = await runTx<StoredBasePhoto | undefined>(
      STORE_PROFILE,
      "readonly",
      (store) => store.get(BASE_PHOTO_KEY),
    );
    return record ?? null;
  } catch {
    return null;
  }
}

export async function saveBasePhoto(
  asset: ImageAsset,
  check: PhotoCheckResult,
): Promise<void> {
  const payload: StoredBasePhoto = {
    key: BASE_PHOTO_KEY,
    asset,
    check,
    updatedAt: Date.now(),
  };
  await runTx(STORE_PROFILE, "readwrite", (store) => store.put(payload));
}

export async function clearSavedBasePhoto(): Promise<void> {
  try {
    await runTx(STORE_PROFILE, "readwrite", (store) => store.delete(BASE_PHOTO_KEY));
  } catch {
    // Ignore if database has not been initialized yet
  }
}

export async function deleteAllUserData(): Promise<void> {
  try {
    window.localStorage.removeItem(CONSENT_STORAGE_KEY);
  } catch {
    // Ignore storage access restrictions
  }
  try {
    await runTx(STORE_LOOKS, "readwrite", (store) => store.clear());
    await runTx(STORE_PROFILE, "readwrite", (store) => store.clear());
  } catch {
    // Continue to deleteDatabase attempt below
  }
  if (typeof indexedDB !== "undefined") {
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase(DB_NAME);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    });
  }
}
