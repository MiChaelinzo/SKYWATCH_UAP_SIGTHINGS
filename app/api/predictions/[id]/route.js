import { NextResponse } from "next/server";
import Replicate from "replicate";
import { clientIp, rateLimited } from "../../../../lib/rateLimit";

const NO_STORE = { 'Cache-Control': 'no-store' };

export async function GET(request, { params }) {
    if (rateLimited('prediction-status', clientIp(request), 60, 60 * 1000)) {
        return NextResponse.json({ detail: 'Too many requests.' }, { status: 429, headers: NO_STORE });
    }
    const { id } = await params;
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(id)) {
        return NextResponse.json({ detail: 'Invalid prediction id.' }, { status: 400, headers: NO_STORE });
    }
    if (!process.env.AI_API_KEY) {
        return NextResponse.json({ detail: 'Image generation is not configured.' }, { status: 503, headers: NO_STORE });
    }
    const replicate = new Replicate({ auth: process.env.AI_API_KEY });
    const prediction = await replicate.predictions.get(id);
    if (prediction?.error) {
        return NextResponse.json({ detail: 'Prediction unavailable.' }, { status: 502, headers: NO_STORE });
    }
    return NextResponse.json(prediction, { headers: NO_STORE });
}
