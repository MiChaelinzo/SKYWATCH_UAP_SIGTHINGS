import { NextResponse } from 'next/server';
import { updateSubscriptionStatus, verifyPayPalWebhook } from '../../../../lib/proAccess';

const STATUS_BY_EVENT = {
    'BILLING.SUBSCRIPTION.ACTIVATED': 'ACTIVE',
    'BILLING.SUBSCRIPTION.RE-ACTIVATED': 'ACTIVE',
    'BILLING.SUBSCRIPTION.CANCELLED': 'CANCELLED',
    'BILLING.SUBSCRIPTION.SUSPENDED': 'SUSPENDED',
    'BILLING.SUBSCRIPTION.EXPIRED': 'EXPIRED',
    'BILLING.SUBSCRIPTION.PAYMENT.FAILED': 'SUSPENDED',
};

export async function POST(request) {
    let body;
    try { body = await request.json(); } catch {
        return NextResponse.json({ ok: false }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
    }
    const headers = Object.fromEntries(request.headers.entries());
    const valid = await verifyPayPalWebhook(headers, body).catch(() => false);
    if (!valid) return NextResponse.json({ ok: false, error: 'Invalid signature.' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
    const status = STATUS_BY_EVENT[body?.event_type];
    const subscriptionId = body?.resource?.id;
    if (status && subscriptionId) {
        await updateSubscriptionStatus(subscriptionId, status).catch((e) => console.error('Pro webhook update error:', e.message));
    }
    return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
}
