const express = require('express');
const https = require('https');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.static(path.join(__dirname, 'public')));
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  next();
});

const STORE_ID = 'Nandre';
const STORE_BASE = `https://www.magazinevoce.com.br/magazine${STORE_ID}`;

let produtosCache = {};

function httpsGet(urlStr) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlStr);
    const options = {
      hostname: url.hostname,
      path: url.pathname + url.search,
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
        'Accept-Language': 'pt-BR,pt;q=0.9',
        'Accept-Encoding': 'identity',
        'Cache-Control': 'no-cache',
        'Pragma': 'no-cache',
        'Sec-Ch-Ua': '"Chromium";v="124", "Google Chrome";v="124"',
        'Sec-Ch-Ua-Mobile': '?0',
        'Sec-Ch-Ua-Platform': '"Windows"',
        'Sec-Fetch-Dest': 'document',
        'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Site': 'none',
        'Sec-Fetch-User': '?1',
        'Upgrade-Insecure-Requests': '1',
      }
    };
    const req = https.request(options, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        const loc = res.headers.location.startsWith('http')
          ? res.headers.location
          : `https://${url.hostname}${res.headers.location}`;
        return httpsGet(loc).then(resolve).catch(reject);
      }
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('error', reject);
    req.setTimeout(25000, () => { req.destroy(); reject(new Error('Timeout')); });
    req.end();
  });
}

const CATEGORY_QUERIES = {
  'celulares':        'celular',
  'tvs':              'smart tv',
  'informatica':      'notebook',
  'eletrodomesticos': 'geladeira',
  'games':            'playstation',
};

function extrairProdutos(body) {
  const nextMatch = body.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (!nextMatch) return [];

  const json = JSON.parse(nextMatch[1]);
  const produtos = json?.props?.pageProps?.data?.search?.products || [];
  if (!Array.isArray(produtos) || produtos.length === 0) return [];

  return produtos.map(p => {
    const preco = parseFloat(p.price?.bestPrice || p.price?.price || 0);
    const precoOriginal = parseFloat(p.price?.fullPrice || p.price?.price || preco);
    const desconto = precoOriginal > preco && preco > 0
      ? Math.round(((precoOriginal - preco) / precoOriginal) * 100)
      : parseFloat(p.price?.discount || 0);

    let slug = p.url || p.slug || '';
    slug = slug.replace(/^\/?(magazine[^/]+\/)/i, '').replace(/^\//, '');
    const link = slug ? `${STORE_BASE}/${slug}` : STORE_BASE;
    const imagem = p.images?.[0]?.url || p.thumbnail || p.image || '';

    return {
      id: String(p.id || p.sku || Math.random()),
      nome: p.title || p.name || 'Produto',
      preco,
      precoOriginal,
      desconto,
      imagem,
      link,
    };
  }).filter(p => p.preco > 0);
}

app.get('/api/produtos', async (req, res) => {
  const { categoria = 'todos', desconto_min = 0 } = req.query;
  const cacheKey = categoria;
  const now = Date.now();

  if (produtosCache[cacheKey] && now - produtosCache[cacheKey].ts < 30 * 60 * 1000) {
    let cached = produtosCache[cacheKey].data;
    if (parseInt(desconto_min) > 0) cached = cached.filter(p => p.desconto >= parseInt(desconto_min));
    return res.json({ produtos: cached, total: cached.length });
  }

  try {
    const queries = categoria !== 'todos' && CATEGORY_QUERIES[categoria]
      ? [CATEGORY_QUERIES[categoria]]
      : Object.values(CATEGORY_QUERIES);

    let todos = [];
    for (const q of queries) {
      try {
        const url = `${STORE_BASE}/busca/?q=${encodeURIComponent(q)}&sort=discount:desc`;
        const resp = await httpsGet(url);
        console.log(`${q}: status=${resp.status} tamanho=${resp.body.length}`);
        const prods = extrairProdutos(resp.body);
        console.log(`${q}: ${prods.length} produtos`);
        todos = todos.concat(prods);
      } catch (e) {
        console.log('Erro:', e.message);
      }
    }

    const seen = new Set();
    todos = todos
      .filter(p => { if (seen.has(p.id)) return false; seen.add(p.id); return true; })
      .sort((a, b) => b.desconto - a.desconto);

    if (todos.length > 0) produtosCache[cacheKey] = { data: todos, ts: now };

    let resultado = todos;
    if (parseInt(desconto_min) > 0) resultado = todos.filter(p => p.desconto >= parseInt(desconto_min));

    res.json({ produtos: resultado, total: resultado.length });
  } catch (err) {
    console.error('Erro:', err);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/debug', async (req, res) => {
  try {
    const url = `${STORE_BASE}/busca/?q=celular&sort=discount:desc`;
    const resp = await httpsGet(url);
    const hasNext = resp.body.includes('__NEXT_DATA__');
    res.json({ status: resp.status, hasNext, tamanho: resp.body.length });
  } catch (e) {
    res.json({ error: e.message });
  }
});

app.listen(PORT, () => {
  console.log(`✅ Servidor em http://localhost:${PORT}`);
});
