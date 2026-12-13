import { useState, useEffect, useMemo, useRef } from 'preact/hooks';
import { Sheet, Icon, Field, toast, Check, haptic, MenuBtn } from '../ui.jsx';
import { compress } from '../lib/image.js';
import { sb, callFn, brl, PAYMENTS, firstName } from '../data.js';
import { CATEGORY_META, CATEGORY_NAMES, guessCategory, productKey, normalize, prettyName } from '../lib/categories.js';
import { suggestions, productHistory, kindOf, kindKey, kindList, guessKind } from '../lib/suggest.js';
import { todayStr, fmtRel } from '../lib/schedule.js';
import { medStockDays } from '../actions.js';

const dayOf = (iso) => todayStr(new Date(iso));
const monthKey = (iso) => dayOf(iso).slice(0, 7);
const monthLabel = (k, opt = { month: 'short' }) => new Intl.DateTimeFormat('pt-BR', { ...opt, timeZone: 'UTC' }).format(new Date(k + '-15T12:00:00Z')).replace('.', '').replace(/^./, (c) => c.toUpperCase());

/* ---------------- Lançar notinha ---------------- */
function ScanSheet({ open, onClose, store, onDone }) {
  const [photos, setPhotos] = useState([]);
  const [payment, setPayment] = useState(localStorage.getItem('ga-pay') || PAYMENTS[0]);
  const [kind, setKind] = useState('foto');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const camInput = useRef();
  const galInput = useRef();
  useEffect(() => { if (open) { setPhotos([]); setErr(''); setBusy(false); } }, [open]);

  const add = async (e) => {
    const files = [...(e.target.files || [])];
    const out = [];
    for (const f of files) out.push(await compress(f));
    setPhotos((p) => [...p, ...out].slice(0, 4));
    e.target.value = '';
  };
  const send = async () => {
    setBusy(true); setErr('');
    try {
      localStorage.setItem('ga-pay', payment);
      const r = await callFn('receipt', { images: photos.map((p) => p.split(',')[1]), payment, source: kind });
      haptic();
      toast(r.duplicate ? 'Essa compra já estava lançada' : `🧾 ${r.items} itens lidos · ${brl(r.total)}`);
      await store.reload();
      onClose();
      onDone && onDone(r.purchase_id);
    } catch (e) {
      setErr(e.message);
    } finally { setBusy(false); }
  };

  return (
    <Sheet open={open} onClose={busy ? () => {} : onClose} title="Lançar compra">
      <div class="seg">
        <button class={kind === 'foto' ? 'on' : ''} onClick={() => setKind('foto')}>🧾 Notinha</button>
        <button class={kind === 'online' ? 'on' : ''} onClick={() => setKind('online')}>📦 Pedido online</button>
      </div>
      <p class="muted small" style={{ marginTop: 0 }}>
        {kind === 'foto'
          ? 'Tire uma foto da notinha esticada e bem iluminada, ou escolha uma imagem da galeria. Se for comprida, use 2 ou 3 fotos em partes.'
          : 'Mande um print da tela do pedido (Amazon, Mercado Livre...) ou do e-mail de confirmação, com os itens e preços aparecendo.'}
      </p>
      <input ref={camInput} type="file" accept="image/*" capture="environment" style={{ display: 'none' }} onChange={add} />
      <input ref={galInput} type="file" accept="image/*" multiple style={{ display: 'none' }} onChange={add} />
      {photos.length > 0 && <div class="photos">{photos.map((p, i) => <img key={i} src={p} onClick={() => setPhotos(photos.filter((_, j) => j !== i))} />)}</div>}
      <div class="row" style={{ marginBottom: 14 }}>
        {kind === 'foto' && <button class={photos.length ? 'btn ghost grow' : 'btn grow'} onClick={() => camInput.current.click()} disabled={busy || photos.length >= 4}>{Icon.camera} {photos.length ? 'Outra foto' : 'Tirar foto'}</button>}
        <button class={kind === 'foto' || photos.length ? 'btn ghost grow' : 'btn grow'} onClick={() => galInput.current.click()} disabled={busy || photos.length >= 4}>{Icon.photo} {kind === 'foto' ? 'Da galeria' : 'Escolher print'}</button>
      </div>
      <Field label="Pago com"><div class="chips" style={{ marginTop: 2 }}>{PAYMENTS.map((p) => <button key={p} class={'chip pick' + (payment === p ? ' on' : '')} onClick={() => setPayment(p)}>{p}</button>)}</div></Field>
      {err && <div class="err">{err}</div>}
      <button class="btn block" disabled={!photos.length || busy} onClick={send}>{busy ? <><span class="spin" /> Lendo a notinha...</> : 'Ler e salvar'}</button>
      <p class="muted small" style={{ textAlign: 'center' }}>Toque numa foto pra remover (até 4). A leitura leva uns 10 a 20 segundos e depois você confere os itens.</p>
    </Sheet>
  );
}

/* ---------------- Lançamento manual ---------------- */
const toNum = (v) => { const t = String(v ?? '').trim(); if (!t) return NaN; return Number(t.replace(/\./g, (m, i, str) => (str.includes(',') ? '' : '.')).replace(',', '.')); };
const r2 = (n) => Math.round(n * 100) / 100;
const fmtIn = (n) => (n == null || isNaN(n) ? '' : String(r2(n)).replace('.', ','));
const emptyRow = () => ({ k: Math.random().toString(36).slice(2), name: '', qty: '1', unit: '', pid: null });

