import { NextResponse } from 'next/server';
import { verifyProCode } from '../../../../lib/proAccess';

export async function POST(request) {
    let code = '';
    try {
        const body = await request.json();
        code = typeof body?.code === 'string' ? body.code.trim() : '';
    } catch {
        return NextResponse.json({ ok: false, error: 'Invalid request.' }, { status: 400 });
    }
    if (await verifyProCode(code)) return NextResponse.json({ ok: true });
    return NextResponse.json({ ok: false, error: 'That code was not accepted or the subscription is not active.' }, { status: 401 });
}
