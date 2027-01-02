import mysql from 'mysql2/promise';
import { verifyProCode } from '../../../lib/proAccess';
import { clientIp, rateLimited } from '../../../lib/rateLimit';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (rateLimited('add-sighting', clientIp(req), 20, 60 * 60 * 1000)) {
    return res.status(429).json({ error: 'Too many submissions. Please wait and try again later.' });
  }
  if (!(await verifyProCode(req.body?.proCode))) {
    return res.status(403).json({ error: 'Add Sighting is SKYWATCH Pro only. Subscribe on the Pro page and enter your unique code.' });
  }
  const { event_date_time, city, state_provinces, shape, duration, summary, posted, latitude, longitude, media_url } = req.body || {};
  if (!city || !summary || String(summary).length < 10 || String(summary).length > 2000 || String(city).length > 120) {
    return res.status(400).json({ error: 'City and a summary of 10-2000 characters are required.' });
  }
  const lat = latitude === '' || latitude == null ? null : Number(latitude);
  const lng = longitude === '' || longitude == null ? null : Number(longitude);
  if ((lat !== null && (!Number.isFinite(lat) || lat < -90 || lat > 90)) ||
      (lng !== null && (!Number.isFinite(lng) || lng < -180 || lng > 180))) {
    return res.status(400).json({ error: 'GPS latitude must be -90 to 90 and longitude -180 to 180.' });
  }
  const textCaps = { event_date_time: 64, state_provinces: 120, shape: 120, duration: 64, posted: 64 };
  for (const [field, cap] of Object.entries(textCaps)) {
    const value = req.body?.[field];
    if (value != null && (typeof value !== 'string' || value.length > cap)) {
      return res.status(400).json({ error: `${field} must be text of at most ${cap} characters.` });
    }
  }
  if (typeof city !== 'string' || typeof summary !== 'string') {
    return res.status(400).json({ error: 'City and summary must be text.' });
  }
  if (media_url) {
    let parsed = null;
    try { parsed = new URL(String(media_url).trim()); } catch { parsed = null; }
    if (!parsed || parsed.protocol !== 'https:' || String(media_url).trim().length > 1024) {
      return res.status(400).json({ error: 'Image/video evidence must be an https:// link.' });
    }
  }
  let connection;
  try {
    connection = await mysql.createConnection({
      host: process.env.DB_HOST, port: 4000, user: process.env.DB_USER,
      password: process.env.DB_PASSWORD, database: process.env.DB_NAME,
      ssl: { minVersion: 'TLSv1.2', rejectUnauthorized: true }, connectTimeout: 10000,
    });
    await connection.query(`CREATE TABLE IF NOT EXISTS sighting_submissions (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      event_date_time VARCHAR(64), city VARCHAR(120), state_provinces VARCHAR(120),
      shape VARCHAR(120), duration VARCHAR(64), summary TEXT, posted VARCHAR(64),
      latitude DECIMAL(10,6) NULL, longitude DECIMAL(10,6) NULL, media_url VARCHAR(1024) NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'pending', created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);
    await connection.query(
      `INSERT INTO sighting_submissions (event_date_time, city, state_provinces, shape, duration, summary, posted, latitude, longitude, media_url, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
      [event_date_time || null, city, state_provinces || null, shape || null, duration || null, summary, posted || null, lat, lng, media_url ? String(media_url).trim() : null]);
    return res.status(200).json({ success: true, status: 'pending_moderation' });
  } catch (error) {
    console.error('Add sighting error:', error.message);
    return res.status(500).json({ error: 'Failed to add data to the database.' });
  } finally {
    if (connection) await connection.end().catch(() => {});
  }
}