function useProductIndex(st) {
  return useMemo(() => {
    const hist = productHistory(st);
    return st.products.map((p) => {
      const h = hist.get(p.id) || [];
      return { id: p.id, name: p.name, n: normalize(p.name), last: h[0] ? h[0].unit_price : null, lastStore: h[0]?.store, count: h.length };
    }).sort((a, b) => b.count - a.count);
  }, [st.products, st.items, st.purchases]);
}

function ItemRows({ rows, setRows, index }) {
  const [focus, setFocus] = useState(null);
  const upd = (k, patch) => setRows((rs) => rs.map((r) => (r.k === k ? { ...r, ...patch } : r)));
  const del = (k) => setRows((rs) => (rs.length > 1 ? rs.filter((r) => r.k !== k) : [emptyRow()]));
  const matchesFor = (r) => {
    const q = normalize(r.name);
    if (q.length < 2 || r.pid) return [];
    const words = q.split(' ').filter(Boolean);
    return index.filter((p) => words.every((w) => p.n.includes(w))).slice(0, 4);
  };
  return (
    <div class="mrows">
      {rows.map((r, i) => {
        const q = toNum(r.qty), u = toNum(r.unit);
        const line = q > 0 && u >= 0 ? r2(q * u) : null;
        const ms = focus === r.k ? matchesFor(r) : [];
        return (
          <div key={r.k} class="mrow">
            <div class="mrow-top">
              <span class="mrow-n">{i + 1}</span>
              <input class="grow" value={r.name} placeholder="Item (ex.: Leite integral 1L)" onFocus={() => setFocus(r.k)} onBlur={() => setTimeout(() => setFocus((f) => (f === r.k ? null : f)), 150)} onInput={(e) => upd(r.k, { name: e.target.value, pid: null })} />
              <button class="mrow-x" aria-label="Remover item" onClick={() => del(r.k)}>×</button>
            </div>
            {ms.length > 0 && <div class="mrow-sug">{ms.map((p) => (
              <button key={p.id} onMouseDown={(e) => e.preventDefault()} onClick={() => { upd(r.k, { name: p.name, pid: p.id, unit: r.unit || fmtIn(p.last) }); setFocus(null); }}>
                <span>{p.name}</span>{p.last != null && <span class="muted"> · {brl(p.last)}{p.lastStore ? ' no ' + p.lastStore : ''}</span>}
              </button>
            ))}</div>}
            <div class="mrow-nums">
              <label><span>Qtd</span><input inputMode="decimal" value={r.qty} onInput={(e) => upd(r.k, { qty: e.target.value })} /></label>
              <span class="mrow-op">×</span>
              <label><span>Valor unitário</span><input inputMode="decimal" value={r.unit} placeholder="0,00" onInput={(e) => upd(r.k, { unit: e.target.value })} /></label>
              <span class="mrow-op">=</span>
              <div class="mrow-tot"><span>Total</span><b>{line != null ? brl(line) : '—'}</b></div>
            </div>
          </div>
        );
      })}
      <button class="btn ghost block" onClick={() => setRows((rs) => [...rs, emptyRow()])}>+ Adicionar item</button>
    </div>
  );
}

