// Google Picker API client loader and Drive file download helper (no developer key used).

export interface PickedDriveFile {
  id: string;
  name: string;
  mimeType: string;
  url?: string;
}

interface GooglePickerDoc {
  id?: string;
  name?: string;
  mimeType?: string;
  url?: string;
}

interface GooglePickerResponse {
  action?: string;
  docs?: GooglePickerDoc[];
}

interface GooglePickerBuilderInstance {
  addView: (view: unknown) => GooglePickerBuilderInstance;
  setOAuthToken: (token: string) => GooglePickerBuilderInstance;
  setCallback: (cb: (data: GooglePickerResponse) => void) => GooglePickerBuilderInstance;
  setOrigin: (origin: string) => GooglePickerBuilderInstance;
  build: () => { setVisible: (visible: boolean) => void };
}

interface GoogleDocsViewInstance {
  setIncludeFolders: (include: boolean) => GoogleDocsViewInstance;
}

declare global {
  interface Window {
    gapi?: {
      load: (apiName: string, callback: () => void) => void;
    };
    google?: {
      picker?: {
        PickerBuilder: new () => GooglePickerBuilderInstance;
        DocsView: new (viewId?: string) => GoogleDocsViewInstance;
        ViewId: {
          DOCS: string;
          DOCS_IMAGES: string;
        };
        Action: {
          PICKED: string;
          CANCEL: string;
        };
      };
    };
  }
}

let gapiLoadPromise: Promise<void> | null = null;

function ensureGapiScript(): Promise<void> {
  if (window.gapi) {
    return Promise.resolve();
  }
  if (gapiLoadPromise) {
    return gapiLoadPromise;
  }

  gapiLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src^="https://apis.google.com/js/api.js"]'
    );
    if (existing) {
      if (window.gapi) {
        resolve();
        return;
      }
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('picker_script_load_failed')), {
        once: true,
      });
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://apis.google.com/js/api.js';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('picker_script_load_failed'));
    document.body.appendChild(script);
  });

  return gapiLoadPromise;
}

export async function loadGooglePickerApi(): Promise<void> {
  await ensureGapiScript();
  if (window.google?.picker) {
    return;
  }
  if (!window.gapi) {
    throw new Error('picker_api_unavailable');
  }
  await new Promise<void>((resolve) => {
    window.gapi!.load('picker', () => resolve());
  });
}

export async function openGooglePicker(options: {
  accessToken: string;
  imagesOnly?: boolean;
}): Promise<PickedDriveFile | null> {
  await loadGooglePickerApi();

  const pickerApi = window.google?.picker;
  if (!pickerApi) {
    throw new Error('picker_api_unavailable');
  }

  const pickerOrigin =
    window.location.ancestorOrigins && window.location.ancestorOrigins.length > 0
      ? window.location.ancestorOrigins[window.location.ancestorOrigins.length - 1]
      : window.location.origin;

  return new Promise<PickedDriveFile | null>((resolve) => {
    const builder = new pickerApi.PickerBuilder();

    if (options.imagesOnly) {
      const imagesView = new pickerApi.DocsView(pickerApi.ViewId.DOCS_IMAGES).setIncludeFolders(
        true
      );
      builder.addView(imagesView);
    }
    builder.addView(pickerApi.ViewId.DOCS);

    const picker = builder
      .setOAuthToken(options.accessToken)
      .setOrigin(pickerOrigin)
      .setCallback((data: GooglePickerResponse) => {
        if (data.action === pickerApi.Action.PICKED && data.docs && data.docs.length > 0) {
          const picked = data.docs[0];
          if (picked.id) {
            resolve({
              id: picked.id,
              name: picked.name || 'drive-file',
              mimeType: picked.mimeType || 'application/octet-stream',
              url: picked.url,
            });
            return;
          }
        }
        if (data.action === pickerApi.Action.CANCEL || data.action === pickerApi.Action.PICKED) {
          resolve(null);
        }
      })
      .build();

    picker.setVisible(true);
  });
}

export async function fetchDriveFileAsUpload(
  file: PickedDriveFile,
  accessToken: string
): Promise<File> {
  const response = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}?alt=media`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    }
  );

  if (response.status === 401) {
    throw new Error('drive_token_expired');
  }
  if (!response.ok) {
    throw new Error('drive_download_failed');
  }

  const blob = await response.blob();
  const mimeType = file.mimeType || blob.type || 'image/jpeg';
  return new File([blob], file.name, { type: mimeType });
}
