import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import tailwindConfig from '../tailwind.config.cjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const entry = 'modules/gestor/secretaria/certificados/server-render/race-certificate-renderer.tsx';
const output = resolve(root, 'tmp/race-certificate-renderer');
const stylesheet = resolve(root, 'styles.css');

const bundledSignatures = {
  name: 'renderer-injected-signatures-only',
  setup(plugin) {
    plugin.onResolve({ filter: /\/assinaturas\.service$/ }, () => ({
      path: 'assinaturas.service',
      namespace: 'injected-signatures',
    }));
    plugin.onLoad({ filter: /.*/, namespace: 'injected-signatures' }, () => ({
      contents: `
        function unavailable() { throw new Error('O renderizador exige assinaturas já resolvidas pelo servidor.'); }
        export const assinaturasService = { getSignaturesSync: unavailable, getSignatures: unavailable };
      `,
    }));
  },
};

async function compileCss() {
  const css = await readFile(stylesheet, 'utf8');
  const imports = [...css.matchAll(/^@import ['"](\.\/[^'"]+)['"];$/gm)];
  const imported = await Promise.all(imports.map(([, filename]) => readFile(resolve(dirname(stylesheet), filename), 'utf8')));
  const inlined = imports.reduce((result, [statement], index) => result.replace(statement, () => imported[index]), css);
  if (/^\s*@import\b/m.test(inlined)) throw new Error('O renderizador privado não pode carregar uma folha de estilos externa.');

  const content = [
    'modules/gestor/secretaria/certificados/**/*.{ts,tsx}',
    'modules/gestor/cadastros/modelos-documentos/diploma/components/**/*.{ts,tsx}',
    'modules/shared/{document-validation,qrcode}/**/*.{ts,tsx}',
  ].map(pattern => resolve(root, pattern));
  const compiled = await postcss([tailwindcss({ ...tailwindConfig, content }), autoprefixer()])
    .process(inlined, { from: stylesheet });
  return compiled.css;
}

const [bundle, css] = await Promise.all([
  build({
    absWorkingDir: root,
    entryPoints: [entry],
    outfile: resolve(output, 'renderer.js'),
    bundle: true,
    platform: 'browser',
    format: 'iife',
    minify: true,
    write: false,
    metafile: true,
    loader: { '.ttf': 'dataurl' },
    define: { 'import.meta.env': JSON.stringify({ VITE_PUBLIC_SITE_URL: process.env.VITE_PUBLIC_SITE_URL }) },
    plugins: [bundledSignatures],
  }),
  compileCss(),
]);

if (Object.keys(bundle.metafile.inputs).some(input => /(?:^|\/)supabase\.ts$|\/(?:@supabase|@capacitor)\//.test(input))) {
  throw new Error('O renderizador privado contém um cliente de dados externo.');
}

await mkdir(output, { recursive: true });
await Promise.all([
  writeFile(resolve(output, 'renderer.js'), bundle.outputFiles[0].contents),
  writeFile(resolve(output, 'renderer.css'), css),
]);