function ManualSheet({ open, onClose, store }) {
  const [f, setF] = useState({});
  const [rows, setRows] = useState([emptyRow()]);
  const [busy, setBusy] = useState(false);
  const index = useProductIndex(store.st);
  useEffect(() => { if (open) { setF({ store: '', date: todayStr(), total: '', payment: localStorage.getItem('ga-pay') || PAYMENTS[0], source: 'manual' }); setRows([emptyRow()]); setBusy(false); } }, [open]);
  const set = (k, v) => setF((o) => ({ ...o, [k]: v }));
  const filled = rows.filter((r) => r.name.trim());
  const lines = filled.map((r) => { const q = toNum(r.qty), u = toNum(r.unit); return { ...r, q: q > 0 ? q : 1, u: u >= 0 ? u : null }; });
  const sum = r2(lines.reduce((a, l) => a + (l.u != null ? l.q * l.u : 0), 0));
  const missing = lines.filter((l) => l.u == null).length;
  const total = toNum(f.total);
  const hasTotal = total > 0;
  const diff = hasTotal && sum > 0 ? r2(total - sum) : 0;
  const save = async () => {
    const finalTotal = hasTotal ? total : sum;
    if (!(finalTotal > 0)) return toast('Informe o total pago ou o valor dos itens');
    setBusy(true);
    const { data: p, error } = await sb.from('purchases').insert({ store_name: f.store.trim() || null, purchased_at: f.date + 'T12:00:00-03:00', total: finalTotal, payment: f.payment, source: f.source }).select().single();
    if (error) { setBusy(false); return toast('Erro: ' + error.message); }
    localStorage.setItem('ga-pay', f.payment);
    if (lines.length) {
      const keys = lines.map((l) => productKey(l.name));
      const need = [...new Set(keys.filter((k, i) => !lines[i].pid))];
      const map = new Map();
      if (need.length) {
        const { data: ex } = await sb.from('products').select('id,key').in('key', need);
        (ex || []).forEach((x) => map.set(x.key, x.id));
        const create = need.filter((k) => !map.has(k)).map((k) => { const n = lines[keys.indexOf(k)].name.trim(); return { key: k, name: prettyName(n), category: guessCategory(n), kind: guessKind(n, store.st) }; });
        if (create.length) { const { data: c } = await sb.from('products').insert(create).select('id,key'); (c || []).forEach((x) => map.set(x.key, x.id)); }
      }
      const { error: e2 } = await sb.from('purchase_items').insert(lines.map((l, i) => ({ purchase_id: p.id, product_id: l.pid || map.get(keys[i]), raw_name: l.name.trim(), qty: l.q, unit_price: l.u, total: l.u != null ? r2(l.q * l.u) : null })));
      if (e2) toast('Compra salva, mas houve erro nos itens: ' + e2.message);
    }
    haptic(); toast(`Compra lançada · ${brl(finalTotal)}`); onClose(); store.reload();
  };
  return (
    <Sheet open={open} onClose={busy ? () => {} : onClose} title="Lançar à mão">
      <Field label="Onde"><input value={f.store} onInput={(e) => set('store', e.target.value)} placeholder="Verdemar, Amazon, farmácia..." /></Field>
      <Field label="Data"><input type="date" value={f.date} onInput={(e) => set('date', e.target.value)} /></Field>
      <Field label="Tipo">
        <div class="seg" style={{ margin: 0 }}><button class={f.source === 'manual' ? 'on' : ''} onClick={() => set('source', 'manual')}>Loja física</button><button class={f.source === 'online' ? 'on' : ''} onClick={() => set('source', 'online')}>Online</button></div>
      </Field>
      <Field label="Pago com"><div class="chips">{PAYMENTS.map((p) => <button key={p} class={'chip pick' + (f.payment === p ? ' on' : '')} onClick={() => set('payment', p)}>{p}</button>)}</div></Field>
      <Field label="Total pago (R$)"><input class="total-in" inputMode="decimal" value={f.total} onInput={(e) => set('total', e.target.value)} placeholder={sum > 0 ? fmtIn(sum) + ' (soma dos itens)' : '0,00'} /></Field>
      <div class="flabel">Itens <span class="muted">(opcional)</span></div>
      <ItemRows rows={rows} setRows={setRows} index={index} />
      {lines.length > 0 && (
        <div class="mcheck">
          <div><span>Soma dos itens</span><b>{brl(sum)}</b></div>
          <div><span>Total pago</span><b>{hasTotal ? brl(total) : <span class="muted">vai usar a soma</span>}</b></div>
          {hasTotal && sum > 0 && <div class={Math.abs(diff) < 0.01 ? 'ok' : 'warn'}><span>Diferença</span><b>{Math.abs(diff) < 0.01 ? 'Bateu ✓' : (diff > 0 ? '+' : '−') + brl(Math.abs(diff))}</b></div>}
          {hasTotal && sum > 0 && Math.abs(diff) >= 0.01 && <p class="muted small">{diff < 0 ? 'Pagou menos que a soma: pode ser desconto.' : 'Pagou mais que a soma: pode ser frete, taxa ou item faltando.'} Você pode deixar assim ou <button class="linkbtn" onClick={() => set('total', fmtIn(sum))}>usar a soma como total</button>.</p>}
          {missing > 0 && <p class="muted small">{missing === 1 ? '1 item está' : missing + ' itens estão'} sem valor e não entram na soma.</p>}
        </div>
      )}
      <button class="btn block" style={{ marginTop: 14 }} disabled={busy} onClick={save}>{busy ? <><span class="spin" /> Salvando...</> : 'Salvar compra'}</button>
    </Sheet>
  );
}

/* ---------------- Detalhe de compra ---------------- */
function ItemSheet({ item, product, onClose, store, openProduct }) {
  const [qty, setQty] = useState(fmtIn(Number(item.qty ?? 1)) || '1');
  const [unit, setUnit] = useState(item.unit_price != null ? String(+Number(item.unit_price).toFixed(2)).replace('.', ',') : '');
  const [total, setTotal] = useState(item.total != null ? fmtIn(Number(item.total)) : '');
  const onQty = (v) => { setQty(v); const q = toNum(v), u = toNum(unit); if (q > 0 && u >= 0) setTotal(fmtIn(q * u)); };
  const onUnit = (v) => { setUnit(v); const q = toNum(qty), u = toNum(v); if (q > 0 && u >= 0) setTotal(fmtIn(q * u)); };
  const onTotal = (v) => { setTotal(v); const q = toNum(qty), t = toNum(v); if (q > 0 && t >= 0) setUnit(String(+(t / q).toFixed(2)).replace('.', ',')); };
  const save = async () => {
    const q = toNum(qty), t = toNum(total);
    if (!(q > 0) || !(t >= 0)) return toast('Confira a quantidade e o valor');
    const { error } = await sb.from('purchase_items').update({ qty: q, total: r2(t), unit_price: +(t / q).toFixed(4) }).eq('id', item.id);
    if (error) return toast('Erro: ' + error.message);
    onClose(); store.reload();
  };
  const remove = async () => {
    if (!confirm('Remover esse item da compra?')) return;
    await sb.from('purchase_items').delete().eq('id', item.id);
    onClose(); store.reload();
  };
  return (
    <Sheet open onClose={onClose} title={product?.name || item.raw_name}>
      <p class="muted small" style={{ marginTop: 0 }}>Como saiu na nota: {item.raw_name}</p>
      <div class="row2">
        <Field label={`Quantidade${item.unit ? ' (' + item.unit.toLowerCase() + ')' : ''}`}><input inputMode="decimal" value={qty} onInput={(e) => onQty(e.target.value)} /></Field>
        <Field label="Valor unitário (R$)"><input inputMode="decimal" value={unit} onInput={(e) => onUnit(e.target.value)} /></Field>
      </div>
      <Field label="Total do item (R$)"><input inputMode="decimal" value={total} onInput={(e) => onTotal(e.target.value)} /></Field>
      <p class="muted small" style={{ marginTop: -4 }}>O total pago na compra não muda sozinho. Se a soma dos itens ficar diferente, a compra mostra a diferença.</p>
      <button class="btn block" onClick={save}>Salvar item</button>
      {product && <button class="btn ghost block" style={{ marginTop: 10 }} onClick={() => { onClose(); openProduct(product.id); }}>Corrigir nome e categoria do produto</button>}
      <button class="btn danger block" style={{ marginTop: 10 }} onClick={remove}>Remover item</button>
    </Sheet>
  );
}

