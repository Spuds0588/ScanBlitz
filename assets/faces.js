/* ScanBlitz — faces.js
   Face *detection* only: where are the faces on this page, and how sure is the model.

   Deliberately not face *recognition*. Naming a person is a claim about a real human and
   carries legal weight (GDPR Art. 9, BIPA, CUBI — see AGENTS.md §13), so this module never
   decides who anyone is. The host stores a box, a confidence and an empty `personId`;
   a person fills that in from the gallery, and the viewer turns the links into exploration.

   MediaPipe Tasks Vision over CDN, loaded on demand like the OCR engine: nothing downloads
   unless the organizer switched face finding on for the job.

   Licences: @mediapipe/tasks-vision (Apache-2.0), BlazeFace short-range model (Apache-2.0).
*/

const CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3';
const WASM = `${CDN}/wasm`;
const MODEL = 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite';

let detectorPromise = null;

/** Loads the WASM runtime + model once per page load. Throws if the CDN is unreachable. */
export async function loadDetector() {
  if (detectorPromise) return detectorPromise;
  detectorPromise = (async () => {
    let mod;
    try {
      mod = await import(`${CDN}/+esm`);
    } catch {
      /* jsDelivr's ESM wrapper has moved before; the bundle is the fallback. */
      mod = await import(`${CDN}/vision_bundle.mjs`);
    }
    const { FilesetResolver, FaceDetector } = mod;
    const vision = await FilesetResolver.forVisionTasks(WASM);
    return await FaceDetector.createFromOptions(vision, {
      baseOptions: { modelAssetPath: MODEL, delegate: 'GPU' },
      runningMode: 'IMAGE',
      minDetectionConfidence: 0.4,
    });
  })().catch((e) => {
    detectorPromise = null;   // a failed load must be retryable
    throw e;
  });
  return detectorPromise;
}

export function detectorLoaded() {
  return !!detectorPromise;
}

/**
 * Detects faces in one page image.
 *
 * Boxes are returned **normalized to the stored image** (0–1), so the viewer can place an
 * overlay at any rendered size without knowing the pixel dimensions, and sorted left to
 * right so the same photo always yields the same face order — which is what makes
 * `faceId` stable enough for a person link to survive a reload.
 *
 * @returns {Promise<{faces: Array<{faceId:string,x:number,y:number,w:number,h:number,score:number}>, width:number, height:number}>}
 */
export async function detectFaces(blob, { maxEdge = 960, prefix = 'f' } = {}) {
  const detector = await loadDetector();
  const bmp = await createImageBitmap(blob);
  const iw = bmp.width;
  const ih = bmp.height;
  const scale = Math.min(1, maxEdge / Math.max(iw, ih));
  const w = Math.max(1, Math.round(iw * scale));
  const h = Math.max(1, Math.round(ih * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0, w, h);
  if (bmp.close) bmp.close();

  let res = null;
  try {
    res = detector.detect(canvas);
  } catch (e) {
    /* GPU delegate can fail on some Linux drivers; retry once on the CPU path. */
    detector.setOptions({ baseOptions: { modelAssetPath: MODEL, delegate: 'CPU' } });
    res = detector.detect(canvas);
  }

  const faces = [];
  for (const d of (res && res.detections) || []) {
    const b = d.boundingBox;
    if (!b || !b.width || !b.height) continue;
    faces.push({
      faceId: `${prefix}${faces.length + 1}`,
      x: +(b.originX / w).toFixed(4),
      y: +(b.originY / h).toFixed(4),
      w: +(b.width / w).toFixed(4),
      h: +(b.height / h).toFixed(4),
      score: +(((d.categories && d.categories[0] && d.categories[0].score) || 0).toFixed(3)),
      personId: null,
    });
  }
  faces.sort((a, b) => a.x - b.x);
  /* Ids are assigned after the sort so face 1 is always the leftmost face. */
  faces.forEach((f, i) => { f.faceId = `${prefix}${i + 1}`; });
  return { faces, width: iw, height: ih };
}
