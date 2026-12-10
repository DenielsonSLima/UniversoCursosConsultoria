import { readFile } from 'node:fs/promises';
import path from 'node:path';
import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';
import { routeRenderAsset } from './assets.js';

const bundlePath = path.join(process.cwd(), 'tmp', 'race-certificate-renderer');
let browserPromise;
let bundlePromise;

async function launch() {
  const browser = await puppeteer.launch({
    executablePath: await chromium.executablePath(),
    args: chromium.args.filter((arg) => !['--single-process', '--disable-web-security'].includes(arg)),
    headless: 'shell',
    defaultViewport: { width: 1360, height: 950, deviceScaleFactor: 1 },
    timeout: 17_000,
  });
  browser.once('disconnected', () => { browserPromise = undefined; });
  return browser;
}

async function getBrowser() {
  browserPromise ??= launch().catch((error) => {
    browserPromise = undefined;
    throw error;
  });
  return browserPromise;
}

function getBundle() {
  bundlePromise ??= Promise.all([
    readFile(path.join(bundlePath, 'renderer.js'), 'utf8'),
    readFile(path.join(bundlePath, 'renderer.css'), 'utf8'),
  ]);
  return bundlePromise;
}

export async function renderRacePdf(input) {
  let renderStage = 'launch';
  let context;
  let deadline;
  try {
    const [browser, [script, css]] = await Promise.all([getBrowser(), getBundle()]);
    context = await browser.createBrowserContext();
    const page = await context.newPage();
    deadline = setTimeout(() => { void context.close().catch(() => {}); }, 23_000);
    renderStage = 'document';
    await page.setRequestInterception(true);
    page.on('request', (request) => { void routeRenderAsset(request).catch(() => {}); });
    await page.setContent('<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><base href="https://www.universocc.com.br/"></head><body><div id="root"></div></body></html>');
    await page.addStyleTag({ content: css });
    await page.addScriptTag({ content: script });
    renderStage = 'composition';
    const encoded = await page.evaluate((source) => window.renderRaceCertificate(source), input);
    const pdf = Buffer.from(encoded, 'base64');
    if (pdf.length > 4_300_000 || pdf.subarray(0, 5).toString() !== '%PDF-') throw new Error('PDF');
    return pdf;
  } catch {
    throw Object.assign(new Error('Certificado indisponível.'), { renderStage });
  } finally {
    clearTimeout(deadline);
    if (context) await context.close().catch(() => {});
  }
}
