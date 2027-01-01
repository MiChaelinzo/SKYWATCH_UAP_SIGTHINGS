import { NextResponse } from 'next/server';
import { claimProCode } from '../../../../lib/proAccess';

export async function POST(request) {
    let body;
    try { body = await request.json(); } catch {
        return NextResponse.json({ ok: false, error: 'Invalid request.' }, { status: 400 });
    }
    try {
        const result = await claimProCode(body?.subscriptionId, body?.email);
        return NextResponse.json(result, { status: result.ok ? 200 : result.status || 400 });
    } catch (error) {
        console.error('Pro claim error:', error.message);
        return NextResponse.json({ ok: false, error: 'Could not issue a Pro code right now.' }, { status: 500 });
    }
}
