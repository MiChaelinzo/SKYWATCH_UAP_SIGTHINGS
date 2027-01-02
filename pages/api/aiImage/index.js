import Replicate from 'replicate';
import { clientIp, rateLimited } from '../../../lib/rateLimit';

// Paid upstream (Replicate): keep this tightly rate-limited per IP so the
// public demo cannot be used to run up generation costs.
const handler = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.status(405).json({ message: 'Method not allowed' });
    return;
  }
  if (rateLimited('ai-image', clientIp(req), 5, 60 * 60 * 1000)) {
    res.status(429).json({ message: 'Too many image generations — please try again later.' });
    return;
  }
  if (!process.env.AI_API_KEY) {
    res.status(503).json({ message: 'Image generation is not configured.' });
    return;
  }
  try {
    const replicate = new Replicate({ auth: process.env.AI_API_KEY });
    const output = await replicate.run(
      "stability-ai/stable-diffusion:db21e45d3f7023abc2a46ee38a23973f6dce16bb082a930b0c49861f96d1e5bf",
      {
        input: {
          prompt: "Realistic UFO or UAP",
          image_dimensions: "512x512",
          num_inference_steps: 20,
          num_outputs: 1,
          guidance_scale: 4.5,
          scheduler: "K_EULER",
        },
      },
    );
    res.status(200).json(output);
  } catch (error) {
    console.error('aiImage error:', error.message);
    res.status(502).json({ message: 'Image generation is temporarily unavailable.' });
  }
};

export default handler;
