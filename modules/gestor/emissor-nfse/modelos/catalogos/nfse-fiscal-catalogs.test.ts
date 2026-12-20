import assert from 'node:assert/strict';
import test from 'node:test';
import catalogs from './generated/nfse-fiscal-catalogs.json';
import type { NfseFiscalCatalogOption } from './nfse-fiscal-catalogs.types';
import { describeNfsePresetCode } from '../additional/nfse-preset-review.domains';
import { nfseFiscalCatalogsKeys } from '../queries/nfse-fiscal-catalogs.keys';

const description = (rows: readonly NfseFiscalCatalogOption[], code: string) =>
  rows.find(row => row.code === code)?.description;

test('official production catalogs contain unique selectable leaves with descriptions', () => {
  for (const [rows, count, digits] of [
    [catalogs.nationalServices, 338, 6],
    [catalogs.nbs, 917, 9],
    [catalogs.operationIndicators, 28, 6],
  ] as const) {
    assert.equal(rows.length, count);
    assert.equal(new Set(rows.map(row => row.code)).size, count);
    for (const row of rows) {
      assert.match(row.code, new RegExp(`^\\d{${digits}}$`));
      assert.ok(row.description.trim().length > 0, `Missing description for ${row.code}`);
      assert.equal(row.description, row.description.trim());
      assert.doesNotMatch(row.description, /[\r\n\t]/);
    }
  }
  assert.ok(description(catalogs.nationalServices, '010101'), 'Leading zero must survive XLSX extraction');
  assert.equal(description(catalogs.nationalServices, '0801'), undefined);
  assert.equal(description(catalogs.nbs, '122040000'), undefined, 'Education heading is not a selectable NBS leaf');
  assert.equal(description(catalogs.nbs, '999999999'), undefined, 'Official row without a description is not selectable');
});

test('education options preserve official codes and descriptions without guessing a classification', () => {
  assert.equal(description(catalogs.nationalServices, '080101'), 'Ensino regular pré-escolar, fundamental e médio.');
  assert.equal(description(catalogs.nationalServices, '080102'), 'Ensino regular superior.');
  assert.equal(description(catalogs.nationalServices, '080201'),
    'Instrução, treinamento, orientação pedagógica e educacional, avaliação de conhecimentos de qualquer natureza.');
  assert.equal(description(catalogs.nbs, '122020000'), 'Serviços de educação técnica de nível médio');
  assert.equal(description(catalogs.nbs, '122041000'), 'Serviços educacionais de graduação');
  assert.equal(description(catalogs.nbs, '122051900'),
    'Outros serviços de educação, inclusive treinamento, não classificados em subposições anteriores');
  assert.equal(catalogs.provenance.correlationsEnforced, false);
});

test('NT009 offers only NFS-e indicators and leaves retired codes readable for historical models', () => {
  const prefix = 'Serviço prestado fisicamente sobre a pessoa ou fruído presencialmente por pessoa física — ';
  assert.equal(description(catalogs.operationIndicators, '030101'), prefix + 'Estabelecimento do fornecedor como local da prestação');
  assert.equal(description(catalogs.operationIndicators, '030102'), prefix + 'Local da prestação do serviço diverso do estabelecimento do fornecedor');
  assert.match(description(catalogs.operationIndicators, '100301') || '', /domicílio principal do adquirente residente/);
  assert.deepEqual(catalogs.operationIndicators.map(row => row.code), [
    '010101', '010102', '010103', '010106', '020101', '020102', '020201', '020202', '020301', '020401',
    '030101', '030102', '040101', '050101', '050102', '050201', '060101', '070101', '070102',
    '100101', '100102', '100201', '100301', '100302', '100401', '100501', '100502', '100601',
  ]);
  assert.deepEqual(catalogs.retiredOperationIndicators.map(row => row.code), ['030103', '030104', '050103', '050104', '080101']);
  for (const { code, description: previous } of catalogs.retiredOperationIndicators) {
    assert.equal(description(catalogs.operationIndicators, code), undefined);
    assert.equal(describeNfsePresetCode('operationIndicatorCode', code, [], catalogs), `${code} · Código anterior · ${previous}`);
  }
  assert.match(description(catalogs.retiredOperationIndicators, '080101') || '', /exploração de via/);
  assert.match(description(catalogs.nationalServices, '080101') || '', /Ensino regular/);
  assert.match(describeNfsePresetCode('nationalServiceCode', '080101', [], catalogs) || '', /Ensino regular/);
});

test('catalog provenance pins the reviewed official production snapshots and excluded row', () => {
  const provenance = catalogs.provenance;
  assert.equal(provenance.schemaVersion, 2);
  assert.equal(provenance.catalogVersion, 'production-2026-12-17');
  assert.equal(nfseFiscalCatalogsKeys.all[1], provenance.catalogVersion);
  assert.equal(provenance.operationFilter, 'indNFSe=S');
  assert.equal(provenance.documentationUrl,
    'https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/documentacao-atual');
  assert.deepEqual(provenance.sources.map(source => source.sha256), [
    'e74b0be8ad204e458932efb1716225a3fb5703a84e5475ce5c4c6789d1c61b1a',
    'f59f066c5c3584ac26cc07d9b23f9fb6713e4bc9212b5e37fededf9244f29d15',
    '95f30a44ee94adeea57fb92f3a0337b1e62fdc106f393e73894087889be9e5aa',
  ]);
  for (const source of provenance.sources) {
    const url = new URL(source.url);
    assert.equal(url.protocol, 'https:');
    assert.equal(url.hostname, 'www.gov.br');
    const folder = source.version.includes('NT009') ? 'rtc' : 'documentacao-atual';
    assert.ok(url.pathname.startsWith(`/nfse/pt-br/biblioteca/documentacao-tecnica/${folder}/`));
    assert.ok(url.pathname.endsWith('.xlsx'));
  }
  assert.deepEqual(provenance.excludedEntries, [
    { catalog: 'nbs', code: '999999999', reason: 'Official row has no description.' },
  ]);
  assert.equal(provenance.retiredOperationNotes.length, 6);
});
