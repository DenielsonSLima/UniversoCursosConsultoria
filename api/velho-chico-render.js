import { createRaceRenderHandler } from '../internal/integracoes/velho-chico-render/handler.js';
import { renderRacePdf } from '../internal/integracoes/velho-chico-render/render-pdf.js';

export const maxDuration = 55;
export default { fetch: createRaceRenderHandler({ renderPdf: renderRacePdf }) };
