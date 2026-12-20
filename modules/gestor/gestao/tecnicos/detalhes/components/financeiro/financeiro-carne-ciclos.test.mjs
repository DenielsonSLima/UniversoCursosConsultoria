import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const path = process.env.JSDOM_MODULE_PATH;
const { JSDOM } = await import(path ? pathToFileURL(path).href : 'jsdom');
const dir = fileURLToPath(new URL('.', import.meta.url));
const source = `
  import { createRoot } from 'react-dom/client';
  import Action from './FinanceiroAlunoCarneAction';
  const row = {
    matriculaId:'enrollment', alunoNome:'Teste',
    cicloManual:{cicloGerado:{quantidadeItens:6,emitidosBanese:6,pendentesEmissao:0,emRevisao:0}}
  };
  createRoot(document.getElementById('root')).render(
    <Action row={row} poloId="polo" turmaId="class" disabled={false} onFeedback={(...a)=>window.feedback=a} />
  );
`;
const bundled = await build({
  stdin: { contents: source, loader: 'tsx', resolveDir: dir }, jsx: 'automatic', format: 'iife',
  bundle: true, write: false, plugins: [{ name: 'isolated-finance', setup(plugin) {
    plugin.onResolve({ filter: /carnes-alunos\.service$/ }, () => ({ path:'service',namespace:'test' }));
    plugin.onResolve({ filter: /CarnesDocumentPreviewModal$/ }, () => ({ path:'preview',namespace:'test' }));
    plugin.onLoad({ filter: /.*/, namespace:'test' }, ({path}) => ({
      contents: path === 'preview'
        ? 'export default ({document})=><div role="dialog">{document.id}</div>'
        : `export const carnesAlunosService={
          async listGroups() {window.reads++;return {groups:window.groups,total:window.groups.length}},
          async prepareDocument([group]) {window.prepared.push(group);return group}
        }`, loader:'tsx',resolveDir:dir,
    }));
  } }],
});
const group = (cycleNumber, count) => ({
  id:'g'+cycleNumber, classId:'class', enrollmentId:'enrollment', courseId:'technical', cycleNumber,
  documentType:'carnet', installmentCount:count, receivableIds:Array.from({length:count},(_,i)=>cycleNumber+'-'+i),
});
const wait = async (until) => {
  for (let i = 0; i < 80; i++) {
    if (until()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.fail('O seletor não chegou ao estado esperado.');
};

for (const changed of [false, true]) {
  test(changed ? 'interrompe se o ciclo desaparecer durante a escolha' : 'abre apenas os quatro itens do ciclo escolhido', async () => {
    const dom = new JSDOM('<div id="root"></div>', { runScripts:'outside-only', pretendToBeVisual:true });
    try {
      const win = dom.window;
      Object.assign(win, { groups:[group(2,12), group(1,4)], reads:0, prepared:[], TextEncoder, TextDecoder });
      win.eval(bundled.outputFiles[0].text);
      const buttons = () => Array.from(win.document.querySelectorAll('button'));
      await wait(() => buttons().length === 1);
      buttons()[0].click();
      await wait(() => buttons().length === 3);
      assert.match(buttons()[0].textContent, /1º ciclo · 4 boletos/);
      assert.match(buttons()[1].textContent, /2º ciclo · 12 boletos/);
      assert.equal(win.prepared.length, 0);
      if (changed) win.groups = [group(2, 12)];
      buttons()[0].click();
      await wait(() => changed ? win.feedback : win.document.querySelector('[role="dialog"]'));
      assert.equal(win.reads, 2);
      assert.equal(win.prepared.length, changed ? 0 : 1);
      if (changed) assert.match(win.feedback[2], /mudaram/);
      else assert.deepEqual(win.prepared[0].receivableIds, group(1,4).receivableIds);
    } finally { dom.window.close(); }
  });
}
