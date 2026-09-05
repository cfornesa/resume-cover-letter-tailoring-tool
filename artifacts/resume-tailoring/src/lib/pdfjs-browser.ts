import workerSrc from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import {
  getDocument,
  GlobalWorkerOptions,
} from "pdfjs-dist/legacy/build/pdf.mjs";

GlobalWorkerOptions.workerSrc = workerSrc;

export { getDocument };