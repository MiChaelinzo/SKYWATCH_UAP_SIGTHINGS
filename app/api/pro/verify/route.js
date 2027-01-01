import { NextResponse } from 'next/server';

export async function POST(request) {
    const expected = process.env.PRO_ACCESS_CODE;
    if (!expected) {
        return NextResponse.json({ ok: false, error: 'Pro access is not configured yet.' }, { status: 503 });
    }
    let code = '';
    try {
        const body = await request.json();
        code = typeof body?.code === 'string' ? body.code.trim() : '';
    } catch {
        return NextResponse.json({ ok: false, error: 'Invalid request.' }, { status: 400 });
    }
    if (code && code === expected) {
        return NextResponse.json({ ok: true });
    }
    return NextResponse.json({ ok: false, error: 'That code was not accepted.' }, { status: 401 });
}
