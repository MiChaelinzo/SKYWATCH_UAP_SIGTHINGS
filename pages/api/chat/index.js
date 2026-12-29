// Sentinel AI chat — free, keyless providers with automatic fallback.
// Primary: Kilo Gateway auto/free. Fallback: Pollinations Classic openai-fast.
// No API key is required for either anonymous free tier.

const PROVIDERS = [
  {
    name: 'kilo-auto/free',
    url: 'https://ai-gateway.kilo.ai/api/v1/chat/completions',
    model: 'kilo-auto/free',
  },
  {
    name: 'pollinations/openai-fast',
    url: 'https://text.pollinations.ai/openai',
    model: 'openai-fast',
  },
];

const SYSTEM_PROMPT =
  'You are Sentinel, the AI analyst for SkyWatch UAP Sightings. ' +
  'Answer questions about UAP/UFO sightings, historical cases, and the SkyWatch database clearly and concisely. ' +
  'Separate verified facts from speculation, and never invent sighting records, dates, or statistics. ' +
  'If you do not know, say so.';

async function callProvider(provider, messages) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 55000);
  try {
    const response = await fetch(provider.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: provider.model,
        messages,
        temperature: 0.5,
        max_tokens: 900,
      }),
      signal: controller.signal,
    });
    const data = await response.json().catch(() => null);
    const content = data?.choices?.[0]?.message?.content;
    if (!response.ok || !content) {
      throw new Error(
        `${provider.name} failed (${response.status}): ${data?.error?.message || data?.message || 'empty response'}`
      );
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

  const question = req.body?.question ?? req.body?.message;
  if (typeof question !== 'string' || question.trim() === '') {
    return res.status(400).json({ error: 'Please enter a question.' });
  }
  if (question.length > 4000) {
    return res.status(400).json({ error: 'Question is too long (max 4000 characters).' });
  }

  const history = Array.isArray(req.body?.messages)
    ? req.body.messages
        .filter(
          (m) =>
            m &&
            (m.role === 'user' || m.role === 'assistant') &&
            typeof m.content === 'string' &&
            m.content.trim() !== ''
        )
        .slice(-10)
        .map((m) => ({ role: m.role, content: m.content.slice(0, 2000) }))
    : [];

  const messages = [
    { role: 'system', content: SYSTEM_PROMPT },
    ...history,
    { role: 'user', content: question.trim() },
  ];

  const errors = [];
  for (const provider of PROVIDERS) {
    try {
      const result = await callProvider(provider, messages);
      return res.status(200).json(result);
    } catch (error) {
      console.error('Sentinel provider error:', error.message);
      errors.push(error.message);
    }
  }

  return res.status(502).json({
    error: 'Sentinel is temporarily unavailable on the free models. Please try again in a minute.',
    detail: errors.join(' | '),
  });
}
