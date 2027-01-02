import { NextResponse } from 'next/server';
import { claimProCode } from '../../../../lib/proAccess';
import { clientIp, rateLimited } from '../../../../lib/rateLimit';

const NO_STORE = { 'Cache-Control': 'no-store' };

export async function POST(request) {
    if (rateLimited('pro-claim', clientIp(request), 10, 15 * 60 * 1000)) {
        return NextResponse.json(
            { ok: false, error: 'Too many claim attempts. Please wait a few minutes and try again.' },
            { status: 429, headers: { ...NO_STORE, 'Retry-After': '900' } }
        );
    }
    let body;
    try { body = await request.json(); } catch {
        return NextResponse.json({ ok: false, error: 'Invalid request.' }, { status: 400, headers: NO_STORE });
    }
    try {
        const result = await claimProCode(body?.subscriptionId, body?.email);
        return NextResponse.json(result, { status: result.ok ? 200 : result.status || 400, headers: NO_STORE });
    } catch (error) {
        console.error('Pro claim error:', error.message);
        return NextResponse.json({ ok: false, error: 'Could not issue a Pro code right now.' }, { status: 500, headers: NO_STORE });
    }
}