function PurchaseSheet({ id, review, onClose, store, openProduct }) {
  const { st, reload } = store;
  const [editItem, setEditItem] = useState(null);
  const p = st.purchases.find((x) => x.id === id);
  const items = st.items.filter((i) => i.purchase_id === id);
  const prod = new Map(st.products.map((x) => [x.id, x]));
  if (!id || !p) return null;
  const setPay = async (pay) => { await sb.from('purchases').update({ payment: pay }).eq('id', id); reload(); };
  const del = async () => { if (!confirm('Apagar essa compra e os itens dela?')) return; await sb.from('purchases').delete().eq('id', id); onClose(); reload(); };
  const sum = r2(items.reduce((a, i) => a + Number(i.total || 0), 0));
  const gap = r2(Number(p.total || 0) - sum);
  const useSum = async () => { await sb.from('purchases').update({ total: sum }).eq('id', id); toast('Total atualizado para ' + brl(sum)); reload(); };
  const editTotal = async () => { const v = prompt('Total pago (R$)', fmtIn(Number(p.total))); if (v == null) return; const t = toNum(v); if (!(t > 0)) return toast('Valor inválido'); await sb.from('purchases').update({ total: r2(t) }).eq('id', id); reload(); };
  return (
    <Sheet open onClose={onClose} title={p.store_name || 'Compra'}>
      {review && <div class="ok-msg">🧐 Confira os itens que a IA leu. Toque num item para corrigir quantidade, valor ou nome.</div>}
      <div class="row" style={{ marginBottom: 10 }}>
        <div class="grow"><button class="big linkplain" onClick={editTotal} title="Editar total">{brl(p.total)} <span class="muted small">✎</span></button><div class="muted small">{new Date(p.purchased_at).toLocaleString('pt-BR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Sao_Paulo' })} · {items.length} itens</div></div>
      </div>
      {items.length > 0 && Math.abs(gap) >= 0.01 && (
        <div class="mcheck" style={{ marginBottom: 12 }}>
          <div><span>Soma dos itens</span><b>{brl(sum)}</b></div>
          <div><span>Total pago</span><b>{brl(p.total)}</b></div>
          <div class="warn"><span>Diferença</span><b>{(gap > 0 ? '+' : '−') + brl(Math.abs(gap))}</b></div>
          <p class="muted small">Pode ser desconto, frete ou um item mal lido. <button class="linkbtn" onClick={useSum}>Usar a soma como total</button></p>
        </div>
      )}
      <div class="chips" style={{ marginBottom: 14 }}>{PAYMENTS.map((x) => <button key={x} class={'chip pick' + (p.payment === x ? ' on' : '')} onClick={() => setPay(x)}>{x}</button>)}</div>
      <div class="card">
        <table class="t"><tbody>
          {items.map((i) => {
            const pr = prod.get(i.product_id);
            const meta = CATEGORY_META[pr?.category || 'Outros'];
            return (
              <tr key={i.id} onClick={() => setEditItem(i)}>
                <td style={{ width: 26 }}>{meta?.emoji}</td>
                <td><div style={{ fontWeight: 600 }}>{pr?.name || i.raw_name}</div><div class="muted small">{Number(i.qty).toLocaleString('pt-BR')} {i.unit || ''} × {brl(i.unit_price)}</div></td>
                <td class="r">{brl(i.total)}</td>
              </tr>
            );
          })}
        </tbody></table>
      </div>
      {review && <button class="btn block" style={{ marginTop: 14 }} onClick={onClose}>Está tudo certo</button>}
      <button class="btn danger block" style={{ marginTop: 10 }} onClick={del}>Apagar compra</button>
      {editItem && <ItemSheet item={editItem} product={prod.get(editItem.product_id)} store={store} onClose={() => setEditItem(null)} openProduct={openProduct} />}
    </Sheet>
  );
}

