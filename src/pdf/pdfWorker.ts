import { GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs'
// Build "legacy": inclui polyfills para navegadores de celular que ainda não têm os recursos
// de JavaScript mais novos usados pelo PDF.js. Empacotado localmente: funciona offline.
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'

GlobalWorkerOptions.workerSrc = workerUrl
