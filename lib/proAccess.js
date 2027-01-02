import crypto from 'crypto';
import mysql from 'mysql2/promise';

export const PRO_PLAN_ID = 'P-8JR17444WV470191WNM3PAGQ';

function hashCode(code) {
    return crypto.createHash('sha256').update(code.trim()).digest('hex');
}

async function connect() {
    return mysql.createConnection({
        host: process.env.DB_HOST,
        port: 4000,
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
        database: process.env.DB_NAME,
        ssl: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
        connectTimeout: 10000,
    });
}

async function ensureTable(connection) {
    await connection.query(`CREATE TABLE IF NOT EXISTS pro_subscribers (
        subscription_id VARCHAR(64) PRIMARY KEY,
        email VARCHAR(255),
        code_hash CHAR(64) UNIQUE,
        status VARCHAR(32) NOT NULL,
        plan_id VARCHAR(64),
        next_billing_time DATETIME NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )`);
}

export async function verifyProCode(code) {
    if (typeof code !== 'string' || !code.trim() || code.length > 128) return false;
    const shared = process.env.PRO_ACCESS_CODE;
    if (shared) {
        const a = Buffer.from(code.trim());
        const b = Buffer.from(shared);
        if (a.length === b.length && crypto.timingSafeEqual(a, b)) return true;
    }
    if (!process.env.DB_HOST) return false;
    let connection;
    try {
        connection = await connect();
        const [rows] = await connection.query(
            "SELECT status, next_billing_time FROM pro_subscribers WHERE code_hash = ? LIMIT 1",
            [hashCode(code)]
        );
        if (!rows.length) return false;
        const row = rows[0];
        if (row.status !== 'ACTIVE') return false;
        if (row.next_billing_time && new Date(row.next_billing_time).getTime() < Date.now() - 3 * 24 * 60 * 60 * 1000) return false;
        return true;
    } catch (error) {
        console.error('Pro code verify error:', error.message);
        return false;
    } finally {
        if (connection) await connection.end().catch(() => {});
    }
}

async function paypalAccessToken() {
    const clientId = process.env.PAYPAL_CLIENT_ID;
    const secret = process.env.PAYPAL_CLIENT_SECRET;
    if (!clientId || !secret) return null;
    const r = await fetch('https://api-m.paypal.com/v1/oauth2/token', {
        method: 'POST',
        headers: {
            Authorization: `Basic ${Buffer.from(`${clientId}:${secret}`).toString('base64')}`,
            'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: 'grant_type=client_credentials',
    });
    if (!r.ok) return null;
    const d = await r.json();
    return d.access_token || null;
}

export async function claimProCode(subscriptionId, email) {
    if (typeof subscriptionId !== 'string' || !/^I-[A-Z0-9]{10,32}$/i.test(subscriptionId)) {
        return { ok: false, status: 400, error: 'Invalid subscription ID.' };
    }
    if (typeof email !== 'string' || email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) {
        return { ok: false, status: 400, error: 'Enter the PayPal email used for the subscription.' };
    }
    const token = await paypalAccessToken();
    if (!token) {
        return { ok: false, status: 503, error: 'Automatic Pro codes are not configured yet. Send your subscription ID to Michael for a manual code.' };
    }
    const r = await fetch(`https://api-m.paypal.com/v1/billing/subscriptions/${encodeURIComponent(subscriptionId)}`, {
        headers: { Authorization: `Bearer ${token}` },
    });
    if (!r.ok) return { ok: false, status: 404, error: 'PayPal could not find that subscription.' };
    const sub = await r.json();
    if (sub.plan_id !== PRO_PLAN_ID) return { ok: false, status: 403, error: 'That subscription is not SKYWATCH Pro.' };
    if (sub.status !== 'ACTIVE') return { ok: false, status: 403, error: `Subscription is ${sub.status || 'not active'}, not ACTIVE.` };
    const payerEmail = sub.subscriber?.email_address || '';
    if (payerEmail.toLowerCase() !== email.trim().toLowerCase()) {
        return { ok: false, status: 403, error: 'Email does not match the PayPal subscriber.' };
    }
    const code = `SWP-${crypto.randomBytes(9).toString('hex').toUpperCase().match(/.{1,6}/g).join('-')}`;
    const nextBilling = sub.billing_info?.next_billing_time
        ? new Date(sub.billing_info.next_billing_time).toISOString().slice(0, 19).replace('T', ' ')
        : null;
    let connection;
    try {
        connection = await connect();
        await ensureTable(connection);
        await connection.query(
            `INSERT INTO pro_subscribers (subscription_id, email, code_hash, status, plan_id, next_billing_time)
             VALUES (?, ?, ?, 'ACTIVE', ?, ?)
             ON DUPLICATE KEY UPDATE email = VALUES(email), code_hash = VALUES(code_hash), status = 'ACTIVE', plan_id = VALUES(plan_id), next_billing_time = VALUES(next_billing_time)`,
            [subscriptionId, payerEmail, hashCode(code), sub.plan_id, nextBilling]
        );
    } finally {
        if (connection) await connection.end().catch(() => {});
    }
    return { ok: true, code };
}

export async function updateSubscriptionStatus(subscriptionId, status) {
    if (typeof subscriptionId !== 'string' || !/^I-[A-Z0-9]{10,32}$/i.test(subscriptionId)) return;
    if (!['ACTIVE', 'CANCELLED', 'SUSPENDED', 'EXPIRED'].includes(status)) return;
    let connection;
    try {
        connection = await connect();
        await ensureTable(connection);
        await connection.query(
            `INSERT INTO pro_subscribers (subscription_id, status) VALUES (?, ?)
             ON DUPLICATE KEY UPDATE status = VALUES(status)`,
            [subscriptionId, status]
        );
    } finally {
        if (connection) await connection.end().catch(() => {});
    }
}

export async function verifyPayPalWebhook(headers, body) {
    const webhookId = process.env.PAYPAL_WEBHOOK_ID;
    const required = ['paypal-auth-algo', 'paypal-cert-url', 'paypal-transmission-id', 'paypal-transmission-sig', 'paypal-transmission-time'];
    if (!headers || required.some((h) => typeof headers[h] !== 'string' || !headers[h] || headers[h].length > 4096)) return false;
    try {
        const cert = new URL(headers['paypal-cert-url']);
        if (cert.protocol !== 'https:' || !(cert.hostname === 'paypal.com' || cert.hostname.endsWith('.paypal.com'))) return false;
    } catch { return false; }
    const token = await paypalAccessToken();
    if (!webhookId || !token) return false;
    const r = await fetch('https://api-m.paypal.com/v1/notifications/verify-webhook-signature', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
            auth_algo: headers['paypal-auth-algo'],
            cert_url: headers['paypal-cert-url'],
            transmission_id: headers['paypal-transmission-id'],
            transmission_sig: headers['paypal-transmission-sig'],
            transmission_time: headers['paypal-transmission-time'],
            webhook_id: webhookId,
            webhook_event: body,
        }),
    });
    if (!r.ok) return false;
    const d = await r.json().catch(() => ({}));
    return d.verification_status === 'SUCCESS';
}
