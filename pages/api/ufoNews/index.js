// UFO/UAP news via Google News RSS — free, no API key required.
// (Replaced RapidAPI google-news13, whose key/quota died and returned 500.)

function decodeEntities(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/<[^>]+>/g, '')
    .trim();
}

function tag(block, name) {
  const m = block.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? decodeEntities(m[1]) : '';
}

export default async function handler(req, res) {
  const query = encodeURIComponent('UAP OR UFO sighting');
  const url = `https://news.google.com/rss/search?q=${query}&hl=en-US&gl=US&ceid=US:en`;
  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; SkyWatch/1.0)' },
    });
    if (!response.ok) throw new Error(`RSS fetch failed: ${response.status}`);
    const xml = await response.text();
    const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)]
      .slice(0, 40)
      .map((m) => {
        const block = m[1];
        const rawTitle = tag(block, 'title');
        const source = tag(block, 'source');
        // Google News titles end with " - Source"; strip it, we show source separately.
        const title = source && rawTitle.endsWith(` - ${source}`)
          ? rawTitle.slice(0, -(source.length + 3))
          : rawTitle;
        return {
          title,
          newsUrl: tag(block, 'link'),
          snippet: source ? `Source: ${source}` : '',
          source,
          pubDate: tag(block, 'pubDate'),
        };
      })
      .filter((i) => i.title && i.newsUrl);
    res.setHeader('Cache-Control', 's-maxage=900, stale-while-revalidate=3600');
    return res.status(200).json({ status: 'success', items });
  } catch (error) {
    console.error('ufoNews RSS error:', error.message);
    return res.status(502).json({ status: 'error', error: 'News feed temporarily unavailable' });
  }
}