/* ---------------- Produto: histórico de preço ---------------- */
function ProductSheet({ id, onClose, store }) {
  const { st, reload } = store;
  const p = st.products.find((x) => x.id === id);
  const hist = useMemo(() => (id ? productHistory(st).get(id) || [] : []), [id, st]);
  if (!id || !p) return null;
  const prices = hist.map((h) => h.unit_price).filter((x) => x > 0);
  const min = Math.min(...prices), max = Math.max(...prices), avg = prices.reduce((a, b) => a + b, 0) / (prices.length || 1);
  const best = hist.find((h) => h.unit_price === min);
  const upd = async (row) => { await sb.from('products').update(row).eq('id', id); reload(); };
  const kind = kindOf(p);
  const same = st.products.filter((x) => x.id !== p.id && kindKey(x) === kindKey(p));
  const kinds = kindList(st);
  const saveKind = (v) => { const t = v.trim(); if (t === (p.kind || '')) return; upd({ kind: t || null }); };
  // "não sugerir" vale para o tipo todo
  const setIgnore = async (v) => { await sb.from('products').update({ ignore_suggest: v }).in('id', [p.id, ...same.map((x) => x.id)]); reload(); };
  const addList = async () => { await sb.from('shopping_list').insert({ name: kind, product_id: p.id }); toast('Adicionado à lista'); reload(); };
  return (
    <Sheet open onClose={onClose} title={p.name}>
      {prices.length > 0 && (
        <div class="row" style={{ gap: 8, marginBottom: 14 }}>
          <div class="card grow" style={{ padding: 12 }}><div class="muted small">Último</div><b>{brl(hist[0].unit_price)}</b></div>
          <div class="card grow" style={{ padding: 12 }}><div class="muted small">Menor</div><b style={{ color: 'var(--green)' }}>{brl(min)}</b></div>
          <div class="card grow" style={{ padding: 12 }}><div class="muted small">Média</div><b>{brl(avg)}</b></div>
        </div>
      )}
      {best && prices.length > 1 && max > min && <p class="small" style={{ marginTop: 0 }}>💡 Mais barato em <b>{best.store || 'loja sem nome'}</b> ({fmtRel(best.date, todayStr())}).</p>}
      <div class="card" style={{ marginBottom: 14 }}>
        <table class="t"><tbody>
          {hist.map((h, i) => <tr key={i}><td>{h.date.slice(8)}/{h.date.slice(5, 7)}/{h.date.slice(2, 4)}</td><td class="muted">{h.store || '—'}</td><td class="r">{Number(h.qty).toLocaleString('pt-BR')} {h.unit || ''}</td><td class="r"><b>{brl(h.unit_price)}</b></td></tr>)}
        </tbody></table>
      </div>
      <Field label="Nome"><input value={p.name} onChange={(e) => upd({ name: e.target.value })} /></Field>
      <Field label="Categoria"><select value={p.category} onChange={(e) => upd({ category: e.target.value })}>{CATEGORY_NAMES.map((c) => <option key={c} value={c}>{CATEGORY_META[c].emoji} {c}</option>)}</select></Field>
      <Field label="Tipo (o que vai na lista)">
        <input key={p.id + (p.kind || '')} defaultValue={p.kind || ''} placeholder={p.name} list="kinds-dl" onChange={(e) => saveKind(e.target.value)} />
        <datalist id="kinds-dl">{kinds.map((k) => <option key={k} value={k} />)}</datalist>
      </Field>
      <p class="muted small" style={{ margin: '-4px 4px 12px' }}>
        Marca e tamanho não importam: qualquer compra do mesmo tipo conta como reposição.
        {same.length > 0 && <> Também é <b>{kind}</b>: {same.map((x) => x.name).join(', ')}.</>}
      </p>
      <label class="row" style={{ margin: '6px 4px 16px' }}><input type="checkbox" style={{ width: 22, height: 22 }} checked={p.ignore_suggest} onChange={(e) => setIgnore(e.target.checked)} /><span>Não sugerir {kind} na lista de compras</span></label>
      <button class="btn block" onClick={addList}>{Icon.plus} Adicionar à lista</button>
    </Sheet>
  );
}

/* ---------------- Lista de compras ---------------- */
function SuggestRow({ s, onAdd, openProduct }) {
  return (
    <div class="row">
      <button class="grow" style={{ textAlign: 'left' }} onClick={() => openProduct(s.product.id)}>
        <b>{CATEGORY_META[s.product.category]?.emoji} {s.kind}</b>
        <div class="muted small">Costuma durar ~{s.avg} dias · última compra há {s.since}{s.since === 1 ? ' dia' : ' dias'}</div>
        {s.kind !== s.product.name && <div class="muted small">Última: {s.product.name}</div>}
        {s.cheap && <div class="small" style={{ color: 'var(--green)' }}>💡 Mais em conta: {s.cheap.product.name} ({brl(s.cheap.per)}/{s.cheap.base}{s.cheap.store ? ' no ' + s.cheap.store : ''})</div>}
      </button>
      <span class="pill">{s.label}</span>
      <button class="iconbtn" onClick={() => onAdd(s)} aria-label="Adicionar à lista">{Icon.plus}</button>
    </div>
  );
}

