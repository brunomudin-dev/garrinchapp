import { todayStr, diffDays } from './schedule.js';
import { normalize } from './categories.js';

const day = (iso) => todayStr(new Date(iso));
const median = (a) => { const s = [...a].sort((x, y) => x - y); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// Aprende quanto dura cada produto e sugere a reposição
export function productHistory(st) {
  const pDate = new Map(st.purchases.map((p) => [p.id, p]));
  const byProd = new Map();
  for (const it of st.items) {
    if (!it.product_id) continue;
    const p = pDate.get(it.purchase_id);
    if (!p) continue;
    if (!byProd.has(it.product_id)) byProd.set(it.product_id, []);
    byProd.get(it.product_id).push({ date: day(p.purchased_at), store: p.store_name, unit_price: Number(it.unit_price), qty: Number(it.qty), total: Number(it.total), unit: it.unit, purchase_id: p.id });
  }
  for (const arr of byProd.values()) arr.sort((a, b) => (a.date < b.date ? 1 : -1));
  return byProd;
}

export const fmtQty = (q, unit) => {
  const u = (unit || 'UN').toLowerCase();
  const n = Number.isInteger(q) ? String(q) : q.toLocaleString('pt-BR', { maximumFractionDigits: 2 });
  return `${n} ${['un', 'und', 'pc'].includes(u) ? 'un' : u}`;
};

// Tipo do produto (nome genérico, sem marca/tamanho). Sem tipo, vale o próprio nome.
export const kindOf = (p) => (p?.kind || '').trim() || p?.name || '';
export const kindKey = (p) => normalize(kindOf(p));

// Tipos já usados, para escolher/combinar
export function kindList(st) {
  const m = new Map();
  for (const p of st.products) if (p.kind && p.kind.trim()) m.set(normalize(p.kind), p.kind.trim());
  return [...m.values()].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

// Chuta o tipo de um nome novo pelos tipos que já existem (o mais longo contido no nome)
export function guessKind(name, st) {
  const n = ' ' + normalize(name) + ' ';
  let best = null;
  for (const k of kindList(st)) {
    const nk = normalize(k);
    if (nk.length >= 3 && n.includes(' ' + nk + ' ') && (!best || nk.length > normalize(best).length)) best = k;
  }
  return best;
}

// Tamanho pela descrição (1L, 500ml, 400g, 1kg) → em litros ou quilos
export function sizeOf(name) {
  const m = normalize(name).match(/(\d+(?:[.,]\d+)?)\s*(ML|LT|L|KG|G)\b/);
  if (!m) return null;
  const v = Number(m[1].replace(',', '.'));
  if (!(v > 0)) return null;
  const u = m[2];
  if (u === 'ML') return { amt: v / 1000, base: 'L' };
  if (u === 'L' || u === 'LT') return { amt: v, base: 'L' };
  if (u === 'G') return { amt: v / 1000, base: 'kg' };
  return { amt: v, base: 'kg' };
}

/**
 * Sugestões de reposição, por TIPO de produto (marca, tamanho e modelo não importam):
 * comprar qualquer água de coco conta como reposição de "Água de coco".
 * tier 'now'  : já passou de ~85% do intervalo típico de compra (provavelmente acabando)
 * tier 'soon' : passou de ~60% (talvez precise)
 * Precisa de pelo menos 2 datas de compra do tipo e intervalo típico de 3 dias ou mais.
 * A quantidade é o que costumam levar por compra (mediana das últimas 5).
 */
export function suggestions(st, today) {
  const hist = productHistory(st);
  const byId = new Map(st.products.map((p) => [p.id, p]));
  const open = st.list.filter((l) => !l.checked);
  const listKeys = new Set();
  const listNames = [];
  for (const l of open) {
    const p = l.product_id && byId.get(l.product_id);
    if (p) listKeys.add(kindKey(p));
    const n = normalize(l.name);
    listKeys.add(n);
    listNames.push(' ' + n + ' ');
  }
  const inList = (k) => listKeys.has(k) || (k.length >= 4 && listNames.some((n) => n.includes(' ' + k + ' ')));

  const groups = new Map();
  for (const p of st.products) {
    const k = kindKey(p);
    if (!k) continue;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(p);
  }
  const out = [];
  for (const [k, ps] of groups) {
    if (ps.some((p) => p.ignore_suggest) || inList(k)) continue;
    const h = ps.flatMap((p) => (hist.get(p.id) || []).map((x) => ({ ...x, product: p })));
    if (!h.length) continue;
    h.sort((a, b) => (a.date < b.date ? 1 : -1));
    const byDate = new Map();
    for (const x of h) byDate.set(x.date, (byDate.get(x.date) || 0) + (x.qty || 1));
    const dates = [...byDate.keys()].sort();
    if (dates.length < 2) continue;
    const gaps = [];
    for (let i = 1; i < dates.length; i++) gaps.push(diffDays(dates[i], dates[i - 1]));
    const interval = gaps.length >= 3 ? median(gaps.slice(-6)) : gaps.reduce((a, b) => a + b, 0) / gaps.length;
    if (interval < 3) continue;
    const since = diffDays(today, dates[dates.length - 1]);
    const ratio = since / interval;
    const tier = ratio >= 0.85 ? 'now' : ratio >= 0.6 ? 'soon' : null;
    if (!tier) continue;
    const qty = Math.max(1, Math.round(median(dates.slice(-5).map((d) => byDate.get(d))) * 100) / 100);
    const last = h[0];
    const unit = last.unit;
    // marca mais em conta por litro/quilo (só quando há mais de um produto com preço comparável)
    let cheap = null;
    const priced = h.map((x) => ({ x, s: sizeOf(x.product.name) })).filter(({ x, s }) => s && x.unit_price > 0);
    if (new Set(priced.map(({ x }) => x.product.id)).size >= 2 && new Set(priced.map(({ s }) => s.base)).size === 1) {
      const bestP = new Map();
      for (const { x, s } of priced) { const per = x.unit_price / s.amt; const cur = bestP.get(x.product.id); if (!cur || per < cur.per) bestP.set(x.product.id, { per, product: x.product, store: x.store, base: s.base }); }
      const arr = [...bestP.values()].sort((a, b) => a.per - b.per);
      if (arr[1].per - arr[0].per > 0.009 && arr[0].product.id !== last.product.id) cheap = arr[0];
    }
    out.push({ key: k, kind: kindOf(last.product), product: last.product, members: ps, cheap, avg: Math.round(interval), since, ratio, tier, qty, unit, label: fmtQty(qty, unit), purchases: dates.length });
  }
  return out.sort((a, b) => b.ratio - a.ratio);
}
