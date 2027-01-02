import { NextResponse } from "next/server";
import Replicate from "replicate";
import { clientIp, rateLimited } from "../../../lib/rateLimit";

const NO_STORE = { 'Cache-Control': 'no-store' };

// Paid upstream (Replicate) with no signed-in user: tightly rate-limit per IP.
export async function POST(request) {
    if (rateLimited('predictions', clientIp(request), 5, 60 * 60 * 1000)) {
        return NextResponse.json(
            { detail: 'Too many image generations — please try again later.' },
            { status: 429, headers: { ...NO_STORE, 'Retry-After': '3600' } }
        );
    }
    if (!process.env.AI_API_KEY) {
        return NextResponse.json(
            { detail: 'Image generation is not configured.' },
            { status: 503, headers: NO_STORE }
        );
    }
    try { await request.json(); } catch { /* prompt is fixed; body is ignored */ }
    const replicate = new Replicate({ auth: process.env.AI_API_KEY });
    const prediction = await replicate.predictions.create({
        version: '8beff3369e81422112d93b89ca01426147de542cd4684c244b673b105188fe5f',
        input: {
            prompt: "Realistic UFO or UAP",
            image_dimensions: "512x512",
            num_inference_steps: 20,
            num_outputs: 1,
            guidance_scale: 4.5,
            scheduler: "K_EULER",
        },
    });
    if (prediction?.error) {
        return NextResponse.json(
            { detail: 'Image generation is temporarily unavailable.' },
            { status: 502, headers: NO_STORE }
        );
    }
    return NextResponse.json(prediction, { status: 201, headers: NO_STORE });
}