function Lista({ store, today, openProduct }) {
  const { st, reload, setSt } = store;
  const [txt, setTxt] = useState('');
  const all = suggestions(st, today);
  const now = all.filter((s) => s.tier === 'now');
  const soon = all.filter((s) => s.tier === 'soon');
  const lowMeds = st.meds.filter((m) => m.active && medStockDays(m) != null && medStockDays(m) <= (m.low_days || 5) && !st.list.some((l) => !l.checked && l.name.toLowerCase() === m.name.toLowerCase()));
  const open = st.list.filter((l) => !l.checked);
  const done = st.list.filter((l) => l.checked);
  const prodMap = new Map(st.products.map((p) => [p.id, p]));
  const hist = useMemo(() => productHistory(st), [st.items, st.purchases]);
  const byName = useMemo(() => new Map(st.products.map((p) => [p.name.toLowerCase(), p.id])), [st.products]);
  // item digitado à mão ("água de coco") → produto mais recente desse tipo
  const byKind = useMemo(() => {
    const m = new Map();
    for (const p of st.products) { const h = hist.get(p.id); if (!h || !h.length) continue; const k = kindKey(p); const cur = m.get(k); if (!cur || h[0].date > cur.d) m.set(k, { id: p.id, d: h[0].date }); }
    return m;
  }, [st.products, hist]);
  const priceOf = (l) => {
    const pid = l.product_id || byName.get(l.name.toLowerCase()) || byKind.get(normalize(l.name))?.id;
    const h = pid && hist.get(pid);
    if (!h || !h.length || !(h[0].unit_price > 0)) return null;
    const last = h[0];
    const prev = h.find((x, i) => i > 0 && x.unit_price > 0);
    const min = h.reduce((m, x) => (x.unit_price > 0 && x.unit_price < m.unit_price ? x : m), last);
    return { last, prev, min, pid };
  };
  const estimate = open.reduce((a, l) => { const p = priceOf(l); return a + (p ? p.last.total || p.last.unit_price : 0); }, 0);
  const matches = txt.length >= 2 ? st.products.filter((p) => p.name.toLowerCase().includes(txt.toLowerCase())).slice(0, 5) : [];

  const add = async (name, product_id = null, source = 'manual', note = null) => {
    if (!name.trim()) return;
    setTxt('');
    const { error } = await sb.from('shopping_list').insert({ name: name.trim(), product_id, source, note });
    if (error) toast('Erro: ' + error.message);
    reload();
  };
  const toggle = async (l) => {
    haptic();
    setSt({ ...st, list: st.list.map((x) => (x.id === l.id ? { ...x, checked: !x.checked } : x)) });
    await sb.from('shopping_list').update({ checked: !l.checked }).eq('id', l.id);
    reload();
  };
  const clear = async () => { await sb.from('shopping_list').delete().in('id', done.map((d) => d.id)); reload(); };
  const addAll = async () => {
    const rows = [...now.map((s) => ({ name: s.kind, product_id: s.product.id, source: 'sugestao', note: s.label })), ...lowMeds.map((m) => ({ name: m.name, source: 'estoque' }))];
    await sb.from('shopping_list').insert(rows);
    toast(`${rows.length} ${rows.length === 1 ? 'item adicionado' : 'itens adicionados'}`);
    reload();
  };

  // agrupa por categoria pra facilitar no corredor
  const groups = {};
  for (const l of open) {
    const cat = (l.product_id && prodMap.get(l.product_id)?.category) || guessCategory(l.name);
    (groups[cat] = groups[cat] || []).push(l);
  }
  const share = async () => {
    const lines = Object.entries(groups).map(([cat, ls]) => `${CATEGORY_META[cat]?.emoji || ''} ${cat}\n` + ls.map((l) => `• ${l.name}${l.note ? ' (' + l.note + ')' : ''}`).join('\n'));
    const text = 'Lista de compras 🛒\n\n' + lines.join('\n\n');
    if (navigator.share) navigator.share({ text }).catch(() => {});
    else { try { await navigator.clipboard.writeText(text); toast('Lista copiada'); } catch { toast('Não consegui copiar'); } }
  };
  const learned = new Set(st.purchases.map((p) => p.id)).size;

  return (
    <div>
      <form class="list-add" onSubmit={(e) => { e.preventDefault(); add(txt); }}>
        <input value={txt} onInput={(e) => setTxt(e.target.value)} placeholder="Adicionar item..." enterkeyhint="done" />
        <button class="btn" type="submit">{Icon.plus}</button>
      </form>
      {matches.length > 0 && <div class="chips" style={{ marginTop: -4, marginBottom: 12 }}>{matches.map((p) => <button key={p.id} class="chip" onClick={() => add(p.name, p.id)}>{CATEGORY_META[p.category]?.emoji} {p.name}</button>)}</div>}

      <div class="card row" style={{ background: 'var(--accent-soft)', boxShadow: 'none', marginBottom: 14 }}>
        <span style={{ fontSize: 22 }}>🐱</span>
        <span class="small grow" style={{ color: 'var(--accent-ink)' }}>
          {learned < 3 ? 'Ainda aprendendo o que vocês compram. Com umas 3 notinhas eu começo a sugerir o que está acabando.' : `Sugestões baseadas em ${learned} compras. Quanto mais notinhas, mais certeiro eu fico.`}
        </span>
      </div>

      {open.length === 0 && <div class="card empty"><img src={import.meta.env.BASE_URL + 'icon-192.png'} alt="" /><div>Lista vazia. Adicione itens ou use as sugestões abaixo.</div></div>}
      {Object.entries(groups).map(([cat, ls]) => (
        <div key={cat} style={{ marginBottom: 12 }}>
          <div class="muted small" style={{ fontWeight: 700, margin: '0 0 6px 4px' }}>{CATEGORY_META[cat]?.emoji} {cat}</div>
          <div class="stack">
            {ls.map((l) => (
              <button key={l.id} class="item" style={{ width: '100%', textAlign: 'left', padding: '10px 14px' }} onClick={() => toggle(l)}>
                <Check on={false} />
                <span class="grow" style={{ minWidth: 0 }}>
                  <span class="name" style={{ display: 'block' }}>{l.name}</span>
                  {(() => {
                    const pr = priceOf(l);
                    if (!pr) return null;
                    const d = pr.prev ? pr.last.unit_price - pr.prev.unit_price : 0;
                    return (
                      <span class="price-hint">
                        últ. {brl(pr.last.unit_price)}{pr.last.store ? ` · ${pr.last.store}` : ''}
                        {d > 0.009 && <span class="up"> ▲ {brl(d)}</span>}
                        {d < -0.009 && <span class="down"> ▼ {brl(-d)}</span>}
                        {pr.min.unit_price < pr.last.unit_price - 0.009 && pr.min.store && pr.min.store !== pr.last.store && <> · menor {brl(pr.min.unit_price)} no {pr.min.store}</>}
                      </span>
                    );
                  })()}
                </span>
                {l.note && <span class="pill">{l.note}</span>}
                {l.source !== 'manual' && <span class="pill due">{l.source === 'estoque' ? 'estoque' : 'sugestão'}</span>}
              </button>
            ))}
          </div>
        </div>
      ))}
      {open.length > 0 && estimate > 0 && <p class="muted small" style={{ margin: '0 4px 10px' }}>Estimativa pelos últimos preços: <b style={{ color: 'var(--ink)' }}>{brl(estimate)}</b> (só itens com histórico)</p>}
      {open.length > 0 && <button class="btn ghost block" style={{ marginBottom: 6 }} onClick={share}>{Icon.share} Compartilhar lista</button>}

      {(now.length > 0 || lowMeds.length > 0) && (
        <>
          <div class="section"><h2>Provavelmente acabando</h2>{now.length + lowMeds.length > 1 && <button class="link" onClick={addAll}>Montar lista ({now.length + lowMeds.length})</button>}</div>
          <div class="suggest stack">
            {lowMeds.map((m) => (
              <div key={m.id} class="row"><span class="grow"><b>💊 {m.name}</b><div class="muted small">Estoque acaba em ~{medStockDays(m)} dias</div></span><button class="iconbtn" onClick={() => add(m.name, null, 'estoque')}>{Icon.plus}</button></div>
            ))}
            {now.slice(0, 15).map((s) => <SuggestRow key={s.key} s={s} openProduct={openProduct} onAdd={() => add(s.kind, s.product.id, 'sugestao', s.label)} />)}
          </div>
        </>
      )}
      {soon.length > 0 && (
        <>
          <div class="section"><h2>Talvez precise</h2><span class="muted small">{soon.length}</span></div>
          <div class="suggest stack">
            {soon.slice(0, 10).map((s) => <SuggestRow key={s.key} s={s} openProduct={openProduct} onAdd={() => add(s.kind, s.product.id, 'sugestao', s.label)} />)}
          </div>
        </>
      )}

      {done.length > 0 && (
        <>
          <div class="section"><h2>No carrinho</h2><button class="link" onClick={clear}>Limpar</button></div>
          <div class="stack">{done.map((l) => <button key={l.id} class="item done" style={{ width: '100%', textAlign: 'left', padding: '10px 14px' }} onClick={() => toggle(l)}><Check on /><span class="grow name">{l.name}</span>{l.note && <span class="pill">{l.note}</span>}</button>)}</div>
        </>
      )}
    </div>
  );
}

