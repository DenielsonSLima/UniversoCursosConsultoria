import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const override = process.env.PGLITE_MODULE_PATH;
const { PGlite } = await import(override ? pathToFileURL(resolve(override)).href : '@electric-sql/pglite');
const db = new PGlite();
const minute = 60_000, hour = 60 * minute, day = 24 * hour;
const start = Date.UTC(2026, 11, 12, 3); // meia-noite de Maceió
const localOffset = 3 * hour;
const measuredDay = date => Math.floor((date - localOffset) / day);
const localMidnight = '2026-12-12';
const cap = 25, concurrency = 4, spacingMs = 134, launchWindow = 26_000;
const outageStart = start + 12 * hour, outageEnd = outageStart + hour;

// PRNG determinístico usado só para fase inicial e latência artificial.
function uniform(a, b) {
  let h = Math.imul(a + 1, 2654435761) ^ Math.imul(b + 1, 1597334677);
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

function latency(a, slot) {
  const u = uniform(a, slot);
  // Quantis internos observados. Extremos 150 ms e 2 s são hipóteses do ensaio.
  if (u <= 0.5) return 150 + u * (358 - 150) / 0.5;
  if (u <= 0.95) return 358 + (u - 0.5) * (1036 - 358) / 0.45;
  return 1036 + (u - 0.95) * (2000 - 1036) / 0.05;
}

const group = days => days > 7 ? 'D8+' : days > 2 ? 'D3–7' : days >= -2 ? 'D±2' : 'atrasados';
const groups = ['D8+', 'D3–7', 'D±2', 'atrasados'];
const quantile = (sorted, q) => sorted[Math.max(0, Math.ceil(sorted.length * q) - 1)];
const round = n => Math.round(n * 100) / 100;
const summary = (millis, divisor) => {
  millis.sort((a, b) => a - b);
  return { p50: round(quantile(millis, 0.5) / divisor), p95: round(quantile(millis, 0.95) / divisor),
    max: round(millis.at(-1) / divisor) };
};

async function installHelper() {
  const migration = readFileSync(new URL('../migrations/20261212180730_banese_future_receivable_polling.sql', import.meta.url), 'utf8');
  const begin = migration.indexOf('create function internal_finance.banese_future_check_at(');
  const end = migration.indexOf('$function$;', begin);
  assert.ok(begin >= 0 && end > begin);
  await db.exec('create schema internal_finance');
  await db.exec(migration.slice(begin, end + '$function$;'.length));
}

async function makePortfolio() {
  // Totais das quatro faixas observadas. Datas dentro de cada faixa são sintéticas.
  return (await db.query(`select i, md5('bolepix-sintetico-' || i::text)::uuid id,
      (date '2026-12-12' + off)::text due, off
    from generate_series(1,642) as ids(i)
    cross join lateral (select case
      when i <= 523 then 8 + (i * 37) % 351
      when i <= 561 then 3 + (i - 524) % 5
      when i <= 574 then -2 + (i - 562) % 5
      else -3 - (i - 575) % 60 end off) as offsets
    order by i`)).rows;
}

async function nextScheduled(strategy, finished, portfolio, byId) {
  const future = [];
  for (const { title, at } of finished) {
    const daysLeft = title.off + measuredDay(start) - measuredDay(at);
    if (daysLeft > 2 && strategy === 'B') {
      future.push({ id: title.id, due: title.due, after_check: new Date(at).toISOString() });
    } else {
      const wait = daysLeft > 2 ? hour : daysLeft < -2 ? 6 * hour : 5 * minute;
      title.next = at + wait;
      // A também entra na cadência de D-2 nos primeiros cinco minutos do dia.
      if (strategy === 'A' && daysLeft === 3) {
        const boundary = start + (title.off - 2) * day + uniform(title.i, 3) * 5 * minute;
        title.next = Math.min(title.next, boundary);
      }
    }
  }
  if (!future.length) return;
  const { rows } = await db.query(`select item.id, extract(epoch from
      internal_finance.banese_future_check_at(item.id,item.due,item.after_check,false))*1000 as next_ms
    from jsonb_to_recordset($1::jsonb) as item(id uuid,due date,after_check timestamptz)`,
  [JSON.stringify(future)]);
  for (const { id, next_ms } of rows) portfolio[byId.get(id)].next = Number(next_ms);
}

async function simulate(template, strategy, withOutage) {
  const warmStart = start - 3 * day;
  const portfolio = template.map(title => {
    const daysAtStart = title.off + 3;
    const initialWindow = daysAtStart < -2 ? 6 * hour : daysAtStart <= 2 ? 5 * minute
      : strategy === 'B' && daysAtStart > 7 ? day : hour;
    return { ...title, next: warmStart + uniform(title.i, 0) * initialWindow, visits: [], count: 0 };
  });
  const byId = new Map(portfolio.map((title, index) => [title.id, index]));
  const admissionWait = [];
  const byBand = Object.fromEntries(groups.map(key => [key, 0]));
  let peak = 0, total = 0, recoveryBacklog = null, recoveryMs = null;
  let waitingAtRestart;
  for (let tick = warmStart; tick < start + 2 * day + 2 * hour; tick += minute) {
    if (withOutage && tick >= outageStart && tick < outageEnd) continue;
    const ready = portfolio.filter(title => title.next <= tick).sort((a, b) => a.next - b.next || a.i - b.i);
    if (withOutage && tick === outageEnd) {
      waitingAtRestart = new Set(ready.map(title => title.id));
      recoveryBacklog = waitingAtRestart.size;
    }
    if (!ready.length) continue;
    const lanes = Array(concurrency).fill(tick);
    const finished = [];
    for (const title of ready.slice(0, cap)) {
      const lane = lanes.indexOf(Math.min(...lanes));
      const launchedAt = Math.max(lanes[lane], tick + finished.length * spacingMs);
      if (launchedAt >= tick + launchWindow) break;
      const at = Math.round(launchedAt + latency(title.i, Math.round(tick / minute)));
      lanes[lane] = at;
      finished.push({ title, at });
      if (at >= start) title.visits.push(at);
      if (tick >= start && tick < start + day) {
        admissionWait.push(at - title.next);
        byBand[group(title.off)] += 1;
        title.count++;
        total++;
      }
    }
    if (tick >= start && tick < start + day) peak = Math.max(peak, finished.length);
    if (waitingAtRestart?.size) {
      let lastRecovered = 0;
      for (const { title, at } of finished) {
        if (waitingAtRestart.delete(title.id)) lastRecovered = Math.max(lastRecovered, at);
      }
      if (!waitingAtRestart.size) recoveryMs = lastRecovered - outageEnd;
    }
    await nextScheduled(strategy, finished, portfolio, byId);
  }
  // Pagamentos hipotéticos: cada título recebe uma amostra por quarto de hora
  // no dia medido; é tempo até a próxima leitura da API, sem simular baixa.
  const delay = Object.fromEntries(groups.map(key => [key, []]));
  for (const title of portfolio) {
    let next = 0;
    const phase = Math.round(uniform(title.i, 205) * 15 * minute);
    for (let time = start + phase; time < start + day; time += 15 * minute) {
      while (title.visits[next] < time) next++;
      assert.ok(Number.isFinite(title.visits[next]), 'horizonte insuficiente para medir detecção');
      delay[group(title.off)].push(title.visits[next] - time);
    }
  }
  return { strategy, withOutage, completed: total, estimatedSuccessfulGets: total * 2, simulatedRejectedGets: withOutage ? 1 : 0,
    checkedUnique: portfolio.filter(title => title.count > 0).length,
    byBand, peakPerMinute: peak, admissionLagMinutes: summary(admissionWait, minute),
    detectionMinutes: Object.fromEntries(groups.map(key => [key, summary(delay[key], minute)])),
    backlogAtRestart: recoveryBacklog, clearBacklogAfterMinutes: recoveryMs === null ? null : round(recoveryMs / minute) };
}

try {
  await installHelper();
  const input = await makePortfolio();
  assert.deepEqual(groups.map(key => input.filter(title => group(title.off) === key).length), [523, 38, 13, 68]);
  const results = [];
  for (const withOutage of [false, true]) {
    for (const strategy of ['A', 'B']) results.push(await simulate(input, strategy, withOutage));
  }
  const [a, b, a429, b429] = results;
  assert.ok(a.completed > b.completed && b.detectionMinutes['D3–7'].p95 < a.detectionMinutes['D3–7'].p95);
  assert.ok(results.every(r => r.peakPerMinute <= cap && r.checkedUnique === 642));
  assert.ok(a429.backlogAtRestart > b429.backlogAtRestart && b429.clearBacklogAfterMinutes < a429.clearBacklogAfterMinutes);
  console.log(JSON.stringify({ date: localMidnight, zone: 'America/Maceio',
    assumptions: { capTitlesPerMinute: cap, concurrency, launchWindowMs: launchWindow,
      twoGetsPerNativeApiTitle: true, queueOrder: 'mesma prioridade, primeiro agendado', simulated429Minutes: 60,
      registrationWrites: 0, warmupDays: 3 }, results }, null, 2));
} finally {
  await db.close();
}
