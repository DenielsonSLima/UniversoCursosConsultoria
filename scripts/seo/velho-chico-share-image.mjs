import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

export const RACE_SHARE_SLUG = 'velho-chico-run-2026-certificado-v1';

const width = 1200;
const height = 630;

// The curve keeps the original crowd photo visible beside the headline.
const backdrop = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <linearGradient id="ink" x2="1" y2="1" gradientUnits="objectBoundingBox">
      <stop stop-color="#10243c"/><stop offset=".65" stop-color="#0c2f42"/><stop offset="1" stop-color="#095052"/>
    </linearGradient>
    <linearGradient id="photo-shade" x2="0" y2="1" gradientUnits="objectBoundingBox">
      <stop stop-color="#00283a" stop-opacity=".06"/><stop offset=".7" stop-color="#00283a" stop-opacity="0"/>
      <stop offset="1" stop-color="#001e30" stop-opacity=".55"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="630" fill="url(#photo-shade)"/>
  <path d="M0 0H770C690 146 637 233 660 331S760 508 682 630H0Z" fill="#42dbb9"/>
  <path d="M0 0H754C680 144 626 239 651 344S745 515 665 630H0Z" fill="url(#ink)"/>
  <path d="M64 529H552" stroke="#9fd4d0" stroke-width="1" opacity=".55"/>
  <path d="M64 529H123" stroke="#66ebc6" stroke-width="4"/>
  <rect x="981" y="34" width="181" height="68" rx="9" fill="white"/>
</svg>`);

function textLayer(fontDir, text, face, size, color) {
  return sharp({
    text: {
      text: `<span foreground="${color}">${text}</span>`,
      fontfile: path.join(fontDir, `Inter-${face}.ttf`),
      font: `Inter ${face} ${size}`,
      rgba: true,
    },
  }).png().toBuffer();
}

export async function generateVelhoChicoShareImage(projectRoot, distDir) {
  const eventDir = path.join(projectRoot, 'modules/public/cursos-livres/velho-chico-run');
  const fontDir = path.join(projectRoot, 'public/fonts');
  const outputDir = path.join(distDir, 'social-share');
  await mkdir(outputDir, { recursive: true });

  const [crowd, eventLogo, schoolLogo, headline, certificate, edition] = await Promise.all([
    sharp(path.join(eventDir, 'velho-chico-pelotao.webp'))
      .resize(740, height, { fit: 'cover', position: 'centre' }).toBuffer(),
    sharp(path.join(eventDir, 'velho-chico-marca.png')).resize(367).png().toBuffer(),
    sharp(path.join(projectRoot, 'public/LogoUniverso.png')).resize(153).png().toBuffer(),
    textLayer(fontDir, 'Emita seu', 'Black', 86, '#ffffff'),
    textLayer(fontDir, 'certificado', 'Black', 98, '#78edc7'),
    textLayer(fontDir, '2ª edição   ·   Propriá, SE   ·   2026', 'SemiBold', 26, '#ffffff'),
  ]);

  await sharp({ create: { width, height, channels: 3, background: '#10243c' } })
    .composite([
      { input: crowd, left: width - 740, top: 0 },
      { input: backdrop, left: 0, top: 0 },
      { input: eventLogo, left: 63, top: 63 },
      { input: schoolLogo, left: 995, top: 46 },
      { input: headline, left: 64, top: 268 },
      { input: certificate, left: 64, top: 347 },
      { input: edition, left: 64, top: 553 },
    ])
    .jpeg({ quality: 88, mozjpeg: true, chromaSubsampling: '4:4:4' })
    .toFile(path.join(outputDir, `${RACE_SHARE_SLUG}.jpg`));
}