/* ---------------- Compras ---------------- */
function Compras({ store, openPurchase, setScan, setManual }) {
  const { st } = store;
  const byMonth = {};
  for (const p of st.purchases) (byMonth[monthKey(p.purchased_at)] = byMonth[monthKey(p.purchased_at)] || []).push(p);
  const count = new Map();
  for (const i of st.items) count.set(i.purchase_id, (count.get(i.purchase_id) || 0) + 1);
  return (
    <div>
      <div class="row" style={{ marginBottom: 14 }}>
        <button class="btn grow" onClick={() => setScan(true)}>{Icon.camera} Lançar notinha</button>
        <button class="btn ghost" onClick={() => setManual(true)}>À mão</button>
      </div>
      {st.purchases.length === 0 && <div class="card empty"><img src={import.meta.env.BASE_URL + 'icon-192.png'} alt="" /><div>Nenhuma compra ainda.<br />Tire foto da próxima notinha do mercado!</div></div>}
      {Object.entries(byMonth).map(([m, ps]) => (
        <div key={m}>
          <div class="section"><h2>{monthLabel(m, { month: 'long', year: 'numeric' })}</h2><span class="muted small">{brl(ps.reduce((a, p) => a + Number(p.total || 0), 0))}</span></div>
          <div class="stack">
            {ps.map((p) => (
              <button key={p.id} class="item" style={{ width: '100%', textAlign: 'left' }} onClick={() => openPurchase(p.id)}>
                <span class="ic">{p.source === 'online' ? '📦' : '🧾'}</span>
                <span class="grow"><div class="name ellipsis">{p.store_name || 'Compra'}</div><div class="meta">{dayOf(p.purchased_at).slice(8)}/{dayOf(p.purchased_at).slice(5, 7)} · {count.get(p.id) || 0} itens{p.payment ? ' · ' + p.payment : ''}</div></span>
                <b>{brl(p.total)}</b>
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/* ---------------- Gastos ---------------- */
function Gastos({ store, openProduct }) {
  const { st } = store;
  const months = [];
  const now = todayStr().slice(0, 7);
  for (let i = 5; i >= 0; i--) { const d = new Date(now + '-15T12:00:00Z'); d.setUTCMonth(d.getUTCMonth() - i); months.push(d.toISOString().slice(0, 7)); }
  const [sel, setSel] = useState(now);
  const [q, setQ] = useState('');
  const tot = (m) => st.purchases.filter((p) => monthKey(p.purchased_at) === m).reduce((a, p) => a + Number(p.total || 0), 0);
  const totals = months.map(tot);
  const maxT = Math.max(...totals, 1);
  const ps = st.purchases.filter((p) => monthKey(p.purchased_at) === sel);
  const psIds = new Set(ps.map((p) => p.id));
  const prod = new Map(st.products.map((p) => [p.id, p]));
  const cat = {}, top = {};
  for (const i of st.items) {
    if (!psIds.has(i.purchase_id)) continue;
    const p = prod.get(i.product_id);
    const c = p?.category || 'Outros';
    cat[c] = (cat[c] || 0) + Number(i.total || 0);
    const k = p?.id || i.raw_name;
    top[k] = top[k] || { name: p?.name || i.raw_name, id: p?.id, v: 0 };
    top[k].v += Number(i.total || 0);
  }
  const itemSum = Object.values(cat).reduce((a, b) => a + b, 0);
  const selTotal = tot(sel);
  if (selTotal - itemSum > 1) cat['Sem detalhe'] = selTotal - itemSum;
  const cats = Object.entries(cat).sort((a, b) => b[1] - a[1]);
  const pay = {}, stores = {};
  for (const p of ps) { pay[p.payment || 'Não informado'] = (pay[p.payment || 'Não informado'] || 0) + Number(p.total || 0); stores[p.store_name || 'Sem nome'] = (stores[p.store_name || 'Sem nome'] || 0) + Number(p.total || 0); }
  const prevIdx = months.indexOf(sel) - 1;
  const diff = prevIdx >= 0 && totals[prevIdx] > 0 ? (selTotal - totals[prevIdx]) / totals[prevIdx] : null;
  const found = q.length >= 2 ? st.products.filter((p) => p.name.toLowerCase().includes(q.toLowerCase())).slice(0, 8) : [];

  const HBars = ({ data, color }) => {
    const mx = Math.max(...data.map((d) => d[1]), 1);
    return data.map(([k, v]) => (
      <div class="hbar" key={k}>
        <div class="l"><span>{CATEGORY_META[k]?.emoji || ''} {k}</span><b>{brl(v)}</b></div>
        <div class="track"><i style={{ width: (v / mx) * 100 + '%', background: CATEGORY_META[k]?.color || color || 'var(--accent)' }} /></div>
      </div>
    ));
  };

  return (
    <div>
      <div class="card">
        <div class="muted small">{monthLabel(sel, { month: 'long', year: 'numeric' })}</div>
        <div class="row"><div class="big grow">{brl(selTotal)}</div>{diff != null && <span class={'pill ' + (diff > 0 ? 'late' : 'ok')}>{diff > 0 ? '▲' : '▼'} {Math.abs(diff * 100).toFixed(0)}% vs mês anterior</span>}</div>
        <div class="bars">
          {months.map((m, i) => <button key={m} class={'b' + (m === sel ? ' on' : '')} onClick={() => setSel(m)}><i style={{ height: (totals[i] / maxT) * 100 + '%' }} /><span>{monthLabel(m)}</span></button>)}
        </div>
      </div>

      <div class="section"><h2>Por categoria</h2></div>
      <div class="card">{cats.length ? <HBars data={cats} /> : <p class="muted small">Sem compras nesse mês.</p>}</div>

      <div class="section"><h2>Por cartão</h2></div>
      <div class="card">{Object.keys(pay).length ? <HBars data={Object.entries(pay).sort((a, b) => b[1] - a[1])} color="var(--violet)" /> : <p class="muted small">—</p>}</div>

      <div class="section"><h2>Por loja</h2></div>
      <div class="card">{Object.keys(stores).length ? <HBars data={Object.entries(stores).sort((a, b) => b[1] - a[1]).slice(0, 6)} color="var(--green)" /> : <p class="muted small">—</p>}</div>

      <div class="section"><h2>Onde mais gastaram</h2></div>
      <div class="card">
        <table class="t"><tbody>
          {Object.values(top).sort((a, b) => b.v - a.v).slice(0, 10).map((t, i) => <tr key={i} onClick={() => t.id && openProduct(t.id)}><td class="muted" style={{ width: 22 }}>{i + 1}</td><td>{t.name}</td><td class="r"><b>{brl(t.v)}</b></td></tr>)}
        </tbody></table>
        {!Object.keys(top).length && <p class="muted small">Os itens aparecem aqui quando você lança notinhas.</p>}
      </div>

      <div class="section"><h2>Comparar preços</h2></div>
      <input value={q} onInput={(e) => setQ(e.target.value)} placeholder="Buscar produto (ex.: café, detergente)" />
      <div class="stack" style={{ marginTop: 10 }}>
        {found.map((p) => <button key={p.id} class="item" style={{ width: '100%', textAlign: 'left', padding: '10px 14px' }} onClick={() => openProduct(p.id)}><span>{CATEGORY_META[p.category]?.emoji}</span><span class="grow name">{p.name}</span>{Icon.chev}</button>)}
      </div>
    </div>
  );
}

export function Mercado({ store, today, intent, clearIntent }) {
  const [tab, setTab] = useState('lista');
  const [scan, setScan] = useState(false);
  const [manual, setManual] = useState(false);
  const [purchase, setPurchase] = useState(null);
  const [product, setProduct] = useState(null);
  useEffect(() => {
    if (intent === 'scan') { setTab('compras'); setScan(true); clearIntent(); }
    else if (intent === 'compras' || intent === 'gastos') { setTab(intent); clearIntent(); }
  }, [intent]);

  return (
    <div>
      <div class="top"><div class="t"><h1>Mercado</h1><div class="sub">Lista, compras e gastos</div></div><button class="btn soft" onClick={() => setScan(true)}>{Icon.camera}</button><MenuBtn /></div>
      <div class="seg">
        <button class={tab === 'lista' ? 'on' : ''} onClick={() => setTab('lista')}>Lista</button>
        <button class={tab === 'compras' ? 'on' : ''} onClick={() => setTab('compras')}>Compras</button>
        <button class={tab === 'gastos' ? 'on' : ''} onClick={() => setTab('gastos')}>Gastos</button>
      </div>
      {tab === 'lista' && <Lista store={store} today={today} openProduct={setProduct} />}
      {tab === 'compras' && <Compras store={store} openPurchase={(id) => setPurchase({ id })} setScan={setScan} setManual={setManual} />}
      {tab === 'gastos' && <Gastos store={store} openProduct={setProduct} />}

      <ScanSheet open={scan} onClose={() => setScan(false)} store={store} onDone={(id) => { setTab('compras'); setPurchase({ id, review: true }); }} />
      <ManualSheet open={manual} onClose={() => setManual(false)} store={store} />
      {purchase && !product && <PurchaseSheet id={purchase.id || purchase} review={!!purchase.review} onClose={() => setPurchase(null)} store={store} openProduct={setProduct} />}
      {product && <ProductSheet id={product} onClose={() => setProduct(null)} store={store} />}
    </div>
  );
}
