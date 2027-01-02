// Sentinel Vision — real multimodal image analysis for SkyWatch.
// Accepts 1-4 images (photo upload, video frames, screen-share frame,
// camera snapshot) as base64 data URLs and analyses them with a free
// vision-capable model via the Kilo Gateway, with fallbacks.
// Honest by design: describes what is visible, weighs mundane
// explanations first, and never claims proof of alien craft.

export const config = {
  maxDuration: 60,
  api: { bodyParser: { sizeLimit: '6mb' } },
};

const PROVIDERS = [
  { name: 'kilo/particle-1', model: 'particle-ai/particle-1:free' },
  { name: 'kilo/nemotron-3.5-super-vl', model: 'nvidia/nemotron-3.5-super-vl:free' },
  { name: 'kilo/openrouter-free-vision', model: 'openrouter/free' },
];
const KILO_URL = 'https://ai-gateway.kilo.ai/api/v1/chat/completions';

const MAX_IMAGES = 4;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // ~4MB decoded, per image
const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp'];

// Basic per-IP rate limit (in-memory, per serverless instance).
const hits = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const windowMs = 60 * 1000;
  const list = (hits.get(ip) || []).filter((t) => now - t < windowMs);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 1000) hits.clear();
  return list.length > 10;
}

function parseDataUrl(value) {
  if (typeof value !== 'string') return null;
  const match = value.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) return null;
  const [, mime, b64] = match;
  if (!ALLOWED_MIME.includes(mime)) return null;
  const bytes = Math.floor((b64.length * 3) / 4);
  if (bytes === 0 || bytes > MAX_IMAGE_BYTES) return null;
  return value;
}

const SYSTEM_PROMPT =
  'You are Sentinel Vision, the image analyst for SkyWatch UAP Sightings. ' +
  'Analyse the image(s) honestly and sceptically. Structure your answer as: ' +
  '1) What is visible — shape, lights, colour, position, motion cues, image quality limits. ' +
  '2) Most likely explanations — weigh mundane causes first (drone, aircraft, helicopter, balloon, ' +
  'bird, satellite/Starlink, planet/star, lens flare, reflection, compression artefact, CGI/edit), ' +
  'with brief reasoning for and against each plausible one. ' +
  '3) Confidence — low/medium/high for your leading explanation, and what extra evidence ' +
  '(original file, EXIF, location, time, second angle) would raise it. ' +
  'Never claim an image proves alien or non-human craft. If the image is too blurry, dark or ' +
  'low-resolution to identify, say so plainly. If multiple frames are provided, note changes ' +
  'between frames (movement, light pattern). Keep it concise and readable.';

async function callProvider(provider, messages) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 40000);
  try {
    const response = await fetch(KILO_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: provider.model,
        messages,
        temperature: 0.4,
        max_tokens: 900,
      }),
      signal: controller.signal,
    });
    const data = await response.json().catch(() => null);
    const content = data?.choices?.[0]?.message?.content;
    if (!response.ok || !content) {
      const err = new Error(
        `${provider.name} failed (${response.status}): ${data?.error?.message || 'empty response'}`
      );
      err.status = response.status;
      throw err;
    }
    return { message: content.trim(), model: data.model || provider.model, provider: provider.name };
  } finally {
    clearTimeout(timeout);
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', ['POST']);
    return res.status(405).json({ error: `Method ${req.method} Not Allowed` });
  }

  res.setHeader('Cache-Control', 'no-store');
  const ip =
    (req.headers['x-forwarded-for'] || '').split(',')[0].trim() ||
    req.socket?.remoteAddress ||
    'unknown';
  if (rateLimited(ip)) {
    return res.status(429).json({ error: 'Too many image analyses — please wait a minute and try again.' });
  }

  const rawImages = Array.isArray(req.body?.images)
    ? req.body.images
    : req.body?.image
      ? [req.body.image]
      : [];
  if (rawImages.length === 0 || rawImages.length > MAX_IMAGES) {
    return res.status(400).json({ error: `Send 1 to ${MAX_IMAGES} images.` });
  }
  const images = rawImages.map(parseDataUrl);
  if (images.some((i) => !i)) {
    return res.status(400).json({
      error: 'Images must be JPG, PNG or WebP data URLs, each under 4MB.',
    });
  }

  const question =
    typeof req.body?.question === 'string' && req.body.question.trim()
      ? req.body.question.trim().slice(0, 1000)
      : 'Analyse this image for a possible UAP sighting.';
  const source =
    typeof req.body?.source === 'string' ? req.body.source.slice(0, 40) : 'upload';

  const messages = [
    { role: 'system', content: SYSTEM_PROMPT },
    {
      role: 'user',
      content: [
        {
          type: 'text',
          text: `${question}\n(Source: ${source}. ${images.length} image${images.length > 1 ? 's/frames' : ''} attached.)`,
        },
        ...images.map((url) => ({ type: 'image_url', image_url: { url } })),
      ],
    },
  ];

  const errors = [];
  for (const provider of PROVIDERS) {
    // One quick retry on upstream rate-limit (free pools recover fast).
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const result = await callProvider(provider, messages);
        return res.status(200).json({ ...result, images: images.length, source });
      } catch (error) {
        console.error('Sentinel Vision provider error:', error.message);
        errors.push(error.message);
        if (error.status === 429 && attempt === 0) {
          await new Promise((r) => setTimeout(r, 2500));
          continue;
        }
        break;
      }
    }
  }

  return res.status(502).json({
    error:
      'Sentinel Vision is temporarily unavailable — the free vision models are busy or rate-limited. Please try again in a few minutes.',
  });
}
