import { NextResponse } from 'next/server';
import { verifyProCode } from '../../../../lib/proAccess';
import { clientIp, rateLimited } from '../../../../lib/rateLimit';

const NO_STORE = { 'Cache-Control': 'no-store' };

export async function POST(request) {
    if (rateLimited('pro-verify', clientIp(request), 60, 10 * 60 * 1000)) {
        return NextResponse.json(
            { ok: false, error: 'Too many attempts. Please wait a few minutes and try again.' },
            { status: 429, headers: { ...NO_STORE, 'Retry-After': '600' } }
        );
    }
    let code = '';
    try {
        const body = await request.json();
        code = typeof body?.code === 'string' ? body.code.trim().slice(0, 128) : '';
    } catch {
        return NextResponse.json({ ok: false, error: 'Invalid request.' }, { status: 400, headers: NO_STORE });
    }
    if (await verifyProCode(code)) return NextResponse.json({ ok: true }, { headers: NO_STORE });
    return NextResponse.json(
        { ok: false, error: 'That code was not accepted or the subscription is not active.' },
        { status: 401, headers: NO_STORE }
    );
}
