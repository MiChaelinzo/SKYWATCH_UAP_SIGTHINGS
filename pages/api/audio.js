// Disabled: this was an unauthenticated placeholder upload that wrote
// user-named files under public/uploads with no type/size checks and a
// path-traversal risk via the original filename. No client code calls it.
// Re-enable only behind Pro/auth with validated type, size cap and
// object storage (never a user-controlled filename on disk).
export default function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(410).json({ error: 'Audio upload is not available.' });
}
